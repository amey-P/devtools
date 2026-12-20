// Activity over time: each agent's state changes, bucketed into a braille dot-matrix strip.
// Pure (tested in Node). Fleet records changes while its window is open; an agent's status_ms
// dates the state it was in when first seen.

/** @typedef {import("./types").History} History */

const KEEP_MS = 2 * 3600000;

/**
 * Records state changes. Returns the same object when nothing changed.
 * @param {History} history
 * @param {{ address: string, status: string | null, statusAt?: number | null, live: boolean }[]} terms
 * @param {number} now
 * @returns {History}
 */
export function record(history, terms, now) {
  let changed = false;
  /** @type {History} */
  const next = { ...history };
  for (const t of terms) {
    const s = t.live ? t.status ?? "idle" : "ended";
    const list = next[t.address] ?? [];
    if (list.at(-1)?.[1] === s) {
      // Only one span so far and an earlier start turns up (status_ms arrives late): backdate it.
      if (list.length === 1 && t.statusAt && t.statusAt < list[0][0]) { next[t.address] = [[t.statusAt, s]]; changed = true; }
      continue;
    }
    const at = list.length ? now : Math.min(now, t.statusAt ?? now);
    next[t.address] = [...list, [at, s]];
    changed = true;
  }
  // Drop changes older than two hours, but keep the one in force at the cutoff.
  for (const [k, list] of Object.entries(next)) {
    const i = list.findIndex(([at]) => at >= now - KEEP_MS);
    const from = i < 0 ? list.length - 1 : Math.max(0, i - 1);
    if (from > 0) { next[k] = list.slice(from); changed = true; }
    if (list.at(-1)?.[1] === "ended" && list.at(-1)[0] < now - KEEP_MS) { delete next[k]; changed = true; }
  }
  return changed ? next : history;
}

/**
 * Per bucket, oldest first: the share of it spent working or blocked (0..1), whether it was
 * blocked at all, and whether the agent was known yet.
 * @param {[number, string][] | undefined} list
 * @param {number} now
 * @param {number} [n] buckets
 * @param {number} [step] ms per bucket
 * @returns {{ busy: number, blocked: boolean, known: boolean }[]}
 */
export function buckets(list, now, n = 60, step = 60000) {
  const out = [];
  const start = now - n * step;
  for (let b = 0; b < n; b++) {
    const b0 = start + b * step, b1 = b0 + step;
    let busy = 0, blocked = false, known = false;
    for (let i = 0; i < (list?.length ?? 0); i++) {
      const [at, s] = list[i];
      const end = i + 1 < list.length ? list[i + 1][0] : now;
      const lo = Math.max(at, b0), hi = Math.min(end, b1);
      if (hi <= lo) continue;
      if (s !== "ended") known = true;
      if (s === "working" || s === "blocked" || s === "error") busy += hi - lo;
      if (s === "blocked" || s === "error") blocked = true;
    }
    out.push({ busy: Math.min(1, busy / step), blocked, known });
  }
  return out;
}

// Braille columns filling from the bottom: none, ⣀, ⣤, ⣶, ⣿.
const LEVELS = ["⠀", "⣀", "⣤", "⣶", "⣿"];

/** One braille glyph for a bucket. Unknown time is blank; the blank braille cell reserves the idle floor. @param {{ busy: number, known: boolean }} b */
export function glyph(b) {
  if (!b.known) return " ";
  if (b.busy <= 0) return LEVELS[0];
  return LEVELS[Math.max(1, Math.min(4, Math.ceil(b.busy * 4)))];
}
