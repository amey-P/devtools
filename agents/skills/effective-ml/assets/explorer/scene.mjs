// Turn the disclosed part of the tree into boxes, then position and route them for the renderer.

import { isChip } from "./disclose.mjs";
import { route, parents } from "./layout.mjs";

function groupInfo(n, open) {
  return { role: open ? "container" : "leaf", kind: n.kind, title: n.label, sub: `${n.size} ${n.size === 1 ? "type" : "types"}`,
    group: n.id, cls: [n.kind, !open && "closed"] };
}

export function viewOf(types, tree, cut, lifted) {
  const info = new Map();
  for (const id of cut.containers) info.set(id, groupInfo(tree.get(id), true));
  for (const id of cut.leaves) {
    if (isChip(id)) {
      const { file, hidden } = cut.chips.get(id);
      info.set(id, { role: "leaf", kind: "chip", title: `+${hidden} more`, sub: "List types", group: file, cls: ["chip"] });
    } else if (tree.isGroup(id)) {
      info.set(id, groupInfo(tree.get(id), false));
    } else {
      const t = types.get(id);
      info.set(id, { role: "leaf", kind: "type", title: t.name, sub: t.kind, target: id, cls: [t.kind] });
    }
  }
  return { children: cut.children, info, edges: lifted };
}

/** Boxes and edge routes for a laid-out view. `from` gives entering boxes a start: where their nearest
 *  ancestor stood before, so opening a group grows out of it. */
export function toScene(view, pos, { from = new Map() } = {}) {
  const parentOf = parents(view);
  const depth = (id) => { let d = 0; for (let p = parentOf.get(id); p && p !== "root"; p = parentOf.get(p)) d++; return d; };
  const start = (id) => {
    for (let a = id; a && a !== "root"; a = parentOf.get(a)) if (from.has(a)) return from.get(a);
    return null;
  };
  const boxes = [];
  for (const [id, inf] of view.info) {
    const b = pos.get(id);
    if (!b) continue;
    boxes.push({ id, ...inf, ...b, depth: depth(id), cls: (inf.cls ?? []).filter(Boolean), from: start(id) });
  }
  boxes.sort((a, b) => a.depth - b.depth);
  const edges = [];
  for (const e of view.edges ?? []) {
    const points = route(parentOf, pos, e.from, e.to);
    if (!points) continue;
    edges.push({ ...e, points, width: Math.min(2.8, 1 + 0.5 * Math.log2(e.count)), cls: [e.stub && "stub", ...e.vias].filter(Boolean) });
  }
  return { boxes, edges };
}
