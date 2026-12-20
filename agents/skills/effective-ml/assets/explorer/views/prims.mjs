// views/prims.mjs: the primitives tab. Each bare primitive ⊃ the aliases over it ⊃ the fields that hold it.
// One primitive held by many fields under different names is an S4/S5 lead. Pure.

import { nodes, makeTree } from "../tree.mjs";
import { groupInfo } from "../scene.mjs";

export const noun = "field";

export function build(X, types) {
  const shown = new Set(types.map((t) => t.id));
  const { m, add } = nodes();
  for (const { prim, uses } of X.D.prims ?? []) {
    const mine = uses.filter((u) => shown.has(u.owner));
    if (!mine.length) continue;
    const pid = `prim:${prim}`;
    add(pid, "prim", prim, "root", { prim });
    mine.forEach((u, i) => {
      const parent = u.via ? add(`${pid}:${u.via}`, "alias", `type ${X.byId.get(u.via)?.name}`, pid, { type: u.via }).id : pid;
      add(`${pid}:f${i}`, "field", u.at, parent, { leaf: true, type: u.owner, crate: X.byId.get(u.owner)?.crate });
    });
  }
  // Root keeps the fan-in order graph.mjs gave (most uses first); aliases before bare fields.
  const tree = makeTree(m, (a, b) => (a.kind === "prim" ? 0 : a.leaf - b.leaf));
  return { tree, edges: [], empty: !tree.get("root").children.length && "no bare primitives in view" };
}

export const container = (X, tree, id) => info(tree, id, true);
export const closed = (X, tree, id) => info(tree, id, false);
function info(tree, id, open) {
  const n = tree.get(id);
  return { ...groupInfo(n, { open, noun }), prim: n.prim, target: n.type };
}

export function leaf(X, tree, id) {
  const n = tree.get(id);
  return { kind: "field", title: n.label, sub: n.crate, target: n.type, cls: ["field"] };
}
