// A long document draws only what is near the view (mod/near.js): what is on screen is always there, the page never moves by
// itself, and what the person is busy with stays.
//   node --test herdr-peruse/test/near.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { walk } from "../../scripts/harness/host.mjs";
import { openReader } from "./reader.scenario.js";

const VIEW = 800, N = 2000;
const paras = (n, more = "") => Array.from({ length: n }, (_, i) => `Paragraph ${i}.${more}`).join("\n\n") + "\n";
/** How tall rows really are: never as guessed, and each its own. */
const TALL = (/** @type {string} */ id) => (id === "row-head" ? 90 : id === "row-editor" ? 210 : 31 + (Number(id.split("-").at(-1)) * 37) % 90);

/** Scroll areas that keep a place, as Herdr's do. */
const scrolls = () => {
  const { values } = [.../** @type {any} */ (globalThis).__herdrHosts.values()].at(-1);
  values["gpui-base/ScrollHandle"].new = () => {
    const h = { y: 0, ask: null, offset: () => ({ x: 0, y: h.y }), viewport_size: () => ({ width: 880, height: VIEW }), scroll_to_item: (i) => { h.ask = i; }, release: () => true };
    return h;
  };
};
/** Lays each draw of the document out as Herdr would: rows as tall as `tall` says, then the scroll that draw asked for.
 *  `seen()`: the rows on screen, by id, with their tops from the top of the view, as of the last frame. */
function screen(copy, h, area, tall = TALL) {
  const draw = copy.draw, told = new Map();
  let boxes = [];
  const place = () => {
    let y = 0;
    boxes = copy.get(area).kids.map((k, i, all) => {
      const s = k.styles, top = y + (s.mt?.[0] ?? 0), height = /row-/.test(k.id) ? tall(k.id) : s.h[0];
      y = top + height + (s.mb?.[0] ?? 0);
      return { id: k.id ?? (i === all.length - 1 ? "end" : "gap"), node: k, top, bottom: top + height };
    });
    const b = boxes[h.ask];
    if (b) { if (b.top < h.y) h.y = b.top; else if (b.bottom > h.y + VIEW) h.y = b.bottom - VIEW; }
    h.ask = null;
    h.y = Math.max(0, Math.min(h.y, Math.max(...boxes.map((b) => b.bottom)) - VIEW));
  };
  /** One frame: a draw, its layout, and the sizes that are new to Herdr. */
  copy.draw = () => { h.ask = null; const tree = draw(); place(); sizes(); return tree; };
  const sizes = () => {
    for (const { id, node } of boxes) if (/row-/.test(id) && told.get(id) !== tall(id)) {
      told.set(id, tall(id));
      for (const x of node.handlers) if (x.event === "on_size_change") copy.within(x.fn, { width: 700, height: tall(id) }, copy.cx);
    }
    for (const id of told.keys()) if (!boxes.some((b) => b.id === id)) told.delete(id); // drawn again, it is told again
  };
  const seen = () => Object.fromEntries(boxes.filter((b) => b.bottom > h.y && b.top < h.y + VIEW && b.id !== "pr-hold").map((b) => [b.id, b.top - h.y]));
  const drawn = () => boxes.filter((b) => /row-/.test(b.id)).map((b) => b.id);
  return { seen, drawn, frame: () => copy.draw() };
}
/** A review of `content`, laid out. */
const long = (name, content, body, o = {}) => test(name, async () => {
  const r = await openReader({ req: { content }, ...o, before: (h) => { scrolls(); o.before?.(h); } });
  try {
    const v = r.copy.view.reader, s = screen(r.copy, v.docScroll, "pr-doc");
    s.frame();
    /** Scrolls by `d`, as the wheel does: no draw comes of that alone. */
    const wheel = async (d) => { v.docScroll.y += d; await r.host.advance(60); };
    await body({ ...r, v, s, wheel, frame: s.frame, show: async (i) => { r.copy.within(() => { v.reveal(i); r.copy.cx.notify(); }); await r.host.settle(); } });
  } finally { r.host.close(); }
});
const rowsOf = (seen) => Object.keys(seen).filter((k) => /^row-\d/.test(k));

long("what is drawn doesn't grow with the document", paras(N), async ({ s, copy, show }) => {
  assert.ok(s.drawn().length < 90, `${s.drawn().length} rows`);
  assert.ok(walk(copy.tree).length < 2500);
  await show(1000);
  assert.ok(s.drawn().length < 120 && "row-1000" in s.seen());
  assert.equal(s.seen().gap, undefined);
});

for (const [n, whole] of [[60, true], [61, false]]) long(`${n} blocks are ${whole ? "" : "not "}drawn whole`, paras(n), async ({ s }) => {
  assert.equal(s.drawn().length === n + 1, whole);
});
long("nor are more than 400 lines of code", `${"```js\n" + "a\n".repeat(300) + "```"}\n\n${"```js\n" + "b\n".repeat(300) + "```"}\n\n${paras(30)}`, async ({ v }) => { assert.equal(v.near.whole, false); });

long("scrolling up through rows never drawn, each step moves the page by just that much", paras(N), async ({ s, v, copy, show, wheel }) => {
  await show(1000);
  for (const by of [-90, -300, -510, -40, -700, 350, -220, -640, -640, -640]) {
    const was = s.seen();
    await wheel(by);
    const now = s.seen(), both = rowsOf(now).filter((k) => k in was);
    assert.equal(now.gap, undefined, "nothing empty on screen");
    assert.ok(both.length, `at ${by}`);
    for (const k of both) assert.ok(Math.abs(now[k] - (was[k] - by)) <= 1, `${k} went from ${was[k]} to ${now[k]} at ${by}`);
  }
  assert.ok(v.docScroll.y > 0);
  // And drawn ahead on both sides, so that the next step finds it there.
  const at = s.drawn().slice(1).map((id) => Number(id.slice(4))), on = rowsOf(s.seen()).map((id) => Number(id.slice(4)));
  const px = (from, to) => { let n = 0; for (let i = from; i < to; i++) n += TALL(`row-${i}`); return n; };
  assert.ok(px(at[0], on[0]) > VIEW / 4 && px(on.at(-1) + 1, at.at(-1) + 1) > VIEW / 4);
});

long("down to the end and up to the top, a view at a time", paras(300), async ({ s, v, wheel }) => {
  for (let i = 0; i < 60 && !("row-299" in s.seen()); i++) { await wheel(700); assert.equal(s.seen().gap, undefined); }
  assert.ok("row-299" in s.seen());
  for (let i = 0; i < 60 && v.docScroll.y > 0; i++) { await wheel(-700); assert.equal(s.seen().gap, undefined); }
  assert.equal(s.seen()["row-head"], 0);
});

const noted = (block) => ({ files: { "draft.json": [{ id: "n1", block, type: "comment", quote: `Paragraph ${block}.`, text: "Why?", created: 1 }] } });
long("a note far away is jumped to, and its open editor stays while the page is scrolled", paras(N), async ({ s, v, copy, host, wheel, frame }) => {
  await copy.click("side-n1");
  await host.advance(60);
  frame();
  assert.ok("row-1500" in s.seen() && "row-editor" in s.seen());
  const state = v.editing.state;
  for (let i = 0; i < 6; i++) await wheel(-700);
  assert.ok(!("row-1500" in s.seen()) && rowsOf(s.seen()).length > 3);
  assert.ok(s.drawn().includes("row-editor") && s.drawn().includes("row-1500"));
  assert.equal(walk(copy.tree).find((n) => n.node.tag === "Textarea.new").node.styles.new[0], state);
  assert.ok(s.drawn().length < 150);
}, noted(1500));

long("the block pressed last stays, with the text selected in it", paras(N), async ({ s, copy, wheel }) => {
  const text = walk(copy.tree).find((n) => n.node.id === "blk-3").node;
  const press = walk(text).flatMap((n) => n.node.handlers).filter((h) => h.event === "on_mouse_down" && /onPress/.test(String(h.fn)))[0];
  copy.within(press.fn, {}, copy.cx);
  for (let i = 0; i < 8; i++) await wheel(700);
  assert.ok(s.drawn().includes("row-3") && !s.drawn().includes("row-4"));
});

long("going wide holds the place, in rows that all change height", paras(N), async ({ s, v, copy, host, show, wheel }) => {
  await show(1000);
  await wheel(-333);
  const [top] = rowsOf(s.seen()), was = s.seen()[top] / TALL(top);
  await copy.click("pr-wide");
  await host.advance(20); s.frame();
  await host.advance(1500); s.frame();
  assert.ok(v.wide && !v.held);
  assert.ok(Math.abs(s.seen()[top] / TALL(top) - was) < 0.05);
});

test("a changed file: what is on screen stays, and the text above keeps its height", async () => {
  const r = await openReader({ req: null, props: (h) => ({ kind: "file", file: h.at("docs/x.md") }), before: (h) => { scrolls(); h.write("docs/x.md", paras(500)); } });
  try {
    const v = r.copy.view.reader, s = screen(r.copy, v.docScroll, "pr-doc");
    s.frame();
    for (let i = 0; i < 12; i++) { v.docScroll.y += 600; await r.host.advance(60); }
    const was = s.seen(), y = v.docScroll.y, last = Number(rowsOf(was).at(-1).slice(4));
    r.host.write("docs/x.md", paras(500).replace(`Paragraph ${last + 40}.`, "Changed.") + "\nMore.\n");
    await r.host.advance(200); s.frame();
    assert.equal(v.blocks.length, 501);
    assert.deepEqual([s.seen(), v.docScroll.y], [was, y]);
  } finally { r.host.close(); }
});

const CODE = Array.from({ length: 170 }, (_, i) => "```js\n" + `const a${i} = 1;\n`.repeat(20) + "```").join("\n\n") + "\n";
long("code away from the view gives its editors back, and has them again before it is on screen", CODE, async ({ s, v, copy, host, wheel }) => {
  const live = () => [...v.code.held.values()].filter(Boolean).length, plain = () => rowsOf(s.seen()).filter((id) => !walk(copy.get(id)).some((n) => n.node.tag === "Editor.new"));
  await host.advance(100); s.frame();
  assert.ok(live() > 3 && live() < 60, `${live()}`);
  for (let i = 0; i < 20; i++) { await wheel(i < 10 ? 400 : -400); assert.deepEqual(plain(), [], `at ${v.docScroll.y}`); }
  assert.ok(live() < 90, `${live()}`);
});

for (const reduce_motion of [true, false]) long(`a jump draws the place it goes to in the same frame (reduced motion ${reduce_motion})`, paras(N), async ({ s, v, copy }) => {
  copy.within(() => v.reveal(1700));
  copy.draw();
  assert.ok("row-1700" in s.seen() && s.seen().gap === undefined);
}, { options: { reduce_motion } });
