// views/types.mjs: the composition tab. crate ⊃ folder ⊃ file ⊃ type; edges are "A holds B". Pure.

import { buildTree } from "../tree.mjs";

export const noun = "type";
export const hubs = true;

export const build = (X, types) => ({ tree: buildTree(types, X), edges: X.D.edges });

export function leaf(X, tree, id, L) {
  const t = X.byId.get(id);
  const nf = X.liveFindings(id).length;
  const diff = X.D.diff?.[id];
  return {
    kind: "type",
    title: `${t.name}${t.invariants?.length ? " ◆" : ""}`,
    sub: [t.kind, nf && `⚑${nf}`, L.hubs.has(id) && `← ${L.indeg.get(id)}`].filter(Boolean).join(" · "),
    target: id,
    cls: [t.kind, t.vis === "private" && "private", X.worst(id) ? `sev-${X.worst(id)}` : X.smellsOf.has(id) && "smell",
      diff && diff !== "same" && diff, L.hubs.has(id) && "hub"],
  };
}
