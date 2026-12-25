import { loadSubjects } from "./load.js";

/** @import { Range, Read, RunIn, Subject } from "./types" */
/** @param {string | null} machine @param {string} commonDir @param {Range} range */
export const previewKey = (machine, commonDir, range) =>
  JSON.stringify([machine, commonDir, range.base, range.head]);

// The expanded row only reads the entry for its current OID pair. A retired
// request cannot replace a newer entry, even after switching away and back.
export function createPreviews() {
  /** @type {Map<string, Read<Subject[]> | { kind: "pending" }>} */
  const entries = new Map();
  return {
    /** @param {string} key */
    get(key) { return entries.get(key); },
    /** @param {Set<string>} keep */
    retain(keep) {
      for (const key of entries.keys()) if (!keep.has(key)) entries.delete(key);
    },
    /** @param {string} key @param {RunIn} git @param {Range} range */
    async expand(key, git, range) {
      const previous = entries.get(key);
      if (previous && previous.kind !== "failed") return;
      const pending = /** @type {const} */ ({ kind: "pending" });
      entries.set(key, pending);
      try {
        const value = await loadSubjects(git, range);
        if (entries.get(key) === pending) entries.set(key, { kind: "ok", value });
      } catch (e) {
        if (entries.get(key) === pending) entries.set(key, { kind: "failed", error: String(e.message ?? e) });
      }
    },
  };
}
