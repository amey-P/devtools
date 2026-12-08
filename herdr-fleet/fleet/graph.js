// The relations graph's geometry: one dotted frame per space (or UNPLACED group), its agents
// inside as an indented tree, parent links and message edges between them. Pure (tested in Node);
// main.js turns the result into paths and positioned labels.

/** @typedef {import("./types").Node} Node */
/** @typedef {import("./types").GraphNode} GraphNode */
/** @typedef {import("./types").GraphGroup} GraphGroup */
/** @typedef {import("./types").GraphEdge} GraphEdge */

export const ROW = 22;
export const HEAD = 24;
export const INDENT = 14;
const GAP = 12;
const MIN_COL = 200;

/**
 * Space-level groups with agents, in tree order (machines flattened, their name prefixed).
 * @param {Node[]} roots
 * @returns {{ id: string, label: string, agents: Node[] }[]}
 */
function groupsOf(roots) {
  /** @type {{ id: string, label: string, agents: Node[] }[]} */
  const out = [];
  /** @param {Node} n @param {string} prefix */
  const walk = (n, prefix) => {
    if (n.kind === "machine") { n.children.forEach((c) => walk(c, n.label === "LOCAL" ? "" : `${n.label.toLowerCase()} · `)); return; }
    if (n.kind !== "space" || !n.count) return;
    /** @type {Node[]} */
    const agents = [];
    /** @param {Node} c */
    const collect = (c) => { if (c.kind === "agent") agents.push(c); c.children.forEach(collect); };
    n.children.forEach(collect);
    out.push({ id: n.id, label: `${prefix}${n.label}`, agents });
  };
  roots.forEach((r) => walk(r, ""));
  return out;
}

/**
 * @param {Node[]} roots the tree (tree.js buildTree)
 * @param {{ from: string, to: string, count: number, last: number, text: string }[]} messages message edges (messages.js edges)
 * @param {number} width the panel's width
 * @returns {{ nodes: GraphNode[], groups: GraphGroup[], edges: GraphEdge[], width: number, height: number }}
 */
export function layout(roots, messages, width) {
  const groups = groupsOf(roots);
  const cols = Math.max(1, Math.min(groups.length || 1, Math.floor((width - GAP) / (MIN_COL + GAP))));
  const colW = (width - GAP * (cols + 1)) / cols;
  const heights = new Array(cols).fill(GAP);
  /** @type {GraphNode[]} */
  const nodes = [];
  /** @type {GraphGroup[]} */
  const frames = [];
  for (const g of groups) {
    // Masonry: each group goes to the shortest column so far.
    const c = heights.indexOf(Math.min(...heights));
    const x = GAP + c * (colW + GAP), y = heights[c];
    const minDepth = Math.min(...g.agents.map((a) => a.depth));
    g.agents.forEach((a, i) => {
      const d = a.depth - minDepth;
      nodes.push({
        id: a.id, x: x + 10 + d * INDENT, y: y + HEAD + i * ROW, w: Math.max(40, colW - 20 - d * INDENT),
        label: a.label, status: a.status ?? null, headless: Boolean(a.headless), live: Boolean(a.term?.live), group: g.id,
      });
    });
    const h = HEAD + g.agents.length * ROW + 8;
    frames.push({ id: g.id, label: g.label, x, y, w: colW, h });
    heights[c] = y + h + GAP;
  }
  const at = new Map(nodes.map((n) => [n.id, n]));
  /** @type {GraphEdge[]} */
  const edges = [];
  /** @param {Node} n */
  const parents = (n) => {
    for (const c of n.children) {
      if (n.kind === "agent" && c.kind === "agent" && at.has(n.id) && at.has(c.id)) edges.push({ from: c.id, to: n.id, kind: "parent", count: 1, last: 0, text: null });
      parents(c);
    }
  };
  roots.forEach(parents);
  for (const m of messages) if (at.has(m.from) && at.has(m.to)) edges.push({ from: m.from, to: m.to, kind: "message", count: m.count, last: m.last, text: m.text });
  return { nodes, groups: frames, edges, width, height: Math.max(...heights, GAP * 2) };
}

/**
 * A message edge's curve: from the sender's dot, bowing out to the right of both rows, into the
 * receiver's dot. Returns the bezier's points and where its count label sits.
 * @param {GraphNode} a sender @param {GraphNode} b receiver @param {number} lane 0, 1, 2… for edges sharing a pair
 * @returns {{ x0: number, y0: number, c1x: number, c1y: number, c2x: number, c2y: number, x1: number, y1: number, mx: number, my: number }}
 */
export function curve(a, b, lane = 0) {
  const x0 = a.x + 5, y0 = a.y + ROW / 2, x1 = b.x + 5, y1 = b.y + ROW / 2;
  const sameColumn = Math.abs(a.x - b.x) < 60;
  const bow = sameColumn ? Math.max(a.w, b.w) * 0.55 + 18 * lane : 40 + 18 * lane;
  const c1x = sameColumn ? Math.max(x0, x1) + bow : x0 + (x1 - x0) * 0.35, c1y = sameColumn ? y0 : y0 - bow;
  const c2x = sameColumn ? Math.max(x0, x1) + bow : x0 + (x1 - x0) * 0.65, c2y = sameColumn ? y1 : y1 - bow;
  // The cubic's point at t = 0.5.
  const mx = (x0 + 3 * c1x + 3 * c2x + x1) / 8, my = (y0 + 3 * c1y + 3 * c2y + y1) / 8;
  return { x0, y0, c1x, c1y, c2x, c2y, x1, y1, mx, my };
}

/** How bright an edge is by how recent its last message: 2 hot (<5m), 1 warm (<30m), 0 cold. @param {number} last @param {number} now */
export const heat = (last, now) => (now - last < 5 * 60000 ? 2 : now - last < 30 * 60000 ? 1 : 0);
