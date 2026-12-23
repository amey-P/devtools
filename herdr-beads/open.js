// Opens the windows this mod links to.
import { closeOverlay, openOverlay, run } from "herdr";

/** @import { Column } from "./types" */

/** @typedef {{ sel?: string, column?: Column, epic?: string }} Where */
/** Where the next board opens, and the board that is open. Shared: Herdr runs this module once for every copy.
 * @type {Where | null} */
let asked = null;
/** @type {string | null} */
let shown = null;

/**
 * The board, at a bead, a column or an epic. Only a window that mod.open made is
 * closed by its key, and mod.open takes no props, so the place is left here.
 * @param {Where} [at]
 */
export function openBoard(at = {}) {
  asked = at;
  // An open one would be closed by mod.open.
  if (shown) closeOverlay(shown);
  shown = null;
  run("mod.open", { name: "beads" });
}

/** The board that opened takes the place left for it. @param {string | null} overlay its id @returns {Where | null} */
export function takePlace(overlay) {
  const at = asked;
  asked = null;
  shown = overlay;
  return at;
}

/** The git window at a worktree, and at a commit when given, sized as its mod.json says.
 * @param {string} folder @param {string | null} on @param {string} [commit] */
export function openGit(folder, on, commit) {
  openOverlay({ mod: "git", kind: "dialog", width: 780, height: 820, props: { folder, on, ...(commit ? { commit } : {}) } });
}
