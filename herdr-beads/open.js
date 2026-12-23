// Opens the windows this mod links to. mod.open takes no props, and a second
// call closes the window, so these open the same window by its key: Herdr then
// replaces an open one in its place.
import { openOverlay } from "herdr";

/** @import { Column } from "./types" */

/** The board, at a bead, a column or an epic. @param {{ sel?: string, column?: Column, epic?: string }} [at] */
export function openBoard(at = {}) {
  openOverlay({ mod: "beads", kind: "window", key: "beads", width: 0.8, height: 0.8, props: at });
}

/** The git window at a worktree, sized as its mod.json says. @param {string} folder @param {string | null} on */
export function openGit(folder, on) {
  openOverlay({ mod: "git", kind: "dialog", width: 780, height: 820, props: { folder, on } });
}
