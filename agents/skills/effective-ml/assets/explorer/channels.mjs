// channels.mjs: the visual channels of the composition view, as pure functions. Which class or colour a type gets,
// how large its box grows with reach, what its field strip and its group bar show. The drawing (render.mjs) and
// the sizing (draw.mjs) only place what this module decides. Pure: no DOM, no imports.
//
// Fixed meanings (references/explorer-design.md, "Fixed channel allocation"):
//   fill      guard class of a struct: open · mixed · private · sealed; enums and aliases are neutral
//   hatch     a stated invariant the type can be built to break
//   size      reach: holders plus fns that use the type (d1), sqrt-scaled and clamped
//   glyph     S struct · E enum · = alias
//   border    the most severe live finding (final.json only); drawn in render.mjs from sev-* classes
//   strip     one cell per field: its kind colour; notch = pub; ↗ = read across crates
//   bar       a closed group's guard mix along its foot, hatched where invariants are at risk
//   dashed    same concept in two places (dups.names, dups.pairs)

/** Guard fills. The same values are the CSS custom properties in explorer.css (a test keeps them in step). */
export const GUARD = { open: "#d9534f", mixed: "#e0a040", private: "#8a8f98", sealed: "#4caf7a" };
export const GUARD_ORDER = ["open", "mixed", "private", "sealed", "neutral"];

/** guard class for a type: `guard-open` …, neutral for enums, aliases and anything unmodelled. */
export const guardClass = (guard) => (guard && GUARD[guard] ? `guard-${guard}` : "guard-neutral");

const GLYPH = { struct: "S", enum: "E", alias: "=" };
export const kindGlyph = (kind) => GLYPH[kind] ?? "";

/** Field-kind colours of the strip and of field rows in the panel. */
export const FIELD = { branded: "#7d9a8c", prim: "#4a4a52", alias: "#8e6bbf", bool: "#e8833a", option: "#56b4e9", other: "#cfcfd4" };
export const fieldClass = (kind) => `fk-${FIELD[kind] ? kind : "other"}`;

export const STRIP_CAP = 24;
export const STRIP_STEP = 8;   // a cell and its gap
export const STRIP_PAD = 12;   // left margin of the strip
export const STRIP_H = 12;     // height the strip adds under the title and sub
export const BAR_H = 7;        // height a closed group's guard bar adds
export const KIND_H = 7;       // height a crate's field-kind bar adds

/** The first `cap` fields as strip cells, with how many more there are. */
export function stripCells(fieldKinds = [], cap = STRIP_CAP) {
  return { cells: fieldKinds.slice(0, cap), more: Math.max(0, fieldKinds.length - cap) };
}

/** Types and fns that use a type directly (d1): the reach that sizes its box. */
export const reachCount = (m) => (m?.reach?.d1 ? m.reach.d1.types.length + m.reach.d1.fns : 0);

/** Box scale for reach: 1 at no reach, sqrt-shaped up to 1.35 at the most reached type. */
export function reachScale(n, max) {
  if (!max || n <= 0) return 1;
  return Math.min(1.35, 1 + 0.35 * Math.sqrt(n / max));
}

/** The largest reach among `types`, at least 1 so the scale is defined. */
export function maxReach(types, metrics) {
  let max = 1;
  for (const t of types) max = Math.max(max, reachCount(metrics?.types?.[t.id]));
  return max;
}

/** Extra height and width a leaf's footer needs: the field strip, or a group's guard bar. */
export function footer(inf) {
  let height = 0, width = 0;
  if (inf.strip) {
    const n = inf.strip.cells.length;
    height += STRIP_H;
    width = STRIP_PAD + n * STRIP_STEP + (inf.strip.more ? 26 : 0);
  }
  if (inf.kinds) height += KIND_H;   // a crate's field-kind bar
  if (inf.mix) height += BAR_H;
  return { height, width };
}

/** Guard counts (plus invariant-at-risk count) over the type ids in a closed group. */
export function mixOf(metrics, ids) {
  const mix = { open: 0, mixed: 0, private: 0, sealed: 0, neutral: 0, inv: 0, total: ids.length };
  for (const id of ids) {
    const m = metrics?.types?.[id];
    if (m?.guard && GUARD[m.guard]) mix[m.guard]++; else mix.neutral++;
    if (m?.openInv) mix.inv++;
  }
  return mix;
}

/** Every pair of types that is the same concept: from dups.names (all pairs within a name) and dups.pairs. */
export function dupLinks(metrics) {
  const pairs = new Map();
  const add = (a, b) => {
    if (a === b) return;
    const [x, y] = a < b ? [a, b] : [b, a];
    pairs.set(`${x}|${y}`, { id: `dup:${x}|${y}`, from: x, to: y });
  };
  for (const g of metrics?.dups?.names ?? []) {
    for (let i = 0; i < g.ids.length; i++) for (let j = i + 1; j < g.ids.length; j++) add(g.ids[i], g.ids[j]);
  }
  for (const p of metrics?.dups?.pairs ?? []) add(p.a, p.b);
  return [...pairs.values()];
}

const TWIN_CACHE = new WeakMap();
/**
 * Each type's twins: the types that state the same concept, most alike first. `jaccard` is the field overlap of two
 * structs, or null for a shared name. Pure; cached per metrics object.
 */
export function twinsOf(metrics, id) {
  if (!metrics) return [];
  if (!TWIN_CACHE.has(metrics)) {
    const m = new Map();
    const add = (a, b, j) => {
      if (a === b) return;
      for (const [x, y] of [[a, b], [b, a]]) {
        const list = m.get(x) ?? [];
        m.set(x, list);
        const cur = list.find((t) => t.id === y);
        if (!cur) list.push({ id: y, jaccard: j ?? null });
        else if (j != null && (cur.jaccard == null || j > cur.jaccard)) cur.jaccard = j;
      }
    };
    for (const g of metrics.dups?.names ?? []) {
      for (let i = 0; i < g.ids.length; i++) for (let j = i + 1; j < g.ids.length; j++) add(g.ids[i], g.ids[j], null);
    }
    for (const p of metrics.dups?.pairs ?? []) add(p.a, p.b, p.jaccard ?? null);
    for (const list of m.values()) list.sort((x, y) => (y.jaccard ?? 1) - (x.jaccard ?? 1) || x.id.localeCompare(y.id));
    TWIN_CACHE.set(metrics, m);
  }
  return TWIN_CACHE.get(metrics).get(id) ?? [];
}

/** Crate pairs that share concepts, each once: {a, b, count} with a < b. Pure. */
export function twinCrates(metrics) {
  const out = new Map();
  for (const id of Object.keys(metrics?.types ?? {})) {
    for (const t of twinsOf(metrics, id)) {
      if (id >= t.id) continue; // each unordered pair once
      const a = metrics.types?.[id]?.crate, b = metrics.types?.[t.id]?.crate;
      if (!a || !b || a === b) continue;
      const [x, y] = a < b ? [a, b] : [b, a];
      const k = `${x}|${y}`;
      const cur = out.get(k) ?? { a: x, b: y, count: 0 };
      cur.count++;
      out.set(k, cur);
    }
  }
  return [...out.values()];
}
