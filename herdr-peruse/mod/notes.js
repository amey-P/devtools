// A review's notes (annotations) as plain data: every change gives a new list and touches nothing else, so Node tests
// it. The review (reader.js) keeps the list, saves it and redraws.
/** @import { Annotation, Block } from "./types.js" */
import { plain } from "./blocks.js";

/** The highest number a list's ids have used (n1, n2, …), so that a new note never takes an old one's.
 *  @param {Annotation[]} notes @returns {number} */
export const lastId = (notes) => notes.reduce((m, a) => Math.max(m, Number(String(a.id).slice(1)) || 0), notes.length);

/** What was written in the editor, as a note: null when that is nothing (empty, or a replacement that changes nothing).
 *  A deletion needs no words.
 *  @param {{ type: Annotation["type"], quote?: string | null }} editing @param {string} text @returns {boolean} */
export const saysSomething = ({ type, quote }, text) => type === "delete" || (!!text.trim() && !(type === "replace" && text.trim() === (quote ?? "").trim()));

/** @param {Annotation[]} notes @param {Omit<Annotation, "file"> & { file?: string | null }} note @returns {Annotation[]} */
export const addNote = (notes, { file, ...note }) => [...notes, { ...note, ...(file ? { file } : {}) }];

/** @param {Annotation[]} notes @param {string} id @param {Partial<Annotation>} change @returns {Annotation[]} */
export const editNote = (notes, id, change) => notes.map((a) => (a.id === id ? { ...a, ...change } : a));

/** @param {Annotation[]} notes @param {string} id @returns {Annotation[]} */
export const removeNote = (notes, id) => notes.filter((a) => a.id !== id);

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
  if (prev) return notes.map((a) => (a === prev ? { ...a, picked, text, quote: b.src } : a));
  return [...notes, { id: fresh.id, block: i, type: "choice", quote: b.src, question: b.question, picked, text, created: fresh.created }];
}

/** Whether `quote` is in the block, as written or as it reads. @param {Block | undefined} b @param {string} quote */
export const holds = (b, quote) => !!b && (b.src.includes(quote) || plain(b.src).includes(quote));

/** Whether the note is about part of its block only. `blocks`: its page's.
 *  @param {{ block: number | null, quote?: string | null }} a @param {Block[]} blocks @returns {boolean} */
export const isPartial = (a, blocks) => !!a.quote && a.block !== null && a.quote !== blocks[a.block]?.src;

/** The notes over new blocks: each stays while its block still holds its quote, else moves to the nearest that does,
 *  else is stale. The same list when nothing changed. Notes on a linked page index that page's blocks, so they stay.
 *  @param {Annotation[]} notes @param {Block[]} blocks @returns {{ notes: Annotation[], moved: boolean }} */
export function reanchor(notes, blocks) {
  let moved = false;
  const next = notes.map((a) => {
    if (a.file || a.type === "general" || !a.quote) return a;
    if (a.block !== null && holds(blocks[a.block], a.quote)) return a.stale ? { ...a, stale: false } : a;
    let best = -1;
    blocks.forEach((b, i) => {
      if (holds(b, a.quote) && (best < 0 || Math.abs(i - (a.block ?? i)) < Math.abs(best - (a.block ?? best)))) best = i;
    });
    moved = true;
    return best >= 0 ? { ...a, block: best, stale: false } : { ...a, block: null, stale: true };
  });
  return { notes: next, moved };
}

/** Whether a chord at `now` is the one from `last` again: it can reach the review twice, from the key handler and as a
 *  bound command. @param {number} last @param {number} now */
export const isRepeat = (last, now) => now - last < 250;
