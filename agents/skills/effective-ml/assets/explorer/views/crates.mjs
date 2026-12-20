// views/crates.mjs: the workspace altitude (#at=w). One box per crate, laid out as a DAG with the foundations at the
// bottom: a crate's layer is metrics.crates[].layer (what it depends on), and there is one edge per crate pair
// (metrics.coupling), stroked by its count. Each box says its types, its guard mix (the hatched share is open
// invariants) and its field kinds. Vendor leaks (a crate reaching into a vendored crate) are a distinct edge.
// Pure: sizes come from the caller (draw.mjs measures text).

import { twinCrates } from "../channels.mjs";

/** Most crate boxes the workspace view draws. The crates with the most types are kept; `hidden` counts the rest. */
export const MAX_CRATES = 10;

/** The crate boxes to draw, sorted by name, plus how many were left out. `keep(type)` is the filter the type tree
 *  applies (private, kinds, findings only): counts are the types a reader can see, the same as the crate frames. */
export function crateNodes(D, max = MAX_CRATES, keep = () => true) {
  const metrics = D.metrics ?? {};
  const visible = (name) => (D.types ?? []).filter((t) => t.crate === name && keep(t));
  const all = Object.keys(metrics.crates ?? {}).map((name) => ({ name, n: visible(name).length, layer: metrics.crates[name].layer }));
  const kept = [...all].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, max);
  const nodes = kept.sort((a, b) => a.name.localeCompare(b.name)).map(({ name, layer }) => {
    const own = visible(name);
    const m = (t) => metrics.types?.[t.id] ?? {};
    const kinds = {};
    for (const t of own) for (const f of m(t).fieldKinds ?? []) kinds[f.kind] = (kinds[f.kind] ?? 0) + 1;
    const mix = { open: 0, mixed: 0, private: 0, sealed: 0, neutral: 0, inv: own.filter((t) => m(t).openInv).length, total: own.length };
    for (const t of own) mix[m(t).guard ?? "neutral"]++;
    return { id: `crate:${name}`, crate: name, types: own.length, mix, kinds: Object.entries(kinds).map(([k, n]) => ({ k, n })), layer: layer ?? 0 };
  });
  return { nodes, hidden: all.length - nodes.length };
}

/** One edge per crate pair among the boxes drawn. Edges point from the dependant to the dependency. */
export function crateEdges(D, nodes) {
  const ids = new Set(nodes.map((n) => n.crate));
  const coupling = (D.metrics?.coupling ?? [])
    .filter((p) => ids.has(p.from) && ids.has(p.to) && p.from !== p.to)
    .map((p) => ({ id: `crate:${p.from}>${p.to}`, from: `crate:${p.from}`, to: `crate:${p.to}`, count: p.count, labels: [],
      vias: p.vendor ? ["vendor"] : [], cross: true, stub: false }));
  // Crates that state the same concepts: a dashed edge labelled with the number of twin pairs between them.
  const twins = twinCrates(D.metrics ?? {}).filter((p) => ids.has(p.a) && ids.has(p.b))
    .map((p) => ({ id: `twin:${p.a}|${p.b}`, from: `crate:${p.a}`, to: `crate:${p.b}`, count: p.count, labels: [], vias: [],
      cross: true, stub: false, cls: ["twin"], twin: true }));
  return [...coupling, ...twins];
}

/** The view: the same shape the tab views return (children, info, edges), so scene.mjs draws it. */
export function crateView(D, keep = () => true) {
  const { nodes, hidden } = crateNodes(D, MAX_CRATES, keep);
  const info = new Map(nodes.map((n) => [n.id, { role: "leaf", kind: "crate", crate: n.crate, title: n.crate,
    sub: `${n.types} types`, mix: n.mix, kinds: n.kinds, cls: ["crate"] }]));
  return { children: new Map([["root", nodes.map((n) => n.id)]]), info, edges: crateEdges(D, nodes), links: [], hidden, nodes };
}

/** The crates a crate links to, as stub boxes: {crate, count, vendor}, most links first. `vendor` is set when this
 *  crate reaches into the other one as a vendor leak. */
export function neighbourStubs(D, pkg) {
  const by = new Map();
  for (const p of D.metrics?.coupling ?? []) {
    if (p.from !== pkg && p.to !== pkg) continue;
    const other = p.from === pkg ? p.to : p.from;
    const cur = by.get(other) ?? { crate: other, count: 0, vendor: false };
    cur.count += p.count;
    cur.vendor ||= !!p.vendor && p.from === pkg;
    by.set(other, cur);
  }
  return [...by.values()].sort((a, b) => b.count - a.count || a.crate.localeCompare(b.crate));
}

/** ELK input for the view: foundations (the dependencies) are the sources, so the first layer sits at the bottom. */
export function crateGraph(view, size) {
  return {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered", "elk.direction": "UP", "elk.edgeRouting": "ORTHOGONAL", "elk.aspectRatio": "1.6",
      "elk.spacing.nodeNode": "28", "elk.layered.spacing.nodeNodeBetweenLayers": "72",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
    },
    children: [...view.info.keys()].map((id) => ({ id, ...size(view.info.get(id)) })),
    edges: view.edges.map((e) => ({ id: e.id, sources: [e.to], targets: [e.from] })),
  };
}
