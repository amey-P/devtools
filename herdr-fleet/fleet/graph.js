// Fleet's canvas geometry: agents as free cards, each space a faint area holding a tidy tree of
// them (parents above children), spaces packed in wrapping rows. Arrows: parent → child, and
// messages between cards. Pure (tested in Node); main.js draws it.

/** @typedef {import("./types").Node} Node */
/** @typedef {import("./types").CanvasNode} CanvasNode */
/** @typedef {import("./types").CanvasArea} CanvasArea */
/** @typedef {import("./types").GraphEdge} GraphEdge */

export const CARD_W = 252;
export const CARD_H = 104;
export const HGAP = 28;
export const VGAP = 44;
export const PAD = 24;
export const LABEL = 22;
export const MARGIN = 20;

/**
 * Spaces (and UNPLACED groups) with agents, in tree order, with their root agents.
 * A root's tab is named when its space has agents in more than one tab.
 * @param {Node[]} roots
 * @returns {{ groups: { id: string, label: string, branch: string | null, roots: { node: Node, tab: string | null }[] }[], empty: string[] }}
 */
function spacesOf(roots) {
  /** @type {{ id: string, label: string, branch: string | null, roots: { node: Node, tab: string | null }[] }[]} */
  const groups = [];
  /** @type {string[]} */
  const empty = [];
  /** @param {Node} n @param {string} prefix */
  const walk = (n, prefix) => {
    if (n.kind === "machine") { n.children.forEach((c) => walk(c, n.label === "LOCAL" ? "" : `${n.label.toLowerCase()} · `)); return; }
    if (n.kind !== "space") return;
    const label = `${prefix}${n.unplaced ? "unplaced" : n.label}`;
    if (!n.count) { empty.push(label); return; }
    /** @type {{ node: Node, tab: string | null }[]} */
    const rs = [];
    for (const c of n.children) {
      if (c.kind === "tab") for (const a of c.children) rs.push({ node: a, tab: c.label });
      else if (c.kind === "agent") rs.push({ node: c, tab: null });
    }
    groups.push({ id: n.id, label, branch: n.branch ?? null, roots: rs });
  };
  roots.forEach((r) => walk(r, ""));
  return { groups, empty };
}

/** Blocked or errored agents in a subtree. @param {Node} n @returns {number} */
const countBlocked = (n) => (n.status === "blocked" || n.status === "error" ? 1 : 0) + n.children.reduce((s, c) => s + countBlocked(c), 0);

/**
 * @param {Node[]} roots the tree (tree.js buildTree)
 * @param {{ from: string, to: string, count: number, last: number, text: string }[]} messages message edges (messages.js edges)
 * @param {number} width canvas width to wrap spaces at
 * @param {{ moved?: Record<string, { dx: number, dy: number }>, folded?: Set<string> }} [opts]
 * @returns {{ nodes: CanvasNode[], areas: CanvasArea[], edges: GraphEdge[], empty: string[], bounds: { w: number, h: number } }}
 */
export function layoutCanvas(roots, messages, width, opts = {}) {
  const moved = opts.moved ?? {};
  const folded = opts.folded ?? new Set();
  const { groups, empty } = spacesOf(roots);
  /** @param {Node} n */
  const kids = (n) => (folded.has(n.id) ? [] : n.children.filter((c) => c.kind === "agent"));
  /** @type {Map<Node, number>} */
  const widths = new Map();
  /** @param {Node} n @returns {number} */
  const measure = (n) => {
    const ks = kids(n);
    const w = ks.length ? Math.max(CARD_W, ks.reduce((s, k) => s + measure(k), 0) + HGAP * (ks.length - 1)) : CARD_W;
    widths.set(n, w);
    return w;
  };
  /** @param {Node} n @returns {number} */
  const depthOf = (n) => 1 + Math.max(0, ...kids(n).map(depthOf));

  /** @type {CanvasNode[]} */
  const nodes = [];
  /** @type {CanvasArea[]} */
  const areas = [];
  let x = MARGIN, y = MARGIN, rowH = 0;
  for (const g of groups) {
    const rootW = g.roots.map((r) => measure(r.node));
    const innerW = rootW.reduce((s, w) => s + w, 0) + HGAP * (g.roots.length - 1);
    const depth = Math.max(...g.roots.map((r) => depthOf(r.node)));
    const w = innerW + PAD * 2, h = PAD + LABEL + depth * CARD_H + (depth - 1) * VGAP + PAD;
    // Shelf packing: next to the last space, or a new row when it doesn't fit.
    if (x > MARGIN && x + w > width - MARGIN) { x = MARGIN; y += rowH + HGAP; rowH = 0; }
    const blocked = g.roots.reduce((s, r) => s + countBlocked(r.node), 0);
    areas.push({ id: g.id, label: g.label, branch: g.branch, x, y, w, h, count: g.roots.reduce((s, r) => s + r.node.count, 0), blocked });
    /** @param {Node} n @param {number} x0 @param {number} level @param {string | null} tab */
    const place = (n, x0, level, tab) => {
      const nw = widths.get(n);
      const off = moved[n.id] ?? { dx: 0, dy: 0 };
      nodes.push({
        id: n.id, x: x0 + (nw - CARD_W) / 2 + off.dx, y: y + PAD + LABEL + level * (CARD_H + VGAP) + off.dy, w: CARD_W, h: CARD_H,
        area: g.id, tab, folded: folded.has(n.id) && n.children.length > 0, hidden: n.count - 1,
      });
      const ks = kids(n);
      const total = ks.reduce((s, k) => s + widths.get(k), 0) + HGAP * (ks.length - 1);
      let cx = x0 + (nw - total) / 2;
      for (const k of ks) { place(k, cx, level + 1, null); cx += widths.get(k) + HGAP; }
    };
    let rx = x + PAD;
    g.roots.forEach((r, i) => { place(r.node, rx, 0, r.tab); rx += rootW[i] + HGAP; });
    x += w + HGAP;
    rowH = Math.max(rowH, h);
  }

  const at = new Map(nodes.map((n) => [n.id, n]));
  /** @type {GraphEdge[]} */
  const edges = [];
  /** @param {Node} n */
  const parents = (n) => {
    for (const c of kids(n)) {
      if (at.has(n.id) && at.has(c.id)) edges.push({ from: n.id, to: c.id, kind: "parent", count: 1, last: 0, text: null });
      parents(c);
    }
  };
  groups.forEach((g) => g.roots.forEach((r) => parents(r.node)));
  for (const m of messages) if (at.has(m.from) && at.has(m.to)) edges.push({ from: m.from, to: m.to, kind: "message", count: m.count, last: m.last, text: m.text });

  const right = Math.max(width, ...areas.map((a) => a.x + a.w + MARGIN), ...nodes.map((n) => n.x + n.w + MARGIN));
  const bottom = Math.max(MARGIN * 2, ...areas.map((a) => a.y + a.h + MARGIN), ...nodes.map((n) => n.y + n.h + MARGIN));
  return { nodes, areas, edges, empty, bounds: { w: right, h: bottom } };
}

/**
 * @typedef {{ x0: number, y0: number, c1x: number, c1y: number, c2x: number, c2y: number, x1: number, y1: number, mx: number, my: number }} Curve
 */

/** The cubic's point at t = 0.5. @param {Omit<Curve, "mx" | "my">} c @returns {Curve} */
const withMid = (c) => ({ ...c, mx: (c.x0 + 3 * c.c1x + 3 * c.c2x + c.x1) / 8, my: (c.y0 + 3 * c.c1y + 3 * c.c2y + c.y1) / 8 });

/** Parent → child: from the parent's bottom edge down into the child's top edge. @param {CanvasNode} a @param {CanvasNode} b @returns {Curve} */
export function parentCurve(a, b) {
  const x0 = a.x + a.w / 2, y0 = a.y + a.h, x1 = b.x + b.w / 2, y1 = b.y;
  const k = Math.max(16, Math.abs(y1 - y0) / 2);
  return withMid({ x0, y0, c1x: x0, c1y: y0 + k, c2x: x1, c2y: y1 - k, x1, y1 });
}

/**
 * A message: side to side when the cards face each other; top to bottom (off-centre, clear of the
 * parent arrow) when they're stacked; right sides with a bow outward when they overlap in a row.
 * `lane` offsets repeat pairs so they don't overlap.
 * @param {CanvasNode} a sender @param {CanvasNode} b receiver @param {number} [lane]
 * @returns {Curve}
 */
export function messageCurve(a, b, lane = 0) {
  const off = (lane % 2 ? 1 : -1) * Math.ceil(lane / 2) * 8;
  const ay = a.y + a.h / 2 + off, by = b.y + b.h / 2 + off;
  if (a.x + a.w + 8 < b.x) return withMid({ x0: a.x + a.w, y0: ay, c1x: a.x + a.w + 40, c1y: ay, c2x: b.x - 40, c2y: by, x1: b.x, y1: by });
  if (b.x + b.w + 8 < a.x) return withMid({ x0: a.x, y0: ay, c1x: a.x - 40, c1y: ay, c2x: b.x + b.w + 40, c2y: by, x1: b.x + b.w, y1: by });
  // Stacked (a parent and its child): top to bottom, off-centre so it clears the parent arrow.
  const lx = (lane % 2 ? -1 : 1) * Math.ceil(lane / 2) * 10;
  if (a.y >= b.y + b.h) {
    const x0 = a.x + a.w * 0.82 + lx, x1 = b.x + b.w * 0.82 + lx, y0 = a.y, y1 = b.y + b.h, k = Math.max(14, (y0 - y1) / 2);
    return withMid({ x0, y0, c1x: x0, c1y: y0 - k, c2x: x1, c2y: y1 + k, x1, y1 });
  }
  if (b.y >= a.y + a.h) {
    const x0 = a.x + a.w * 0.18 + lx, x1 = b.x + b.w * 0.18 + lx, y0 = a.y + a.h, y1 = b.y, k = Math.max(14, (y1 - y0) / 2);
    return withMid({ x0, y0, c1x: x0, c1y: y0 + k, c2x: x1, c2y: y1 - k, x1, y1 });
  }
  const edge = Math.max(a.x + a.w, b.x + b.w), bow = 36 + 14 * lane;
  return withMid({ x0: a.x + a.w, y0: ay, c1x: edge + bow, c1y: ay, c2x: edge + bow, c2y: by, x1: b.x + b.w, y1: by });
}

/** An arrowhead (triangle) at the curve's end, along its last control leg. @param {Curve} c @param {number} [size] @returns {[number, number][]} */
export function arrowhead(c, size = 6) {
  const dx = c.x1 - c.c2x, dy = c.y1 - c.c2y, len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  return [[c.x1, c.y1], [c.x1 - ux * size - uy * size / 2, c.y1 - uy * size + ux * size / 2], [c.x1 - ux * size + uy * size / 2, c.y1 - uy * size - ux * size / 2]];
}

/** How bright an edge is by how recent its last message: 2 hot (<5m), 1 warm (<30m), 0 cold. @param {number} last @param {number} now */
export const heat = (last, now) => (now - last < 5 * 60000 ? 2 : now - last < 30 * 60000 ? 1 : 0);

/**
 * The nearest card in a direction from another, for arrow keys: the candidate must lie that way,
 * and sideways distance counts double.
 * @param {CanvasNode[]} nodes @param {string | null} from @param {"left" | "right" | "up" | "down"} dir
 * @returns {string | null}
 */
export function nearest(nodes, from, dir) {
  const a = nodes.find((n) => n.id === from);
  if (!a) return nodes[0]?.id ?? null;
  const ax = a.x + a.w / 2, ay = a.y + a.h / 2;
  let best = null, score = Infinity;
  for (const n of nodes) {
    if (n.id === from) continue;
    const dx = n.x + n.w / 2 - ax, dy = n.y + n.h / 2 - ay;
    const main = dir === "right" ? dx : dir === "left" ? -dx : dir === "down" ? dy : -dy;
    const side = dir === "left" || dir === "right" ? Math.abs(dy) : Math.abs(dx);
    if (main <= 1) continue;
    const s = main + side * 2;
    if (s < score) { score = s; best = n.id; }
  }
  return best;
}
