// Text sizes worked out before drawing: a mod can neither measure text nor cut
// it after two lines. Pure.
import { ADVANCE, KERNING, UPEM } from "./widths.js";

/** @import { Bead } from "./types" */
/** @typedef {{ lines: string[], height: number }} CardLayout */

/** Card heights for a title of one and two lines, and the gap under a card. */
export const CARD = { one: 62, two: 78, gap: 6, size: 14 };
// Border and padding of a card, left and right.
const INSET = 22;
// The renderer places glyphs on fractions of a pixel.
const SPARE = 0.25;

/** @type {Map<string, number> | null} */
let pairs = null;
/** @param {string} pair */
function kern(pair) {
  if (!pairs) {
    pairs = new Map();
    for (const [a, rows] of Object.entries(KERNING)) {
      for (let i = 0; i < rows.length; i += 2) for (const b of /** @type {string} */ (rows[i + 1])) pairs.set(a + b, /** @type {number} */ (rows[i]));
    }
  }
  return pairs.get(pair) ?? 0;
}

/** A glyph Geist doesn't have comes from another font: a guess, wide for CJK and emoji. @param {string} c */
const other = (c) => (/\p{M}|\u200d|\ufe0f/u.test(c) ? 0 : c.codePointAt(0) >= 0x1100 ? 1.25 : 0.68) * UPEM;

/** Width in px of one line of Geist Regular. @param {string} text @param {number} [size] */
export function textWidth(text, size = CARD.size) {
  let n = 0, before = "";
  for (const c of text) {
    n += (ADVANCE[c] ?? other(c)) + (before ? kern(before + c) : 0);
    before = c;
  }
  return n * size / UPEM;
}

/** As much of the text as fits with an ellipsis. @param {string} text @param {number} width @param {number} size */
function cut(text, width, size) {
  const chars = [...text];
  let low = 0, high = chars.length;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (textWidth(chars.slice(0, mid).join("").trimEnd() + "…", size) <= width) low = mid; else high = mid - 1;
  }
  return chars.slice(0, low).join("").trimEnd() + "…";
}

/**
 * A title as one or two lines that fit in `width` px, the last cut with an
 * ellipsis. Breaks after spaces and hyphens, inside a word only when it must.
 * @param {string} title @param {number} width @param {number} [size]
 * @returns {string[]}
 */
export function wrap2(title, width, size = CARD.size) {
  const text = title.replace(/\s+/g, " ").trim(), room = width - SPARE;
  if (textWidth(text, size) <= room) return [text];
  let first = "";
  for (const part of text.match(/[^ -]*(?:-+ ?| |$)/g) ?? []) {
    if (textWidth((first + part).trimEnd(), size) > room) break;
    first += part;
  }
  if (!first) {
    for (const c of text) {
      if (first && textWidth(first + c, size) > room) break;
      first += c;
    }
  }
  const rest = text.slice(first.length).trimStart();
  return [first.trimEnd(), textWidth(rest, size) <= room ? rest : cut(rest, room, size)];
}

/**
 * A card's title lines and height, kept in `cache` (the view's `cards`, which
 * main empties with each new snapshot): wrapping on every draw is too slow.
 * @param {Map<string, CardLayout>} cache @param {Bead} bead @param {number} width the card's full width
 * @returns {CardLayout}
 */
export function cardLayout(cache, bead, width) {
  // The title too: a card on its way out is drawn with the one it had.
  const key = JSON.stringify([width, bead.id, bead.title]);
  let card = cache.get(key);
  if (!card) {
    // Dragging the window's edge would otherwise keep every width it passed.
    if (cache.size > 5000) cache.clear();
    const lines = wrap2(bead.title, width - INSET);
    cache.set(key, card = { lines, height: lines.length > 1 ? CARD.two : CARD.one });
  }
  return card;
}

/** @param {Map<string, CardLayout>} cache @param {Bead} bead @param {number} width @returns {number} */
export const cardHeight = (cache, bead, width) => cardLayout(cache, bead, width).height;
