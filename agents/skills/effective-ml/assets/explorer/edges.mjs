// edges.mjs: type edges lifted to the boxes on screen. Pure.
//
// Each end of an edge moves up to the box that stands for it (cut().rep). Edges that land on the same pair of
// boxes merge into one with a count; edges that land inside one box are counted on that box as `internal`.
// A type box that many boxes point at is a hub: its incoming edges become stubs (drawn only on hover or select),
// so one shared type like `Money` does not pull forty lines across the page.

export const HUB = 8;
const MAX_LABELS = 6;

/** `canHub(id)`: which boxes may become hubs (types, not groups: edges between groups are the overview). */
export function lift(edges, rep, { hub = HUB, keep = new Set(), canHub = () => true } = {}) {
  const agg = new Map();
  const internal = new Map();
  for (const e of edges) {
    const a = rep.get(e.from), b = rep.get(e.to);
    if (!a || !b) continue;
    if (a === b) { internal.set(a, (internal.get(a) ?? 0) + 1); continue; }
    const id = `${a}>${b}`;
    if (!agg.has(id)) agg.set(id, { id, from: a, to: b, count: 0, labels: [], vias: new Set(), cross: false, pairs: [] });
    const x = agg.get(id);
    x.count++;
    x.cross ||= !!e.cross;
    x.vias.add(e.via);
    x.pairs.push([e.from, e.to]);
    if (e.label && e.label !== "=" && x.labels.length < MAX_LABELS && !x.labels.includes(e.label)) x.labels.push(e.label);
  }
  const list = [...agg.values()].map((x) => ({ ...x, vias: [...x.vias] }));
  const sources = new Map();
  for (const x of list) {
    if (!sources.has(x.to)) sources.set(x.to, new Set());
    sources.get(x.to).add(x.from);
  }
  const hubs = new Set([...sources].filter(([id, s]) => s.size >= hub && canHub(id)).map(([id]) => id));
  for (const x of list) x.stub = hubs.has(x.to) && !keep.has(x.to) && !keep.has(x.from);
  const indeg = new Map([...sources].map(([id, s]) => [id, s.size]));
  return { edges: list, internal, hubs, indeg };
}

/**
 * The lifted edges that touch something inside a file (`inside(id)`): a file's view shows its own relations, not
 * every link between the rest of the workspace. Pure.
 */
export function touching(edges, inside) {
  return edges.filter((e) => inside(e.from) || inside(e.to));
}
