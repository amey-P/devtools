// scene.mjs: a tab's tree, cut to the budget, as boxes with words on them; then, once laid out, as shapes to
// draw. Pure.
//
// Each tab is a view module (views/types.mjs, views/enums.mjs, views/prims.mjs) with
//   build(X, types) → {tree, edges, noun}     the hierarchy and the links between its nodes
//   leaf(X, tree, id, lifted) → info          what a leaf box says ({kind, title, sub, cls, target})
// Groups are labelled here, the same way in every tab. `viewOf` gives layout and render
// {children, info, edges}; neither knows which tab made it.

import { isChip } from "./disclose.mjs";
import { route, parents, clip } from "./layout.mjs";

const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** Header (open) or box (closed) text for a group: `▾ bus` / `▸ bus`, `12 types · ⚑3 · 4 inside`. */
export function groupInfo(n, { open, internal = 0, noun = "type" }) {
  const sub = [plural(n.size, noun), n.flags && `⚑${n.flags}`, !open && internal && `${internal} inside`].filter(Boolean).join(" · ");
  return { role: open ? "container" : "leaf", kind: n.kind, title: `${open ? "▾" : "▸"} ${n.label}`, sub, group: n.id,
    cls: [n.kind, !open && "closed", n.worst && `sev-${n.worst}`] };
}

export function viewOf(view, X, tree, c, L) {
  const info = new Map();
  for (const id of c.containers) info.set(id, view.container?.(X, tree, id) ?? groupInfo(tree.get(id), { open: true, noun: view.noun }));
  for (const id of c.leaves) {
    if (isChip(id)) {
      const { file, hidden } = c.chips.get(id);
      info.set(id, { role: "leaf", kind: "chip", title: `+${hidden} more`, sub: "show all", group: file, cls: ["chip"] });
    } else if (tree.isGroup(id)) {
      info.set(id, view.closed?.(X, tree, id, L) ?? groupInfo(tree.get(id), { open: false, internal: L.internal.get(id), noun: view.noun }));
    } else {
      info.set(id, { role: "leaf", ...view.leaf(X, tree, id, L) });
    }
  }
  return { children: c.children, info, edges: L.edges, links: view.links?.(X) ?? [] };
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
  // Same-concept links (dashed) are drawn only between two boxes on screen.
  // Straight, not routed: through the containers they would bundle into thick lines across the page.
  const mid = (b) => [b.x + b.w / 2, b.y + b.h / 2];
  for (const l of view.links ?? []) {
    const A = pos.get(l.from), B = pos.get(l.to);
    if (!A || !B) continue;
    const points = [clip(A, mid(B)), clip(B, mid(A))];
    edges.push({ id: l.id, from: l.from, to: l.to, points, count: 1, labels: [], width: 1, cls: ["dup"] });
  }
  for (const e of view.edges ?? []) {
    const points = route(parentOf, pos, e.from, e.to);
    if (!points) continue;
    edges.push({ ...e, points, width: 1 + Math.log2(e.count), cls: [e.cross && "cross", e.stub && "stub", ...e.vias, ...(e.cls ?? [])].filter(Boolean) });
  }
  return { boxes, edges };
}
