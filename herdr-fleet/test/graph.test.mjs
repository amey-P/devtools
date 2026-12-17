import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTree } from "../fleet/tree.js";
import { layoutCanvas, layoutSpace, skyline, elbow, parentCurve, messageCurve, arrowhead, heat, nearest, CARD_W, CARD_H, MAX_FAN } from "../fleet/graph.js";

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

test("fits: true for a small fleet, false once it outgrows the view", () => {
  assert.equal(layoutCanvas(tree(), [], 1600, { height: 900 }).fits, true);
  const { roots } = fleet(3, 60, 6);
  assert.equal(layoutCanvas(roots, [], 1600, { height: 900 }).fits, false);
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

test("layoutSpace fills rows to the width: two roots side by side, many wrap", () => {
  const two = buildTree({ terminals: [term("a", { labels: { "herdr.space": "s3" } }), term("b", { labels: { "herdr.space": "s3" } })], agents: [], spaces }).roots;
  const g = layoutSpace(two, "space:s3", [], 1400, { height: 800 });
  assert.equal(new Set(g.nodes.map((n) => n.y)).size, 1, "one row");
  const many = buildTree({ terminals: Array.from({ length: 12 }, (_, i) => term(`r${i}`, { labels: { "herdr.space": "s3" } })), agents: [], spaces }).roots;
  const m = layoutSpace(many, "space:s3", [], 1400, { height: 800 });
  assert.ok(Math.max(...m.nodes.map((n) => n.x + n.w)) <= 1400 - 190, "within the width left of the stub column");
  assert.ok(new Set(m.nodes.map((n) => n.y)).size > 1);
});
