// The words the board and the sidebar say about beads. Pure.
import { ago } from "./git/ui.js";

/** @import { Bead, Column, Model } from "./types" */

/** @type {Record<Column, string>} */
export const NAME = { run: "In progress", ready: "Ready", blocked: "Blocked", closed: "Closed" };

/** @param {number} sec @returns {string} "12m" */
export const age = (sec) => ago(sec).replace("now", "<1m");

const STATE = { run: "in progress", ready: "not started", blocked: "also blocked", closed: "" };

/**
 * Why a bead is in Blocked, "" for any other. `tight` is for narrow cards.
 * @param {Model} model @param {Bead} bead @param {boolean} [tight]
 */
export function waitText(model, bead, tight = false) {
  const w = model.waiting(bead.id);
  if (!w) return "";
  if (w.kind === "parent") return `Parent ${model.short(w.parent.id)} is blocked`;
  if (w.kind === "status") {
    if (w.status === "deferred") return "Deferred";
    if (w.status === "blocked") return "Marked blocked";
    return "Blocked";
  }
  const [first, ...rest] = w.blockers.map((b) => model.short(b.id));
  if (tight) return `Waits on ${first}` + (rest.length ? ` +${rest.length}` : "");
  if (rest.length) return `Waits on ${[first, ...rest].join(", ")}`;
  const state = STATE[model.columnOf(w.blockers[0].id) ?? "closed"];
  return `Waits on ${first}` + (state ? ", " + state : "");
}
