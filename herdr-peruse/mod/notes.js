// A review's notes (annotations) as plain data: every change gives a new list and touches nothing else, so Node tests
// it. The review (reader.js) keeps the list, saves it and redraws.
/** @import { Annotation, Block } from "./types.js" */
import { plain } from "./blocks.js";

/** The highest number a list's ids have used (n1, n2, …), so that a new note never takes an old one's.
 *  @param {Annotation[]} notes @returns {number} */
export const lastId = (notes) => notes.reduce((m, a) => Math.max(m, Number(String(a.id).slice(1)) || 0), notes.length);

/** Whether what was written in the editor makes a note: not when it is empty, or a replacement that changes nothing.
 *  A deletion needs no words.
 *  @param {{ type: Annotation["type"], quote?: string | null }} editing @param {string} text @returns {boolean} */
export const saysSomething = ({ type, quote }, text) => type === "delete" || (!!text.trim() && !(type === "replace" && text.trim() === (quote ?? "").trim()));

/** @param {Annotation[]} notes @param {Omit<Annotation, "file"> & { file?: string | null }} note @returns {Annotation[]} */
export const addNote = (notes, { file, ...note }) => [...notes, { ...note, ...(file ? { file } : {}) }];

/** @param {Annotation[]} notes @param {string} id @param {Partial<Annotation>} change @returns {Annotation[]} */
export const editNote = (notes, id, change) => notes.map((a) => (a.id === id ? { ...a, ...change } : a));

/** @param {Annotation[]} notes @param {string} id @returns {Annotation[]} */
export const removeNote = (notes, id) => notes.filter((a) => a.id !== id);

/** What tells one note from another: two windows may both have given out the same id. @param {Annotation} a */
const keyOf = (a) => (a.type === "choice" ? `choice ${a.block} ${a.question}` : `${a.id} ${a.created}`);
/** @param {Annotation} a */
const changedAt = (a) => a.edited ?? a.created ?? 0;
/** @param {unknown} a @param {unknown} b */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Two windows' notes on one review, joined note by note: what `mine` changed since `base` (what this window last read or
 *  wrote), over `theirs` (what is on disk now). Changed in both, the newer edit wins; deleted here, it stays deleted.
 *  @param {Annotation[] | null} base @param {Annotation[] | null} mine @param {Annotation[] | null} theirs @returns {Annotation[]} */
export function mergeNotes(base, mine, theirs) {
  const [was, here, there] = [base, mine, theirs].map((list) => new Map((list ?? []).map((a) => [keyOf(a), a])));
  /** @type {Annotation[]} */
  const out = [];
  for (const [k, t] of there) {
    const m = here.get(k), b = was.get(k);
    if (m) out.push(same(m, b) || (!same(t, b) && changedAt(t) > changedAt(m)) ? t : m);
    else if (!b) out.push(t);
  }
  let last = Math.max(lastId([...here.values()]), lastId([...there.values()]));
  for (const [k, m] of here) {
    const b = was.get(k);
    if (there.has(k) || (b && changedAt(m) <= changedAt(b))) continue; // the second: deleted there
    out.push(out.some((a) => a.id === m.id) ? { ...m, id: `n${++last}` } : m);
  }
  return out;
}

/** The id that note `id` of `notes` has in `next`, the same notes merged. @param {Annotation[]} notes @param {string | null} id @param {Annotation[]} next */
export function idIn(notes, id, next) {
  const was = notes.find((a) => a.id === id);
  if (!was || next.some((a) => keyOf(a) === keyOf(was))) return id;
  return next.find((a) => a.created === was.created && a.text === was.text)?.id ?? id;
}

/** The notes left once `sent` have gone: those written, or changed, since. @param {Annotation[]} notes @param {Annotation[]} sent */
export function unsent(notes, sent) {
  const said = (/** @type {Annotation} */ { type, quote, text, picked }) => JSON.stringify([type, quote, text, picked]);
  const gone = new Map(sent.map((a) => [keyOf(a), said(a)]));
  return notes.filter((a) => gone.get(keyOf(a)) !== said(a));
}

/** A click on option `label` of the ```choice block `b`, the `i`th: one pick per block (several when it's `choice
 *  multi`), and picking it again takes it back. The picks are one note; with none left it goes.
 *  @param {Annotation[]} notes @param {Block} b @param {number} i @param {string} label
 *  @param {{ id: string, created: number }} fresh  for the note, when there is none yet
 *  @returns {Annotation[]} */
export function pickOption(notes, b, i, label, fresh) {
  const prev = notes.find((a) => a.type === "choice" && a.block === i);
  const had = new Set(prev?.picked ?? []), again = had.has(label);
  if (!b.multi) had.clear();
  if (again) had.delete(label); else had.add(label);
  const picked = b.options.map((o) => o.label).filter((l) => had.has(l)), text = picked.join(", ");
  if (!picked.length) return notes.filter((a) => a !== prev);
  if (prev) return notes.map((a) => (a === prev ? { ...a, picked, text, quote: b.src, edited: fresh.created } : a));
  return [...notes, { id: fresh.id, block: i, type: "choice", quote: b.src, question: b.question, picked, text, created: fresh.created }];
}

/** Whether `quote` is in the block, as written or as it reads. @param {Block | undefined} b @param {string} quote */
export const holds = (b, quote) => !!b && (b.src.includes(quote) || (MARKED.test(b.src) && plain(b.src).includes(quote)));
/** A block that may read otherwise than it is written. The others need no second look, which a long document has no time for. */
const MARKED = /[<[*_#]|^\s*([-+]|\d+[.)])\s/;

/** Whether the note is about part of its block only. `blocks`: its page's.
 *  @param {{ block: number | null, quote?: string | null }} a @param {Block[]} blocks @returns {boolean} */
export const isPartial = (a, blocks) => !!a.quote && a.block !== null && a.quote !== blocks[a.block]?.src;

/** The notes over new blocks: each stays while its block still holds its quote, else moves to the nearest that does,
 *  else is stale. `moved`: whether any lost its place. Notes on a linked page index that page's blocks, so they stay.
 *  @param {Annotation[]} notes @param {Block[]} blocks @returns {{ notes: Annotation[], moved: boolean }} */
export function reanchor(notes, blocks) {
  let moved = false;
  const next = notes.map((a) => {
    if (a.file || a.type === "general" || !a.quote) return a;
    if (a.block !== null && holds(blocks[a.block], a.quote)) return a.stale ? { ...a, stale: false } : a;
    // Outwards from where it was: the nearest is the first found, the upper one of two as near.
    const from = a.block ?? 0;
    let best = -1;
    for (let d = 0; best < 0 && (d <= from || from + d < blocks.length); d++) best = [from - d, from + d].find((i) => holds(blocks[i], a.quote)) ?? -1;
    moved = true;
    return best >= 0 ? { ...a, block: best, stale: false } : { ...a, block: null, stale: true };
  });
  return { notes: next, moved };
}

/** Whether a chord at `now` is the one from `last` again: it can reach the review twice, from the key handler and as a
 *  bound command. @param {number} last @param {number} now */
export const isRepeat = (last, now) => now - last < 250;
