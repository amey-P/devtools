import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTree } from "../fleet/tree.js";
import { layoutCanvas, parentCurve, messageCurve, arrowhead, heat, nearest, CARD_W, CARD_H } from "../fleet/graph.js";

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
  assert.deepEqual(g.empty, ["empty"]);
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
