// Opens the windows this mod links to.
import { closeOverlay, openOverlay, props, run } from "herdr";

/** @import { Column } from "./types" */

/** @typedef {import("./main.js").default} Beads */
/** `db`: the database `sel` or `epic` is in. `pinned`: the folder the sidebar is held at, for the board to stay at too.
 * @typedef {{ sel?: string, column?: Column, epic?: string, db?: string | null, pinned?: { folder: string, on: string | null } | null }} Where */
/** Where the next board opens, and the board that is open. Shared: Herdr runs this module once for every copy.
 * @type {Where | null} */
let asked = null;
/** @type {string | null} */
let shown = null;

/**
 * The board, at a bead, a column or an epic. Only a window that mod.open made is
 * closed by its key, and mod.open takes no props, so the place is left here.
 * @param {Beads} v the sidebar it is opened from: the same ID elsewhere is another bead
 * @param {{ sel?: string, column?: Column, epic?: string }} [at]
 */
export function openBoard(v, at = {}) {
  const { folder, on } = props() ?? {};
  asked = { ...at, db: v.db, pinned: folder ? { folder, on: on ?? null } : null };
  // An open one would be closed by mod.open.
  if (shown) closeOverlay(shown);
  shown = null;
  run("mod.open", { name: "beads" });
}

/** The board that opened takes the place left for it. No other copy may ask. @param {string} overlay its id @returns {Where | null} */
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
