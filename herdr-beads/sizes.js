// Where everything in the sidebar section goes. Pure: heights are set, not
// measured, so the section knows before drawing whether it fits.

/** @import { Column } from "./types" */
/** @typedef {"run" | "ready" | "blocked"} Group */

/** @type {readonly Group[]} */
export const GROUPS = ["run", "ready", "blocked"];
export const HEAD = 36, LINE = 28, END = 8, EMPTY = 24;
/** Row heights. @type {Record<Group, number>} */
export const ROW = { run: 46, ready: 28, blocked: 46 };
/** Under this height there are only three links to the board. */
export const SHORT = 220;
/** Narrower than this it is a rail. */
export const RAIL = 160;
/** Rows drawn per group: a slow draw is stopped by the runtime. The rest is one line. */
export const MOST = 50;

/** @param {number} n how many beads @param {Group} group @returns {number} height of its rows, with the "more" line */
export const rowsHeight = (n, group) => Math.min(n, MOST) * ROW[group] + (n > MOST ? LINE : 0);

/**
 * @param {Record<Column, { length: number }>} lists
 * @param {{ height: number, folded: boolean, stale: boolean }} now
 * @returns {{ form: "short" | "tight" | "open", blocked: number }} tight: header and Blocked are pinned and the middle
 *   scrolls. `blocked` is the height of its rows.
 */
export function sideLayout(lists, { height, folded, stale }) {
  const group = (/** @type {Group} */ k) => LINE + (rowsHeight(lists[k].length, k) || EMPTY) + END;
  const all = rowsHeight(lists.blocked.length, "blocked"), blocked = folded ? 0 : all;
  // 1 for the line on top.
  const room = height - 1;
  if (room < SHORT) return { form: "short", blocked: 0 };
  const natural = HEAD + group("run") + group("ready") + LINE + (blocked || (folded ? 0 : EMPTY)) + END;
  if (natural <= room) return { form: "open", blocked };
  const space = room - HEAD - LINE - (stale ? LINE : 0);
  return { form: "tight", blocked: Math.min(blocked, Math.floor(space / 2)) };
}

/**
 * What was asked of layout.resize, or "" when the block has another height:
 * Herdr drops the size when the layout file is read again, so it is asked for anew.
 * Called only when the height changed, so a refused size can't loop.
 * @param {string} asked @param {number} height
 */
export function stillAsked(asked, height) {
  const px = asked ? JSON.parse(asked).px : undefined;
  return px !== undefined && Math.abs(px - height) > 1 ? "" : asked;
}
