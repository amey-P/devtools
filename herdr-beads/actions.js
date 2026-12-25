// What the board's controls and keys change in bd: claim, priority, close,
// reopen. No herdr imports; the rules and the sending are in rules.js.
//
// One write at a time, over all copies of the mod, for the bead, database and
// machine that were on screen at the press. Nothing on screen moves until bd
// confirmed and the beads were read again. No answer is never tried again, since
// bd may have done it.
import { carryOut, holds, readOnly, stands, told, unfit } from "./rules.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { Exec, Model } from "./types" */
/** @import { Order, Verb } from "./rules.js" */
/** @typedef {import("./main.js").default} Beads */
/** What bd said, beside the bead. `kind` picks the button that leads on.
 * @typedef {{ id: string, kind: "blocked" | "children" | "other", head: string, text: string }} Trouble */
/** `flying`: the command is out and has not ended, `until` when it must have. @typedef {{ id: string, verb: Verb, owner: object, sent: boolean, flying: boolean, until: number }} Request */

// ── Shared by all copies ──────────────────────────────────────────────────

/** Longer than exec lets a command run. */
const COMMAND = 25000;
/** @type {Request | null} */
let lock = null;
/** The lock's owner closed while its command was out. */
let orphan = false;
/** The write that is going on, from any copy, or null. */
export function writing() {
  if (lock && orphan && (!lock.flying || Date.now() > lock.until)) lock = null;
  return lock;
}

/**
 * A closed copy's tasks are cancelled, so it lets go here. A command that is out
 * keeps the lock until it ends. @param {object} owner @returns {Request | null} the write it leaves unconfirmed
 */
export function letGo(owner) {
  const mine = lock?.owner === owner ? lock : null;
  if (mine?.flying) orphan = true;
  else if (mine) lock = null;
  return mine;
}

/** Close reasons not sent yet, by database and bead: they outlive a refusal and the board. @type {Map<string, string>} */
const drafts = new Map();
/** @param {string | null} db @param {string} id */
const draftKey = (db, id) => JSON.stringify([db, id]);
/** @param {Beads} v @param {string | null} id */
export const draftOf = (v, id) => (id && drafts.get(draftKey(v.db, id))) || "";
/** Keeps what is typed for the bead being closed. @param {Beads} v @param {string} text */
export function keepDraft(v, text) {
  if (!v.closing) return;
  if (text) drafts.set(draftKey(v.db, v.closing), text); else drafts.delete(draftKey(v.db, v.closing));
}
/** For tests. */
export function forgetWrites() { lock = null; orphan = false; drafts.clear(); }

// ── The runner ────────────────────────────────────────────────────────────

/** Why the beads shown can't be written, or null. @param {Beads} v */
function closedTo(v) {
  if (v.place && !v.place.sure) return "Read-only: it is not known which machine this folder is on";
  return readOnly(v.state) ?? (v.settledGen === v.generation ? null : "Read-only until these beads are read again");
}
/** Why the write controls are off, or null. @param {Beads} v */
export const locked = (v) => (writing() ? "bd is still writing" : closedTo(v));

/**
 * After a read put another bead under the keys, the first key or click only says
 * which one it is. @param {Beads} v @returns {boolean} it was used up
 */
export function introduced(v) {
  const id = v.jumped;
  v.jumped = null;
  if (!id || id !== v.shown) return false;
  v.say(`${v.model.short(id)} is the selected bead now: ${v.model.byId.get(id)?.title ?? ""}`, { id });
  return true;
}

/**
 * @param {Beads} v @param {Context | AsyncContext} cx
 * @param {Verb} verb @param {string} id the bead the control was drawn for @param {any} [value] the priority or the reason
 */
export function write(v, cx, verb, id, value) {
  cx.notify();
  if (id === v.shown && introduced(v)) return;
  const { model, place } = v, name = model?.short(id) ?? id, bead = model?.byId.get(id);
  const no = locked(v) ?? (id === v.shown ? null : `${name} is not the bead shown any more`)
    ?? unfit(bead, model?.columnOf(id) === "ready", { verb, id, name, value });
  if (no || !model || !place?.where) { v.say(no ?? "The beads are not read yet", { bad: true }); return; }
  /** @type {Order} */
  const order = { verb, id, name, value, path: place.where.path, cwd: place.cwd };
  const { db } = v, { on } = place, sameFolder = v.guard();
  /** @type {Request} */
  const mine = lock = { id, verb, owner: v, sent: false, flying: false, until: 0 };
  orphan = false;
  v.trouble = null;
  v.result = null;
  cx.spawn(async (/** @type {AsyncContext} */ cx) => {
    let done = false;
    try { done = await finish(v, cx, order, model, db, () => run(v, cx, order, on, mine, sameFolder)); }
    finally {
      if (lock === mine) lock = null;
      const leave = v.leaving;
      v.leaving = null;
      // A refusal has to be seen, so the board then stays.
      if (leave && done) leave();
      cx.notify();
    }
  });
}

/** Waits for bd, looks again and sends. @param {Beads} v @param {AsyncContext} cx @param {Order} order @param {string | null} on @param {Request} mine @param {() => boolean} sameFolder */
function run(v, cx, order, on, mine, sameFolder) {
  return v.inTurn(on, cx, (exec, bd) => {
    /** @type {Exec} */
    const out = (argv, cwd) => {
      mine.sent = mine.flying = true;
      mine.until = Date.now() + COMMAND;
      const result = exec(argv, cwd, true), landed = () => { mine.flying = false; };
      result.then(landed, landed);
      return result;
    };
    return carryOut(exec, out, bd ?? "bd", order, () => {
      v.moved(cx);
      if (lock !== mine) return "The write was given up";
      return bd ? sameFolder() ? closedTo(v) : "The folder changed" : "bd not found";
    });
  });
}

/**
 * Reads the beads again and says what became of the write.
 * @param {Beads} v @param {AsyncContext} cx @param {Order} order @param {Model} before @param {string | null} db
 * @param {() => ReturnType<typeof carryOut>} go @returns {Promise<boolean>} the bead is as the write wanted it
 */
async function finish(v, cx, order, before, db, go) {
  const { verb, id, name, value } = order, outcome = await go();
  const head = outcome.kind === "refused" ? `bd refused to ${verb === "priority" ? "change" : verb} ${name}` : `No answer from bd about ${name}`;
  if (outcome.kind === "unsent") v.say(outcome.text, { bad: true });
  else if (outcome.kind !== "done" && v.db === db) {
    const { kind, text } = outcome;
    v.trouble = { id, head, text, kind: kind === "unknown" ? "other" : /blocked by/.test(text) ? "blocked" : /open child/.test(text) ? "children" : "other" };
    v.say(head, { bad: true, id });
  }
  cx.notify();
  await v.reread(cx);
  if (outcome.kind === "unsent") { v.say(outcome.text, { bad: true }); return false; }
  if (v.db !== db) {
    // Other beads are on screen: the full ID says which bead this is about.
    v.say(outcome.kind === "done" ? `${id}: bd accepted the ${verb}` : `${head} (${id})`, { bad: outcome.kind !== "done" });
    return outcome.kind === "done";
  }
  const after = v.state.kind === "ready" ? v.model : null, bead = after?.byId.get(id), reached = holds(order, bead);
  if (verb === "close") {
    const key = draftKey(db, id);
    // Typed further since, here or in another copy: that is a new draft.
    if (reached && drafts.get(key) === value) drafts.delete(key);
    else if (!reached && !drafts.has(key)) drafts.set(key, value);
    if (bead?.status === "closed" && v.closing === id) { v.endClose(); v.settleSel(); }
  }
  if (outcome.kind === "refused") v.say(head, { bad: true, id });
  else if (!after) v.say(outcome.kind === "done" ? `bd accepted it, but reading ${name} again failed` : head, { bad: true, id });
  else if (outcome.kind === "done") {
    v.say(reached ? told(order, before, after) : `bd accepted it, but ${name}: ${stands(order, after)}`, { bad: !reached, id });
    if (v.shown === id && !v.parent) v.reveal = true;
  } else {
    if (reached) v.trouble = null;
    v.say(`${head} · ${stands(order, after)}`, { bad: true, id });
  }
  return reached;
}

// ── What the controls and keys do ─────────────────────────────────────────

/** Opens the reason field for a bead shown. @param {Beads} v @param {string} id @param {Context} cx */
export function askClose(v, id, cx) {
  cx.notify();
  if (id !== v.shown || introduced(v)) return;
  const no = locked(v);
  if (v.model?.byId.get(id)?.status === "closed") return;
  if (no) { v.say(no, { bad: true }); return; }
  v.showPanel(cx);
  v.focus = "list";
  v.closing = id;
  v.reason.set_value(draftOf(v, id));
  v.reason.focus();
  v.reasoning = true;
}

/** An epic whose beads are all closed goes through the same field. @param {Beads} v @param {string} id @param {Context} cx */
export function askCloseEpic(v, id, cx) {
  const no = locked(v);
  if (no) { v.say(no, { bad: true }); cx.notify(); return; }
  v.showParent(id, cx);
  askClose(v, id, cx);
}

/** Sends the text this field shows, whatever another copy typed. @param {Beads} v @param {Context} cx */
export function confirmClose(v, cx) {
  const { closing } = v, text = v.reason.value();
  if (closing && closing === v.shown && text.trim() && !writing()) write(v, cx, "close", closing, text);
}

/** Puts the field away; what was typed stays with the bead. @param {Beads} v @param {Context} cx */
export function cancelClose(v, cx) {
  if (writing()) return;
  v.endClose();
  v.settleSel();
  v.trouble = null;
  cx.notify();
}
