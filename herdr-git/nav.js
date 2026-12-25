// Back/forward history of {view, target, sel} for the git window. Pure.
// Push after back drops the
// forward entries; the oldest entry (even the seed) is dropped past `cap`.

/** @typedef {{ view: string, target?: { path: string, on?: string | null }, choice?: string | null, mode?: string | null, sel?: string | number | null }} Base */

/** @param {Base} a @param {Base} b */
const same = (a, b) =>
  a.view === b.view && a.target?.on === b.target?.on && a.mode === b.mode && a.choice === b.choice &&
  (a.target?.path ?? null) === (b.target?.path ?? null) && (a.sel ?? null) === (b.sel ?? null);

/** @template {Base} Entry @param {Entry} seed @param {{ cap?: number }} [opts] */
export function createNav(seed, { cap = 50 } = {}) {
  /** @type {Entry[]} */
  const list = [seed];
  let i = 0;
  return {
    /** @param {Entry} entry */
    push(entry) {
      if (same(list[i], entry)) return;
      list.length = i + 1;
      list.push(entry);
      if (list.length > cap) list.shift();
      i = list.length - 1;
    },
    /** @param {Entry} entry */
    replace(entry) { list[i] = entry; },
    back() {
      if (i <= 0) return null;
      return list[--i];
    },
    forward() {
      if (i >= list.length - 1) return null;
      return list[++i];
    },
    current() {
      return list[i];
    },
  };
}
