// Which bead is selected after the lists change. Pure.
import { COLUMNS } from "./model.js";

/** @import { Column, View } from "./types" */
/** @typedef {{ column: Column, index: number }} Spot */

/** The bead that detail shows and the keys act on: a parent put there, else the selected one.
 * @param {{ parent?: string | null, sel: string | null }} v */
export const shownOf = (v) => v.parent ?? v.sel;

/** Where a bead is drawn. @param {View | null} view @param {string | null} id @returns {Spot | null} */
export function spotOf(view, id) {
  if (!view || !id) return null;
  for (const column of COLUMNS) {
    const index = view.columns[column].findIndex((b) => b.id === id);
    if (index >= 0) return { column, index };
  }
  return null;
}

/**
 * The selected bead if it is still listed, else the one nearest to where it
 * was, else none. "Nearest" is the same place in its column, then the closest
 * column that has any, looking right first.
 * @param {View} view
 * @param {string | null} sel
 * @param {Spot | null} was where `sel` was last drawn
 * @returns {string | null}
 */
export function settleSelection(view, sel, was) {
  if (spotOf(view, sel)) return sel;
  const { column, index } = was ?? { column: COLUMNS[0], index: 0 };
  const at = COLUMNS.indexOf(column);
  for (let d = 0; d < COLUMNS.length; d++) {
    for (const c of [COLUMNS[at + d], COLUMNS[at - d]]) {
      const list = c && view.columns[c];
      if (list?.length) return list[Math.min(index, list.length - 1)].id;
    }
  }
  return null;
}
