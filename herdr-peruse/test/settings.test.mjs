// The settings window's saving (mod/settings.js, config.js configWriter): one setting per write, onto the file as it is.
// The test host's fields hold text but fire no events, so each field state here keeps its handlers for the test.
//   node --test herdr-peruse/test/settings.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { load, walk } from "../../scripts/harness/host.mjs";
import * as core from "../mod/config-core.js";
import { FIELDS, TABS } from "../mod/settings-spec.js";

const MOD = fileURLToPath(new URL("../mod", import.meta.url));
const DEFAULTS = JSON.parse(readFileSync(`${MOD}/config.defaults.json`, "utf8"));
const FILE = "data/peruse/config.json";

/** A settings window over `config` (an object, or the file's text). */
async function open(config, body, { inReview = false, herdr } = {}) {
  const host = await load(MOD, { name: "peruse", herdr });
  try {
    const { values } = [.../** @type {any} */ (globalThis).__herdrHosts.values()][0];
    for (const module of ["gpui-base/InputState", "gpui-base/TextareaState"]) {
      const make = values[module].new;
      values[module].new = (o) => {
        const s = make(o), on = {};
        let released = false;
        const wrapped = new Proxy(s, { get: (t, k) => k === "on" ? (e, fn) => { on[e] = fn; }
          : k === "handlers" ? on : k === "released" ? released : k === "release" ? () => { released = true; }
          : k === "focus" ? () => { host.state.keyboard = wrapped; } : t[k] });
        return wrapped;
      };
    }
    if (config !== undefined) host.write(FILE, config);
    const copy = await host.open({ settings: true, float: true, overlay: "o" });
    await host.advance(500);
    const win = copy.view.settingsWindow;
    let back = 0;
    if (inReview) { win.onClose = () => { back++; win.release(); }; win.overlay = null; copy.draw(); }
    const fire = async (path, event) => {
      const fn = win.inputs[path].handlers[event];
      assert.ok(fn, `${path} listens for ${event}`);
      copy.within(fn, {}, copy.cx);
      await host.settle();
    };
    const type = async (path, value) => { win.inputs[path].set_value(value); await fire(path, "change"); copy.draw(); };
    const file = () => JSON.parse(host.read(FILE) ?? "null");
    await body({ host, copy, win, fire, type, file, back: () => back });
  } finally { host.close(); }
}
const settle = async (host) => { await host.advance(50); };

test("every setting that could be edited is in the spec, with rules that agree", () => {
  // web.* never had a control: the CLI sets it.
  const editable = core.leaves(DEFAULTS).filter((p) => !p.startsWith("web."));
  assert.deepEqual(FIELDS.map((f) => f.path).sort(), editable.sort());
  for (const f of FIELDS) {
    for (const o of f.options ?? []) {
      assert.equal(core.problem(DEFAULTS, f.path, o.value), null, `${f.path} ${o.value}`);
      assert.ok(o.label && o.description, `${f.path} ${o.value}`);
    }
    if (f.range) {
      const [lo, hi] = f.range;
      for (const v of [lo, hi]) assert.equal(core.problem(DEFAULTS, f.path, v), null, `${f.path} ${v}`);
      for (const v of [lo - 1, hi + 1]) assert.ok(core.problem(DEFAULTS, f.path, v), `${f.path} ${v}`);
    }
  }
  for (const [path, list] of [["window.place", core.PLACES], ["window.arrive", core.ARRIVALS], ["ui.sidebar", core.SIDEBARS],
    ["plan.prompting", core.PLAN_PROMPTINGS], ["plan.claudeMode", core.CLAUDE_MODES]]) {
    assert.deepEqual(FIELDS.find((f) => f.path === path).options.map((o) => o.value), list);
  }
});

test("a save writes its one setting onto the file as it is now: a change made elsewhere stays", () =>
  open({ ui: { textSize: 12 } }, async ({ host, copy, file }) => {
    host.write(FILE, { ui: { textSize: 18, mystery: 1 }, window: { arrive: "pill" }, extra: { keep: true } });
    await copy.click("st-window.focus");
    await settle(host);
    const got = file();
    assert.deepEqual([got.ui, got.window, got.extra], [{ textSize: 18, mystery: 1 }, { arrive: "pill", focus: false }, { keep: true }]);
  }));

test("after a save the window shows what was changed elsewhere", () =>
  open({}, async ({ host, copy, win }) => {
    host.write(FILE, { window: { width: 900 } });
    await copy.click("st-window.focus");
    await settle(host);
    assert.equal(win.inputs["window.width"].value(), "900");
  }));

test("two quick saves both land", () =>
  open({}, async ({ host, copy, file }) => {
    let release = () => {};
    const held = new Promise((r) => { release = r; });
    let holding = true;
    host.state.onFile = (call) => (holding && call === "writeFile" ? held : undefined);
    await copy.click("st-window.focus");
    await copy.click("st-window.place-tab");
    holding = false;
    release();
    await settle(host);
    assert.deepEqual(file().window, { focus: false, place: "tab" });
  }));

test("a typed value saves on blur, Enter, ⌘S and a tab change, not on each key", () =>
  open({}, async ({ host, copy, fire, type, file, win }) => {
    await type("window.width", "900");
    await settle(host);
    assert.equal(file()?.window, undefined, "not while typing");
    await fire("window.width", "blur");
    await settle(host);
    assert.equal(file().window.width, 900);
    await type("window.height", "700");
    host.state.keyboard = win.h;
    await copy.key("cmd-s");
    await settle(host);
    assert.equal(file().window.height, 700);
    await type("ui.contentWidth", "800");
    await copy.click("st-tabs-prompts");
    await settle(host);
    assert.equal(file().ui.contentWidth, 800);
    await copy.click("st-text-prompts.feedback.plan.heading");
    await type("prompts.feedback.plan.heading", "Hello");
    await fire("prompts.feedback.plan.heading", "submit");
    await settle(host);
    assert.equal(file().prompts.feedback.plan.heading, "Hello");
    assert.ok(copy.text(copy.get("st-footer")).includes("Saved"));
    assert.equal(host.did.notes.length, 0, "no toast");
  }));

test("text typed back to the default is not stored, though the default is written as lines", () =>
  open({ prompts: { deny: "Mine" } }, async ({ host, fire, type, file }) => {
    await type("prompts.deny", core.text(DEFAULTS.prompts.deny));
    await fire("prompts.deny", "blur");
    await settle(host);
    assert.equal(file().prompts, undefined);
  }));

test("an invalid value is never written, stays in its field and says why", () =>
  open({}, async ({ host, copy, fire, type, file, win }) => {
    for (const [value, why] of [["50", "Must be px (200 or more)"], ["abc", "Must be a number"], ["", "Must be a number"]]) {
      await type("window.width", value);
      await fire("window.width", "blur");
      host.state.keyboard = win.h;
      await copy.key("cmd-s");
      await settle(host);
      assert.equal(file()?.window, undefined, value);
      assert.equal(win.inputs["window.width"].value(), value);
      assert.ok(copy.text(copy.get("st-row-window.width")).includes(why), value);
    }
  }));

test("a config.json that isn't JSON is never written over, and the window says so", () =>
  open("{ broken", async ({ host, copy, fire, type }) => {
    copy.draw();
    assert.ok(copy.text(copy.get("st-footer")).includes("isn't valid JSON"));
    await copy.click("st-window.focus");
    await type("window.width", "900");
    await fire("window.width", "blur");
    await copy.click("st-defaults");
    await copy.click("st-reset-yes");
    await settle(host);
    assert.equal(host.read(FILE), "{ broken");
    assert.ok(copy.text(copy.get("st-footer")).includes("isn't valid JSON"));
  }));

test("a failed save is shown, keeps the value, and ⌘S tries again", () =>
  open({}, async ({ host, copy, file, win }) => {
    host.state.onFile = (call) => (call === "writeFile" ? Promise.reject(new Error("disk full")) : undefined);
    await copy.click("st-window.focus");
    await settle(host);
    copy.draw();
    assert.ok(copy.text(copy.get("st-row-window.focus")).includes("disk full"));
    assert.equal(win.draft.window.focus, false);
    host.state.onFile = null;
    host.state.keyboard = win.h;
    await copy.key("cmd-s");
    await settle(host);
    assert.equal(file().window.focus, false);
  }));

for (const how of ["✕", "Esc", "release"]) test(`closing by ${how} saves what was typed before the fields are released`, () =>
  open({}, async ({ host, copy, type, file, win }) => {
    await type("window.width", "900");
    const state = win.inputs["window.width"];
    if (how === "✕") await copy.click("st-close");
    else if (how === "Esc") { host.state.keyboard = win.h; await copy.key("escape"); }
    else { copy.within(() => win.release()); }
    await host.advance(500);
    assert.equal(file()?.window.width, 900);
    assert.ok(state.released);
    if (how !== "release") assert.deepEqual(host.did.closed, ["o"]);
  }));

/** A key pressed in a field: Herdr hands it up to the window around it. */
const keyInField = async (host, copy, keystroke) => {
  const root = copy.get("settings").handlers.find((h) => h.event === "on_key_down");
  copy.within(root.fn, { key: keystroke, keystroke }, { notify: () => copy.cx.notify(), stop_propagation() {} });
  await host.settle();
  copy.draw();
};

test("the font search takes the keyboard once drawn; Esc closes the list and gives it back, the next closes the window", () =>
  open({}, async ({ host, copy, win }) => {
    await copy.click("st-tabs-ui");
    await copy.click("st-ui.font");
    assert.notEqual(host.state.keyboard, win.fontQuery, "not before it is drawn");
    await host.advance(30);
    assert.equal(host.state.keyboard, win.fontQuery);
    await keyInField(host, copy, "escape");
    assert.equal(copy.get("st-ui.font-list"), undefined);
    assert.equal(host.did.closed.length, 0);
    assert.ok(await copy.key("escape"), "the window has the keyboard");
    await host.advance(500);
    assert.deepEqual(host.did.closed, ["o"]);
  }));

test("changing tab gives the window the keyboard a field had", () =>
  open({}, async ({ host, copy, win }) => {
    win.inputs["window.width"].focus();
    await copy.click("st-tabs-ui");
    assert.equal(host.state.keyboard, win.h);
  }));

test("a change made between a save's read and its write is kept", () =>
  open({}, async ({ host, copy, file }) => {
    let once = true;
    host.state.onFile = (call) => { if (call === "mkdir" && once) { once = false; host.write(FILE, { window: { place: "tab" } }); } };
    await copy.click("st-window.focus");
    await settle(host);
    assert.deepEqual(file().window, { place: "tab", focus: false });
  }));

test("a file that keeps changing under a save is reported, not overwritten", () =>
  open({}, async ({ host, copy, file }) => {
    let n = 0;
    host.state.onFile = (call) => { if (call === "mkdir") host.write(FILE, { other: ++n }); };
    await copy.click("st-window.focus");
    await settle(host);
    copy.draw();
    assert.ok(n > 1 && n < 20, `it tried ${n} times`);
    assert.deepEqual(file(), { other: n });
    assert.ok(copy.text(copy.get("st-row-window.focus")).includes("Could not save"));
  }));

test("a save changes its own setting only: a mistyped value elsewhere stays, and old flat keys still count", () =>
  open({ place: "tab", window: { width: "900" }, ui: { sidebarWidth: 1200 } }, async ({ host, copy, file }) => {
    await copy.click("st-window.focus");
    await settle(host);
    const { $schema, ...got } = file();
    assert.ok($schema);
    assert.deepEqual(got, { window: { width: "900", place: "tab", focus: false }, ui: { sidebarWidth: 1200 } });
  }));

test("the texts that can take a second line are text areas", () =>
  open({}, async ({ copy }) => {
    await copy.click("st-tabs-prompts");
    for (const path of ["prompts.feedback.intro", "prompts.notes.plan.intro", "prompts.notes.other.intro", "prompts.pi.planOff"]) {
      await copy.click(`st-text-${path}`);
      assert.ok(walk(copy.get(`st-${path}`)).some((n) => n.node.tag === "Textarea.new"), path);
    }
  }));

test("a broken config.json is named by its path, also inside a review", () =>
  open("{ broken", async ({ host, copy }) => {
    assert.ok(copy.text(copy.get("st-footer")).includes(host.at(FILE)));
  }, { inReview: true }));

test("narrowness is worked out in zoomed px", () =>
  open({}, async ({ copy }) => {
    await copy.send("settings", "on_size_change", { width: 660, height: 800 });
    copy.draw();
    assert.equal(copy.get("st-row-window.width").tag, "v_flex", "660 window px at 1.5 is 440");
  }, { herdr: { settings: () => ({ zoom: 1.5, font_family: "Mono" }) } }));

test("a segmented row is laid out the same whichever option is picked", () =>
  open({}, async ({ host, copy }) => {
    await copy.click("st-tabs-prompts");
    const layout = () => copy.get("st-row-plan.prompting").tag;
    const before = layout();
    await copy.click("st-plan.prompting-full");
    await settle(host);
    copy.draw();
    assert.equal(layout(), before);
    assert.equal(before, "v_flex", "its longest description doesn't fit beside");
  }));

test("flush and release are safe in any order and twice, and resolve once the writes are done", () =>
  open({}, async ({ host, win, copy, type, file }) => {
    let release = () => {};
    const held = new Promise((r) => { release = r; });
    host.state.onFile = (call) => (call === "writeFile" ? held : undefined);
    await type("window.width", "900");
    const done = [];
    copy.within(() => {
      for (const call of ["flush", "release", "flush", "release"]) win[call]().then(() => done.push(call));
    });
    await host.settle();
    assert.deepEqual(done, [], "the write is still under way");
    release();
    await settle(host);
    assert.equal(done.length, 4);
    assert.equal(file().window.width, 900);
  }));

test("Reset all asks first", () =>
  open({ window: { focus: false }, extra: 1 }, async ({ host, copy, file }) => {
    await copy.click("st-defaults");
    await settle(host);
    assert.equal(file().window.focus, false, "nothing yet");
    await copy.click("st-reset-no");
    await copy.click("st-defaults");
    await copy.click("st-reset-yes");
    await settle(host);
    assert.deepEqual([file().window, file().extra], [undefined, 1]);
  }));

test("a row's reset goes back to the default", () =>
  open({ window: { focus: false, place: "tab" } }, async ({ host, copy, file }) => {
    await copy.click("st-row-window.focus-reset");
    await settle(host);
    assert.deepEqual(file().window, { place: "tab" });
  }));

test("agent texts show one line until opened, then the whole text in a field that grows with it", () =>
  open({}, async ({ copy }) => {
    await copy.click("st-tabs-prompts");
    const path = "prompts.pi.planMode";
    assert.equal(copy.get(`st-${path}`), undefined);
    assert.ok(copy.text(copy.get(`st-row-${path}`)).includes("You are in PLAN MODE"));
    assert.ok(!copy.text(copy.get(`st-row-${path}`)).includes("Size the task first"));
    await copy.click(`st-text-${path}`);
    assert.ok(walk(copy.get(`st-${path}`)).some((n) => n.node.tag === "Textarea.new"));
    await copy.click(`st-text-${path}`);
    assert.equal(copy.get(`st-${path}`), undefined);
  }));

test("a one-line setting that holds several lines gets a text area, so none is lost", () =>
  open({ prompts: { notes: { plan: { heading: ["One", "Two"] } } } }, async ({ copy, win }) => {
    await copy.click("st-tabs-prompts");
    await copy.click("st-text-prompts.notes.plan.heading");
    assert.ok(walk(copy.get("st-prompts.notes.plan.heading")).some((n) => n.node.tag === "Textarea.new"));
    assert.equal(win.inputs["prompts.notes.plan.heading"].value(), "One\nTwo");
  }));

test("inside a review: no second title or ✕, and a way back", () =>
  open({}, async ({ copy, back }) => {
    assert.ok(!copy.text().includes("Review settings"));
    assert.equal(copy.get("st-close"), undefined);
    await copy.click("st-back");
    assert.equal(back(), 1);
  }, { inReview: true }));

test("narrow: controls go under their labels; every page with something on it has a tab", () =>
  open({}, async ({ copy, host }) => {
    const beside = () => copy.get("st-row-window.width").tag === "h_flex";
    assert.ok(beside());
    await copy.send("settings", "on_size_change", { width: 440, height: 800 });
    copy.draw();
    assert.ok(!beside());
    assert.equal(copy.get("st-row-window.arrive").tag, "v_flex");
    for (const t of TABS) assert.ok(copy.get(`st-tabs-${t.id}`), t.id);
    await host.settle();
  }));

/** Fails the next write of the file, for good: each is tried five times. */
const failNext = (host) => { let n = 0; host.state.onFile = (call) => (call === "writeFile" && ++n <= 5 ? Promise.reject(new Error("disk full")) : undefined); };
test("A10: typed away from a value that failed to save and back again, it still needs saving", () =>
  open({}, async ({ host, copy, fire, type, file, win }) => {
    failNext(host);
    await type("window.width", "930");
    await fire("window.width", "blur");
    await settle(host);
    assert.ok(win.failed["window.width"]);
    await type("window.width", "93");
    await type("window.width", "930");
    host.state.keyboard = win.h;
    await copy.key("cmd-s");
    await settle(host);
    assert.equal(file()?.window?.width, 930);
    assert.deepEqual([win.failed, win.edited.size], [{}, 0]);
  }));

test("A10: a failure doesn't outlive a later success, and isn't written over what came after", () =>
  open({}, async ({ host, copy, fire, type, file, win }) => {
    failNext(host);
    copy.within(() => { win.change("window.width", 910); win.change("window.width", 920); });
    await settle(host);
    assert.deepEqual([file().window.width, win.failed], [920, {}]);
    host.write(FILE, { window: { width: 980 } });
    host.state.keyboard = win.h;
    await copy.key("cmd-s");
    await settle(host);
    assert.equal(file().window.width, 980);
  }));

test("A12: leaving the settings releases every field, also one that a longer text replaced, and its own handles", async () => {
  const left = new Map();
  const host = await load(MOD, { name: "peruse" });
  try {
    const { values } = [.../** @type {any} */ (globalThis).__herdrHosts.values()][0];
    for (const kind of ["InputState", "TextareaState", "ScrollHandle"]) {
      const make = values[`gpui-base/${kind}`].new;
      values[`gpui-base/${kind}`].new = (o) => { const s = make(o); const p = new Proxy(s, { get: (x, k) => (k === "release" ? () => { left.delete(p); return true; } : x[k]) }); left.set(p, kind); return p; };
    }
    host.write(FILE, { prompts: { notes: { plan: { heading: "One\nTwo" } } } });
    const copy = await host.open({ settings: true, float: true, overlay: "o" });
    await host.advance(500);
    const win = copy.view.settingsWindow;
    let freed = 0;
    win.h.release = () => { freed++; return true; };
    copy.within(() => win.release());
    assert.deepEqual([[...left.values()], freed], [[], 1]);
  } finally { host.close(); }
});

test("A16: the first + on the text size makes it larger than it reads now", () =>
  open({}, async ({ host, copy, file }) => {
    await copy.click("st-tabs-ui");
    await copy.click("st-ui.textSize-up");
    await settle(host);
    assert.equal(file().ui.textSize, 16);
  }));

test("A17: what is said about auto is what happens: switching to a review's workspace opens it", () => {
  const schema = readFileSync(`${MOD}/config.schema.json`, "utf8"), readme = readFileSync(fileURLToPath(new URL("../README.md", import.meta.url)), "utf8");
  const auto = FIELDS.find((f) => f.path === "window.arrive").options.find((o) => o.value === "auto").description;
  for (const text of [schema, readme, auto]) {
    assert.doesNotMatch(text, /later opens nothing|later never opens/);
    assert.match(text, /once you switch to/i);
  }
});

test("A18: a font is one name, for the schema and when it is read; a port is a whole number for both", () => {
  const { ui, web } = JSON.parse(readFileSync(`${MOD}/config.schema.json`, "utf8")).properties;
  for (const key of ["font", "codeFont"]) {
    assert.equal(ui.properties[key].type, "string");
    assert.ok(core.problem(DEFAULTS, `ui.${key}`, ["AA", "BB"]));
    assert.equal(core.problem(DEFAULTS, `ui.${key}`, "AA"), null);
    assert.equal(core.merge(DEFAULTS, { ui: { [key]: ["AA", "BB"] } }).ui[key], "");
  }
  assert.equal(web.properties.port.type, "integer");
  assert.ok(core.problem(DEFAULTS, "web.port", 1234.5));
});
