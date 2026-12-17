import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTree } from "../fleet/tree.js";
import {
  layoutCanvas, layoutSpace, openRectFor, CARD_W, CARD_H, VGAP, MARGIN,
  OPEN_W, OPEN_MIN_H, OPEN_PAD, STUB_CHIP_GAP, STUB_CHIP_H, STUB_MAX_W,
} from "../fleet/graph.js";

const claude = { key: "claude", name: "Claude Code", icon: null, tint: false, agent: true, shell: false };
const term = (/** @type {string} */ address, o = {}) => ({ address, state: "live", argv: [], labels: {}, status: "idle", program: claude, reported: true, ...o });
const spaces = [
  { id: "s1", name: "web", machine: null, tabs: [{ id: "a1", name: "1", index: 1 }, { id: "a2", name: "api", index: 2 }] },
  { id: "s2", name: "docs", machine: null, tabs: [{ id: "b1", name: "1", index: 1 }] },
  { id: "s3", name: "empty", machine: null, tabs: [{ id: "c1", name: "1", index: 1 }] },
];
const terminals = [
  term("t1", { labels: { "herdr.space": "s1", "herdr.tab": "a1" } }),
  term("t2", { parent: "t1", name: "kid-a" }),
  term("t3", { parent: "t1", name: "kid-b" }),
  term("t4", { parent: "t2", name: "grandkid" }),
  term("t5", { labels: { "herdr.space": "s1", "herdr.tab": "a2" } }),
  term("t6", { labels: { "herdr.space": "s2" } }),
];
const tree = () => buildTree({ terminals, agents: [], spaces }).roots;
const msgs = [
  { from: "t6", to: "t1", count: 3, last: 5, text: "hi" },
  { from: "t2", to: "t3", count: 1, last: 1, text: "x" },
];
/** @param {{ x: number, y: number, w: number, h: number }} a @param {{ x: number, y: number, w: number, h: number }} b */
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const near = (/** @type {number} */ a, /** @type {number} */ b, /** @type {string} */ m) => assert.ok(Math.abs(a - b) < 1e-9, `${m}: ${a} != ${b}`);

test("openRectFor: defaults, min/max height, width and x clamps", () => {
  assert.equal(OPEN_W, 460);
  assert.equal(OPEN_MIN_H, 360);
  assert.equal(OPEN_PAD, 8);

  const card = { id: "a", x: 900, y: 40 };
  assert.equal(openRectFor(null, { id: "a" }), null);
  assert.equal(openRectFor(card, null), null);
  assert.equal(openRectFor(card, { id: "b" }), null);
  assert.deepEqual(openRectFor(card, { id: "a" }), { id: "a", x: 900, y: 40, w: OPEN_W, h: OPEN_MIN_H });

  // Near the right edge a finite plane width pulls the rect left, keeping OPEN_PAD.
  assert.deepEqual(openRectFor(card, { id: "a" }, 1200), { id: "a", x: 732, y: 40, w: 460, h: 360 });
  assert.equal(openRectFor(card, { id: "a" }, 300).x, OPEN_PAD);
  assert.equal(openRectFor({ id: "a", x: 2, y: 0 }, { id: "a" }, 1200).x, OPEN_PAD);
  assert.equal(openRectFor({ id: "a", x: 2, y: 0 }, { id: "a" }, Infinity).x, 2, "unbounded maxX keeps x0");

  // Measured height wins; missing/zero/negative falls back to minH (then OPEN_MIN_H); maxH caps.
  assert.equal(openRectFor(card, { id: "a", h: 200 }).h, 200);
  assert.equal(openRectFor(card, { id: "a", h: 0, minH: 420 }).h, 420);
  assert.equal(openRectFor(card, { id: "a", h: -5, minH: 420 }).h, 420);
  assert.equal(openRectFor(card, { id: "a", minH: 420 }).h, 420);
  assert.equal(openRectFor(card, { id: "a", h: 1000, maxH: 600 }).h, 600);
  assert.equal(openRectFor(card, { id: "a", h: 1000, maxH: 0 }).h, 1000, "non-positive maxH is no cap");
  assert.equal(openRectFor(card, { id: "a", minH: 500, maxH: 300 }).h, 300);
  assert.equal(openRectFor(card, { id: "a", w: 300 }).w, 300);
});

test("omitted or unmatched open produces the closed layout identically", () => {
  const closed = layoutCanvas(tree(), msgs, 1600, { height: 900 });
  assert.equal(closed.open, null);
  assert.deepEqual(layoutCanvas(tree(), msgs, 1600, { height: 900, open: undefined }), closed);
  assert.deepEqual(layoutCanvas(tree(), msgs, 1600, { height: 900, open: { id: "ghost", h: 900 } }), closed);

  const scoped = layoutSpace(tree(), "space:s1", msgs, 1400, { height: 800 });
  assert.equal(scoped.open, null);
  assert.deepEqual(layoutSpace(tree(), "space:s1", msgs, 1400, { height: 800, open: undefined }), scoped);
  assert.deepEqual(layoutSpace(tree(), "space:s1", msgs, 1400, { height: 800, open: { id: "ghost" } }), scoped);

  const none = layoutSpace(tree(), "nope", msgs, 1400);
  assert.equal(none.group, null);
  assert.equal(none.open, null);

  // An open id hidden by a folded ancestor is not laid out: no expansion.
  const folded = { folded: new Set(["t2"]) };
  const foldedClosed = layoutCanvas(tree(), [], 1600, folded);
  const foldedOpen = layoutCanvas(tree(), [], 1600, { ...folded, open: { id: "t4", h: 800 } });
  assert.deepEqual(foldedOpen, foldedClosed);
  assert.equal(foldedOpen.open, null);
});

/** @param {{ id: string, w?: number, h?: number, minH?: number, maxH?: number }} open @param {number} [width] @param {number} [height] */
function assertOverviewOpen(open, width = 1600, height = 900) {
  const closed = layoutCanvas(tree(), msgs, width, { height });
  const g = layoutCanvas(tree(), msgs, width, { height, open });
  const sel = g.nodes.find((n) => n.id === open.id);
  assert.ok(sel, `selected ${open.id} is laid out`);
  assert.ok(g.open, "open rect exists");
  assert.deepEqual({ id: sel.id, x: sel.x, y: sel.y, w: sel.w, h: sel.h }, g.open);

  const dims = openRectFor({ id: open.id, x: 0, y: sel.y }, open);
  assert.equal(g.open.w, dims.w);
  assert.equal(g.open.h, dims.h);
  assert.equal(g.open.y, sel.y);

  for (const n of g.nodes) if (n.id !== open.id) {
    assert.equal(n.w, CARD_W, `${n.id} stays card width`);
    assert.equal(n.h, CARD_H, `${n.id} stays card height`);
  }
  for (const a of g.nodes) for (const b of g.nodes) if (a !== b) assert.ok(!overlap(a, b), `${a.id} overlaps ${b.id}`);
  for (const a of g.areas) for (const b of g.areas) if (a !== b) assert.ok(!overlap(a, b), `areas ${a.id} and ${b.id} overlap`);
  for (const n of g.nodes) {
    const a = g.areas.find((x) => x.id === n.area);
    assert.ok(a, `${n.id} has an area`);
    assert.ok(n.x >= a.x && n.y >= a.y && n.x + n.w <= a.x + a.w && n.y + n.h <= a.y + a.h, `${n.id} inside ${a.id}`);
  }
  for (const a of g.areas) if (a.id !== sel.area) assert.ok(!overlap(g.open, a), `open rect overlaps area ${a.id}`);

  // Bounds include the open rect and expanded areas with normal MARGIN.
  assert.ok(g.open.x >= 0 && g.open.y >= 0);
  assert.ok(g.open.x + g.open.w + MARGIN <= g.bounds.w + 1e-9, "bounds width includes open rect + margin");
  assert.ok(g.open.y + g.open.h + MARGIN <= g.bounds.h + 1e-9, "bounds height includes open rect + margin");
  for (const a of g.areas) {
    assert.ok(a.x + a.w + MARGIN <= g.bounds.w + 1e-9, `bounds width includes ${a.id}`);
    assert.ok(a.y + a.h + MARGIN <= g.bounds.h + 1e-9, `bounds height includes ${a.id}`);
  }

  assert.deepEqual(g.nodes.map((n) => n.id), closed.nodes.map((n) => n.id), "node order stable");
  assert.deepEqual(g.areas.map((a) => a.id), closed.areas.map((a) => a.id), "area order stable");
  assert.deepEqual(g.edges, closed.edges, "edges unchanged");
  assert.deepEqual(g.empty, closed.empty);
  assert.equal(g.fits, closed.fits, "fits stays closed-layout");
  return { g, closed, sel };
}

test("overview with an open tile: open rect, reflow, no overlap, stable order, bounds", () => {
  const root = assertOverviewOpen({ id: "t1", h: 520 });
  const t2 = root.g.nodes.find((n) => n.id === "t2");
  const t3 = root.g.nodes.find((n) => n.id === "t3");
  near(t2.y, root.sel.y + root.sel.h + VGAP, "children sit VGAP below the expanded tile");
  near(t3.y, root.sel.y + root.sel.h + VGAP, "siblings share the row under the expanded tile");

  assertOverviewOpen({ id: "t4", w: 400, minH: 500 });
  assertOverviewOpen({ id: "t5", w: 300, h: 1000, maxH: 650 });
  assertOverviewOpen({ id: "t5", minH: 440 }, 620, 700);
});

test("open height resolution in layout: measured vs minH and maxH cap", () => {
  const cases = [
    [{ id: "t5", h: 220 }, 220],
    [{ id: "t5", minH: 480 }, 480],
    [{ id: "t5", h: 900, maxH: 400 }, 400],
    [{ id: "t5", maxH: 200 }, 200],
    [{ id: "t5" }, OPEN_MIN_H],
  ];
  for (const [open, expectedH] of cases) {
    const g = layoutCanvas(tree(), [], 1600, { height: 900, open });
    const sel = g.nodes.find((n) => n.id === "t5");
    assert.ok(g.open && sel);
    assert.equal(g.open.h, expectedH);
    assert.equal(sel.h, expectedH);
    assert.equal(g.open.w, OPEN_W);
    assert.equal(sel.w, OPEN_W);
  }
});

test("layoutSpace with an open tile and stubs uses expanded geometry and bounds", () => {
  const closed = layoutSpace(tree(), "space:s1", msgs, 800, { height: 800 });
  const open = { id: "t1", w: 700, h: 500 };
  const g = layoutSpace(tree(), "space:s1", msgs, 800, { height: 800, open });
  assert.equal(g.group?.label, "web");
  assert.ok(g.open);
  const sel = g.nodes.find((n) => n.id === "t1");
  assert.ok(sel);
  assert.deepEqual({ id: sel.id, x: sel.x, y: sel.y, w: sel.w, h: sel.h }, g.open);

  for (const n of g.nodes) if (n.id !== "t1") {
    assert.equal(n.w, CARD_W);
    assert.equal(n.h, CARD_H);
  }
  for (const a of g.nodes) for (const b of g.nodes) if (a !== b) assert.ok(!overlap(a, b), `${a.id} overlaps ${b.id}`);
  assert.deepEqual(g.nodes.map((n) => n.id), closed.nodes.map((n) => n.id));
  assert.deepEqual(g.edges, closed.edges);
  assert.equal(g.stubs.length, closed.stubs.length);

  const closedStub = closed.stubs.find((s) => s.local === "t1");
  const stub = g.stubs.find((s) => s.local === "t1");
  assert.ok(closedStub && stub);
  assert.equal(stub.x0, sel.x + sel.w, "stub anchor uses expanded card right edge");
  assert.equal(stub.y0, sel.y + sel.h / 2, "stub anchor uses expanded card middle");
  // At 800 wide the expanded 700px card leaves only 60px right of the card, too narrow for a
  // useful chip lane: the chip moves below every card and stays inside the 800px viewport.
  assert.ok((stub.maxW ?? 0) > 0 && (stub.maxW ?? 0) <= STUB_MAX_W, "stub carries a bounded chip width");
  assert.ok(stub.x1 + STUB_CHIP_GAP + (stub.maxW ?? 0) <= 800 + 1e-9, "chip stays inside the viewport width");
  assert.ok(stub.y1 - STUB_CHIP_H / 2 >= Math.max(...g.nodes.map((n) => n.y + n.h)), "chip sits below every card");
  assert.ok(closedStub.x1 > Math.max(...closed.nodes.map((n) => n.x + n.w)), "closed stub keeps its right-hand lane");
  assert.ok(g.bounds.w >= g.open.x + g.open.w + MARGIN - 1e-9);
  assert.ok(g.bounds.h >= g.open.y + g.open.h + MARGIN - 1e-9);
  assert.ok(g.bounds.w >= stub.x1 + STUB_CHIP_GAP + (stub.maxW ?? 0), "bounds width accommodates the stub chip");
  assert.ok(g.bounds.h >= stub.y1 + STUB_CHIP_H / 2 + MARGIN - 1e-9, "bounds height accommodates the stub chip");
  assert.ok(g.bounds.w <= 800 + 1e-9, "bounds width does not grow past the viewport for the below-lane chip");
  assert.ok(g.bounds.h > closed.bounds.h, "bounds grows down for the expanded block and below-lane chip");
  assert.equal(closed.open, null);
});

// A large deterministic fleet whose closed layout does not fit the view.
const bigFleet = () => {
  const sp = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, name: `space${i}`, machine: null, tabs: [{ id: `s${i}a`, name: "1", index: 1 }] }));
  const ts = [];
  for (let i = 0; i < 60; i++) {
    const s = Math.floor(i / 10);
    ts.push(term(`a${i}`, { labels: { "herdr.space": `s${s}`, "herdr.tab": `s${s}a` } }));
  }
  return buildTree({ terminals: ts, agents: [], spaces: sp }).roots;
};

test("fits is strict and computed from the closed layout near and beyond the threshold", () => {
  // Closed content height + MARGIN is 518 at 1600 wide. At exactly 518 every area/card fits;
  // opening t1 pushes its area far past the view, but fits must stay true.
  const closed = layoutCanvas(tree(), [], 1600, { height: 518 });
  assert.equal(closed.fits, true);
  for (const a of closed.areas) assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= 1600 && a.y + a.h <= 518, `${a.id} inside view`);
  for (const n of closed.nodes) assert.ok(n.x >= 0 && n.y >= 0 && n.x + n.w <= 1600 && n.y + n.h <= 518, `${n.id} inside view`);
  const opened = layoutCanvas(tree(), [], 1600, { height: 518, open: { id: "t1", h: 800 } });
  assert.ok(Math.max(...opened.areas.map((a) => a.y + a.h + MARGIN)) > 518, "expanded areas exceed the view");
  assert.equal(opened.fits, true, "opening never flips fits");

  // One pixel short fails strictly; the old 110% tolerance accepted 518 <= 569.8.
  const closedBelow = layoutCanvas(tree(), [], 1600, { height: 517 });
  assert.equal(closedBelow.fits, false);
  assert.equal(layoutCanvas(tree(), [], 1600, { height: 517, open: { id: "t1", h: 300 } }).fits, false);

  const big = bigFleet();
  const bigClosed = layoutCanvas(big, [], 1600, { height: 900 });
  assert.equal(bigClosed.fits, false);
  assert.equal(layoutCanvas(big, [], 1600, { height: 900, open: { id: "a0", h: 900 } }).fits, false);
});
