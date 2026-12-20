// disclose.mjs: what is on screen. The clutter policy, as pure functions over a tree and a set of open groups.
//
// A closed group is one box. An open group is a container around its children. A group holding more than
// `cap` leaves (a big file, an enum with many variants, a primitive in 300 fields) shows its subgroups, the
// `cap - 1` leaves that matter most (protected ones first: the selection, pinned neighbours), and a "+k more"
// chip for the rest. Every box (container or leaf) counts
// against the budget; opening a group costs the boxes its children add.

import { SEV } from "./data.mjs";

export const CAP = 24;
/** Leaves one group may show at a budget: a quarter of it, 6 to CAP, so one big file can't fill the view. */
export const capFor = (budget) => Math.max(6, Math.min(CAP, Math.floor(budget / 4)));
export const chipId = (fileId) => `more:${fileId}`;
export const isChip = (id) => id.startsWith("more:");

/**
 * The visible cut through the tree. `rep` maps every node to the box that stands for it (itself, its closed
 * ancestor, or its group's chip); `children` lists each open container's visible children, root included.
 */
export function cut(tree, open, { more = new Set(), cap = CAP, rank = () => 0, protect = [] } = {}) {
  const pinned = new Set(protect);
  const order = (a, b) => pinned.has(b) - pinned.has(a) || rank(a, b);
  const leaves = [], containers = [], rep = new Map(), children = new Map(), chips = new Map();
  const walk = (id) => {
    const n = tree.get(id);
    rep.set(id, id);
    if (n.leaf) { leaves.push(id); return; }
    if (id !== tree.root && !open.has(id)) {
      leaves.push(id);
      for (const d of tree.descendants(id)) rep.set(d, id);
      return;
    }
    if (id !== tree.root) containers.push(id);
    let kids = n.children;
    let chip = null;
    const leafKids = kids.filter((k) => tree.get(k).leaf);
    if (leafKids.length > cap && !more.has(id)) {
      const keep = new Set([...kids.filter((k) => !tree.get(k).leaf), ...leafKids.sort(order).slice(0, cap - 1)]);
      chip = chipId(id);
      chips.set(chip, { file: id, hidden: kids.length - keep.size });
      for (const k of kids) if (!keep.has(k)) rep.set(k, chip);
      kids = kids.filter((k) => keep.has(k));
    }
    kids.forEach(walk);
    if (chip) leaves.push(chip);
    children.set(id, chip ? [...kids, chip] : [...kids]); // a copy: callers add to it (stubs), the tree must not change
  };
  walk(tree.root);
  return { leaves, containers, rep, children, chips, size: leaves.length + containers.length };
}

/** Boxes that opening the closed group `id` adds: its visible children (a container replaces the leaf). */
const cost = (tree, id, cap) => {
  const kids = tree.get(id).children;
  const leaves = kids.filter((k) => tree.get(k).leaf).length;
  return kids.length - leaves + Math.min(leaves, cap);
};
const weight = (n) => (n.worst ? 3 - SEV[n.worst] : 0) * 1000 + n.flags;

/**
 * Opens groups breadth-first until the next one would pass `budget`: shallower first, then the group with the
 * worst finding and most flags, then the cheapest. A group that doesn't fit is skipped, not a stop. `within`
 * limits it to the groups under one group.
 */
export function fillBudget(tree, budget, opts = {}) {
  const open = new Set(opts.open ?? []);
  const cap = opts.cap ?? CAP;
  const inside = (id) => !opts.within || tree.ancestors(id).includes(opts.within);
  for (;;) {
    const c = cut(tree, open, opts);
    const pick = c.leaves.filter((id) => tree.isGroup(id) && inside(id))
      .map((id) => ({ id, n: tree.get(id), cost: cost(tree, id, cap) }))
      .filter((x) => c.size + x.cost <= budget)
      .sort((a, b) => a.n.depth - b.n.depth || weight(b.n) - weight(a.n) || a.cost - b.cost)[0];
    if (!pick) return open;
    open.add(pick.id);
  }
}

/** `id` and every group under it are closed. */
export function close(tree, open, id) {
  const next = new Set(open);
  for (const g of [id, ...tree.groupsUnder(id)]) next.delete(g);
  return next;
}

/**
 * Opens `id` (a group) and its ancestors, then closes other groups until the view fits `budget`: least recently
 * touched first (`lru`: id → tick), deepest first among equals. Never closes a group on the path to `id` or to
 * any `protect`ed id. If nothing more can close, the view stays over budget: the person asked for it.
 */
export function openGroup(tree, open, id, budget, { protect = [], ...opts } = {}) {
  const next = new Set(open);
  for (const g of [id, ...tree.ancestors(id)]) next.add(g);
  return shrink(tree, next, budget, { ...opts, protect: [...protect, id] });
}

/** Closes groups until the view fits `budget`, least recently touched and deepest first, sparing the paths
 *  to `protect`ed ids. */
export function shrink(tree, open, budget, { protect = [], lru = new Map(), ...opts } = {}) {
  let next = new Set(open);
  const keep = new Set();
  for (const p of protect) if (tree.get(p)) for (const a of [p, ...tree.ancestors(p)]) keep.add(a);
  for (let c = cut(tree, next, opts); c.size > budget; c = cut(tree, next, opts)) {
    const victim = c.containers.filter((g) => !keep.has(g))
      .sort((a, b) => (lru.get(a) ?? 0) - (lru.get(b) ?? 0) || tree.get(b).depth - tree.get(a).depth)[0];
    if (!victim) break;
    next = close(tree, next, victim);
  }
  return next;
}

/** After the budget changes: close down to it, or open more up to it. */
export function refit(tree, open, budget, opts = {}) {
  return fillBudget(tree, budget, { ...opts, open: shrink(tree, open, budget, opts) });
}

/**
 * Makes `id` (a leaf or a group) visible as its own box: opens what holds it. A leaf behind its group's chip
 * gets a slot as long as it stays protected (the caller keeps it selected or pinned).
 */
export function reveal(tree, open, id, budget, opts = {}) {
  const n = tree.get(id);
  if (!n) return open;
  const target = n.leaf ? n.parent : id;
  if (target === tree.root) return open;
  return openGroup(tree, open, target, budget, { ...opts, protect: [...(opts.protect ?? []), id] });
}
