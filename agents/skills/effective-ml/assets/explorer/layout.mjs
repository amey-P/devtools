// layout.mjs: positions for the visible cut, from ELK, and edge routes through the hierarchy.
//
// Each open container is laid out on its own (ELK SEPARATE_CHILDREN): layered left to right on the edges
// between its children, unconnected children packed in rows. An edge between two deep boxes counts in the
// container where their paths meet, between the two children it passes through, so crates line up by what
// they depend on and files inside a folder do too. Drawn edges route through the centres of the containers
// they leave and enter (hierarchical edge bundling): many edges between two folders share one trunk.
//
// `elkGraph`, `place` and `route` are pure; `layout` needs an ELK instance (window.ELK or elkjs in node).

export const HEADER = 30;
const PAD = 10;

/** Visible parent of every box in the cut (root's children point at "root"). */
export function parents(c) {
  const p = new Map();
  for (const [id, kids] of c.children) for (const k of kids) p.set(k, id);
  return p;
}

/** Chain from `id` up to root, `id` first. */
const chain = (parentOf, id) => {
  const out = [id];
  for (let p = parentOf.get(id); p != null; p = parentOf.get(p)) out.push(p);
  return out;
};

/** The container where `a` and `b` meet, and the child of it on each side. */
export function meet(parentOf, a, b) {
  const up = chain(parentOf, a);
  const down = chain(parentOf, b);
  const onB = new Set(down);
  const i = up.findIndex((x) => onB.has(x));
  const lca = up[i];
  return { lca, ca: up[i - 1], cb: down[down.indexOf(lca) - 1], up: up.slice(1, i), down: down.slice(1, down.indexOf(lca)) };
}

/**
 * ELK graph for the cut. `size(id)` → {width, height} for leaves; `header(id)` → minimum width of a container's
 * title. `edges` are lifted edges; stubs don't shape the layout.
 */
export function elkGraph(c, edges, { size, header = () => 120, aspect = 1.6 }) {
  const parentOf = parents(c);
  const projected = new Map();
  for (const e of edges) {
    if (e.stub) continue;
    const { lca, ca, cb } = meet(parentOf, e.from, e.to);
    if (!ca || !cb || ca === cb) continue;
    if (!projected.has(lca)) projected.set(lca, new Map());
    const k = `${ca}>${cb}`;
    const m = projected.get(lca);
    m.set(k, { id: `${lca}|${k}`, sources: [ca], targets: [cb], count: (m.get(k)?.count ?? 0) + e.count });
  }
  const opts = (ratio) => ({
    "elk.algorithm": "layered",
    "elk.direction": "RIGHT",
    "elk.edgeRouting": "ORTHOGONAL",
    "elk.aspectRatio": String(ratio),
    "elk.separateConnectedComponents": "true",
    "elk.spacing.componentComponent": "16",
    "elk.spacing.nodeNode": "12",
    "elk.layered.spacing.nodeNodeBetweenLayers": "28",
    "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  });
  const node = (id) => {
    const kids = c.children.get(id);
    if (!kids) return { id, ...size(id) };
    if (id === "root") return { id, children: kids.map(node), edges: [...(projected.get(id)?.values() ?? [])].map(({ count, ...e }) => e) };
    return {
      id,
      layoutOptions: {
        ...opts(1.6),
        "elk.padding": `[top=${HEADER},left=${PAD},bottom=${PAD},right=${PAD}]`,
        "elk.nodeSize.constraints": "MINIMUM_SIZE",
        "elk.nodeSize.minimum": `(${header(id)}, ${HEADER + 10})`,
      },
      children: kids.map(node),
      edges: [...(projected.get(id)?.values() ?? [])].map(({ count, ...e }) => e),
    };
  };
  const root = node("root");
  return { ...root, layoutOptions: { ...opts(aspect), "elk.padding": "[top=0,left=0,bottom=0,right=0]",
    "elk.hierarchyHandling": "SEPARATE_CHILDREN" } };
}

/** ELK result → absolute boxes: id → {x, y, w, h}. */
export function place(result) {
  const pos = new Map();
  const walk = (n, ox, oy) => {
    for (const k of n.children ?? []) {
      const x = ox + k.x, y = oy + k.y;
      pos.set(k.id, { x, y, w: k.width, h: k.height });
      walk(k, x, y);
    }
  };
  walk(result, 0, 0);
  return pos;
}

export async function layout(elk, graph) {
  return place(await elk.layout(graph));
}

const centre = (b) => [b.x + b.w / 2, b.y + b.h / 2];

/** Where the segment from the centre of box `b` toward `p` leaves the box. */
export function clip(b, p) {
  const [cx, cy] = centre(b);
  const dx = p[0] - cx, dy = p[1] - cy;
  if (!dx && !dy) return [cx, cy];
  const t = Math.min(dx ? b.w / 2 / Math.abs(dx) : Infinity, dy ? b.h / 2 / Math.abs(dy) : Infinity);
  return [cx + dx * Math.min(t, 1), cy + dy * Math.min(t, 1)];
}

/**
 * Control points for edge a → b: a, the containers it climbs out of, the ones it descends into, b. Ends sit on
 * the box borders. Feed them to a bundle curve.
 */
export function route(parentOf, pos, a, b) {
  const { up, down } = meet(parentOf, a, b);
  const mids = [...up, ...down.reverse()].map((id) => pos.get(id)).filter(Boolean).map(centre);
  const A = pos.get(a), B = pos.get(b);
  if (!A || !B) return null;
  const first = mids[0] ?? centre(B);
  const last = mids.at(-1) ?? centre(A);
  return [clip(A, first), ...mids, clip(B, last)];
}
