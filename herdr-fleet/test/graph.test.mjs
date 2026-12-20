import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTree } from "../fleet/tree.js";
import { layoutCanvas, layoutSpace, skyline, elbow, parentCurve, messageCurve, arrowhead, heat, nearest, CARD_W, CARD_H, MAX_FAN, MARGIN, STUB_CHIP_GAP, STUB_CHIP_H, STUB_MAX_W, STUB_MIN_W } from "../fleet/graph.js";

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
/** @param {{ x: number, y: number, w: number, h: number }} a @param {{ x: number, y: number, w: number, h: number }} b */
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("tidy trees: parents above children, no overlapping cards, children centred", () => {
  const g = layoutCanvas(tree(), [], 2000);
  const at = Object.fromEntries(g.nodes.map((n) => [n.id, n]));
  assert.ok(at.t2.y > at.t1.y && at.t4.y > at.t2.y);
  for (const a of g.nodes) for (const b of g.nodes) if (a !== b) assert.ok(!overlap(a, b), `${a.id} overlaps ${b.id}`);
  const mid = (/** @type {string} */ id) => at[id].x + CARD_W / 2;
  assert.equal(mid("t1"), (mid("t2") + mid("t3")) / 2, "a parent sits over the middle of its children");
  assert.equal(at.t1.tab, "1", "roots name their tab when the space has two tabs with agents");
  assert.equal(at.t6.tab, null);
  assert.deepEqual(g.empty, [{ id: "space:s3", label: "empty" }]);
  assert.deepEqual(g.areas.map((a) => a.label), ["web", "docs"]);
  for (const n of g.nodes) {
    const a = g.areas.find((x) => x.id === n.area);
    assert.ok(n.x >= a.x && n.x + n.w <= a.x + a.w && n.y + n.h <= a.y + a.h, `${n.id} inside its area`);
  }
  assert.deepEqual(g.edges.map((e) => `${e.from}>${e.to}`), ["t1>t2", "t2>t4", "t1>t3"]);
});

test("spaces wrap into rows when the canvas is narrow", () => {
  const g = layoutCanvas(tree(), [], 400);
  assert.equal(g.areas[0].x, g.areas[1].x);
  assert.ok(g.areas[1].y >= g.areas[0].y + g.areas[0].h);
  assert.ok(g.bounds.w >= g.areas[0].x + g.areas[0].w);
});

test("moved offsets apply; folded subtrees hide and count", () => {
  const g = layoutCanvas(tree(), [{ from: "t4", to: "t1", count: 2, last: 1, text: "x" }], 2000, { moved: { t5: { dx: 30, dy: -10 } }, folded: new Set(["t2"]) });
  const base = layoutCanvas(tree(), [], 2000, { folded: new Set(["t2"]) });
  const t5 = g.nodes.find((n) => n.id === "t5"), b5 = base.nodes.find((n) => n.id === "t5");
  assert.deepEqual([t5.x - b5.x, t5.y - b5.y], [30, -10]);
  assert.ok(!g.nodes.some((n) => n.id === "t4"));
  const t2 = g.nodes.find((n) => n.id === "t2");
  assert.equal(t2.folded, true);
  assert.equal(t2.hidden, 1);
  assert.ok(!g.edges.some((e) => e.kind === "message"), "edges to hidden cards are dropped");
});

test("curves start and end on card edges; arrowheads point at the end", () => {
  const a = { id: "a", x: 0, y: 0, w: CARD_W, h: CARD_H, area: "s", tab: null, folded: false, hidden: 0 };
  const b = { ...a, id: "b", y: 200 };
  const p = parentCurve(a, b);
  assert.deepEqual([p.x0, p.y0, p.x1, p.y1], [CARD_W / 2, CARD_H, CARD_W / 2, 200]);
  const c = { ...a, id: "c", x: 600 };
  const m = messageCurve(a, c);
  assert.equal(m.x0, CARD_W);
  assert.equal(m.x1, 600);
  const up = messageCurve(b, a);
  assert.deepEqual([up.y0, up.y1], [200, CARD_H], "stacked: from the lower card's top to the upper card's bottom");
  assert.ok(up.x0 > CARD_W / 2 + 20, "off-centre, clear of the parent arrow");
  const row = messageCurve(a, { ...a, id: "d", x: 100 });
  assert.ok(row.mx > CARD_W, "overlapping in a row: bows out to the right");
  const [tip] = arrowhead(m);
  assert.deepEqual(tip, [m.x1, m.y1]);
  assert.equal(heat(0, 60000), 2);
  assert.equal(heat(0, 3600000), 0);
});

test("nearest picks the closest card in a direction", () => {
  const g = layoutCanvas(tree(), [], 2000);
  assert.equal(nearest(g.nodes, "t1", "down"), "t2");
  assert.equal(nearest(g.nodes, "t2", "right"), "t3");
  assert.equal(nearest(g.nodes, "t2", "up"), "t1");
  assert.equal(nearest(g.nodes, "t1", "up"), null);
});

// A seeded generator of fleets: `n` agents over `k` spaces, random parents, some in a second tab.
/** @param {number} seed */
const rng = (seed) => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
/** @param {number} seed @param {number} n @param {number} k */
function fleet(seed, n, k) {
  const r = rng(seed);
  const sp = Array.from({ length: k }, (_, i) => ({ id: `s${i}`, name: `space${i}`, machine: null, tabs: [{ id: `s${i}a`, name: "1", index: 1 }, { id: `s${i}b`, name: "2", index: 2 }] }));
  /** @type {any[]} */
  const ts = [];
  for (let i = 0; i < n; i++) {
    const p = i > 0 && r() < 0.55 ? ts[Math.floor(r() * i)] : null;
    const s = Math.floor(r() * k);
    ts.push(p ? term(`t${i}`, { parent: p.address, name: `a${i}` }) : term(`t${i}`, { labels: { "herdr.space": `s${s}`, "herdr.tab": r() < 0.3 ? `s${s}b` : `s${s}a` } }));
  }
  return { roots: buildTree({ terminals: ts, agents: [], spaces: sp }).roots, terms: ts };
}

test("random fleets: no card overlaps another, every card inside its space, spaces apart", () => {
  for (let seed = 1; seed <= 50; seed++) {
    const r = rng(seed * 7);
    const n = 1 + Math.floor(r() * 40), k = 1 + Math.floor(r() * 8);
    const { roots } = fleet(seed, n, k);
    const g = layoutCanvas(roots, [], 1600, { height: 900 });
    assert.equal(g.nodes.length, n, `seed ${seed}: every agent placed`);
    for (const a of g.nodes) for (const b of g.nodes) if (a !== b) assert.ok(!overlap(a, b), `seed ${seed}: ${a.id} overlaps ${b.id}`);
    for (const a of g.areas) for (const b of g.areas) if (a !== b) assert.ok(!overlap(a, b), `seed ${seed}: spaces ${a.id} and ${b.id} overlap`);
    for (const c of g.nodes) {
      const a = g.areas.find((x) => x.id === c.area);
      assert.ok(c.x >= a.x && c.y >= a.y && c.x + c.w <= a.x + a.w && c.y + c.h <= a.y + a.h, `seed ${seed}: ${c.id} inside ${a.id}`);
    }
  }
});

test("a wide fan wraps into trunked columns instead of one long row", () => {
  const kids = Array.from({ length: 9 }, (_, i) => term(`k${i}`, { parent: "p" }));
  const roots = buildTree({ terminals: [term("p", { labels: { "herdr.space": "s3" } }), ...kids], agents: [], spaces }).roots;
  const g = layoutCanvas(roots, [], 4000, { height: 2000 });
  const xs = new Set(g.nodes.filter((n) => n.id !== "p").map((n) => n.x));
  assert.ok(9 > MAX_FAN && xs.size === 3, `9 children in 3 columns, got ${xs.size}`);
  const links = g.edges.filter((e) => e.kind === "parent");
  assert.equal(links.length, 9);
  assert.ok(links.every((e) => typeof e.trunk === "number"), "each hangs off a trunk");
  const p = g.nodes.find((n) => n.id === "p"), k = g.nodes.find((n) => n.id === "k0");
  const pts = elbow(p, k, links[0].trunk);
  assert.deepEqual(pts[0], [p.x + CARD_W / 2, p.y + CARD_H]);
  assert.deepEqual(pts.at(-1), [k.x, k.y + CARD_H / 2]);
  assert.ok(links[0].trunk < k.x, "the trunk runs left of its column");
});

test("a space with many roots packs into rows that fit the view's width", () => {
  const many = Array.from({ length: 12 }, (_, i) => term(`r${i}`, { labels: { "herdr.space": "s3" } }));
  const roots = buildTree({ terminals: many, agents: [], spaces }).roots;
  const g = layoutCanvas(roots, [], 1400, { height: 900 });
  const a = g.areas[0];
  assert.ok(a.w <= 1400, `area ${a.w} wide fits the view`);
  assert.ok(new Set(g.nodes.map((n) => n.y)).size > 1, "more than one row");
});

test("skyline: a short space fills the gap beside a tall one before starting a new row", () => {
  const spots = skyline([{ w: 600, h: 500 }, { w: 500, h: 200 }, { w: 500, h: 200 }], 1200, 20);
  assert.deepEqual(spots[0], { x: 0, y: 0 });
  assert.deepEqual(spots[1], { x: 620, y: 0 });
  assert.deepEqual(spots[2], { x: 620, y: 220 }, "under the short one, beside the tall one");
});

test("skyline: places rectangles in input order, lowest gap then leftmost", () => {
  // Smaller rectangle first keeps the first slot; area-descending packing used to swap these.
  assert.deepEqual(skyline([{ w: 200, h: 100 }, { w: 400, h: 100 }], 1000, 20), [
    { x: 0, y: 0 },
    { x: 220, y: 0 },
  ]);
  const spots = skyline([{ w: 100, h: 100 }, { w: 300, h: 300 }], 1000, 20);
  assert.deepEqual(spots[0], { x: 0, y: 0 });
  assert.deepEqual(spots[1], { x: 120, y: 0 }, "the larger second rect goes beside the first, not first");
});

test("open footprint in the second space keeps area order and leaves the first area in place", () => {
  const sp = [
    { id: "sq", name: "qwen", machine: null, tabs: [{ id: "qa", name: "1", index: 1 }] },
    { id: "sm", name: "markets", machine: null, tabs: [{ id: "ma", name: "1", index: 1 }] },
  ];
  const ts = [
    term("q1", { labels: { "herdr.space": "sq", "herdr.tab": "qa" } }),
    term("q2", { parent: "q1", name: "kid-a" }),
    term("q3", { parent: "q1", name: "kid-b" }),
    term("q4", { parent: "q2", name: "grandkid" }),
    term("m1", { labels: { "herdr.space": "sm", "herdr.tab": "ma" } }),
    term("m2", { labels: { "herdr.space": "sm", "herdr.tab": "ma" } }),
    term("m3", { labels: { "herdr.space": "sm", "herdr.tab": "ma" } }),
  ];
  const roots = buildTree({ terminals: ts, agents: [], spaces: sp }).roots;
  const closed = layoutCanvas(roots, [], 2048, { height: 1000 });
  const g = layoutCanvas(roots, [], 2048, { height: 1000, open: { id: "m1", h: 360, maxH: 900 } });
  assert.deepEqual(closed.areas.map((a) => a.label), ["qwen", "markets"]);
  assert.deepEqual(g.areas.map((a) => a.label), ["qwen", "markets"], "areas keep tree order");
  const first = g.areas[0], firstClosed = closed.areas[0];
  assert.deepEqual([first.x, first.y], [firstClosed.x, firstClosed.y], "the first area does not move");
  assert.deepEqual([first.w, first.h], [firstClosed.w, firstClosed.h]);
  assert.ok(g.areas[1].x > g.areas[0].x, "the second space stays after the first");
  assert.ok(g.areas[1].h > closed.areas[1].h, "the second space grows down without swapping ahead");
  assert.ok(g.areas[1].w * g.areas[1].h > g.areas[0].w * g.areas[0].h, "the open second area is the larger one");
  assert.equal(g.open?.id, "m1");
});

test("fits: true for a small fleet, false once it outgrows the view", () => {
  assert.equal(layoutCanvas(tree(), [], 1600, { height: 900 }).fits, true);
  const { roots } = fleet(3, 60, 6);
  assert.equal(layoutCanvas(roots, [], 1600, { height: 900 }).fits, false);
});

test("fits is strict: no 110% tolerance, dense fan at 870x546 scopes, small overview at 1100x700 fits", () => {
  // denseFan fixture shape: parent p with nine children in web.
  const denseSpaces = [{ id: "s1", name: "web", machine: null, tabs: [{ id: "tab1", name: "1", index: 1 }] }];
  const denseTerms = [
    term("p", { labels: { "herdr.space": "s1", "herdr.tab": "tab1" } }),
    ...Array.from({ length: 9 }, (_, i) => term(`k${i}`, { parent: "p", name: `kid ${i}` })),
  ];
  const dense = buildTree({ terminals: denseTerms, agents: [], spaces: denseSpaces }).roots;
  const denseLayout = layoutCanvas(dense, [], 870, { height: 546 });
  assert.equal(denseLayout.fits, false, "denseFan at 870x546 must not stay in unscoped auto overview");
  assert.ok(denseLayout.areas.some((a) => a.x + a.w + MARGIN > 870 || a.y + a.h + MARGIN > 546), "closed areas exceed the view");

  // Small overview fixture shape: t1 with child t2 in web, t3 in docs.
  const overviewSpaces = [
    { id: "s1", name: "web", machine: null, tabs: [{ id: "a1", name: "1", index: 1 }] },
    { id: "s2", name: "docs", machine: null, tabs: [{ id: "b1", name: "1", index: 1 }] },
  ];
  const overviewTerms = [
    term("t1", { labels: { "herdr.space": "s1", "herdr.tab": "a1" } }),
    term("t2", { parent: "t1", name: "kid-a" }),
    term("t3", { labels: { "herdr.space": "s2", "herdr.tab": "b1" } }),
  ];
  const overviewRoots = buildTree({ terminals: overviewTerms, agents: [], spaces: overviewSpaces }).roots;
  const small = layoutCanvas(overviewRoots, [], 1100, { height: 700 });
  assert.equal(small.fits, true, "small overview at 1100x700 stays unscoped");
  for (const a of small.areas) assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= 1100 && a.y + a.h <= 700, `${a.id} inside view`);
  for (const n of small.nodes) assert.ok(n.x >= 0 && n.y >= 0 && n.x + n.w <= 1100 && n.y + n.h <= 700, `${n.id} inside view`);

  // Strict both ways: one pixel past the closed content size fails.
  const justFits = layoutCanvas(tree(), [], 1600, { height: 542 });
  assert.equal(justFits.fits, true);
  assert.equal(layoutCanvas(tree(), [], 1600, { height: 541 }).fits, false);
  for (const n of justFits.nodes) assert.ok(n.x >= 0 && n.y >= 0 && n.x + n.w <= 1600 && n.y + n.h <= 542, `${n.id} inside view`);
});

test("layoutSpace: one space alone, with stubs for messages that leave it", () => {
  const msgs = [{ from: "t6", to: "t1", count: 3, last: 5, text: "hi" }, { from: "t2", to: "t3", count: 1, last: 1, text: "x" }];
  const g = layoutSpace(tree(), "space:s1", msgs, 1400, { height: 800 });
  assert.equal(g.group?.label, "web");
  assert.deepEqual(g.nodes.map((n) => n.id).sort(), ["t1", "t2", "t3", "t4", "t5"]);
  assert.equal(g.edges.filter((e) => e.kind === "message").length, 1, "the inside message stays an edge");
  assert.equal(g.stubs.length, 1);
  const s = g.stubs[0];
  assert.deepEqual([s.local, s.far, s.spaceLabel, s.out, s.count], ["t1", "t6", "docs", false, 3]);
  const t1 = g.nodes.find((n) => n.id === "t1");
  assert.ok(s.x1 > Math.max(...g.nodes.map((n) => n.x + n.w)), "chips stand right of every card");
  assert.equal(s.x0, t1.x + t1.w);
  assert.equal(layoutSpace(tree(), "nope", msgs, 1400).group, null);
});

test("layoutSpace: folded child cross-space message keeps a stub anchored on its parent", () => {
  const msgs = [{ from: "t2", to: "t6", count: 2, last: 20, text: "from kid" }];
  const g = layoutSpace(tree(), "space:s1", msgs, 1400, { height: 800, folded: new Set(["t1"]) });
  const at = Object.fromEntries(g.nodes.map((n) => [n.id, n]));
  assert.ok(!at.t2, "the child is hidden under the folded parent");
  assert.equal(g.stubs.length, 1, "the cross-space message still draws a stub");
  const s = g.stubs[0];
  assert.deepEqual([s.local, s.far, s.space, s.spaceLabel, s.out, s.count, s.last, s.text], ["t1", "t6", "space:s2", "docs", true, 2, 20, "from kid"]);
  assert.equal(s.x0, at.t1.x + at.t1.w, "stub starts at the visible parent's right edge");
  assert.equal(s.y0, at.t1.y + at.t1.h / 2);
});

test("layoutSpace: a folded agent that is drawn anchors its own cross-space stub", () => {
  const msgs = [{ from: "t2", to: "t6", count: 1, last: 5, text: "folded self" }];
  const g = layoutSpace(tree(), "space:s1", msgs, 1400, { height: 800, folded: new Set(["t2"]) });
  const at = Object.fromEntries(g.nodes.map((n) => [n.id, n]));
  assert.equal(at.t2.folded, true);
  assert.ok(!at.t4, "its child is hidden");
  assert.equal(g.stubs.length, 1);
  const s = g.stubs[0];
  assert.deepEqual([s.local, s.far], ["t2", "t6"]);
  assert.equal(s.x0, at.t2.x + at.t2.w);
});

test("layoutSpace: parent and folded child messaging the same far endpoint share one stub", () => {
  const msgs = [
    { from: "t1", to: "t6", count: 1, last: 10, text: "parent" },
    { from: "t2", to: "t6", count: 2, last: 30, text: "child" },
  ];
  const g = layoutSpace(tree(), "space:s1", msgs, 1400, { height: 800, folded: new Set(["t1"]) });
  assert.equal(g.stubs.length, 1, "one stub per local+far pair");
  const s = g.stubs[0];
  assert.deepEqual([s.local, s.far, s.out, s.count, s.last, s.text], ["t1", "t6", true, 3, 30, "child"]);
  assert.equal(new Set(g.stubs.map((x) => `stub-${x.local}-${x.far}`)).size, 1, "stub ids are unique");
});

test("layoutSpace: non-folded cross-space stub keeps its local endpoint and coordinates", () => {
  const msgs = [{ from: "t2", to: "t6", count: 2, last: 20, text: "x" }];
  const g = layoutSpace(tree(), "space:s1", msgs, 1400, { height: 800 });
  const at = Object.fromEntries(g.nodes.map((n) => [n.id, n]));
  assert.equal(g.stubs.length, 1);
  const s = g.stubs[0];
  assert.deepEqual([s.local, s.far, s.space, s.spaceLabel, s.out, s.count, s.last, s.text], ["t2", "t6", "space:s2", "docs", true, 2, 20, "x"]);
  assert.equal(s.x0, at.t2.x + at.t2.w);
  assert.equal(s.y0, at.t2.y + at.t2.h / 2);
  assert.ok(s.x1 > Math.max(...g.nodes.map((n) => n.x + n.w)));
});

test("layoutSpace: folded far endpoint still names a stub through the full tree", () => {
  const sp = [
    { id: "s1", name: "web", machine: null, tabs: [{ id: "a1", name: "1", index: 1 }] },
    { id: "s2", name: "docs", machine: null, tabs: [{ id: "b1", name: "1", index: 1 }] },
  ];
  const ts = [
    term("p", { labels: { "herdr.space": "s1", "herdr.tab": "a1" } }),
    term("f", { labels: { "herdr.space": "s2", "herdr.tab": "b1" } }),
    term("kid", { parent: "f", name: "hidden-far" }),
  ];
  const roots = buildTree({ terminals: ts, agents: [], spaces: sp }).roots;
  const msgs = [{ from: "p", to: "kid", count: 1, last: 9, text: "to kid" }];
  const g = layoutSpace(roots, "space:s1", msgs, 1400, { height: 800, folded: new Set(["f"]) });
  assert.equal(g.stubs.length, 1);
  const s = g.stubs[0];
  assert.deepEqual([s.local, s.far, s.space, s.spaceLabel, s.out, s.count, s.last], ["p", "kid", "space:s2", "docs", true, 1, 9]);
});

test("layoutSpace fills rows to the width: two roots side by side, many wrap", () => {
  const two = buildTree({ terminals: [term("a", { labels: { "herdr.space": "s3" } }), term("b", { labels: { "herdr.space": "s3" } })], agents: [], spaces }).roots;
  const g = layoutSpace(two, "space:s3", [], 1400, { height: 800 });
  assert.equal(new Set(g.nodes.map((n) => n.y)).size, 1, "one row");
  const many = buildTree({ terminals: Array.from({ length: 12 }, (_, i) => term(`r${i}`, { labels: { "herdr.space": "s3" } })), agents: [], spaces }).roots;
  const m = layoutSpace(many, "space:s3", [], 1400, { height: 800 });
  assert.equal(m.stubs.length, 0);
  assert.ok(Math.max(...m.nodes.map((n) => n.x + n.w)) <= 1400 - MARGIN, "within the full available width when stub-free");
  assert.ok(new Set(m.nodes.map((n) => n.y)).size > 1);
});

// denseFan fixture shape: parent p with nine children in web (more than MAX_FAN).
function denseFanTree() {
  const sp = [{ id: "s1", name: "web", machine: null, tabs: [{ id: "tab1", name: "1", index: 1 }] }];
  const ts = [
    term("p", { labels: { "herdr.space": "s1", "herdr.tab": "tab1" } }),
    ...Array.from({ length: 9 }, (_, i) => term(`k${i}`, { parent: "p", name: `kid ${i}` })),
  ];
  return buildTree({ terminals: ts, agents: [], spaces: sp }).roots;
}

test("layoutSpace: dense fan fits scoped canvas widths 686, 436 and 336 with no overlap and valid parent links", () => {
  const roots = denseFanTree();
  const ids = ["p", ...Array.from({ length: 9 }, (_, i) => `k${i}`)];
  /** @type {Map<number, number>} */
  const childColumns = new Map();
  for (const width of [686, 436, 336]) {
    const g = layoutSpace(roots, "space:s1", [], width, { height: 610 });
    assert.deepEqual(g.nodes.map((n) => n.id).sort(), [...ids].sort(), `${width}: every agent placed`);
    assert.equal(g.stubs.length, 0);
    for (const n of g.nodes) {
      assert.ok(n.x >= 0 && n.y >= 0, `${width}: ${n.id} starts inside the canvas`);
      assert.ok(n.x + n.w <= width, `${width}: ${n.id} right ${n.x + n.w} <= ${width}`);
      assert.equal(n.w, CARD_W, `${width}: ${n.id} keeps card width`);
      assert.equal(n.h, CARD_H, `${width}: ${n.id} keeps card height`);
    }
    for (const a of g.nodes) for (const b of g.nodes) if (a !== b) assert.ok(!overlap(a, b), `${width}: ${a.id} overlaps ${b.id}`);
    const parentEdges = g.edges.filter((e) => e.kind === "parent");
    assert.equal(parentEdges.length, 9, `${width}: nine parent links`);
    for (const k of ids.slice(1)) {
      const e = parentEdges.find((x) => x.to === k);
      assert.ok(e && e.from === "p", `${width}: ${k} links from p`);
      assert.equal(typeof e.trunk, "number", `${width}: ${k} hangs off a trunk`);
      const child = g.nodes.find((n) => n.id === k);
      assert.ok(e.trunk >= 0 && e.trunk < child.x, `${width}: ${k} trunk ${e.trunk} left of child ${child.x}`);
    }
    childColumns.set(width, new Set(g.nodes.filter((n) => n.id !== "p").map((n) => n.x)).size);
    assert.ok(g.bounds.w >= width, `${width}: bounds keep the view width`);
    assert.ok(g.bounds.h >= Math.max(...g.nodes.map((n) => n.y + n.h)), `${width}: bounds include every card`);
  }
  assert.equal(childColumns.get(686), 2, "686 wraps the nine children into two columns");
  assert.equal(childColumns.get(436), 1, "436 wraps to a single column");
  assert.equal(childColumns.get(336), 1, "336 wraps to a single column");
});

test("layoutSpace: stub-free equal roots stay on one row at width 900", () => {
  const roots = buildTree({
    terminals: Array.from({ length: 3 }, (_, i) => term(`r${i}`, { labels: { "herdr.space": "s3" } })),
    agents: [], spaces,
  }).roots;
  const g = layoutSpace(roots, "space:s3", [], 900, { height: 600 });
  assert.equal(g.stubs.length, 0);
  assert.equal(new Set(g.nodes.map((n) => n.y)).size, 1, "three equal roots fit one row without a stub column");
  const maxRight = Math.max(...g.nodes.map((n) => n.x + n.w));
  assert.ok(maxRight <= 900 - MARGIN, "uses the full packing width");
  assert.ok(maxRight > 900 - MARGIN - 190, "extends past the space a stub column would reserve");
});

test("layoutSpace: a cross-space stub still reserves the chip column", () => {
  const roots = buildTree({
    terminals: [
      term("t1", { labels: { "herdr.space": "s1", "herdr.tab": "a1" } }),
      ...Array.from({ length: 3 }, (_, i) => term(`r${i}`, { labels: { "herdr.space": "s3" } })),
    ],
    agents: [], spaces,
  }).roots;
  const msgs = [{ from: "t1", to: "r0", count: 1, last: 1, text: "x" }];
  const g = layoutSpace(roots, "space:s3", msgs, 900, { height: 600 });
  assert.equal(g.stubs.length, 1);
  assert.ok(new Set(g.nodes.map((n) => n.y)).size > 1, "the reserved column pushes the third root to a new row");
  const maxRight = Math.max(...g.nodes.map((n) => n.x + n.w));
  assert.ok(maxRight <= 900 - MARGIN - 190, "cards stay left of the reserved stub column");
  const stub = g.stubs[0];
  assert.ok(stub.x1 > maxRight, "chip stands right of every card");
  assert.ok(g.bounds.w >= stub.x1 + 190, "bounds width accommodates the chip column");
});

test("height-aware fill: a second leaf packs beside the chain instead of below it", () => {
  const roots = buildTree({
    terminals: [
      term("a0", { labels: { "herdr.space": "s3" } }),
      term("a1", { parent: "a0", name: "c" }),
      term("a2", { parent: "a1", name: "g" }),
      term("b0", { labels: { "herdr.space": "s3" } }),
      term("b1", { labels: { "herdr.space": "s3" } }),
    ],
    agents: [], spaces,
  }).roots;
  const g = layoutSpace(roots, "space:s3", [], 620, { height: 800 });
  const at = Object.fromEntries(g.nodes.map((n) => [n.id, n]));
  const chainBottom = Math.max(at.a0.y + at.a0.h, at.a1.y + at.a1.h, at.a2.y + at.a2.h);
  assert.equal(at.b1.x, at.b0.x, "the second leaf stacks under the first leaf, beside the chain");
  assert.ok(at.b1.y > at.b0.y);
  assert.ok(at.b1.y + at.b1.h <= chainBottom, "the second leaf sits beside the chain, not below its bottom");
  assert.equal(Math.max(...g.nodes.map((n) => n.y + n.h)), chainBottom, "the chain sets the layout height");
  for (const a of g.nodes) for (const b of g.nodes) if (a !== b) assert.ok(!overlap(a, b), `${a.id} overlaps ${b.id}`);
  for (const n of g.nodes) assert.ok(n.x >= MARGIN && n.x + n.w <= 620 - MARGIN && n.y >= MARGIN, `${n.id} inside bounds`);
});

/** crossSpace fixture shape: t1 (with child t2) in s1, t3/t4 in s2, message t1 -> t4. */
function crossSpaceTree({ long = false } = {}) {
  const spaces = [
    { id: "s1", name: long ? "web-engineering-and-release-space-with-a-very-long-name" : "web", machine: null, tabs: [{ id: "a1", name: "1", index: 1 }] },
    { id: "s2", name: long ? "documentation-and-release-engineering-space-with-a-very-long-name" : "docs", machine: null, tabs: [{ id: "b1", name: "1", index: 1 }] },
  ];
  const terminals = [
    term("t1", { labels: { "herdr.space": "s1", "herdr.tab": "a1" } }),
    term("t2", { parent: "t1", name: "kid-a" }),
    term("t3", { labels: { "herdr.space": "s2", "herdr.tab": "b1" } }),
    term("t4", { labels: { "herdr.space": "s2", "herdr.tab": "b1" }, name: long ? "Remote-Review-Checker-With-A-Very-Long-Agent-Name" : "Checker" }),
  ];
  return buildTree({ terminals, agents: [], spaces }).roots;
}

/** @param {import("../fleet/types").Stub} s @param {number} width */
function assertChipInViewport(s, width) {
  const left = s.x1 + STUB_CHIP_GAP;
  const top = s.y1 - STUB_CHIP_H / 2;
  const right = left + (s.maxW ?? 0);
  assert.ok((s.maxW ?? 0) > 0 && (s.maxW ?? 0) <= STUB_MAX_W, `chip maxW bounded: ${s.maxW}`);
  assert.ok(left >= MARGIN - 1e-9, `chip left ${left} inside margin`);
  assert.ok(right <= width - MARGIN + 1e-9, `chip right ${right} <= viewport width ${width} minus margin`);
  assert.ok(top >= 0, `chip top ${top} not above origin`);
}

test("layoutSpace: 436-wide viewport keeps cross-space stub chips in view for s1/s2, normal and long names", () => {
  const msgs = [{ from: "t1", to: "t4", count: 12, last: 5, text: "cross-space" }];
  for (const long of [false, true]) {
    const roots = crossSpaceTree({ long });
    for (const space of ["space:s1", "space:s2"]) {
      const g = layoutSpace(roots, space, msgs, 436, { height: 256 });
      assert.equal(g.stubs.length, 1, `${space}: one cross-space stub`);
      const s = g.stubs[0];
      assertChipInViewport(s, 436);
      const maxCardRight = Math.max(...g.nodes.map((n) => n.x + n.w));
      assert.ok(s.x1 > maxCardRight, `${space}: chip stands right of every card in the 436 lane`);
      assert.equal(s.maxW, 116, `${space}: right lane maximizes bounded chip width`);
      assert.ok((s.maxW ?? 0) >= STUB_MIN_W, "chip width keeps room for far id and count");
      const chip = { x: s.x1 + STUB_CHIP_GAP, y: s.y1 - STUB_CHIP_H / 2, w: s.maxW ?? 0, h: STUB_CHIP_H };
      for (const n of g.nodes) assert.ok(!overlap(chip, n), `${space}: chip rect does not overlap ${n.id}`);
    }
  }
});

test("layoutSpace: 336-wide viewport moves cross-space stub chips below cards inside the viewport width", () => {
  const msgs = [{ from: "t1", to: "t4", count: 12, last: 5, text: "cross-space" }];
  for (const long of [false, true]) {
    const roots = crossSpaceTree({ long });
    for (const space of ["space:s1", "space:s2"]) {
      const g = layoutSpace(roots, space, msgs, 336, { height: 236 });
      assert.equal(g.stubs.length, 1, `${space}: one cross-space stub`);
      const s = g.stubs[0];
      assertChipInViewport(s, 336);
      const maxCardBottom = Math.max(...g.nodes.map((n) => n.y + n.h));
      assert.ok(s.y1 - STUB_CHIP_H / 2 >= maxCardBottom, `${space}: chip sits below the card lane`);
      assert.ok(g.bounds.h >= s.y1 + STUB_CHIP_H / 2, `${space}: bounds height includes the chip`);
      assert.ok(g.bounds.w >= s.x1 + STUB_CHIP_GAP + (s.maxW ?? 0), `${space}: bounds width includes the chip`);
      const chip = { x: s.x1 + STUB_CHIP_GAP, y: s.y1 - STUB_CHIP_H / 2, w: s.maxW ?? 0, h: STUB_CHIP_H };
      for (const n of g.nodes) assert.ok(!overlap(chip, n), `${space}: chip rect does not overlap ${n.id}`);
    }
  }
});

test("layoutSpace: stub maxW reserves the xN count, padding/gaps and a minimum far-label width", () => {
  const msgs = [{ from: "t1", to: "t4", count: 12, last: 5, text: "many" }];
  const roots = crossSpaceTree({ long: true });
  // Rendered chip: px 6 each side, gap 5 between 3 children, 1px border each side, 11px mono.
  const chrome = 6 * 2 + 5 * 2 + 1 * 2;
  const countWidth = Math.ceil("×12".length * 0.6 * 11);
  const minFarWidth = 24;
  for (const width of [436, 336, 1400]) {
    const g = layoutSpace(roots, "space:s1", msgs, width, { height: 300 });
    const s = g.stubs[0];
    assert.ok(s.maxW != null, `${width}: maxW returned`);
    assert.ok(s.maxW - chrome - countWidth >= minFarWidth, `${width}: maxW ${s.maxW} leaves room for x12 and far label after ${chrome}px chrome`);
    assertChipInViewport(s, width);
  }
});
