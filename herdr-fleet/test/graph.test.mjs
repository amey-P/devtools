import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTree } from "../fleet/tree.js";
import { layout, curve, heat, ROW } from "../fleet/graph.js";

const claude = { key: "claude", name: "Claude Code", icon: null, tint: false, agent: true, shell: false };
const term = (/** @type {string} */ address, o = {}) => ({ address, state: "live", argv: [], labels: {}, status: "idle", program: claude, reported: true, ...o });
const spaces = [
  { id: "s1", name: "web", machine: null, tabs: [{ id: "a1", name: "1", index: 1 }] },
  { id: "s2", name: "docs", machine: null, tabs: [{ id: "b1", name: "1", index: 1 }] },
  { id: "s3", name: "empty", machine: null, tabs: [{ id: "c1", name: "1", index: 1 }] },
];
const terminals = [
  term("t1", { labels: { "herdr.space": "s1" } }),
  term("t2", { parent: "t1", name: "kid" }),
  term("t3", { labels: { "herdr.space": "s2" } }),
];

test("one frame per space with agents; nodes indent by depth; parent edges", () => {
  const { roots } = buildTree({ terminals, agents: [], spaces });
  const g = layout(roots, [{ from: "t2", to: "t1", count: 3, last: 5, text: "hi" }, { from: "t9", to: "t1", count: 1, last: 1, text: "x" }], 900);
  assert.deepEqual(g.groups.map((f) => f.label), ["web", "docs"], "empty spaces get no frame");
  const t1 = g.nodes.find((n) => n.id === "t1"), t2 = g.nodes.find((n) => n.id === "t2");
  assert.equal(t2.x - t1.x, 14);
  assert.equal(t2.y - t1.y, ROW);
  assert.deepEqual(g.edges.map((e) => `${e.kind}:${e.from}>${e.to}`), ["parent:t2>t1", "message:t2>t1"], "edges to unknown terminals are dropped");
  assert.ok(g.groups[1].x > g.groups[0].x, "wide enough: side by side");
});

test("narrow panels stack frames in one column", () => {
  const { roots } = buildTree({ terminals, agents: [], spaces });
  const g = layout(roots, [], 260);
  assert.equal(g.groups[0].x, g.groups[1].x);
  assert.ok(g.groups[1].y > g.groups[0].y + g.groups[0].h - 1);
  assert.ok(g.height >= g.groups[1].y + g.groups[1].h);
});

test("curve midpoint and heat", () => {
  const a = { id: "a", x: 10, y: 0, w: 100, label: "", status: null, headless: false, live: true, group: "g" };
  const b = { ...a, id: "b", y: 44 };
  const c = curve(a, b);
  assert.ok(c.mx > Math.max(c.x0, c.x1), "same column: bows out to the right");
  assert.equal(heat(1000, 1000 + 60000), 2);
  assert.equal(heat(0, 10 * 60000), 1);
  assert.equal(heat(0, 3600000), 0);
});
