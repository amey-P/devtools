// The reusable components (mod/kit.js), drawn and clicked in the test host. It shows what is built and which handlers
// run, not how it looks: layout and focus edges need the lab.
//   node --test herdr-peruse/test/kit.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { load, walk } from "../../scripts/harness/host.mjs";

// The host mounts a mod's main.js, so: a copy of the mod whose view draws what the test hands it.
const MOD = mkdtempSync(join(tmpdir(), "peruse-kit-"));
cpSync(fileURLToPath(new URL("../mod", import.meta.url)), MOD, { recursive: true });
writeFileSync(join(MOD, "main.js"), `import { View } from "gpui-kit";
import { InputState } from "gpui-base";
import { theme } from "herdr";
import * as kit from "./kit.js";
export default class Board extends View {
  init(props, cx) { this.draw = props.draw; this.appear = new kit.Appear(cx); this.query = InputState.new({}); this.area = InputState.new({}); }
  render() { return this.draw(kit, theme(), this); }
}
`);
after(() => rmSync(MOD, { recursive: true, force: true }));

/** Runs `body` against a window that draws `draw(kit, theme, view)`. */
async function board(draw, body, options) {
  const host = await load(MOD, { name: "peruse", options });
  try {
    const copy = await host.open({ draw });
    await host.advance(500);
    await body(copy, host);
  } finally { host.close(); }
}
const under = (copy, id) => walk(copy.get(id)).map((n) => n.node);
const has = (copy, id, tag) => under(copy, id).some((n) => n.tag === tag);

test("field: a left press on it doesn't reach what is around it", async () => {
  let presses = 0;
  const draw = (kit, t, view) => kit.card("outer", t).on_mouse_down("left", () => { presses++; })
    .child(kit.field("one", t, { state: view.area, width: 96, unit: "px" }))
    .child(kit.field("many", t, { state: view.area, multiline: true }))
    .child(kit.section("plain", t, { title: "Not a field" }));
  await board(draw, async (copy) => {
    assert.ok(has(copy, "one", "Input.new"));
    assert.ok(has(copy, "many", "Textarea.new"));
    await copy.click("one", { inert: true });
    await copy.click("many", { inert: true });
    assert.equal(presses, 0);
    await copy.click("plain");
    assert.equal(presses, 1, "a press beside the fields does reach it");
  });
});

/** Every control, each recording what it was asked to do in `got`. */
const controls = (got, { disabled = false, open = true } = {}) => (kit, t, view) => {
  const card = kit.card("all", t, { rail: "#ff0000" });
  const say = (name) => (value) => got.push([name, value]);
  return card
    .child(kit.optionList("list", t, { disabled, value: "a", onPick: say("list"),
      items: [{ key: "a", label: "First" }, { key: "b", label: "Second", description: "The other one" }] }))
    .child(kit.toggle("tog", t, { disabled, on: false, onToggle: say("toggle") }))
    .child(kit.stepper("step", t, { disabled, value: 0, min: 9, max: 24, unit: "px", onChange: say("step") }))
    .child(kit.select("sel", t, { disabled, value: "", open, appear: view.appear, search: view.query,
      onToggle: say("open"), onPick: say("select"), items: [{ key: "", label: "Theme default" }, { key: "mono", label: "Mono", font: "Mono" }] }))
    .child(kit.menuRow("menu", t, { disabled, ic: "check", label: "Approve", description: "With notes", kbd: "⌘↵", onClick: () => got.push(["menu"]) }));
};

test("picking calls back once", async () => {
  const got = [];
  await board(controls(got), async (copy) => {
    await copy.click("list-b");
    await copy.click("tog");
    await copy.click("step-up");
    await copy.click("step-dn");
    await copy.click("sel");
    await copy.click("sel-opt-mono");
    await copy.click("menu");
    assert.deepEqual(got, [["list", "b"], ["toggle", true], ["step", 14], ["step", 12], ["open", false], ["select", "mono"], ["menu"]]);
    assert.ok(copy.text(copy.get("step")).includes("Default"));
    got.length = 0;
    await copy.click("list-a");
    assert.deepEqual(got, [], "picking what is picked already says nothing");
  });
});

test("a disabled control never calls back, and is faded", async () => {
  const got = [];
  await board(controls(got, { disabled: true }), async (copy) => {
    for (const id of ["list-b", "tog", "step-up", "step-dn", "sel", "menu"]) await copy.click(id, { inert: true });
    assert.equal(copy.get("sel-list"), undefined, "a disabled select shows no list");
    assert.deepEqual(got, []);
    for (const id of ["list", "step-up", "sel", "menu"]) assert.deepEqual(copy.get(id).styles.opacity, [0.4], id);
  });
});

test("segmented: with wrap, too narrow for the labels wraps them; otherwise the thumb stays", async () => {
  const items = [{ key: "auto", label: "Open here, pill elsewhere" }, { key: "pill", label: "Show a pill" }];
  const got = [];
  const draw = (kit, t) => kit.card("all", t)
    .child(kit.segmented("narrow", t, items, "auto", (k) => got.push(k), { width: 200, wrap: true }))
    .child(kit.segmented("wide", t, items, "auto", () => {}, { width: 600, wrap: true }))
    .child(kit.segmented("old", t, items, "auto", () => {}, { width: 200 }));
  await board(draw, async (copy) => {
    assert.ok(copy.get("narrow").styles.flex_wrap);
    assert.equal(copy.get("narrow").kids.length, 2, "no thumb");
    for (const id of ["wide", "old"]) {
      assert.equal(copy.get(id).styles.flex_wrap, undefined, id);
      assert.equal(copy.get(id).kids.length, 3, `${id} has its thumb`);
    }
    await copy.click("narrow-pill");
    assert.deepEqual(got, ["pill"]);
  });
});

test("on a card whose fill is the track's, the picked option and every hover still show", async () => {
  const items = [{ key: "a", label: "Open here, pill elsewhere" }, { key: "b", label: "Show a pill" }];
  const draw = (kit, t, view) => kit.card("all", t)
    .child(kit.segmented("seg", t, items, "a", () => {}, { width: 200, wrap: true }))
    .child(kit.optionList("list", t, { items, value: "a", onPick: () => {} }))
    .child(kit.toggle("tog", t, { on: true, onToggle: () => {} }))
    .child(kit.select("sel", t, { items, value: "a", open: false, onToggle: () => {}, onPick: () => {} }))
    .child(kit.menuRow("menu", t, { ic: "check", label: "Approve", onClick: () => {} }))
    .child(kit.collapsible("more", t, { title: "More", open: false, onToggle: () => {}, body: () => null }));
  await board(draw, async (copy) => {
    const s = (id) => copy.get(id).styles;
    assert.ok(s("seg").border_1, "the track has an edge");
    assert.ok(s("seg-a").border_1 && s("seg-b").border_1, "so the size doesn't change with the pick");
    assert.notDeepEqual(s("seg-a").border_color, s("seg-b").border_color);
    assert.ok(s("list").border_1);
    assert.equal(s("list-b").border_1, undefined, "no box per option");
    assert.ok(s("list-b").border_t_1 && !s("list-a").border_t_1, "a hairline between");
    assert.ok(s("list-a").bg && !s("list-b").bg);
    const card = s("all").bg[0];
    for (const id of ["list-b", "sel", "menu", "more-head"]) assert.notEqual(s(id).hover[0].bg[0], card, id);
    assert.ok(s("tog").hover[0].opacity, "a toggle that is on");
  });
});

test("card: rows get a line between them only, and no padding of the card's own on top of theirs", async () => {
  const draw = (kit, t) => {
    const row = (id) => kit.settingRow(id, t, { label: id, control: kit.toggle(`${id}-t`, t, { on: false, onToggle: () => {} }) });
    return kit.card("all", t, { rows: [row("one"), row("two"), row("three")] });
  };
  await board(draw, async (copy) => {
    const all = copy.get("all");
    assert.deepEqual(all.kids.map((k) => !!k.styles.border_t_1), [false, true, true]);
    assert.ok(!copy.get("three").styles.border_b_1, "nothing under the last");
    assert.ok(all.styles.py[0] + copy.get("one").styles.py[0] <= all.styles.px[0]);
  });
});

test("settingRow: stacks, and beside keeps a readable text column that the control wraps under", async () => {
  let reset = 0;
  const draw = (kit, t, view) => {
    const row = (id, stacked) => kit.settingRow(id, t, { label: "Width", hint: "In pixels", changed: true, onReset: () => reset++,
      error: "Must be a number", stacked, control: kit.field(`${id}-f`, t, { state: view.area, width: 96, invalid: true }) });
    return kit.card("all", t).child(row("beside", false)).child(row("below", true));
  };
  await board(draw, async (copy) => {
    const below = copy.get("below"), beside = copy.get("beside");
    assert.equal(below.tag, "v_flex");
    assert.equal(beside.tag, "h_flex");
    assert.ok(beside.styles.flex_wrap);
    assert.ok(beside.kids[0].styles.min_w[0] >= 200, "the text column has a floor");
    for (const row of [below, beside]) {
      assert.ok(copy.text(row.kids[0]).includes("Must be a number"));
      assert.ok(row.kids[1].styles.max_w_full, "the control stays inside the row");
    }
    await copy.click("below-reset");
    assert.equal(reset, 1);
  });
});

test("select: filters as typed, caps the rows it draws, and says when nothing matches", async () => {
  const items = Array.from({ length: 250 }, (_, i) => ({ key: `f${i}`, label: `Font ${i}` }));
  let presses = 0;
  const draw = (kit, t, view) => kit.card("all", t).on_mouse_down("left", () => { presses++; })
    .child(kit.select("sel", t, { items, value: "f1", open: true, search: view.query, onToggle: () => {}, onPick: () => {} }));
  await board(draw, async (copy) => {
    const rows = () => under(copy, "sel-list").filter((n) => n.id?.startsWith("sel-opt-"));
    await copy.click("sel-search", { inert: true });
    assert.equal(presses, 0, "the search field keeps its press");
    assert.equal(rows().length, 200);
    assert.ok(copy.text(copy.get("sel-list")).includes("50 more"));
    copy.view.query.set_value("font 24");
    copy.draw();
    assert.deepEqual(rows().map((n) => n.id), ["f24", "f240", "f241", "f242", "f243", "f244", "f245", "f246", "f247", "f248", "f249"].map((k) => `sel-opt-${k}`));
    copy.view.query.set_value("zzz");
    copy.draw();
    assert.equal(rows().length, 0);
    assert.ok(copy.text(copy.get("sel-list")).includes("Nothing matches"));
    // The wheel stays in the list: the page doesn't scroll along.
    let stopped = false;
    copy.get("sel-frame").handlers.find((h) => h.event === "on_scroll_wheel").fn({}, { stop_propagation: () => { stopped = true; } });
    assert.ok(stopped);
  });
});

test("collapsible: the body is built only while open, and the header asks to flip", async () => {
  const got = [];
  let open = false, built = 0;
  const draw = (kit, t, view) => kit.card("all", t).child(kit.collapsible("more", t, { title: "Agent text", open, appear: view.appear,
    onToggle: (next) => got.push(next), body: () => { built++; return kit.section("inside", t, { title: "Inside" }); } }));
  await board(draw, async (copy, host) => {
    assert.equal(built, 0);
    assert.ok(copy.text().includes("▸"));
    await copy.click("more-head");
    open = true;
    copy.draw();
    assert.deepEqual(copy.get("more-body").styles.opacity, [0], "drawn hidden first");
    await host.advance(100);
    assert.deepEqual(copy.get("more-body").styles.opacity, [1]);
    assert.ok(copy.text().includes("▾"));
    open = false;
    copy.draw();
    assert.equal(copy.get("more-body"), undefined);
    open = true;
    copy.draw();
    assert.deepEqual(copy.get("more-body").styles.opacity, [0], "comes in again");
    assert.deepEqual(got, [true]);
  });
});

test("Reduce motion: nothing moves, only fades", async () => {
  const film = async (options) => {
    let on = false, seen = [];
    const draw = (kit, t, view) => kit.card("all", t)
      .child(kit.segmented("seg", t, [{ key: "a", label: "A" }, { key: "b", label: "B" }], on ? "b" : "a", () => {}, { width: 200 }))
      .child(kit.toggle("tog", t, { on, onToggle: () => {} }))
      .child(kit.select("sel", t, { items: [{ key: "a", label: "A" }], value: "a", open: on, appear: view.appear, onToggle: () => {}, onPick: () => {} }))
      .child(kit.collapsible("more", t, { title: "More", open: on, appear: view.appear, onToggle: () => {}, body: () => kit.section("in", t, { title: "In" }) }));
    await board(draw, async (copy, host) => {
      on = true;
      copy.draw();
      const tops = [copy.get("more-body").styles.top[0]];
      seen = [...host.moving()];
      await host.advance(500);
      seen = { moving: seen.concat(host.moving()), tops };
    }, options);
    return seen;
  };
  const full = await film();
  assert.ok(full.moving.some((m) => m.prop === "left") && full.moving.some((m) => m.prop === "height"), "it does move otherwise");
  assert.ok(full.tops[0] < 0, "the body lifts in");
  const still = await film({ reduce_motion: true });
  assert.ok(still.moving.length > 0);
  for (const m of still.moving) assert.ok(m.kind === "transition" && m.prop === "opacity" && m.policy.duration <= 90, JSON.stringify(m));
  assert.equal(still.tops[0], 0);
});
