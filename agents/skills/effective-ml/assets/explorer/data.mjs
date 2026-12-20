// data.mjs: the payload graph.mjs embeds, indexed for lookups. Pure: no DOM, imported by node tests too.
//
// Payload: {crate, crates, types, edges, prims, smells, findings, diff}. Edges join type ids (A holds B).

export const SEV = { blocking: 0, should: 1, consider: 2 };

const groupBy = (xs, key) => {
  const m = new Map();
  for (const x of xs) {
    const k = key(x);
    if (k == null) continue;
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
};

/** Lookups over the payload. `worst` is the most severe live finding on a type; `flagged` = finding or smell. */
export function index(D) {
  const byId = new Map(D.types.map((t) => [t.id, t]));
  const findingsOf = groupBy(D.findings ?? [], (f) => f.owner);
  const smellsOf = groupBy(D.smells ?? [], (s) => s.owner);
  const live = (f) => f.verdict !== "veto";
  const liveFindings = (id) => (findingsOf.get(id) ?? []).filter(live);
  const worst = (id) => liveFindings(id).map((f) => f.severity).sort((a, b) => SEV[a] - SEV[b])[0] ?? null;
  const flagged = (id) => liveFindings(id).length > 0 || smellsOf.has(id);

  const out = groupBy(D.edges, (e) => e.from);
  const into = groupBy(D.edges, (e) => e.to);
  const adj = new Map();
  for (const e of D.edges) {
    for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) {
      if (!adj.has(a)) adj.set(a, new Set());
      adj.get(a).add(b);
    }
  }
  const neighbours = (id) => [...(adj.get(id) ?? [])];
  const degree = (id) => adj.get(id)?.size ?? 0;

  /** Which types to keep when a file shows only some: worst finding, then flagged, then most connected. */
  const rank = (a, b) => (SEV[worst(a)] ?? 9) - (SEV[worst(b)] ?? 9) || flagged(b) - flagged(a) || degree(b) - degree(a);

  const crates = D.crates?.length ? D.crates : [...new Set(D.types.map((t) => t.crate))];
  return { D, byId, findingsOf, smellsOf, live, liveFindings, worst, flagged, out, into, neighbours, degree, rank,
    crates, multi: crates.length > 1 };
}

/** Type ids within `depth` hops of `id`, keeping only types `passes` accepts. */
export function neighbourhood(X, id, depth, passes = () => true) {
  const seen = new Set([id]);
  let frontier = [id];
  for (let d = 0; d < depth; d++) {
    frontier = frontier.flatMap(X.neighbours).filter((n) => !seen.has(n) && passes(X.byId.get(n)));
    frontier.forEach((n) => seen.add(n));
  }
  return seen;
}
