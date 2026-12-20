// views/enums.mjs: the enum-states tab. crate ⊃ enum ⊃ variant, each variant with its payload; a variant that
// holds another enum in view links to it. Pure.

import { nodes, makeTree } from "../tree.mjs";
import { groupInfo } from "../scene.mjs";

export const noun = "variant";

const payload = (v) => v.fields.map((f) => (/^\d+$/.test(f.name) ? f.ty : `${f.name}: ${f.ty}`)).join(", ");
const clip = (s, n = 56) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export function build(X, types) {
  const { m, add } = nodes();
  const edges = [];
  const enums = types.filter((t) => t.kind === "enum");
  const inView = new Set(enums.map((t) => t.id));
  for (const t of enums) {
    const crate = add(`c:${t.crate}`, "crate", t.crate, "root").id;
    add(t.id, "enum", t.name, crate, { ownWorst: X.worst(t.id), ownFlag: X.hasFinding(t.id), type: t.id });
    for (const v of t.variants) {
      const vid = `${t.id}::${v.name}`;
      add(vid, "variant", v.name, t.id, { leaf: true, payload: clip(payload(v)), type: t.id });
      for (const f of v.fields) for (const r of f.refs ?? []) {
        if (inView.has(r) && r !== t.id) edges.push({ from: vid, to: r, via: "variant", label: f.name });
      }
    }
  }
  return { tree: makeTree(m, (a, b) => (a.kind === "crate" ? a.label.localeCompare(b.label) : 0)), edges, empty: !enums.length && "no enums in view" };
}

/** An enum, open or closed, is its type: clicking it selects the type. */
export const container = (X, tree, id) => enumInfo(tree, id, true);
export const closed = (X, tree, id, L) => enumInfo(tree, id, false, L.internal.get(id));
function enumInfo(tree, id, open, internal) {
  const n = tree.get(id);
  return { ...groupInfo(n, { open, internal, noun }), target: n.type };
}

export function leaf(X, tree, id) {
  const n = tree.get(id);
  return { kind: "variant", title: n.label, sub: n.payload, target: n.type, cls: ["variant"] };
}
