// Markdown that is drawn as more than text: a heading, a callout (`> [!NOTE]`) and a task list item. Each draws its own
// frame and hands TextView the rest, so a quote's place in the block has to be found again in that rest. The block
// itself is untouched: notes quote its source as written. No herdr or gpui imports, so Node tests it.
/** @import { Block } from "./types.js" */

const CALLOUT = /^ {0,3}>[ \t]*\[!(note|tip|important|warning|caution)\][ \t]*$/i;
const TASK = /^\s*([-*+]|(\d{1,9}[.)]))\s+\[([ xX])\][ \t]+/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+/;
// A list, quote, heading or rule mark at the start; the group is what comes before the character to escape.
const BLOCK_MARK = /^(\d{1,9})(?=[.)](\s|$))|^(?=[-+*](\s|$)|>|#{1,6}(\s|$)|([-*_])(\s*\5){2,}\s*$)/;

/** `text`: what is left to draw. `map`: an offset into the source, as one into `text`.
 *  @typedef {{ text: string, map: (at: number) => number }} Rest */
/** @typedef {Rest & ({ callout: "note" | "tip" | "important" | "warning" | "caution" } | { checked: boolean, number: string } | { level: number })} Shape */

/** `src` with `cut(line, i)` characters off the front of each line (a whole line may go).
 *  @param {string} src @param {(line: string, i: number) => number} cut @param {number} [skip] lines dropped from the top
 *  @returns {Rest} */
function cutLines(src, cut, skip = 0) {
  let from = 0, to = 0;
  const lines = src.split("\n").map((line, i) => {
    const gone = i < skip ? line.length : cut(line, i);
    const at = { from, gone, to, length: line.length - gone };
    from += line.length + 1;
    if (i >= skip) to += at.length + 1;
    return { ...at, text: line.slice(gone) };
  });
  return {
    text: lines.slice(skip).map((l) => l.text).join("\n"),
    map(offset) {
      let l = lines[0];
      for (const x of lines) if (x.from <= offset) l = x;
      return l.to + Math.min(l.length, Math.max(0, offset - l.from - l.gone));
    },
  };
}

/** What `b` is beyond its text, or null. @param {Block} b @returns {Shape | null} */
export function markdownShape(b) {
  const src = b.markdown ?? b.src, first = src.split("\n")[0];
  if (b.kind === "heading") {
    const m = HEADING.exec(first);
    if (!m) return null;
    const rest = cutLines(src, () => m[0].length);
    const text = rest.text.replace(/[ \t]+#+[ \t]*$/, "");
    // What is left is read as a block of its own: "2) Roll out" would be a list item, "# of users" a heading.
    const mark = BLOCK_MARK.exec(text);
    if (!mark) return { ...rest, text, level: m[1].length };
    const at = mark[1]?.length ?? 0;
    return { text: `${text.slice(0, at)}\\${text.slice(at)}`, map: (x) => { const y = rest.map(x); return y > at ? y + 1 : y; }, level: m[1].length };
  }
  if (b.kind === "quote") {
    const m = CALLOUT.exec(first);
    if (!m) return null;
    return { ...cutLines(src, (line) => /^ {0,3}> ?/.exec(line)?.[0].length ?? 0, 1),
      callout: /** @type {"note" | "tip" | "important" | "warning" | "caution"} */ (m[1].toLowerCase()) };
  }
  if (b.kind === "item") {
    const m = TASK.exec(first);
    if (!m) return null;
    const indent = m[1].length + 1;
    return { ...cutLines(src, (line, i) => (i ? Math.min(indent, line.length - line.trimStart().length) : m[0].length)),
      checked: m[3] !== " ", number: m[2] ?? "" };
  }
  return null;
}
