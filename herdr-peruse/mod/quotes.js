// Which spans of a markdown block's render source the notes' quotes cover (for TextView.highlight_range).

/** @typedef {{ id: string, type: string, quote?: string, range?: [number, number] }} QuoteNote */

/** UTF-16 ranges to tint in `renderSource`, one per comment/delete/replace note with a quote found in it.
 *  A stored `range` wins while its slice still equals the quote; otherwise the first occurrence. A quote
 *  that is the whole block (blockSrc or renderSource, after trim) tints nothing. `focusId` marks one note strong.
 *  @param {string} renderSource @param {string} blockSrc @param {QuoteNote[]} notes @param {string | null} [focusId]
 *  @returns {{ start: number, end: number, strong: boolean }[]} */
export function quoteRanges(renderSource, blockSrc, notes, focusId) {
  /** @type {{ start: number, end: number, strong: boolean }[]} */
  const out = [];
  const whole = [blockSrc, renderSource].map((s) => (s ?? "").trim());
  for (const n of notes ?? []) {
    if (!n || n.type === "general" || n.type === "choice") continue;
    const q = n.quote;
    if (typeof q !== "string" || !q) continue;
    const t = q.trim();
    if (!t || whole.includes(t)) continue;
    let start = -1;
    const r = n.range;
    if (Array.isArray(r) && Number.isInteger(r[0]) && Number.isInteger(r[1]) && r[0] >= 0 && r[1] <= renderSource.length && renderSource.slice(r[0], r[1]) === q) start = r[0];
    if (start < 0) start = renderSource.indexOf(q);
    if (start < 0) continue;
    out.push({ start, end: start + q.length, strong: focusId != null && n.id === focusId });
  }
  return out;
}

/** The notes shown on one page: `file` null = the main page (notes without `file`); otherwise exact-path matches.
 *  @template {{ file?: string }} T @param {T[]} anns @param {string | null} file @returns {T[]} */
export const notesForPage = (anns, file) => anns.filter((a) => (file ? a.file === file : !a.file));
