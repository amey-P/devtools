// Wide mode: a pane's text widens in place, a floating window is replaced by a larger one, and nothing is lost.
//   node --test herdr-peruse/test/wide.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load, walk } from "../../scripts/harness/host.mjs";
import { AGENT, MOD, PLAN, QS, notes, openReader } from "./reader.scenario.js";
import * as scenarios from "./wide.scenario.js";

const KEY = "peruse-term1", FLOAT = { float: true, overlay: "o" }, WIDE = { width: 0.94, height: 0.9 };
/** 94% x 90% of the host's 1400x900 window, centred; and the normal 60% x 80%. */
const WIDE_AT = { x: 42, y: 45 }, NORMAL_AT = { x: 280, y: 90 };
const VIEW = 700;

/** Stands in for Herdr's scroll areas: a handle per area (a review's document is its first), which can be laid out. */
const scrolls = () => {
  const { values } = [.../** @type {any} */ (globalThis).__herdrHosts.values()].at(-1);
  // In place: the mod has imported the object already.
  values["gpui-base/ScrollHandle"].new = () => {
    const h = { y: 0, ask: /** @type {number | null} */ (null), shown: false, offset: () => ({ x: 0, y: h.y }), viewport_size: () => (h.shown ? { width: 880, height: VIEW } : { width: 0, height: 0 }),
      scroll_to_item: (/** @type {number} */ i) => { h.ask = i; }, release: () => true };
    return h;
  };
};
/** Lays the document out as Herdr would: each row as tall as `tall` says, then the scroll that was asked for. Returns
 *  where each row's top is, from the top of the view. */
async function layout(copy, /** @type {(id: string) => number} */ tall) {
  const h = copy.view.reader.docScroll;
  h.shown = true;
  // Each draw is laid out once: what an earlier one asked for is over.
  if (!h.draw) { h.draw = copy.draw; copy.draw = () => { h.ask = null; return h.draw(); }; }
  /** @type {Record<string, number>} */
  let tops = {};
  const place = () => {
    let y = 0;
    const boxes = copy.get("pr-doc").kids.map((k) => {
      const s = k.styles, top = y + (s.mt?.[0] ?? 0), height = k.id?.startsWith("row-") ? tall(k.id) : s.h[0];
      y = top + height + (s.mb?.[0] ?? 0);
      return { id: k.id, top, bottom: top + height };
    });
    if (h.ask !== null) {
      const b = boxes[h.ask];
      if (b.top < h.y) h.y = b.top; else if (b.bottom > h.y + VIEW) h.y = b.bottom - VIEW;
      h.ask = null;
    }
    h.y = Math.max(0, Math.min(h.y, Math.max(...boxes.map((b) => b.bottom)) - VIEW));
    tops = Object.fromEntries(boxes.map((b) => [b.id, b.top - h.y]));
  };
  place();
  for (const { node } of walk(copy.tree)) if (node.id?.startsWith("row-") && copy.view.reader.near.heights[node.id.slice(4)] !== tall(node.id)) await copy.send(node.id, "on_size_change", { width: 700, height: tall(node.id) });
  place();
  return tops;
}
const NARROWER = () => 200, WIDER = () => 120;

/** A test with a review open. */
const review = (name, o, body) => test(name, async () => {
  const r = await openReader({ ...o, before: (h) => { scrolls(); o.before?.(h); } });
  try { await body(r, r.copy, r.host); } finally { r.host.close(); }
});
const draft = (host) => ({ "draft.json": notes(host) });
const widthOf = (copy) => { const s = copy.get("row-1").styles; return s.w?.[0] ?? s.max_w?.[0] ?? "full"; };

review("in a pane the width eases, and the block at the top stays there", {}, async (r, copy, host) => {
  await layout(copy, NARROWER);
  copy.view.reader.docScroll.y = 1050; // a quarter into block 4: the head, then blocks of 200
  assert.equal(widthOf(copy), 720);
  await copy.click("pr-wide");
  assert.deepEqual([widthOf(copy), copy.view.reader.wide], [720, true], "from where it is");
  await host.advance(17);
  assert.equal(widthOf(copy), 840, "to the room there is, less the margins");
  const move = host.moves.find((m) => m.id === "row-1" && m.prop === "width");
  assert.deepEqual([move.from, move.to, move.policy.duration], [720, 840, 180]);
  for (const tall of [180, 160, 120]) {
    const tops = await layout(copy, () => tall);
    assert.equal(tops["row-4"], -tall / 4, `at ${tall}px a row`);
    await host.advance(50);
  }
  await host.advance(500);
  const tops = await layout(copy, WIDER);
  assert.deepEqual([tops["row-4"], widthOf(copy), copy.get("pr-hold"), host.did.opened.length], [-30, "full", undefined, 0]);
  // And back.
  await copy.click("pr-wide");
  await host.advance(17);
  assert.equal(widthOf(copy), 720);
  assert.equal((await layout(copy, NARROWER))["row-4"], -50);
  await host.advance(500);
  assert.deepEqual([copy.view.reader.wide, widthOf(copy), copy.view.reader.docScroll.y], [false, 720, 1050]);
});

const CODED = `# Code\n\n${["one", "two", "three"].map((n) => `Text ${n}.\n\n\`\`\`js\n${Array.from({ length: 40 }, (_, i) => `const ${n}${i} = ${i};`).join("\n")}\n\`\`\``).join("\n\n")}\n\nEnd.\n`;
/** Row heights where text reflows (`text` px a row) and so does wrapped code; unwrapped, a block is as tall as the mod draws it. */
const codeRows = (/** @type {any} */ copy, /** @type {number} */ text) => (/** @type {string} */ id) => {
  const box = copy.get(`b-0-${id.slice(4)}-text`);
  return box ? 24 + (box.styles.h?.[0] ?? 8 * text) + 8 : text;
};
for (const codeWrap of [true, false]) for (const [row, name] of /** @type {[number, string][]} */ ([[4, "in the middle of a code block"], [5, "on the text after one"]]))
  review(`code blocks ${codeWrap ? "reflow with" : "keep their height as"} the text${codeWrap ? "" : " reflows"}: the place holds ${name}`,
    { req: { content: CODED }, before: (h) => h.write("data/peruse/config.json", { ui: { codeWrap } }) }, async (r, copy, host) => {
    const v = copy.view.reader, editors = () => walk(copy.tree).filter((n) => n.node.tag === "Editor.new").map((n) => n.node.styles.new[0]);
    assert.deepEqual(v.blocks.map((b) => b.kind), ["heading", "para", "code", "para", "code", "para", "code", "para"]);
    await layout(copy, codeRows(copy, 200));
    const code = codeRows(copy, 200)("row-4"), was = editors();
    assert.ok(was.length === 3 && code > 800);
    // The head and the blocks above, then a quarter into the row.
    v.docScroll.y = 0;
    const start = (await layout(copy, codeRows(copy, 200)))[`row-${row}`], tall = codeRows(copy, 200)(`row-${row}`);
    v.docScroll.y = start + tall / 4;
    await copy.click("pr-wide");
    await host.advance(17);
    for (const text of [160, 120]) {
      const tops = await layout(copy, codeRows(copy, text));
      assert.ok(Math.abs(tops[`row-${row}`] + codeRows(copy, text)(`row-${row}`) / 4) <= 1, `${tops[`row-${row}`]} at ${text}px a text row`);
      await host.advance(50);
    }
    assert.equal(codeRows(copy, 120)("row-4") === code, !codeWrap);
    const held = v.docScroll.y;
    await host.advance(500);
    await layout(copy, codeRows(copy, 120));
    assert.deepEqual([v.docScroll.y, copy.get("pr-hold")], [held, undefined]);
    assert.ok(editors().every((e, i) => e === was[i]), "the same editors, so nothing flashes");
  });

review("near the end it never scrolls further than the document goes", {}, async (r, copy, host) => {
  await layout(copy, NARROWER);
  const h = copy.view.reader.docScroll;
  h.y = Infinity;
  await layout(copy, NARROWER);
  await copy.click("pr-wide");
  await layout(copy, WIDER);
  await host.advance(17);
  await layout(copy, WIDER);
  const held = h.y;
  await host.advance(600);
  await layout(copy, WIDER);
  assert.equal(h.y, held, "nothing jumps when the place is let go");
});

review("the person's own scrolling, or a note opened, ends the hold", {}, async (r, copy, host) => {
  await layout(copy, NARROWER);
  copy.view.reader.docScroll.y = 1050;
  await copy.click("pr-wide");
  await copy.send("pr-doc", "on_scroll_wheel", {});
  await host.advance(17);
  assert.equal(copy.get("pr-hold"), undefined);
  await host.advance(500);
  await copy.click("pr-wide");
  assert.ok(copy.get("pr-hold"));
  copy.within(() => copy.view.reader.startEdit(2, "comment", copy.cx));
  await host.settle();
  assert.equal(copy.get("pr-hold"), undefined);
});

for (const [name, o] of /** @type {[string, any][]} */ ([["the layout's switch", { options: { reduce_motion: true } }], ["Peruse's old setting", { before: (h) => h.write("data/peruse/config.json", { ui: { motion: "reduced" } }) }]]))
  review(`reduced motion (${name}): it jumps, and the place still holds`, o, async (r, copy, host) => {
    await layout(copy, NARROWER);
    copy.view.reader.docScroll.y = 1000;
    await copy.click("pr-wide");
    assert.equal(widthOf(copy), "full");
    assert.equal((await layout(copy, WIDER))["row-4"], 0);
    await host.advance(500);
    assert.deepEqual([host.moves.filter((m) => m.prop === "width" && m.id?.startsWith("row-")), copy.get("pr-hold")], [[], undefined]);
  });

let told = [];
review("the command does what the button does", { herdr: { nextCommand: () => new Promise((r) => { told.push(r); }) } }, async (r, copy, host) => {
  told.pop()("wide");
  await host.advance(20);
  assert.equal(copy.view.reader.wide, true);
  told = [];
});

review("it waits while a note is written, and while notes are being sent", { props: FLOAT, files: draft }, async (r, copy, host) => {
  await copy.click("pr-general");
  assert.match(copy.get("pr-wide").styles.tooltip[0], /Save or cancel the note/);
  await copy.click("pr-wide", { inert: true });
  copy.within(() => copy.view.reader.toggleWide(copy.cx)); // the command
  await host.advance(50);
  assert.deepEqual([host.did.opened, copy.view.reader.wide, !!copy.view.reader.editing], [[], false, true]);
  await copy.click("pr-e-cancel");
  copy.view.reader.sending = true;
  copy.draw();
  assert.match(copy.get("pr-wide").styles.tooltip[0], /being sent|are sent/);
  copy.view.reader.sending = false;
  copy.draw();
  await copy.click("pr-wide");
  assert.ok(host.did.opened.length);
});

review("in a pane it waits too", {}, async (r, copy) => {
  await copy.click("pr-general");
  copy.within(() => copy.view.reader.toggleWide(copy.cx));
  assert.deepEqual([copy.view.reader.wide, !!copy.view.reader.editing], [false, true]);
});

/** The last window opened is up; its document is laid out, and it has settled. */
async function arrived(host, tall) {
  const copy = host.copy;
  await copy.send("review", "on_size_change", { width: 1200, height: 800 });
  await host.advance(20);
  const hidden = walk(copy.tree).find((n) => n.node.id === "pr-doc").around.at(-1).styles.opacity[0];
  let tops = await layout(copy, tall);
  tops = await layout(copy, tall);
  await host.advance(1000);
  return { copy, hidden, tops, v: copy.view.reader, shown: walk(copy.tree).find((n) => n.node.id === "pr-doc").around.at(-1).styles.opacity[0] };
}

review("a floating window is replaced by a larger one, and back, with everything in it", { props: FLOAT, name: KEY, mounts: () => true, files: draft }, async (r, copy, host) => {
  await r.link("b-0-1", "notes.md");
  const v = copy.view.reader;
  assert.equal(v.hopFile, host.at("docs/notes.md"));
  v.side = "0"; v.sideTab = "preview"; v.selected = "n1"; v.seq = 20;
  const was = JSON.stringify(v.anns);
  await layout(copy, () => 900);
  v.docScroll.y = 900 + 450; // half way into the page's first block
  await copy.click("pr-wide");
  const spec = host.did.opened.at(-1);
  assert.deepEqual([spec.key, spec.width, spec.height, spec.at, spec.kind], [KEY, WIDE.width, WIDE.height, WIDE_AT, "window"]);
  assert.ok(copy.gone);
  assert.deepEqual(host.copies.filter((c) => !c.gone).length, 1);
  assert.deepEqual(r.read("meta.json"), { overlay: spec.id, pane: null });
  const a = await arrived(host, () => 600);
  assert.deepEqual([a.hidden, a.shown], [0, 1], "nothing is seen before it is in place");
  assert.equal(a.tops["row-0"], -300);
  const state = (/** @type {any} */ x) => [x.wide, x.hopFile, x.pageSerial, x.side, x.sideTab, x.selected, x.pickedTarget, x.seq, JSON.stringify(x.anns)];
  assert.deepEqual(state(a.v), [true, host.at("docs/notes.md"), 1, "0", "preview", "n1", "term1", 20, was]);
  assert.equal(widthOf(a.copy), "full");
  assert.equal(a.v.mainBlocks[0].src, "# Move search");
  await a.copy.click("pr-back");
  assert.deepEqual([a.v.hopFile, a.v.blocks[0].src], [null, "# Move search"], "Back still goes back");
  await layout(a.copy, WIDER);
  a.v.docScroll.y = 360;
  await a.copy.click("pr-wide");
  const back = host.did.opened.at(-1);
  assert.deepEqual([back.key, back.width, back.height, back.at], [KEY, 0.6, 0.8, NORMAL_AT]);
  const b = await arrived(host, NARROWER);
  assert.deepEqual([b.v.wide, b.tops["row-2"], JSON.stringify(b.v.anns)], [false, 0, was]);
  assert.equal(r.read("seen.json").deferred_at, undefined);
});

const closed = async (r, copy, host) => { await copy.within(() => copy.view.close()); await host.settle(); return r.read("seen.json").deferred_at; };
review("the window that is replaced isn't put off", { props: FLOAT }, async (r, copy, host) => {
  await copy.click("pr-wide");
  assert.equal(await closed(r, copy, host), undefined);
});
review("a review closed any other way is", { props: FLOAT }, async (r, copy, host) => {
  assert.ok(await closed(r, copy, host));
});

for (const [name, openOverlay, says] of /** @type {[string, () => string, RegExp][]} */ ([["is refused", () => { throw new Error("no room"); }, /no room/], ["opens nothing", () => "", /opened no window/]]))
  review(`when the larger window ${name}, this one goes on`, { props: FLOAT, files: (h) => ({ ...draft(h), "meta.json": { overlay: "o", pane: null } }), herdr: { openOverlay } }, async (r, copy, host) => {
    await copy.click("pr-wide");
    await host.advance(500);
    const v = copy.view.reader;
    assert.match(host.did.notes.at(-1).body, says);
    assert.deepEqual([copy.gone, host.did.closed, v.wide, v.anns.length, r.read("meta.json").overlay], [false, [], false, 9, "o"]);
    await copy.click("pr-general");
    v.editing.state.set_value("Still here");
    await copy.click("pr-e-save");
    await host.advance(20);
    assert.equal(r.read("draft.json").at(-1).text, "Still here");
    assert.ok(await closed(r, copy, host), "and closing it now does put it off");
  });

/** Writes a note whose save is held up, until the returned function is called. */
async function slowNote(copy, host) {
  let go = () => {};
  host.state.onFile = (k, path) => (k === "writeFile" && path.endsWith("draft.json") ? new Promise((r) => { go = () => r(undefined); }) : undefined);
  await copy.click("pr-general");
  copy.view.reader.editing.state.set_value("Slow");
  await copy.click("pr-e-save");
  return () => go();
}
review("the notes are on disk before the larger window opens", { props: FLOAT }, async (r, copy, host) => {
  const go = await slowNote(copy, host);
  await copy.click("pr-wide");
  assert.equal(host.did.opened.length, 0);
  host.state.onFile = null;
  go();
  await host.advance(20);
  assert.ok(host.did.opened.length);
});

review("a note begun while the notes are being saved keeps this window", { props: FLOAT }, async (r, copy, host) => {
  const go = await slowNote(copy, host);
  await copy.click("pr-wide");
  await copy.click("pr-general");
  host.state.onFile = null;
  go();
  await host.advance(200);
  const v = copy.view.reader;
  assert.deepEqual([host.did.opened, host.did.notes, v.moving, !!v.editing], [[], [], false, true]);
});

review("the new window records itself, should the old one go before it could", { props: FLOAT, name: KEY, mounts: () => true, files: { "meta.json": { overlay: "o", pane: null } } }, async (r, copy, host) => {
  let held = 0;
  host.state.onFile = (k, path) => (k === "writeFile" && path.endsWith("meta.json") && !held++ ? new Promise(() => {}) : undefined);
  await copy.click("pr-wide");
  await host.advance(50);
  assert.ok(held > 0);
  assert.deepEqual(r.read("meta.json"), { overlay: host.did.opened.at(-1).id, pane: null });
});

review("closed while its notes are being saved, it is put off, and no window opens", { props: FLOAT }, async (r, copy, host) => {
  const go = await slowNote(copy, host);
  await copy.click("pr-wide");
  const over = closed(r, copy, host); // it waits for the notes too
  await host.settle();
  assert.ok(r.read("seen.json").deferred_at);
  go();
  await over;
  await host.advance(50);
  assert.deepEqual(host.did.opened, []);
});

review("the next normal window after a wide one is centred; the one after that keeps its place", { props: FLOAT, name: KEY, mounts: () => true }, async (r, copy, host) => {
  await copy.click("pr-wide");
  host.write("data/peruse/config.json", { window: { arrive: "open" } });
  for (const [id, at] of [["rv-b", NORMAL_AT], ["rv-c", undefined]]) {
    host.write(`data/peruse/${id}/request.json`, { id, kind: "plan", mode: "decision", agent: "pi", terminal: "term1", title: "T", content: PLAN, created: 1 });
    host.write(`data/peruse/.float/${id}`, "");
    const before = host.did.opened.length;
    await host.open({ overlay: `launcher-${id}` });
    await host.advance(1000);
    const spec = host.did.opened.at(-1);
    assert.deepEqual([spec.props.id, spec.width, spec.at], [id, 0.6, NORMAL_AT]);
    assert.equal(host.did.opened.length - before, at ? 2 : 1, "only the first has to be put in place");
  }
});

/** Zoomed in, sizes from Herdr's events are that much larger than those a mod writes. */
review("zoomed in, the side space goes by the room there really is", { herdr: { settings: () => ({ zoom: 1.5, font_family: "Mono" }) } }, async (r, copy) => {
  const v = copy.view.reader;
  v.width = 1400;
  assert.equal(v.edge, 0);
  v.width = 2100;
  assert.equal(v.edge, 40);
});

review("where the text already fills the pane the button waits, until there is room", {}, async (r, copy) => {
  const width = (/** @type {number} */ w) => copy.send("pr-doc", "on_size_change", { width: w, height: 700 });
  await width(700);
  assert.match(copy.get("pr-wide").styles.tooltip[0], /already fills/);
  await copy.click("pr-wide", { inert: true });
  await width(1000); // the pane grew, or the sidebar closed
  await copy.click("pr-wide");
  assert.equal(copy.view.reader.wide, true);
  await width(700);
  await copy.click("pr-wide"); // from wide there is always a way back
  assert.equal(copy.view.reader.wide, false);
});

review("a file: same window, and what changed on disk meanwhile is there, at the same block", { req: null, props: (h) => ({ kind: "file", file: h.at("docs/plan.md"), ...FLOAT }), mounts: () => true }, async (r, copy, host) => {
  await layout(copy, NARROWER);
  copy.view.reader.docScroll.y = 800; // block 3
  const src = copy.view.reader.blocks[3].src;
  host.state.deaf = true;
  host.write("docs/plan.md", `Something new.\n\n${PLAN}`);
  await copy.click("pr-wide");
  host.state.deaf = false;
  assert.match(host.did.opened.at(-1).key, /^peruse-file-/);
  const a = await arrived(host, WIDER);
  assert.ok(copy.gone, "the window it was in, under another key here, goes too");
  assert.deepEqual([a.v.blocks[0].src, a.v.blocks[4].src, a.tops["row-4"]], ["Something new.", src, 0]);
  host.write("docs/plan.md", "Shorter.\n");
  await host.advance(50);
  assert.equal(a.v.blocks.length, 1, "it still reloads");
});

const REPLY = { kind: "reply", pane: "p1", tab: "t1", ...FLOAT };
let screen = "";
review("a reply read from the screen stays as it was read", { req: null, props: REPLY, mounts: () => true, herdr: { hc: async () => ({ stdout: screen }) }, before: () => { screen = "one\n\ntwo"; } }, async (r, copy, host) => {
  screen = "three";
  const text = copy.view.reader.text;
  await copy.click("pr-wide");
  const { v } = await arrived(host, WIDER);
  assert.deepEqual([host.did.opened.at(-1).key, v.text, v.replySource], ["peruse-reply-t1", text, "screen"]);
});

const wideCfg = { before: (h) => h.write("data/peruse/config.json", { ui: { wide: true } }) };
review("ui.wide: a review opens wide, and the button is for this one only", wideCfg, async (r, copy, host) => {
  assert.equal(widthOf(copy), "full");
  await copy.click("pr-wide");
  await host.advance(500);
  assert.equal(widthOf(copy), 720);
  assert.equal(JSON.parse(host.read("data/peruse/config.json")).ui.wide, true);
});
review("a decision form has no button and stays as it is", { ...wideCfg, req: { kind: "choice", questions: QS } }, async (r, copy) => {
  assert.equal(copy.get("pr-wide"), undefined);
  assert.equal(copy.get("row-head").styles.max_w[0], 720);
  copy.within(() => copy.view.reader.toggleWide(copy.cx));
  assert.equal(copy.view.reader.wide, false);
});

const sizes = (host) => host.did.opened.at(-1) && [host.did.opened.at(-1).key, host.did.opened.at(-1).width, host.did.opened.at(-1).at];
for (const [name, wide, req, want] of /** @type {[string, boolean, any, any[]][]} */ ([
  ["a review", true, {}, [KEY, 0.94, WIDE_AT]], ["a review", false, {}, [KEY, 0.6, undefined]],
  ["a decision", true, { kind: "choice", questions: QS }, [KEY, 0.6, undefined]],
  ["the last reply", true, null, ["peruse-reply-t1", 0.94, WIDE_AT]], ["the last reply", false, null, ["peruse-reply-t1", 0.6, undefined]],
])) test(`the launcher opens ${name} ${wide ? "with" : "without"} ui.wide`, async () => {
  const host = await load(MOD, { name: "peruse", herdr: { agents: () => [AGENT] } });
  try {
    host.write("data/peruse/config.json", { ui: { wide }, window: { arrive: "open" } });
    if (req) {
      host.write("data/peruse/rv-a/request.json", { id: "rv-a", kind: "plan", mode: "decision", agent: "pi", terminal: "term1", title: "T", created: 1, ...req });
      host.write("data/peruse/.float/rv-a", "");
    }
    await host.open({ overlay: "launcher" });
    await host.advance(1000);
    assert.deepEqual(sizes(host), want);
  } finally { host.close(); }
});

test("a file link in a terminal opens at the size ui.wide says", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "peruse-link-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(MOD, dir, { recursive: true });
  writeFileSync(join(dir, "main.js"), `import { View, div } from "gpui-kit";
import { handleLink } from "./link.js";
export default class extends View { init() { this.handleLink = handleLink; } render() { return div(); } }`);
  for (const [wide, width, at] of [[true, 0.94, WIDE_AT], [false, 0.6, undefined]]) {
    const host = await load(dir, { name: "peruse" });
    try {
      host.write("data/peruse/config.json", { ui: { wide } });
      host.write("docs/plan.md", PLAN);
      const copy = await host.open(), path = host.at("docs/plan.md");
      const said = await copy.within(() => copy.view.handleLink({ link: { kind: "file", raw: path, path }, source: { terminal: "term1", machine: null, cwd: null, pane: "p1", tab: "t1", space: "s1" } }));
      assert.equal(said, "handled");
      assert.match(host.did.opened.at(-1).key, /^peruse-file-/);
      assert.deepEqual(sizes(host).slice(1), [width, at]);
      assert.deepEqual(host.did.opened.at(-1).props, { kind: "file", file: path, pane: "p1", tab: "t1", float: true });
    } finally { host.close(); }
  }
});

for (const [name, scenario] of Object.entries(scenarios).filter(([, s]) => s.steps)) test(`the lab's "${name}" plays`, async () => {
  const host = await load(MOD, { name: "peruse", herdr: { agents: scenario.agents } });
  try {
    const slow = name === "change" ? 4 : 1, last = scenario.steps.at(-1)[0];
    assert.ok((slow > 1 ? (last + 700) * slow + 600 : last + 2000) < 12_000, "it takes under 12 s");
    scrolls();
    scenario.seed(host);
    const copy = await host.open(scenario.props), seen = {};
    await copy.send("review", "on_size_change", scenario.size);
    await host.play(scenario.steps, (step) => { seen[step] = copy.view.reader.wide; });
    assert.ok(copy.view.reader.blocks.length > 50);
    if (name === "stills") for (const [step, wide] of Object.entries(seen)) assert.equal(wide, step.includes("wide"), step);
    else assert.deepEqual([seen.widen, seen.narrow], [true, false]);
  } finally { host.close(); }
});
