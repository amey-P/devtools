// A long document draws only its rows near the view, for the review (reader-view.js) and the inbox (inbox-detail-view.js):
// a draw costs what is on screen, not what the document holds, and Herdr breaks off one whose JavaScript takes about
// 50 ms. The other rows are empty space as tall as they last were, or as they are guessed to be before that. A row above
// the view that comes in with another height than its space had would move the page, so the place at the top is then held
// for that layout (`hold`). wide.js holds the place in the same way.

/** @import { Element } from "gpui-kit" */
import { div } from "gpui-kit";

/** A document is drawn whole up to this many blocks and lines of code: that stays well within what one draw may take. */
export const WHOLE = { blocks: 60, lines: 400 };
/** How far beyond the view rows are drawn, in views; more come once less than `LEFT` of that is left. */
const AHEAD = 1, LEFT = 0.5;
/** The view's height before it has been laid out. */
const VIEW = 900;
/** How often to look whether the page was scrolled: Herdr scrolls without redrawing, and tells of the wheel only. */
export const LOOK_MS = 50;

/** @typedef {string | number} Key */
/** What to draw, from the top: a row (its index), or the space of `gap` px that those between take.
 *  @typedef {{ row: number } | { gap: number }} Piece */

/** Whether a document is drawn whole. @param {{ kind: string, src: string }[]} blocks */
export function isShort(blocks) {
  if (blocks.length > WHOLE.blocks) return false;
  let lines = 0;
  for (const b of blocks) if (b.kind === "code") for (let i = b.src.indexOf("\n"); i >= 0; i = b.src.indexOf("\n", i + 1)) if (++lines > WHOLE.lines) return false;
  return true;
}

/** Roughly how tall a block will be, `width` px wide with text of `size` px. @param {{ kind: string, src: string }} b @param {number} width @param {number} size */
export function guess({ kind, src }, width, size) {
  const code = kind === "code", per = Math.max(10, width / (size * (code ? 0.53 : 0.48)));
  // By its length and its lines, not line by line: every block is guessed in the first draw.
  const lines = src.split("\n").length, rows = Math.max(lines, Math.ceil(src.length / per));
  // Without its two fences, with its label and the space around it.
  return Math.round(code ? Math.max(1, rows - 2) * size * 1.4 + 38 : rows * size * 1.6 + (kind === "heading" ? 34 : 6));
}

export class Near {
  constructor() {
    /** Each row's height, as last laid out. @type {Record<Key, number>} */
    this.heights = {};
    /** The rows, from the top. @type {Key[]} */
    this.keys = [];
    /** The guesses, for rows never drawn. @type {Record<Key, number>} */
    this.guesses = {};
    /** The rows drawn around the view: the first, and the one after the last. @type {[number, number] | null} */
    this.range = null;
    /** @type {Set<Key>} */
    this.drawn = new Set();
    this.whole = true;
    /** The last draw held a place. What holds it may reach past the end of a document that became shorter, so it goes with the next look. */
    this.holding = false;
  }

  /** A row's height as it is laid out now, whether drawn or left as space. @param {Key} key */
  tall(key) { return this.heights[key] ?? this.guesses[key] ?? 0; }

  /** Row `key` was laid out. @param {Key} key @param {number} height */
  sized(key, height) { this.heights[key] = height; }

  /** Another document, or a changed one: `now` and `was` are its blocks' texts, `guesses` their heights; a block's key is its number. Rows that aren't on screen take the
   *  height of the one that had their text; those that are keep theirs, as Herdr only tells of a change.
   *  @param {string[]} now @param {string[]} was @param {number[]} guesses */
  replace(now, was, guesses) {
    /** @type {Map<string, Key>} */
    const by = new Map();
    for (const k in was) if (k in this.heights) by.set(was[Number(k)], k);
    const { heights } = this;
    this.heights = {};
    for (const k in heights) if (this.has(k) || !(k in was)) this.heights[k] = heights[k];
    for (const k in now) {
      const from = by.get(now[Number(k)]);
      if (from !== undefined && !this.has(k)) this.heights[k] = heights[from];
    }
    this.guesses = Object.fromEntries(guesses.entries());
    this.range = null;
  }
  /** @param {string} k a key, as an object gives it */
  has(k) { return this.drawn.has(k) || this.drawn.has(Number(k)); }

  /** @param {number} y */
  topAt(y) {
    let top = 0;
    for (const [i, k] of this.keys.entries()) { const h = this.tall(k); if (top + h > y) return { i, top }; top += h; }
    return { i: this.keys.length - 1, top: top - this.tall(this.keys[this.keys.length - 1]) };
  }

  /** The rows that touch the space from `a` to `b`. @param {number} a @param {number} b @returns {[number, number]} */
  between(a, b) {
    let top = 0, from = -1, to = 0;
    for (const [i, k] of this.keys.entries()) {
      const end = top + this.tall(k);
      if (end > a && from < 0) from = i;
      if (top < b) to = i + 1;
      top = end;
    }
    return [from < 0 ? Math.max(0, this.keys.length - 1) : from, Math.max(to, from + 1)];
  }

  /** Whether to draw again: the rows drawn no longer reach far enough around the view, or a place was held. @param {number} y @param {number} view */
  moved(y, view) {
    if (this.whole || !this.range || !(view > 0)) return false;
    if (this.holding) return true;
    const [a, b] = this.between(y - LEFT * view, y + (1 + LEFT) * view);
    return a < this.range[0] || b > this.range[1];
  }

  /** What to draw. `keys`: the rows. `y`, `view`: where the page is scrolled to, and the height of the view (0: not laid out
   *  yet). `at`: the row that this draw scrolls to, or (`held`) holds at the top. `keep`: rows that stay drawn wherever they are.
   *  `hold`: the row to hold, and how far into it the top of the view is (less than 0: it starts below that).
   *  @param {{ keys: Key[], y: number, view: number, at?: Key | null, held?: boolean, keep?: (Key | null | undefined)[], whole: boolean }} o
   *  @returns {{ pieces: Piece[], hold: { row: Key, into: number } | null }} */
  pick({ keys, y, view, at = null, held = false, keep = [], whole }) {
    const was = this.drawn, before = this.keys;
    this.holding = false;
    this.keys = keys;
    this.whole = whole;
    if (whole) {
      this.range = null;
      this.drawn = new Set(keys);
      return { pieces: keys.map((_k, row) => ({ row })), hold: null };
    }
    view = view > 0 ? view : VIEW;
    y = y > 0 ? y : 0;
    const to = at === null ? -1 : keys.indexOf(at);
    // A row put in or taken out (the note editor) moves the others along: the same ones stay drawn, as others that came in
    // above could move the page.
    if (this.range && before.length !== keys.length) {
      const a = keys.indexOf(before[this.range[0]]), b = keys.indexOf(before[this.range[1] - 1]);
      this.range = a >= 0 && b >= a ? [a, b + 1] : null;
    }
    if (to >= 0 && !(this.range && was.has(keys[to]) && to >= this.range[0] && to < this.range[1])) {
      // It may end up at the top of the view, or at its bottom.
      let top = 0;
      for (let i = 0; i < to; i++) top += this.tall(keys[i]);
      this.range = this.between(top - (1 + AHEAD) * view, top + this.tall(keys[to]) + (1 + AHEAD) * view);
    // Scrolling to a row that is there, others that came in above could move it: they come with the next look.
    } else if (!this.range || ((to < 0 || held) && this.moved(y, view))) {
      this.range = this.between(y - AHEAD * view, y + (1 + AHEAD) * view);
    }
    const [from, end] = this.range;
    /** @type {Piece[]} */
    const pieces = [];
    this.drawn = new Set();
    keys.forEach((k, row) => {
      const last = pieces[pieces.length - 1];
      if ((row >= from && row < end) || keep.includes(k)) { pieces.push({ row }); this.drawn.add(k); }
      else if (last && "gap" in last) last.gap += this.tall(k);
      else pieces.push({ gap: this.tall(k) });
    });
    if (at !== null || !(y > 0)) return { pieces, hold: null };
    // A height remembered from before may be wrong by now (a note went, the text changed), so any row that comes in counts.
    // What stays put is the first row in view that was drawn already: after a leap those above it are new too.
    let { i: still, top } = this.topAt(y);
    const first = { i: still, top };
    while (still < keys.length && top < y + view && !was.has(keys[still])) top += this.tall(keys[still++]);
    const place = still < keys.length && top < y + view ? { i: still, top } : first;
    for (let i = 0; i < place.i; i++) {
      const k = keys[i];
      if (this.drawn.has(k) && !was.has(k)) { this.holding = true; return { pieces, hold: { row: keys[place.i], into: y - place.top } }; }
    }
    return { pieces, hold: null };
  }
}

/** Scrolls to child `at` of the area, when there is one. @param {import("gpui-base").ScrollHandle} scroll @param {number} at */
export function reveal(scroll, at) { if (at >= 0) try { scroll.scroll_to_item(at); } catch {} }

/** Holds a place at the top of the view, whatever height the rows above it take. A mod can only ask Herdr to reveal a
 *  child, so this puts in one exactly as tall as the view, which takes up no room, and reveals it: that is right in the
 *  same layout, with no frame in the old place. `at`: where the row is in `list`, the children of the scroll area. `end`:
 *  the space under the last row.
 *  @param {import("gpui-base").ScrollHandle} scroll @param {Near} near @param {Element[]} list @param {number} at
 *  @param {{ row: Key, into: number }} place @param {number} view @param {number} end */
export function holdRow(scroll, near, list, at, { row, into }, view, end) {
  if (at < 0) return;
  // Not past the end of the document, or it could be scrolled too far and jump back afterwards.
  let below = end - into;
  for (const k of near.keys.slice(near.keys.indexOf(row))) below += near.heights[k] ?? near.guesses[k] ?? Infinity;
  const tall = Math.max(0, Math.min(view, below));
  list.splice(at, 0, div().id("pr-hold").flex_none().w_full().h(tall).mt(into).mb(-(tall + into)));
  reveal(scroll, at);
}
