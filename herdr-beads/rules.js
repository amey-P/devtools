// What may be written to bd, and the one way it is sent. No herdr imports, no
// state: the lock, the drafts and the view are in actions.js.
import { claimArgv, closeArgv, loadBead, loadReady, priorityArgv, refusal, reopenArgv, where } from "./load.js";
import { NAME } from "./words.js";

/** @import { Bead, BeadsState, Exec, Model } from "./types" */
/** @typedef {"claim" | "priority" | "close" | "reopen"} Verb */
/** `value` is the priority or the reason. @typedef {{ verb: Verb, id: string, name: string, value: any, path: string, cwd: string }} Order */
/** @typedef {{ kind: "done" } | { kind: "refused", text: string } | { kind: "unknown", text: string } | { kind: "unsent", text: string }} Outcome */

/** Why nothing may be written now, whatever the bead; null when it may. @param {BeadsState} state */
export function readOnly(state) {
  if (state.kind === "ready") return null;
  return state.kind === "stale" ? "Read-only: these beads are stale. Retry first." : "The beads are not read yet";
}

/**
 * Why this write makes no sense for the bead, or null.
 * @param {Bead | null | undefined} bead @param {boolean} ready bd lists it as ready
 * @param {{ verb: Verb, id: string, name: string, value?: any }} order
 */
export function unfit(bead, ready, { verb, id, name, value }) {
  if (!bead) return `${id} is no longer in bd`;
  const closed = bead.status === "closed";
  if (verb === "reopen") return closed ? null : `${name} is not closed`;
  if (closed) return `${name} is closed`;
  // bd itself would let the same person claim a bead twice, or one that waits.
  if (verb === "claim") return bead.status === "in_progress" ? `${name} is already in progress` : ready ? null : `${name} is not ready to claim`;
  if (verb === "priority") {
    if (!Number.isInteger(value) || value < 0 || value > 4) return "Priority must be 0 to 4";
    return bead.priority === value ? `${name} is already P${value}` : null;
  }
  return String(value ?? "").trim() ? null : "Write a reason first";
}

/** @param {string} bd @param {{ verb: Verb, id: string, value?: any }} order */
export function argvOf(bd, { verb, id, value }) {
  if (verb === "claim") return claimArgv(bd, id);
  if (verb === "priority") return priorityArgv(bd, id, value);
  return verb === "close" ? closeArgv(bd, id, value) : reopenArgv(bd, id);
}

/** @param {any} e */
const said = (e) => String(e?.message ?? e);

/** Runs one write, once. @param {Exec} exec @param {string[]} argv @param {string} cwd @returns {Promise<Outcome>} */
export async function send(exec, argv, cwd) {
  try {
    const result = await exec(argv, cwd);
    if (result.code === 0) return { kind: "done" };
    // Ended by a signal: it said nothing about what it had done by then.
    if (!(result.code > 0 && result.code < 128)) return { kind: "unknown", text: `bd was stopped (exit ${result.code})` };
    return { kind: "refused", text: refusal(result) };
  } catch (e) {
    return { kind: "unknown", text: said(e) };
  }
}

/**
 * Looks once more, then sends. bd finds its database from the folder and takes
 * part of an ID for a whole one, so both are checked against bd itself, in the
 * same turn as the write.
 * @param {Exec} read @param {Exec} write the exec for the write alone @param {string} bd @param {Order} order
 * @param {() => string | null} stop why it must not go out any more
 * @returns {Promise<Outcome>}
 */
export async function carryOut(read, write, bd, order, stop) {
  const { cwd, id } = order;
  let no = stop();
  if (!no) {
    try {
      const at = await where(read, bd, cwd);
      if (at?.path !== order.path) no = "This folder uses another beads database now";
      else {
        const bead = await loadBead(read, bd, cwd, id);
        no = unfit(bead, order.verb === "claim" && (await loadReady(read, bd, cwd)).has(id), order);
      }
    } catch (e) { no = said(e); }
    no ??= stop();
  }
  return no ? { kind: "unsent", text: `${no}. Nothing was written.` } : send(write, argvOf(bd, order), cwd);
}

/** The bead is as the write wanted it. @param {Order} order @param {Bead | undefined} bead */
export function holds({ verb, value }, bead) {
  if (!bead) return false;
  if (verb === "priority") return bead.priority === value;
  if (verb === "claim") return bead.status === "in_progress";
  return verb === "reopen" ? bead.status !== "closed" : bead.status === "closed" && (bead.closeReason ?? "").trim() === value.trim();
}

/** What a write did, from the beads before and after it. @param {Order} order @param {Model} before @param {Model} after */
export function told({ verb, id, name, value }, before, after) {
  if (verb === "claim") return "Claimed " + name;
  if (verb === "reopen") return "Reopened " + name;
  if (verb === "priority") return `${name} is now P${value}`;
  const free = before.unblocks(id).filter((b) => after.columnOf(b.id) === "ready").map((b) => before.short(b.id));
  const some = free.slice(0, 3).join(", ") + (free.length > 3 ? ` +${free.length - 3}` : "");
  return `Closed ${name}` + (some ? ` · ${some} ready` : "");
}

/** How a bead reads now, when bd's answer does not settle it. @param {Order} order @param {Model} model */
export function stands(order, model) {
  const { verb, id } = order, bead = model.byId.get(id), column = model.columnOf(id);
  if (!bead) return "it is gone";
  if (verb === "close" && bead.status === "closed" && !holds(order, bead)) return `it is closed with another reason: ${bead.closeReason ?? "none"}`;
  return `it now reads ${column ? NAME[column].toLowerCase() : bead.status === "closed" ? "closed" : "open"}, P${bead.priority}`;
}
