// tree.mjs: the hierarchy every tab draws, and the one the composition tab is built on. Pure.
//
// A tree is nodes under "root": groups (which open and close) and leaves. The composition tab nests
// crate ⊃ folder ⊃ file ⊃ type, from each type's source span; the other tabs build their own trees
// (views/enums.mjs, views/prims.mjs) with `makeTree`. Every group rolls up `size` (leaves under it), `flags` (⚑:
// types with a live finding; smell leads never count)
// and `worst` (most severe finding), which the disclosure policy and the labels read.
//
// Composition ids: "c:<crate>", "d:<crate>/<dir>", "f:<crate>/<file>", and each type's own id. A folder with a
// single child folds into it ("bus/feed", "bus/event.rs"), as editors show compact folders.

import { SEV } from "./data.mjs";

export const ROOT = "root";
export const NO_SOURCE = "(no source)";

/** `crates/norma/src/bus/event.rs:12` → `bus/event.rs`; no `src/` keeps the whole path; no span → null. */
export function sourceFile(at) {
  if (!at) return null;
  const file = at.replace(/(:\d+)+$/, "");
  return file.match(/(?:^|\/)src\/(.+)$/)?.[1] ?? file;
}

const lineOf = (at) => Number(at?.match(/:(\d+)(?::\d+)?$/)?.[1] ?? 0);

/** A node builder: `add(id, kind, name, parentId, extra)` keeps the first node made for an id. */
export function nodes() {
  const m = new Map([[ROOT, { id: ROOT, kind: "root", name: "", label: "", parent: null, children: [], leaf: false }]]);
  const add = (id, kind, name, parent, extra = {}) => {
    if (m.has(id)) return m.get(id);
    const n = { id, kind, name, label: name, parent, children: [], leaf: false, ...extra };
    m.set(id, n);
    m.get(parent).children.push(id);
    return n;
  };
  return { m, add };
}

/** Composition tree for `types` (already filtered). `stats`: `worst(id)` and `hasFinding(id)` per type. */
export function buildTree(types, { worst = () => null, hasFinding = () => false } = {}) {
  const { m, add } = nodes();
  for (const t of types) {
    const crate = add(`c:${t.crate}`, "crate", t.crate, ROOT).id;
    const file = sourceFile(t.at) ?? NO_SOURCE;
    const parts = file.split("/");
    let at = crate;
    for (let i = 0; i < parts.length - 1; i++) at = add(`d:${t.crate}/${parts.slice(0, i + 1).join("/")}`, "folder", parts[i], at).id;
    const f = add(`f:${t.crate}/${file}`, "file", parts.at(-1), at).id;
    add(t.id, "type", t.name, f, { leaf: true, line: lineOf(t.at), ownWorst: worst(t.id), ownFlag: hasFinding(t.id) });
  }
  compact(m);
  const rank = { crate: 0, folder: 1, file: 2, type: 3 };
  return makeTree(m, (x, y) => rank[x.kind] - rank[y.kind] || (x.leaf ? x.line - y.line : x.label.localeCompare(y.label)));
}

/** Folds every folder that has exactly one child into that child, until none is left. */
function compact(m) {
  for (let changed = true; changed;) {
    changed = false;
    for (const n of [...m.values()]) {
      if (n.kind !== "folder" || n.children.length !== 1) continue;
      const child = m.get(n.children[0]);
      const parent = m.get(n.parent);
      child.label = `${n.label}/${child.label}`;
      child.parent = parent.id;
      parent.children[parent.children.indexOf(n.id)] = child.id;
      m.delete(n.id);
      changed = true;
    }
  }
}

/** Sorts children (`order` compares nodes; omitted keeps insertion order), rolls up stats, adds lookups. */
export function makeTree(m, order) {
  const visit = (n, depth) => {
    n.depth = depth;
    if (order) n.children.sort((a, b) => order(m.get(a), m.get(b)));
    n.size = n.leaf ? 1 : 0;
    n.flags = n.ownFlag ? 1 : 0;
    n.worst = n.ownWorst ?? null;
    for (const id of n.children) {
      const c = visit(m.get(id), depth + 1);
      n.size += c.size;
      n.flags += c.flags;
      if (c.worst && (n.worst == null || SEV[c.worst] < SEV[n.worst])) n.worst = c.worst;
    }
    return n;
  };
  visit(m.get(ROOT), 0);

  const get = (id) => m.get(id);
  /** Groups above `id`, nearest first, root excluded. */
  const ancestors = (id) => {
    const out = [];
    for (let p = get(id)?.parent; p && p !== ROOT; p = get(p).parent) out.push(p);
    return out;
  };
  const descendants = (id) => get(id).children.flatMap((c) => [c, ...descendants(c)]);
  const leavesUnder = (id) => (get(id).leaf ? [id] : get(id).children.flatMap(leavesUnder));
  const groupsUnder = (id) => descendants(id).filter((c) => !get(c).leaf);
  const isGroup = (id) => { const n = get(id); return !!n && !n.leaf && n.kind !== "root"; };
  /** Path shown to people: `norma / bus / event.rs`. */
  const pathOf = (id) => [...ancestors(id).reverse(), id].map((a) => get(a).label).join(" / ");
  return { root: ROOT, nodes: m, get, ancestors, descendants, leavesUnder, groupsUnder, isGroup, pathOf };
}
