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
    const h = { y: 0, view: VIEW, ask: null, offset: () => ({ x: 0, y: h.y }), viewport_size: () => ({ width: 880, height: h.view }), scroll_to_item: (i) => { h.ask = i; }, release: () => true };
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
    if (b) { if (b.top < h.y) h.y = b.top; else if (b.bottom > h.y + h.view) h.y = b.bottom - h.view; }
    h.ask = null;
    h.y = Math.max(0, Math.min(h.y, Math.max(...boxes.map((b) => b.bottom)) - h.view));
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
  const seen = () => Object.fromEntries(boxes.filter((b) => b.bottom > h.y && b.top < h.y + h.view && b.id !== "pr-hold").map((b) => [b.id, b.top - h.y]));
  const drawn = () => boxes.filter((b) => /row-/.test(b.id)).map((b) => b.id);
  return { seen, drawn, frame: () => copy.draw() };
}
/** A review of `content`, laid out. */
const long = (name, content, body, o = {}) => test(name, async () => {
  const r = await openReader({ req: { content }, ...o, before: (h) => { scrolls(); o.before?.(h); } });
  try {
    const v = r.copy.view.reader, s = screen(r.copy, v.docScroll, "pr-doc", o.tall?.(v));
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

/** Steps up from here to the top: every one moves the rows by just that much. */
const upSteady = async ({ s, v, wheel }, by = -300) => {
  let steps = 0;
  while (v.docScroll.y > -by) {
    const was = s.seen();
    await wheel(by);
    const now = s.seen(), both = rowsOf(now).filter((k) => k in was);
    assert.ok(both.length);
    for (const k of both) assert.ok(Math.abs(now[k] - was[k] + by) <= 1, `${k} went from ${was[k]} to ${now[k]}`);
    steps++;
  }
  assert.ok(steps > 3);
};

// Guessed much taller than they are, so that a jump draws few rows above.
long("a comment on a block in full view, after a jump, doesn't move the page", paras(N, " word".repeat(150)), async ({ s, v, copy, host, show, wheel }) => {
  let tried = 0;
  for (const i of [200, 700, 1200, 1700]) {
    await show(i);
    await wheel(-60);
    const was = s.seen(), row = rowsOf(was).find((k) => was[k] >= 0 && was[k] + TALL(k) + 210 <= VIEW);
    copy.within(() => v.startEdit(Number(row.slice(4)), "comment", copy.cx));
    await host.advance(100);
    assert.ok("row-editor" in s.seen());
    assert.equal(s.seen()[row], was[row], row);
    copy.within(() => v.cancelEdit(copy.cx));
    await host.advance(100);
    assert.equal(s.seen()[row], was[row], `${row}, cancelled`);
    tried++;
  }
  assert.equal(tried, 4);
});

long("scrolling up past blocks whose notes went while they were far away", paras(300), async (r) => {
  await r.show(20);
  await r.show(80);
  assert.ok(!r.s.drawn().includes("row-20"));
  for (const id of ["n1", "n2"]) r.copy.within(() => r.v.remove(id, r.copy.cx));
  await r.host.advance(100);
  await upSteady(r);
}, { tall: (v) => (id) => TALL(id) + 60 * v.anns.filter((a) => id === `row-${a.block}`).length,
  files: { "draft.json": [20, 22].map((block, i) => ({ id: `n${i + 1}`, block, type: "comment", quote: `Paragraph ${block}.`, text: "Why?", created: 1 })) } });

long("scrolling up after blocks were added above", null, async (r) => {
  await r.show(40); // draws many rows, of which the change leaves some out
  const parts = paras(200).trim().split("\n\n");
  parts.splice(5, 0, "New one.", "New two.", "New three.");
  r.host.write("docs/x.md", parts.join("\n\n"));
  await r.host.advance(200);
  assert.equal(r.v.blocks.length, 203);
  await upSteady(r);
}, { req: null, props: (h) => ({ kind: "file", file: h.at("docs/x.md") }), before: (h) => h.write("docs/x.md", paras(200)),
  // By its text: what was measured for a row is wrong once another one has its number.
  tall: (v) => (id) => (/^row-\d/.test(id) ? 30 + ([...v.blocks[Number(id.slice(4))].src].reduce((n, c) => n * 31 + c.charCodeAt(0), 7) % 97) : TALL(id)) });

const SAME = paras(120).split("\n\n").map((p, i) => (i === 5 || i === 80 ? "```sh\nnpm test\n```" : p)).join("\n\n");
long("text selected in a code block stays in it when an equal one comes into view", SAME, async ({ s, v, copy, host, show }) => {
  const editorOf = (id) => walk(copy.get(id)).find((n) => n.node.tag === "Editor.new")?.node.styles.new[0];
  await show(80);
  await host.advance(100);
  const mine = editorOf("row-80");
  v.pressed = 80;
  await show(5);
  await host.advance(100);
  assert.ok(mine && editorOf("row-5"));
  assert.equal(editorOf("row-80"), mine);
  assert.notEqual(editorOf("row-5"), mine);
});

long("a replacement's text pressed last stays, with what is selected in it", paras(N), async ({ s, copy, wheel }) => {
  const text = walk(copy.get("row-3")).map((n) => n.node).find((n) => n.kids?.some((k) => k.styles?.new?.[1] === "Rather this."));
  for (const h of text.handlers) if (h.event === "on_mouse_down") copy.within(h.fn, {}, copy.cx);
  for (let i = 0; i < 8; i++) await wheel(700);
  assert.ok(s.drawn().includes("row-3") && !s.drawn().includes("row-4"));
}, { files: { "draft.json": [{ id: "n1", block: 3, type: "replace", quote: "Paragraph 3.", text: "Rather this.", created: 1 }] } });

long("a short window that grows tall has its rows in the next frame", paras(N), async ({ s, v, copy, host, show }) => {
  v.docScroll.view = 60;
  await show(1000);
  await host.advance(100);
  v.docScroll.view = 1300;
  await copy.send("pr-doc", "on_size_change", { width: 880, height: 1300 });
  assert.ok(rowsOf(s.seen()).length > 8);
  assert.equal(s.seen().gap, undefined);
});

// The last rows are low, and take the numbers of high ones.
const ENDING = (n) => [...Array.from({ length: n }, (_, i) => `High ${i}.`), ...Array.from({ length: 9 }, (_, i) => `Low ${i}.`)].join("\n\n");
long("at the end of a file that becomes shorter, its new end is on screen", null, async ({ s, v, copy, host, show, wheel }) => {
  await show(208);
  for (let i = 0; i < 3; i++) await wheel(400);
  host.write("docs/x.md", ENDING(195));
  await host.advance(200);
  assert.equal(v.blocks.length, 204);
  assert.ok("row-203" in s.seen(), JSON.stringify(s.seen()));
  assert.ok(!copy.get("pr-hold"));
}, { req: null, props: (h) => ({ kind: "file", file: h.at("docs/x.md") }), before: (h) => h.write("docs/x.md", ENDING(200)),
  tall: (v) => (id) => (/^row-\d/.test(id) ? (v.blocks[Number(id.slice(4))].src.startsWith("Low") ? 30 : 300) : TALL(id)) });

// Making the editor of long code again stalls the page, so it is kept, though not drawn, while the page is shown.
const LONG = "```js\n" + "long();\n".repeat(600) + "```", SHORT = "```js\nshort();\n```";
const AMONG = [...paras(80).trim().split("\n\n"), LONG, SHORT, ...paras(80).trim().split("\n\n")].join("\n\n");
const recorded = (/** @type {any[]} */ made) => (/** @type {any} */ h) => {
  h.write("docs/x.md", AMONG);
  const { values } = [.../** @type {any} */ (globalThis).__herdrHosts.values()].at(-1), make = values["gpui-base/EditorState"].new;
  values["gpui-base/EditorState"].new = (/** @type {any} */ o) => {
    const s = make(o), e = { code: o.value.slice(0, 5), size: o.font_size, released: 0, on: /** @type {Record<string, any>} */ ({}) };
    made.push(e);
    return new Proxy(s, { get: (t, k) => (k === "release" ? () => { e.released++; } : k === "on" ? (/** @type {string} */ ev, /** @type {any} */ fn) => { e.on[ev] = fn; } : t[k]) });
  };
};
/** On that page, with every editor made. @param {string} name @param {(r: any, made: any[]) => Promise<void>} body */
const longCode = (name, body) => {
  const made = /** @type {any[]} */ ([]);
  long(name, null, (r) => {
    const live = () => made.filter((e) => !e.released).map((e) => e.code);
    const go = async (/** @type {number} */ i) => { await r.show(i); await r.host.advance(100); r.frame(); };
    return body({ ...r, live, go }, made);
  }, { req: null, props: (h) => ({ kind: "file", file: h.at("docs/x.md") }), before: recorded(made), tall: () => (id) => (id === "row-80" ? 600 * 21 : TALL(id)) });
};

longCode("the editor of long code stays while its page is shown, and is drawn at once on the way back", async ({ s, copy, go, live }, made) => {
  await go(80);
  for (const away of [150, 10]) {
    await go(away);
    assert.ok(!s.drawn().includes("row-80"));
    assert.deepEqual(live(), ["long("], "the short one's is released");
    copy.within(() => { copy.view.reader.reveal(80); });
    copy.draw();
    assert.ok("row-80" in s.seen() && walk(copy.get("row-80")).some((n) => n.node.tag === "Editor.new"), "in the first frame");
    await go(80);
  }
  assert.equal(made.filter((e) => e.code === "long(").length, 1);
});

longCode("it goes when the page no longer has that code, and when the view closes", async ({ host, copy, go, live }) => {
  await go(80);
  await go(150);
  host.write("docs/x.md", `${AMONG}\n\nMore.\n`);
  await host.advance(200);
  assert.deepEqual(live(), ["long("], "still there: kept");
  host.write("docs/x.md", AMONG.replace("long();", "other();"));
  await host.advance(200);
  assert.deepEqual(live(), []);
  await go(80);
  await go(150);
  assert.equal(live().length, 1);
  copy.close();
  assert.deepEqual(live(), []);
});

longCode("one in an old style goes once the code is drawn in the new one", async ({ host, go, live }, made) => {
  await go(80);
  await go(150);
  host.write("data/peruse/config.json", { ui: { codeSize: 18 } });
  await host.advance(200);
  await go(80);
  await go(150);
  assert.deepEqual([live(), made.filter((e) => !e.released).map((e) => e.size)], [["long("], [18]]);
});

longCode("kept away from the view, it gives the keyboard back", async ({ v, go, live }, made) => {
  await go(80);
  let back = 0;
  v.code.refocus = () => { back++; };
  made.find((e) => e.code === "long(").on.focus();
  await go(150);
  await go(10);
  assert.deepEqual([back, live()], [1, ["long("]]);
});
