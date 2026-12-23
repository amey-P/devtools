// Everything the board changes in bd: claim, priority, close, reopen. No herdr
// imports. The view brings the reading and the exec; the rules are here.
//
// One write at a time, over all copies of the mod. Nothing on screen moves until
// bd confirmed and the beads were read again. No answer is never tried again,
// since bd may have done it.
import { claimArgv, closeArgv, priorityArgv, refusal, reopenArgv } from "./load.js";
import { NAME } from "./words.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { Bead, BeadsState, Exec, Model } from "./types" */
/** @typedef {import("./main.js").default} Beads */
/** @typedef {"claim" | "priority" | "close" | "reopen"} Verb */
/** What bd said, beside the bead. `kind` picks the button that leads on.
 * @typedef {{ id: string, kind: "blocked" | "children" | "other", head: string, text: string }} Trouble */
/** @typedef {{ kind: "done" } | { kind: "refused", text: string } | { kind: "unknown", text: string } | { kind: "unsent", text: string }} Outcome */

// ── Rules ─────────────────────────────────────────────────────────────────

/** Why nothing may be written now, whatever the bead; null when it may. @param {BeadsState} state */
export function readOnly(state) {
  if (state.kind === "ready") return null;
  return state.kind === "stale" ? "Read-only: these beads are stale. Retry first." : "The beads are not read yet";
}

/**
 * Why this write makes no sense for the bead as last read, or null.
 * @param {Model | null} model @param {Verb} verb @param {string} id @param {any} [value] the priority or the reason
 */
export function unfit(model, verb, id, value) {
  const bead = model?.byId.get(id);
  if (!model || !bead) return `${id} is not among the beads read last`;
  const name = model.short(id), closed = bead.status === "closed";
  if (verb === "reopen") return closed ? null : `${name} is not closed`;
  if (closed) return `${name} is closed`;
  if (verb === "claim") return model.columnOf(id) === "ready" ? null : `${name} is not ready to claim`;
  if (verb === "priority") {
    if (!Number.isInteger(value) || value < 0 || value > 4) return "Priority must be 0 to 4";
    return bead.priority === value ? `${name} is already P${value}` : null;
  }
  return String(value ?? "").trim() ? null : "Write a reason first";
}

/** @param {string} bd @param {Verb} verb @param {string} id @param {any} value */
export function argvOf(bd, verb, id, value) {
  if (verb === "claim") return claimArgv(bd, id);
  if (verb === "priority") return priorityArgv(bd, id, value);
  return verb === "close" ? closeArgv(bd, id, value) : reopenArgv(bd, id);
}

/** Runs one write, once. @param {Exec} exec @param {string[]} argv @param {string} cwd @returns {Promise<Outcome>} */
export async function send(exec, argv, cwd) {
  try {
    const result = await exec(argv, cwd);
    if (result.code === 0) return { kind: "done" };
    // Ended by a signal: it said nothing about what it had done by then.
    if (!(result.code > 0 && result.code < 128)) return { kind: "unknown", text: `bd was stopped (exit ${result.code})` };
    return { kind: "refused", text: refusal(result) };
  } catch (e) {
    return { kind: "unknown", text: String(/** @type {any} */ (e)?.message ?? e) };
  }
}

/** The bead is as the write wanted it. @param {Verb} verb @param {Bead | undefined} bead @param {any} value */
export function holds(verb, bead, value) {
  if (!bead) return false;
  if (verb === "priority") return bead.priority === value;
  return verb === "claim" ? bead.status === "in_progress" : (bead.status === "closed") === (verb === "close");
}

/**
 * What a confirmed write did, from the beads before and after it.
 * @param {Verb} verb @param {string} id @param {any} value @param {Model} before @param {Model} after
 */
export function told(verb, id, value, before, after) {
  const name = before.short(id);
  if (verb === "claim") return "Claimed " + name;
  if (verb === "reopen") return "Reopened " + name;
  if (verb === "priority") return `${name} is now P${value}`;
  const free = before.unblocks(id).filter((b) => after.columnOf(b.id) === "ready").map((b) => before.short(b.id));
  const some = free.slice(0, 3).join(", ") + (free.length > 3 ? ` +${free.length - 3}` : "");
  return `Closed ${name}` + (some ? ` · ${some} ready` : "");
}

/** @param {Model} model @param {string} id */
const stands = (model, id) => {
  const bead = model.byId.get(id), column = model.columnOf(id);
  return !bead ? "gone" : (column ? NAME[column].toLowerCase() : bead.status === "closed" ? "closed" : "open") + ", P" + bead.priority;
};

// ── Shared by all copies ──────────────────────────────────────────────────

/** Longer than any write with the read after it: a lock whose owner is gone must not stay. */
const LOCK_LIMIT = 120000;
/** @type {{ id: string, owner: object, at: number } | null} */
let lock = null;
/** The write that is going on, from any copy, or null. */
export const writing = () => (lock && Date.now() - lock.at < LOCK_LIMIT ? lock : null);

/** Close reasons not sent yet, by machine, database and bead: they outlive a refusal and the board. @type {Map<string, string>} */
const drafts = new Map();
/** @param {Beads} v @param {string} id */
const draftKey = (v, id) => JSON.stringify([v.at?.on ?? null, v.place?.where?.path, id]);
/** @param {Beads} v @param {string | null} id */
export const draftOf = (v, id) => (id && drafts.get(draftKey(v, id))) || "";
/** Keeps what is typed for the bead being closed. @param {Beads} v @param {string} text */
export function keepDraft(v, text) {
  if (!v.closing) return;
  if (text) drafts.set(draftKey(v, v.closing), text); else drafts.delete(draftKey(v, v.closing));
}

/** A closed copy's tasks are cancelled, so it lets go here. @param {object} owner */
export function letGo(owner) { if (lock?.owner === owner) lock = null; }
/** For tests. */
export function forgetWrites() { lock = null; drafts.clear(); }

// ── The runner ────────────────────────────────────────────────────────────

/** Why the write controls are off, or null. @param {Beads} v */
export const locked = (v) => (writing() ? "bd is still writing" : readOnly(v.state));

/**
 * @param {Beads} v @param {Context | AsyncContext} cx
 * @param {Verb} verb @param {string} id @param {any} [value] the priority or the reason
 */
export function write(v, cx, verb, id, value) {
  const no = locked(v) ?? unfit(v.model, verb, id, value);
  if (no) { v.say(no, { bad: true }); cx.notify(); return; }
  const mine = lock = { id, owner: v, at: Date.now() };
  const sameFolder = v.guard(), before = /** @type {Model} */ (v.model), name = before.short(id);
  const draft = draftKey(v, id);
  v.trouble = null;
  v.result = null;
  cx.notify();
  cx.spawn(async (/** @type {AsyncContext} */ cx) => {
    try {
      const outcome = await v.bdTurn(cx, async (exec, bd, cwd) => {
        // It waited for its turn: what was true at the press may not be any more.
        v.moved(cx);
        const late = !sameFolder() ? "The folder changed, so nothing was written" : readOnly(v.state) ?? unfit(v.model, verb, id, value);
        return late || !bd || !cwd ? /** @type {Outcome} */ ({ kind: "unsent", text: late ?? "bd not found" }) : send(exec, argvOf(bd, verb, id, value), cwd);
      });
      if (outcome.kind === "unsent") { v.say(outcome.text, { bad: true }); return; }
      if (outcome.kind === "done" && verb === "close") drafts.delete(draft);
      const head = outcome.kind === "refused" ? `bd refused to ${verb === "priority" ? "change" : verb} ${name}` : `No answer from bd about ${name}`;
      if (outcome.kind !== "done" && sameFolder()) {
        const { text } = outcome;
        v.trouble = { id, head, text, kind: outcome.kind === "unknown" ? "other" : /blocked by/.test(text) ? "blocked" : /open child/.test(text) ? "children" : "other" };
        v.say(head, { bad: true, id });
        cx.notify();
      }
      if (sameFolder()) await v.beadsLane.ask(cx);
      if (!sameFolder()) {
        // Another repo is on screen: the full ID says which bead this is about.
        v.say(outcome.kind === "done" ? `${id}: ${verb} done` : `${head} (${id})`, { bad: outcome.kind !== "done" });
        return;
      }
      const after = v.state.kind === "ready" ? v.model : null, reached = holds(verb, after?.byId.get(id), value);
      if (outcome.kind === "done") {
        if (v.closing === id) v.endClose();
        v.say(after ? told(verb, id, value, before, after) : `bd did it, but reading ${name} again failed`, { bad: !after, id });
        if (v.shown === id && !v.parent) v.reveal = true;
      } else if (outcome.kind === "unknown" && after) {
        if (reached) {
          v.trouble = null;
          if (verb === "close") { drafts.delete(draft); if (v.closing === id) v.endClose(); }
        }
        v.say(`${head} · it now reads ${stands(after, id)}`, { bad: true, id });
      } else v.say(head, { bad: true, id });
    } finally {
      if (lock === mine) lock = null;
      cx.notify();
    }
  });
}

// ── What the controls and keys do ─────────────────────────────────────────

/** @param {Beads} v @param {Context} cx */
export function claim(v, cx) { if (v.shown) write(v, cx, "claim", v.shown); }
/** @param {Beads} v @param {Context} cx */
export function reopen(v, cx) { if (v.shown) write(v, cx, "reopen", v.shown); }

/** Opens the reason field for the bead shown. @param {Beads} v @param {Context} cx */
export function askClose(v, cx) {
  const id = v.shown, no = locked(v);
  if (!id || v.model?.byId.get(id)?.status === "closed") return;
  if (no) v.say(no, { bad: true });
  else {
    v.panel = true;
    v.focus = "list";
    v.closing = id;
    v.reason.set_value(draftOf(v, id));
    v.reason.focus();
    v.reasoning = true;
  }
  cx.notify();
}

/** An epic whose beads are all closed goes through the same field. @param {Beads} v @param {string} id @param {Context} cx */
export function askCloseEpic(v, id, cx) {
  const no = locked(v);
  if (no) { v.say(no, { bad: true }); cx.notify(); return; }
  v.showParent(id, cx);
  askClose(v, cx);
}

/** @param {Beads} v @param {Context} cx */
export function confirmClose(v, cx) {
  // A bead that is no longer the one shown must not be closed by Enter.
  if (v.closing && v.closing === v.shown && draftOf(v, v.closing).trim() && !writing()) write(v, cx, "close", v.closing, draftOf(v, v.closing));
}

/** Puts the field away; what was typed stays with the bead. @param {Beads} v @param {Context} cx */
export function cancelClose(v, cx) {
  if (writing()) return;
  v.endClose();
  v.trouble = null;
  cx.notify();
}
