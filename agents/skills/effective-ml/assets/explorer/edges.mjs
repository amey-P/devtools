// edges.mjs: type edges lifted to the boxes on screen. Pure.
//
// Each end of an edge moves up to the box that stands for it (cut().rep). Edges that land on the same pair of
// boxes merge into one with a count. A type box many boxes point at is a hub: its incoming edges become stubs
// (drawn only on hover or select),
// so one shared type like `Money` does not pull forty lines across the page.

export const HUB = 8;
const MAX_LABELS = 6;

/** `canHub(id)`: which boxes may become hubs (types, not groups: edges between groups are the overview). */
export function lift(edges, rep, { hub = HUB, canHub = () => true } = {}) {
  const agg = new Map();
  for (const e of edges) {
    const a = rep.get(e.from), b = rep.get(e.to);
    if (!a || !b || a === b) continue;
    const id = `${a}>${b}`;
    if (!agg.has(id)) agg.set(id, { id, from: a, to: b, count: 0, labels: [], vias: new Set() });
    const x = agg.get(id);
    x.count++;
    x.vias.add(e.via);
    if (e.label && x.labels.length < MAX_LABELS && !x.labels.includes(e.label)) x.labels.push(e.label);
  }
  const list = [...agg.values()].map((x) => ({ ...x, vias: [...x.vias] }));
  const sources = new Map();
  for (const x of list) {
    if (!sources.has(x.to)) sources.set(x.to, new Set());
    sources.get(x.to).add(x.from);
  }
  const hubs = new Set([...sources].filter(([id, s]) => s.size >= hub && canHub(id)).map(([id]) => id));
  for (const x of list) x.stub = hubs.has(x.to);
  return list;
}
