// The settings inside a real review, and what is typed there when its window goes (mod/reader.js, main.js).
//   node --test herdr-peruse/test/reader-settings.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { walk } from "../../scripts/harness/host.mjs";
import { openReader } from "./reader.scenario.js";

const WIDTH = "ui.contentWidth", FILE = "data/peruse/config.json";

/** The host's fields fire no events: keep their handlers, so a test can type. */
const events = () => {
  const { values } = [.../** @type {any} */ (globalThis).__herdrHosts.values()].at(-1);
  const make = values["gpui-base/InputState"].new;
  values["gpui-base/InputState"].new = (o) => {
    const s = make(o), on = {};
    return new Proxy(s, { get: (t, k) => (k === "on" ? (e, fn) => { on[e] = fn; } : k === "handlers" ? on : t[k]) });
  };
};
const typed = async (host, copy, win) => {
  win.inputs[WIDTH].set_value("900");
  copy.within(win.inputs[WIDTH].handlers.change, {}, copy.cx);
  await host.settle();
  assert.equal(host.read(FILE), null, "typing alone saves nothing");
};
const saved = (host) => JSON.parse(host.read(FILE) ?? "{}").ui?.contentWidth;

/** A review with its settings open. */
const review = (name, props, body) => test(name, async () => {
  const { host, copy } = await openReader({ props, before: events });
  try {
    await copy.click("pr-settings");
    await host.advance(500);
    copy.draw();
    await body(host, copy);
  } finally { host.close(); }
});
const FLOAT = { float: true, overlay: "o" };

review("the review's own ✕ saves what was typed in its settings, before the window goes", FLOAT, async (host, copy) => {
  await typed(host, copy, copy.view.reader.settings);
  await copy.click("pr-close");
  assert.deepEqual([saved(host), host.did.closed], [900, []]);
  await host.advance(500);
  assert.deepEqual(host.did.closed, ["o"]);
});

/** Holds up the first call of this kind on a path that ends so; returns what lets it go. */
const hold = (host, call, end) => {
  let go = () => {}, first = true;
  host.state.onFile = (k, path) => { if (first && k === call && path.endsWith(end)) { first = false; return new Promise((r) => { go = () => r(undefined); }); } };
  return () => go();
};
const type = async (host, copy, value) => {
  const win = copy.view.reader.settings;
  win.inputs[WIDTH].set_value(value);
  copy.within(win.inputs[WIDTH].handlers.change, {}, copy.cx);
  await host.settle();
};

for (const via of ["with the settings open", "back at the document"]) review(`A4: ✕ waits for a save that is slow from its first read (${via})`, FLOAT, async (host, copy) => {
  await type(host, copy, "937");
  const go = hold(host, "readFile", "config.defaults.json");
  if (via !== "with the settings open") { await copy.click("st-back"); await host.advance(20); }
  await copy.click("pr-close");
  await host.advance(1000);
  assert.deepEqual(host.did.closed, []);
  go();
  await host.advance(1000);
  assert.deepEqual([saved(host), host.did.closed, copy.gone], [937, ["o"], true]);
});

review("A4: a slow save from an earlier visit to the settings can't undo a later one", {}, async (host, copy) => {
  await type(host, copy, "940");
  const go = hold(host, "writeFile", "config.json");
  await copy.click("st-back");
  await copy.click("pr-settings");
  await host.advance(500);
  assert.ok(!copy.view.reader.settings.loaded, "it waits to read what is being written");
  go();
  await host.advance(500);
  assert.equal(copy.view.reader.settings.inputs[WIDTH].value(), "940");
  await type(host, copy, "970");
  await copy.click("st-back");
  await host.advance(20);
  assert.equal(saved(host), 970);
});

test("A4: a wider window waits for the settings to be written", async () => {
  const { host, copy } = await openReader({ props: FLOAT, before: events });
  try {
    await copy.click("pr-settings");
    await host.advance(500);
    await type(host, copy, "940");
    const go = hold(host, "writeFile", "config.json");
    await copy.click("st-back");
    await copy.click("pr-wide");
    await host.advance(100);
    assert.equal(host.did.opened.length, 0);
    go();
    await host.advance(100);
    assert.deepEqual([saved(host), host.did.opened.length > 0], [940, true]);
  } finally { host.close(); }
});

/** Whether the view's close() is over only once the settings are written. */
async function waits(host, copy) {
  let write = () => {}, over = false;
  const held = new Promise((r) => { write = () => r(undefined); });
  host.state.onFile = (k, path) => (k === "writeFile" && path.endsWith("config.json") ? held : undefined);
  const done = copy.within(() => copy.view.close()).then(() => { over = true; });
  await host.advance(100);
  assert.equal(over, false, "close() waits for the write");
  write();
  await done;
  assert.equal(saved(host), 900);
}

review("a review closed from outside waits for its settings to be written", {}, async (host, copy) => {
  await typed(host, copy, copy.view.reader.settings);
  await waits(host, copy);
});

test("the settings window closed from outside waits for the write", async () => {
  const { host, copy } = await openReader({ req: null, props: { settings: true, ...FLOAT }, before: events });
  try {
    await typed(host, copy, copy.view.settingsWindow);
    await waits(host, copy);
  } finally { host.close(); }
});

for (const [name, leave] of /** @type {[string, (copy: any) => Promise<any>][]} */ ([["Back to review", (copy) => copy.click("st-back")], ["Esc", (copy) => copy.key("escape")]]))
  review(`${name} leaves the settings for the document, and saves what was typed`, {}, async (host, copy) => {
    await typed(host, copy, copy.view.reader.settings);
    await leave(copy);
    copy.draw();
    assert.ok(!copy.view.reader.settings && copy.get("pr-doc"), "the document is back");
    assert.equal(saved(host), 900);
  });

review("settings in a review: its finishing buttons are gone, so none reads as saving them; ✕ stays", FLOAT, async (host, copy) => {
  assert.ok(!copy.get("pr-approve") && !copy.get("pr-deny"), "no Approve or Request changes");
  assert.ok(copy.get("pr-close"));
  await copy.click("st-back");
  assert.ok(copy.get("pr-approve") && copy.get("pr-deny"), "back with the document");
});

test("with no agent to show, the header draws the kind's icon", async () => {
  for (const [kind, icon] of [["plan", "plan"], ["doc", "doc"], ["ask", "ask"]]) {
    const { host, copy } = await openReader({ req: { kind }, agents: [] });
    try {
      const first = walk(copy.get("pr-head").kids[0]).map((n) => n.node).find((n) => n.tag === "svg");
      assert.equal(first?.styles.new[0], `mods/peruse/icons/${icon}.svg`, kind);
    } finally { host.close(); }
  }
});
