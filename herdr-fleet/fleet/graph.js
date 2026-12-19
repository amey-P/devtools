// Fleet's canvas geometry: agents as cards, each space an area holding its agents, parents above
// children. Three layers of packing:
//  1. a block per root agent: its tidy tree, a wide fan of sub-agents wrapped into columns hung off
//     a trunk so one busy agent doesn't become a 2000px strip;
//  2. a space's blocks packed by a height-aware skyline packer at the width whose shape best suits
//     the view;
//  3. spaces packed onto the canvas by a skyline packer, in tree order, into the lowest gap.
// layoutSpace lays one space out alone (space-scoped mode), with stubs for messages that leave it.
// Pure (tested in Node); main.js draws it.

/** @typedef {import("./types").Node} Node */
/** @typedef {import("./types").CanvasNode} CanvasNode */
/** @typedef {import("./types").CanvasArea} CanvasArea */
/** @typedef {import("./types").GraphEdge} GraphEdge */
/** @typedef {import("./types").Stub} Stub */
/** @typedef {import("./types").OpenFootprint} OpenFootprint */
/** @typedef {import("./types").OpenRect} OpenRect */
/** @typedef {import("./types").MessageEdge} MessageEdge */
/** @typedef {{ moved?: Record<string, { dx: number, dy: number }>, folded?: Set<string>, open?: OpenFootprint }} LayoutOpts */

export const CARD_W = 252;
export const CARD_H = 104;
export const HGAP = 28;
export const VGAP = 48;
export const PAD = 24;
export const LABEL = 22;
export const MARGIN = 20;
export const SPACE_GAP = 32;
/** More sub-agents than this and they wrap into columns. */
export const MAX_FAN = 4;
/** Between cards stacked in a wrapped column, and the room its trunk takes on the left. */
export const STACK_GAP = 18;
export const TRUNK = 18;
export const OPEN_W = 460;
export const OPEN_MIN_H = 360;
export const OPEN_PAD = 8;
/** Stub chips: main.js draws one at left = x1 + STUB_CHIP_GAP, top = y1 - STUB_CHIP_H / 2, height STUB_CHIP_H, max width maxW. */
export const STUB_CHIP_H = 24;
export const STUB_CHIP_GAP = 4;
export const STUB_MAX_W = 190;
/** Narrowest chip to keep in the right-hand lane; below this the chip goes below the cards. */
export const STUB_MIN_W = 96;
export const STUB_LINK = 56;
export const STUB_MIN_LINK = 24;
export const STUB_BELOW_GAP = 12;

/** @typedef {{ id: string, label: string, branch: string | null, roots: { node: Node, tab: string | null }[] }} Group */

/**
 * Spaces (and UNPLACED groups) with agents, in tree order, with their root agents.
 * A root's tab is named when its space has agents in more than one tab.
 * @param {Node[]} roots
 * @returns {{ groups: Group[], empty: { id: string, label: string }[] }}
 */
export function spacesOf(roots) {
  /** @type {Group[]} */
  const groups = [];
  /** @type {{ id: string, label: string }[]} */
  const empty = [];
  /** @param {Node} n @param {string} prefix */
  const walk = (n, prefix) => {
    if (n.kind === "machine") { n.children.forEach((c) => walk(c, n.label === "LOCAL" ? "" : `${n.label.toLowerCase()} · `)); return; }
    if (n.kind !== "space") return;
    const label = `${prefix}${n.unplaced ? "unplaced" : n.label}`;
    if (!n.count) { empty.push({ id: n.id, label }); return; }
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

/** Blocked or errored agents in a subtree. @param {Node} n @param {string} state @returns {number} */
const countState = (n, state) => (n.status === state ? 1 : 0) + n.children.reduce((s, c) => s + countState(c, state), 0);

/**
 * A laid-out piece, in its own coordinates: its cards (the first is its root) and its parent links
 * (`trunk` set when the child hangs off a wrapped column's trunk).
 * @typedef {{ w: number, h: number, items: { node: Node, x: number, y: number }[], links: { from: string, to: string, trunk: number | null }[] }} Block
 */

/** Resolve the dossier's footprint size from the open option. @param {OpenFootprint | null | undefined} open @returns {{ id: string, w: number, h: number } | null} */
function openDims(open) {
  if (!open) return null;
  const w = open.w ?? OPEN_W;
  const wantH = (open.h && open.h > 0) ? open.h : (open.minH ?? OPEN_MIN_H);
  const cap = (open.maxH != null && open.maxH > 0) ? open.maxH : Infinity;
  const h = Math.max(0, Math.min(wantH, cap));
  return { id: open.id, w, h };
}

/**
 * The expanded dossier rect for a card, clamped inside `maxX` when finite.
 * @param {{ id: string, x: number, y: number } | null | undefined} card
 * @param {OpenFootprint | null | undefined} open
 * @param {number} [maxX]
 * @returns {OpenRect | null}
 */
export function openRectFor(card, open, maxX = Infinity) {
  if (!open || !card || open.id !== card.id) return null;
  const d = openDims(open);
  if (!d) return null;
  const { w, h } = d;
  const y = card.y;
  const x0 = card.x;
  const x = Number.isFinite(maxX)
    ? Math.max(OPEN_PAD, Math.min(x0, Math.max(OPEN_PAD, maxX - w - OPEN_PAD)))
    : x0;
  return { id: open.id, x, y, w, h };
}

/** @param {Block} b @param {number} dx @param {number} dy @returns {Block} */
const shift = (b, dx, dy) => ({
  w: b.w, h: b.h,
  items: b.items.map((i) => ({ node: i.node, x: i.x + dx, y: i.y + dy })),
  links: b.links.map((l) => ({ ...l, trunk: l.trunk == null ? null : l.trunk + dx })),
});

/**
 * Wrapped child columns under a root card: each column is a stack hung off a trunk on its left.
 * @param {Node} n @param {number} cardW @param {number} cardH @param {Block[][]} columns @param {number[]} colW @param {number} total @returns {Block}
 */
function wrappedColumns(n, cardW, cardH, columns, colW, total) {
  const w = Math.max(cardW, total);
  /** @type {Block} */
  const out = { w, h: cardH, items: [{ node: n, x: (w - cardW) / 2, y: 0 }], links: [] };
  const top = cardH + VGAP * 0.75;
  let cx = (w - total) / 2;
  columns.forEach((col, ci) => {
    let cy = top;
    for (const b of col) {
      const p = shift(b, cx + TRUNK, cy);
      out.items.push(...p.items); out.links.push({ from: n.id, to: b.items[0].node.id, trunk: cx + 4 }, ...p.links);
      cy += b.h + STACK_GAP;
    }
    out.h = Math.max(out.h, cy - STACK_GAP);
    cx += colW[ci] + HGAP;
  });
  return out;
}

/**
 * Packs children into as many columns as fit maxW (from startCols down to a single column).
 * @param {Node} n @param {Node[]} ks @param {(n: Node) => Node[]} kids @param {{ id: string, w: number, h: number } | null} open @param {number} cardW @param {number} cardH @param {number} maxW @param {number} startCols @returns {Block}
 */
function wrapChildren(n, ks, kids, open, cardW, cardH, maxW, startCols) {
  const maxCols = Math.max(1, Math.min(startCols, ks.length));
  for (let cols = maxCols; cols >= 1; cols--) {
    const childMaxW = Math.max(0, (maxW - HGAP * (cols - 1)) / cols - TRUNK);
    const bs = ks.map((k) => block(k, kids, open, childMaxW));
    const per = Math.ceil(bs.length / cols);
    /** @type {Block[][]} */
    const columns = [];
    for (let i = 0; i < bs.length; i += per) columns.push(bs.slice(i, i + per));
    const colW = columns.map((c) => TRUNK + Math.max(...c.map((b) => b.w)));
    const total = colW.reduce((s, w) => s + w, 0) + HGAP * (columns.length - 1);
    if (cols === 1 || total <= maxW + 1e-9) return wrappedColumns(n, cardW, cardH, columns, colW, total);
  }
  return wrappedColumns(n, cardW, cardH, [], [], 0);
}

/**
 * An agent and its visible sub-agents. Up to MAX_FAN children sit side by side under it; more
 * wrap into columns (about √n of them), each a stack hung off a trunk on its left.
 * `open` reserves an expanded dossier footprint for the matching agent card.
 * `maxW`, when finite, caps the block's width: rows that would exceed it wrap into trunked
 * columns, and dense fans use fewer columns (down to one) so a space-scoped view never clips.
 * @param {Node} n @param {(n: Node) => Node[]} kids @param {{ id: string, w: number, h: number } | null} [open] @param {number} [maxW] @returns {Block}
 */
export function block(n, kids, open = null, maxW = Infinity) {
  const ks = kids(n);
  const own = open && open.id === n.id ? open : null;
  const cardW = own ? own.w : CARD_W;
  const cardH = own ? own.h : CARD_H;
  /** @type {Block} */
  const out = { w: cardW, h: cardH, items: [{ node: n, x: 0, y: 0 }], links: [] };
  if (!ks.length) return out;
  const finiteMax = Number.isFinite(maxW);
  if (ks.length <= MAX_FAN) {
    const gapTotal = HGAP * (ks.length - 1);
    const perChild = finiteMax ? Math.max(0, (maxW - gapTotal) / ks.length) : Infinity;
    const bs = ks.map((k) => block(k, kids, open, perChild));
    const total = bs.reduce((s, b) => s + b.w, 0) + gapTotal;
    if (!finiteMax || total <= maxW + 1e-9) {
      out.w = Math.max(cardW, total);
      out.items[0].x = (out.w - cardW) / 2;
      let cx = (out.w - total) / 2;
      for (const b of bs) {
        const p = shift(b, cx, cardH + VGAP);
        out.items.push(...p.items); out.links.push({ from: n.id, to: b.items[0].node.id, trunk: null }, ...p.links);
        out.h = Math.max(out.h, cardH + VGAP + b.h);
        cx += b.w + HGAP;
      }
      return out;
    }
    const startCols = Math.min(MAX_FAN, Math.ceil(Math.sqrt(ks.length)));
    return wrapChildren(n, ks, kids, open, cardW, cardH, maxW, startCols);
  }
  if (!finiteMax) {
    const bs = ks.map((k) => block(k, kids, open));
    const cols = Math.min(MAX_FAN, Math.ceil(Math.sqrt(bs.length)));
    const per = Math.ceil(bs.length / cols);
    /** @type {Block[][]} */
    const columns = [];
    for (let i = 0; i < bs.length; i += per) columns.push(bs.slice(i, i + per));
    const colW = columns.map((c) => TRUNK + Math.max(...c.map((b) => b.w)));
    const total = colW.reduce((s, w) => s + w, 0) + HGAP * (columns.length - 1);
    return wrappedColumns(n, cardW, cardH, columns, colW, total);
  }
  const startCols = Math.min(MAX_FAN, Math.ceil(Math.sqrt(ks.length)));
  return wrapChildren(n, ks, kids, open, cardW, cardH, maxW, startCols);
}

/**
 * Packs blocks into rows, `k` to a row, in order. @param {Block[]} bs @param {number} k
 * @returns {{ w: number, h: number, at: { x: number, y: number }[] }}
 */
function rows(bs, k) {
  /** @type {{ x: number, y: number }[]} */
  const at = [];
  let y = 0, w = 0;
  for (let i = 0; i < bs.length; i += k) {
    const row = bs.slice(i, i + k);
    let x = 0, rh = 0;
    for (const b of row) { at.push({ x, y }); x += b.w + HGAP; rh = Math.max(rh, b.h); }
    w = Math.max(w, x - HGAP);
    y += rh + VGAP;
  }
  return { w, h: y - VGAP, at };
}

/**
 * Packs blocks by height-aware skyline (HGAP across, VGAP down), in input order.
 * @param {Block[]} bs @param {number} width
 * @returns {{ w: number, h: number, at: { x: number, y: number }[] }}
 */
function pack(bs, width) {
  const at = skyline(bs.map((b) => ({ w: b.w, h: b.h })), width, HGAP, VGAP);
  let w = 0, h = 0;
  bs.forEach((b, i) => { w = Math.max(w, at[i].x + b.w); h = Math.max(h, at[i].y + b.h); });
  return { w, h, at };
}

/**
 * A space's root blocks, packed by a height-aware skyline packer. "shape" (the overview, where
 * spaces pack together): the candidate width whose overall shape best suits the view (close to its
 * aspect, little empty room, never wider than it when that can be helped). "fill" (a space alone):
 * the full width, so the space reads like a page.
 * @param {Block[]} bs @param {number} maxW @param {number} aspect view width / height
 * @param {"shape" | "fill"} [how]
 * @returns {Block}
 */
export function interior(bs, maxW, aspect, how = "shape") {
  if (!bs.length) return { w: 0, h: 0, items: [], links: [] };
  /** @type {{ w: number, h: number, at: { x: number, y: number }[] }} */
  let best = null;
  if (how === "fill") {
    best = pack(bs, maxW);
  } else {
    const area = bs.reduce((s, b) => s + b.w * b.h, 0);
    const widest = Math.max(...bs.map((b) => b.w));
    let ws = [maxW, maxW * 0.8, maxW * 0.6, maxW * 0.45, widest]
      .filter((w) => w >= widest - 1e-9 && w <= maxW + 1e-9);
    if (!ws.length) ws = [maxW];
    let score = Infinity;
    for (const w of ws) {
      const r = pack(bs, w);
      const shape = Math.abs(Math.log(r.w / r.h / aspect));
      const waste = 1 - area / (r.w * r.h);
      const over = r.w > maxW ? 10 + (r.w - maxW) / Math.max(1, maxW) : 0;
      const sc = shape + waste + over;
      if (sc < score - 1e-9) { score = sc; best = r; }
    }
  }
  /** @type {Block} */
  const out = { w: best.w, h: best.h, items: [], links: [] };
  bs.forEach((b, i) => { const p = shift(b, best.at[i].x, best.at[i].y); out.items.push(...p.items); out.links.push(...p.links); });
  return out;
}

/**
 * Skyline packing: each rectangle, in input order, goes where its top would be lowest (then
 * leftmost) within `width`. `gap` is the horizontal gap (and vertical unless `gapY` is given).
 * Returns positions in the input's order.
 * @param {{ w: number, h: number }[]} rects @param {number} width @param {number} gap
 * @param {number} [gapY]
 * @returns {{ x: number, y: number }[]}
 */
export function skyline(rects, width, gap, gapY = gap) {
  const W = Math.max(width, ...rects.map((r) => r.w));
  /** @type {{ x: number, w: number, y: number }[]} */
  let sky = [{ x: 0, w: W, y: 0 }];
  /** @type {{ x: number, y: number }[]} */
  const out = new Array(rects.length);
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    let bx = 0, by = Infinity;
    for (const seg of sky) {
      const x = seg.x;
      if (x + r.w > W + 0.5) continue;
      const y = Math.max(...sky.filter((s) => s.x < x + r.w && s.x + s.w > x).map((s) => s.y));
      if (y < by || (y === by && x < bx)) { by = y; bx = x; }
    }
    out[i] = { x: bx, y: by };
    const top = by + r.h + gapY, x0 = bx, x1 = bx + r.w + gap;
    /** @type {{ x: number, w: number, y: number }[]} */
    const next = [];
    for (const s of sky) {
      if (s.x + s.w <= x0 || s.x >= x1) { next.push(s); continue; }
      if (s.x < x0) next.push({ x: s.x, w: x0 - s.x, y: s.y });
      if (s.x + s.w > x1) next.push({ x: x1, w: s.x + s.w - x1, y: s.y });
    }
    next.push({ x: x0, w: Math.min(x1, W) - x0, y: top });
    sky = next.filter((s) => s.w > 0).sort((a, b) => a.x - b.x);
  }
  return out;
}

/**
 * Turns placed blocks into cards and edges, applying moved offsets, and adds message edges.
 * @param {{ block: Block, x: number, y: number, area: string, tabs: Map<string, string | null> }[]} placed
 * @param {MessageEdge[]} messages @param {LayoutOpts} opts
 * @param {{ id: string, w: number, h: number } | null} [open]
 */
function realize(placed, messages, opts, open = null) {
  const moved = opts.moved ?? {};
  const folded = opts.folded ?? new Set();
  /** @type {CanvasNode[]} */
  const nodes = [];
  /** @type {GraphEdge[]} */
  const edges = [];
  for (const p of placed) {
    for (const it of p.block.items) {
      const off = moved[it.node.id] ?? { dx: 0, dy: 0 };
      const own = open && open.id === it.node.id ? open : null;
      nodes.push({
        id: it.node.id, x: p.x + it.x + off.dx, y: p.y + it.y + off.dy, w: own ? own.w : CARD_W, h: own ? own.h : CARD_H, area: p.area,
        tab: p.tabs.get(it.node.id) ?? null, folded: folded.has(it.node.id) && it.node.children.length > 0, hidden: it.node.count - 1,
      });
    }
    for (const l of p.block.links) edges.push({ from: l.from, to: l.to, kind: "parent", count: 1, last: 0, text: null, trunk: l.trunk == null ? null : p.x + l.trunk });
  }
  const at = new Set(nodes.map((n) => n.id));
  for (const m of messages) if (at.has(m.from) && at.has(m.to)) edges.push({ from: m.from, to: m.to, kind: "message", count: m.count, last: m.last, text: m.text, trunk: null });
  return { nodes, edges };
}

/** @param {LayoutOpts} opts */
const kidsOf = (opts) => {
  const folded = opts.folded ?? new Set();
  return (/** @type {Node} */ n) => (folded.has(n.id) ? [] : n.children.filter((c) => c.kind === "agent"));
};

/**
 * The overview: every space with agents, packed onto one canvas.
 * @param {Node[]} roots the tree (tree.js buildTree)
 * @param {MessageEdge[]} messages message edges (messages.js edges)
 * @param {number} width the view's width
 * @param {LayoutOpts & { height?: number }} [opts] `height`: the view's height, for `fits` and shapes
 * @returns {{ nodes: CanvasNode[], areas: CanvasArea[], edges: GraphEdge[], empty: { id: string, label: string }[], bounds: { w: number, h: number }, fits: boolean, open: OpenRect | null }}
 */
export function layoutCanvas(roots, messages, width, opts = {}) {
  const height = opts.height ?? width * 0.6;
  const openOpt = opts.open;
  const resolved = openDims(openOpt);
  // Fits is always computed from the closed layout so opening a card never flips auto-scope.
  const closedFits = resolved ? layoutCanvas(roots, messages, width, { ...opts, open: undefined }).fits : null;
  const kids = kidsOf(opts);
  const { groups, empty } = spacesOf(roots);
  const avail = width - MARGIN * 2;
  const aspect = Math.max(0.5, width / Math.max(1, height));
  const inner = groups.map((g) => interior(g.roots.map((r) => block(r.node, kids, resolved)), avail - PAD * 2, aspect));
  const boxes = inner.map((b) => ({ w: b.w + PAD * 2, h: b.h + PAD * 2 + LABEL }));
  const spots = skyline(boxes, avail, SPACE_GAP);
  /** @type {CanvasArea[]} */
  const areas = groups.map((g, i) => ({
    id: g.id, label: g.label, branch: g.branch, x: MARGIN + spots[i].x, y: MARGIN + spots[i].y, w: boxes[i].w, h: boxes[i].h,
    count: g.roots.reduce((s, r) => s + r.node.count, 0),
    blocked: g.roots.reduce((s, r) => s + countState(r.node, "blocked"), 0),
    error: g.roots.reduce((s, r) => s + countState(r.node, "error"), 0),
  }));
  const { nodes, edges } = realize(groups.map((g, i) => ({
    block: inner[i], x: areas[i].x + PAD, y: areas[i].y + PAD + LABEL, area: g.id, tabs: new Map(g.roots.map((r) => [r.node.id, r.tab])),
  })), messages, opts, resolved);
  const cw = Math.max(0, ...areas.map((a) => a.x + a.w + MARGIN), ...nodes.map((n) => n.x + n.w + MARGIN));
  const ch = Math.max(0, ...areas.map((a) => a.y + a.h + MARGIN), ...nodes.map((n) => n.y + n.h + MARGIN));
  const insideTopLeft = Math.min(0, ...areas.map((a) => a.x), ...nodes.map((n) => n.x)) >= 0
    && Math.min(0, ...areas.map((a) => a.y), ...nodes.map((n) => n.y)) >= 0;
  let right = Math.max(width, cw, ...nodes.map((n) => n.x + n.w + MARGIN));
  let bottom = Math.max(MARGIN * 2, ch, ...nodes.map((n) => n.y + n.h + MARGIN));
  /** @type {OpenRect | null} */
  let open = null;
  if (resolved) {
    const selected = nodes.find((n) => n.id === resolved.id);
    if (selected) {
      open = openRectFor(selected, openOpt, right);
      if (open) {
        selected.x = open.x; selected.y = open.y; selected.w = open.w; selected.h = open.h;
        right = Math.max(right, open.x + open.w + MARGIN);
        bottom = Math.max(bottom, open.y + open.h + MARGIN);
        // Re-evaluate against the final plane bounds.
        open = openRectFor(selected, openOpt, right);
        selected.x = open.x; selected.y = open.y; selected.w = open.w; selected.h = open.h;
        right = Math.max(right, open.x + open.w + MARGIN);
        bottom = Math.max(bottom, open.y + open.h + MARGIN);
      }
    }
  }
  const fits = resolved ? closedFits : insideTopLeft && cw <= width && ch <= height;
  return { nodes, areas, edges, empty, bounds: { w: right, h: bottom }, fits, open };
}

/**
 * One space alone, for the space-scoped mode: its agents at full size and, for messages to or
 * from agents elsewhere, stubs that end in a chip naming the other side. Chips sit right of the
 * cards when the lane fits STUB_MIN_W, otherwise stacked below the card lane; each stub carries
 * `maxW` so the chip rect ([x1 + STUB_CHIP_GAP, y1 - STUB_CHIP_H / 2], width maxW) stays inside
 * the viewport width.
 * @param {Node[]} roots @param {string} spaceId @param {MessageEdge[]} messages @param {number} width
 * @param {LayoutOpts & { height?: number }} [opts]
 * @returns {{ nodes: CanvasNode[], edges: GraphEdge[], stubs: Stub[], bounds: { w: number, h: number }, group: Group | null, open: OpenRect | null }}
 */
export function layoutSpace(roots, spaceId, messages, width, opts = {}) {
  const height = opts.height ?? width * 0.6;
  const openOpt = opts.open;
  const resolved = openDims(openOpt);
  const kids = kidsOf(opts);
  const { groups } = spacesOf(roots);
  const g = groups.find((x) => x.id === spaceId) ?? null;
  if (!g) return { nodes: [], edges: [], stubs: [], bounds: { w: width, h: height }, group: null, open: null };
  // Where every agent lives in the full tree, even when folded: names the far end of a stub and
  // supplies the parent chain that anchors a folded descendant on its visible ancestor.
  /** @type {Map<string, Group>} */
  const home = new Map();
  /** @type {Map<string, string | null>} */
  const parents = new Map();
  /** @param {Node} n @param {Group} grp @param {string | null} parent */
  const mark = (n, grp, parent) => {
    if (n.kind !== "agent") { n.children.forEach((c) => mark(c, grp, parent)); return; }
    home.set(n.id, grp);
    parents.set(n.id, parent);
    n.children.forEach((c) => mark(c, grp, n.id));
  };
  groups.forEach((grp) => grp.roots.forEach((r) => mark(r.node, grp, null)));
  // A message is a stub when exactly one endpoint belongs to the shown space and the other has a
  // known space. Space membership comes from the full tree, so folding never drops a stub.
  /** @param {MessageEdge} m @returns {{ local: string, far: string, out: boolean, grp: Group } | null} */
  const crossOf = (m) => {
    const fromGrp = home.get(m.from), toGrp = home.get(m.to);
    const inFrom = fromGrp?.id === g.id, inTo = toGrp?.id === g.id;
    if (inFrom === inTo) return null;
    const local = inFrom ? m.from : m.to, far = inFrom ? m.to : m.from;
    const grp = inFrom ? toGrp : fromGrp;
    return grp ? { local, far, out: inFrom, grp } : null;
  };
  const hasStub = messages.some((m) => crossOf(m) !== null);
  const stubW = hasStub ? STUB_MAX_W : 0;
  const avail = Math.max(0, width - MARGIN * 2);
  const b = interior(g.roots.map((r) => block(r.node, kids, resolved, avail)), Math.max(0, avail - stubW), 1, "fill");
  const { nodes, edges } = realize([{ block: b, x: MARGIN, y: MARGIN + LABEL, area: g.id, tabs: new Map(g.roots.map((r) => [r.node.id, r.tab])) }], messages, opts, resolved);
  const at = new Map(nodes.map((n) => [n.id, n]));
  const selected = resolved ? at.get(resolved.id) ?? null : null;
  let right0 = Math.max(width, MARGIN + b.w + MARGIN, ...nodes.map((n) => n.x + n.w + MARGIN));
  /** @type {OpenRect | null} */
  let open = null;
  if (selected && openOpt) {
    open = openRectFor(selected, openOpt, right0);
    if (open) { selected.x = open.x; selected.y = open.y; selected.w = open.w; selected.h = open.h; }
  }
  /** @type {Map<string, { grouped: boolean, local: string, far: string, space: string, spaceLabel: string, out: boolean, count: number, last: number, text: string, latest: import("./types").Message, position: number }>} */
  const byPair = new Map();
  for (const m of messages) {
    const cr = crossOf(m);
    if (!cr) continue;
    // A folded descendant borrows the nearest visible ancestor that still draws it; a folded
    // agent that is drawn itself anchors its own stub.
    let local = cr.local;
    /** @type {Set<string>} */
    const seen = new Set();
    while (local && !at.has(local) && !seen.has(local)) {
      seen.add(local);
      local = parents.get(local) ?? "";
    }
    if (!local || !at.has(local)) continue;
    const key = `${local}\u0000${cr.far}`;
    const prev = byPair.get(key);
    if (prev) {
      prev.grouped = true;
      prev.count += m.count;
      if (m.last > prev.last || (m.last === prev.last && m.position > prev.position)) {
        prev.last = m.last;
        prev.text = m.text;
        prev.out = cr.out;
        prev.latest = m.latest;
        prev.position = m.position;
      }
    } else {
      byPair.set(key, { grouped: local !== cr.local || m.latest?.kind === "note", local, far: cr.far, space: cr.grp.id, spaceLabel: cr.grp.label, out: cr.out, count: m.count, last: m.last, text: m.text, latest: m.latest, position: m.position });
    }
  }
  // Place chips inside the viewport width: right of every card when a useful lane fits, else
  // stacked in a lane below all cards and the plane grows down to include them.
  const cardRight = Math.max(0, ...nodes.map((n) => n.x + n.w));
  const cardsBottom = Math.max(0, ...nodes.map((n) => n.y + n.h));
  const rightLimit = width - MARGIN;
  const lane = rightLimit - cardRight;
  const horizontal = lane >= STUB_MIN_W + STUB_MIN_LINK + STUB_CHIP_GAP;
  const gap = horizontal && lane - STUB_CHIP_GAP - STUB_MIN_W >= STUB_LINK ? STUB_LINK : STUB_MIN_LINK;
  const chipX1 = horizontal ? cardRight + gap : MARGIN + STUB_CHIP_GAP;
  const chipMaxW = Math.max(0, Math.min(STUB_MAX_W, rightLimit - (chipX1 + STUB_CHIP_GAP)));
  const belowY1 = cardsBottom + STUB_BELOW_GAP + STUB_CHIP_H / 2;
  /** @type {Stub[]} */
  const stubs = [];
  for (const s of byPair.values()) {
    const c = at.get(s.local);
    if (!c) continue;
    stubs.push({ ...s, x0: c.x + c.w, y0: c.y + c.h / 2, x1: chipX1, y1: horizontal ? c.y + c.h / 2 : belowY1, maxW: chipMaxW });
  }
  // Stack chips so they don't collide.
  stubs.sort((a, b) => a.y1 - b.y1);
  for (let i = 1; i < stubs.length; i++) stubs[i].y1 = Math.max(stubs[i].y1, stubs[i - 1].y1 + STUB_CHIP_H);
  let right = Math.max(
    width,
    MARGIN + b.w + MARGIN,
    ...nodes.map((n) => n.x + n.w + MARGIN),
    ...stubs.map((s) => s.x1 + STUB_CHIP_GAP + (s.maxW ?? STUB_MAX_W) + MARGIN),
  );
  let bottom = Math.max(
    height,
    MARGIN + LABEL + b.h + MARGIN,
    ...nodes.map((n) => n.y + n.h + MARGIN),
    ...stubs.map((s) => s.y1 + STUB_CHIP_H / 2 + MARGIN),
  );
  if (open) {
    right = Math.max(right, open.x + open.w + MARGIN);
    bottom = Math.max(bottom, open.y + open.h + MARGIN);
    if (selected && openOpt) {
      open = openRectFor(selected, openOpt, right);
      if (open) {
        selected.x = open.x; selected.y = open.y; selected.w = open.w; selected.h = open.h;
        right = Math.max(right, open.x + open.w + MARGIN);
        bottom = Math.max(bottom, open.y + open.h + MARGIN);
      }
    }
  }
  return { nodes, edges, stubs, bounds: { w: right, h: bottom }, group: g, open };
}

/** The bends of a wrapped child's link: down from the parent, along to its column's trunk, down the trunk, into the child's left side. @param {CanvasNode} a @param {CanvasNode} b @param {number} trunk @returns {[number, number][]} */
export function elbow(a, b, trunk) {
  const x0 = a.x + a.w / 2, y0 = a.y + a.h, yb = y0 + VGAP * 0.375, y1 = b.y + b.h / 2;
  return [[x0, y0], [x0, yb], [trunk, yb], [trunk, y1], [b.x, y1]];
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
