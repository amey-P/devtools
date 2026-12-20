// views/types.mjs: the composition tab. crate ⊃ folder ⊃ file ⊃ type; edges are "A holds B". Each type box says
// what the channels say (channels.mjs): guard fill, invariant hatch, glyph, reach size, field strip; a closed group
// shows its guard mix. Pure.

import { buildTree } from "../tree.mjs";
import { groupInfo } from "../scene.mjs";
import { guardClass, kindGlyph, stripCells, reachCount, reachScale, maxReach, mixOf, dupLinks, twinsOf } from "../channels.mjs";

export const noun = "type";
export const hubs = true;

export const build = (X, types) => ({ tree: buildTree(types, X), edges: X.D.edges });

/** Same-concept links for the types on screen (scene.mjs draws the ones whose ends are both visible). */
export const links = (X) => dupLinks(X.D.metrics);

export function leaf(X, tree, id, L) {
  const t = X.byId.get(id);
  const m = X.D.metrics?.types?.[id];
  const nf = X.liveFindings(id).length;
  const diff = X.D.diff?.[id];
  const max = X.D.metrics ? maxReach(X.D.types ?? [], X.D.metrics) : 1;
  const twins = twinsOf(X.D.metrics, id);
  return {
    kind: "type",
    title: `${t.name}${t.invariants?.length ? " ◆" : ""}${twins.length ? " ⧉" : ""}`,
    tip: twins.length ? `same concept in ${twins.map((w) => `${X.byId.get(w.id)?.name ?? w.id} (${w.jaccard == null ? "same name" : `${Math.round(w.jaccard * 100)}% fields`})`).join(", ")}` : "",
    sub: [nf && `⚑${nf}`, L.hubs.has(id) && `← ${L.indeg.get(id)}`].filter(Boolean).join(" · "),
    glyph: kindGlyph(t.kind),
    target: id,
    scale: reachScale(reachCount(m), max),
    strip: stripCells(m?.fieldKinds ?? []),
    cls: [guardClass(m?.guard), m?.openInv && "inv", t.vis === "private" && "private",
      X.worst(id) ? `sev-${X.worst(id)}` : null, diff && diff !== "same" && diff, L.hubs.has(id) && "hub"],
  };
}

/** A closed group: its header text plus the guard mix of the types inside it. */
export function closed(X, tree, id, L) {
  const n = tree.get(id);
  const mix = mixOf(X.D.metrics, tree.leavesUnder(id));
  return { ...groupInfo(n, { open: false, internal: L.internal.get(id), noun }), mix };
}
