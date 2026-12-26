// Answering a simple decision in the notch: which reviews are small enough, the answer picked one question at a time,
// the undo hold before it goes, and writing decision.json. No herdr or gpui imports, so Node tests it.
// The draft and the answer have ChoiceForm's shapes (choice.js), so either view can carry on from the other.
/** @import { Decision, Question } from "./types"
 *  @import { ChoiceDraft } from "./choice.js" */

import { GUARD_MS } from "./motion.js";

export const HOLD_MS = 3000;

/** @param {unknown} v @param {number} max */
const text = (v, max) => typeof v === "string" && v.trim() !== "" && v.length <= max;
/** @param {unknown} v @param {number} max */
const optionalText = (v, max) => v === undefined || (typeof v === "string" && v.length <= max);
/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** @param {unknown} o */
const quickOption = (o) => isObject(o) && text(o.label, 48) && optionalText(o.description, 90)
  && (o.preview === undefined || o.preview === "");

/** @param {unknown} q */
const quickQuestion = (q) => isObject(q) && text(q.question, 140) && optionalText(q.context, 160)
  && optionalText(q.header, Infinity) && (q.multiSelect === undefined || q.multiSelect === false)
  && Array.isArray(q.options) && q.options.length >= 2 && q.options.length <= 4 && q.options.every(quickOption);

/** Whether a request.json can be answered in the notch; otherwise it opens in the full view.
 *  @param {unknown} req @returns {boolean} */
export function isQuick(req) {
  if (!isObject(req) || req.kind !== "choice" || req.mode !== "decision") return false;
  const qs = req.questions;
  if (!Array.isArray(qs) || qs.length < 1 || qs.length > 3) return false;
  // Array.from: every() would skip a hole.
  return Array.from(qs).every(quickQuestion) && new Set(qs.map((q) => q.question)).size === qs.length;
}

/** The form's part of a draft.json, or null. @param {unknown} draft @returns {ChoiceDraft | null} */
const choiceOf = (draft) => (isObject(draft) && isObject(draft.choice) ? draft.choice : null);

/** Whether a draft.json holds something the person typed (Other, a note, What's unclear?). The notch can't show it, so
 *  such a review opens in the full view. @param {unknown} draft @returns {boolean} */
export function draftBlocksQuick(draft) {
  const c = choiceOf(draft);
  return [c?.other, c?.notes, c?.unclear].some((list) => Array.isArray(list) && list.some((s) => typeof s === "string" && s.trim()));
}

/** Whether what a form would send is what the decision says. @param {import("./choice.js").ChoiceForm} f @param {Decision | null} d @returns {boolean} */
export function sameAnswer(f, d) {
  /** @param {Record<string, string>} [a] @param {Record<string, string>} [b] */
  const same = (a = {}, b = {}) => f.qs.every((q) => (a[q.question] ?? "") === (b[q.question] ?? ""));
  if (d?.decision === "answer") { const r = f.result(); return same(r.answers, d.answers) && same(r.notes, d.notes); }
  if (d?.decision === "clarify") { const r = f.clarifyResult(); return same(r.asks, d.asks) && same(r.picks, d.picks); }
  return false;
}

/** A sent answer as a form's draft: which options its labels are, and what is left as the Other text (the reverse of
 *  ChoiceForm.answerOf). @param {Question[]} questions @param {{ answers?: Record<string, string>, notes?: Record<string, string> }} decision
 *  @returns {ChoiceDraft} */
export function answerDraft(questions, { answers = {}, notes = {} }) {
  /** @type {Required<Pick<ChoiceDraft, "picks" | "other" | "otherOn" | "notes">>} */
  const out = { picks: [], other: [], otherOn: [], notes: [] };
  for (const q of questions) {
    let left = answers[q.question] ?? "";
    /** @type {number[]} */
    let picks = [];
    const whole = q.options.findIndex((o) => o.label === left);
    if (whole >= 0) { picks = [whole]; left = ""; }
    else if (q.multiSelect) for (;;) {
      // The longest label that fits: "Errors, late" may be one option and "Errors" another.
      const next = q.options.map((o, i) => ({ i, n: o.label.length, fits: left === o.label || left.startsWith(`${o.label}, `) }))
        .filter((o) => o.fits && o.n && !picks.includes(o.i)).sort((x, y) => y.n - x.n)[0];
      if (!next) break;
      picks.push(next.i);
      left = left.slice(next.n + 2);
    }
    out.picks.push(picks);
    out.other.push(left);
    out.otherOn.push(!!left);
    out.notes.push(notes[q.question] ?? "");
  }
  return out;
}

/** Two forms of one decision, joined question by question: what `mine` changed since `base` (what that form last read
 *  or wrote), over `theirs` (what is on disk now). Always whole, in ChoiceForm.toDraft()'s shape.
 *  @param {Question[]} questions @param {ChoiceDraft | null} base @param {ChoiceDraft | null} mine @param {ChoiceDraft | null} theirs
 *  @returns {Required<ChoiceDraft>} */
export function mergeDraft(questions, base, mine, theirs) {
  /** @type {Required<ChoiceDraft>} */
  const out = { picks: [], other: [], otherOn: [], notes: [], unclear: [] };
  questions.forEach((q, i) => {
    const at = (/** @type {ChoiceDraft | null} */ d) => {
      const p = d?.picks?.[i];
      return { picks: Array.isArray(p) ? [...p].sort((a, b) => a - b) : [], other: d?.other?.[i] ?? "", otherOn: d?.otherOn?.[i] ?? false,
        notes: d?.notes?.[i] ?? "", unclear: d?.unclear?.[i] ?? "" };
    };
    const was = at(base), here = at(mine), there = at(theirs);
    const picked = String(here.picks) !== String(was.picks), typed = here.other !== was.other, turned = here.otherOn !== was.otherOn;
    // Pick one: an option and Other rule each other out, so the answer is taken from one side.
    const answered = !q.multiSelect && (picked || typed || turned);
    out.picks.push(picked || answered ? here.picks : there.picks);
    out.otherOn.push(turned || typed || answered ? here.otherOn : there.otherOn);
    out.other.push(typed ? here.other : there.other);
    out.notes.push(here.notes !== was.notes ? here.notes : there.notes);
    out.unclear.push(here.unclear !== was.unclear ? here.unclear : there.unclear);
  });
  return out;
}

/** Saves a form as the review's draft.json, joined with what another view saved there. Rejects when it can't, or when
 *  what is there can't be read.
 *  @param {string} path @param {Question[]} questions @param {ChoiceDraft | null} base @param {ChoiceDraft} mine
 *  @param {{ readText: (path: string) => Promise<string | null>, writeText: (path: string, text: string, expected: string | null) => Promise<unknown>,
 *    still?: () => boolean }} io  in the mod: readTextFile and writeTextFile. `still`: asked just before writing
 *  @returns {Promise<Required<ChoiceDraft> | null>} what is there now; null when `still` said no */
export async function saveChoice(path, questions, base, mine, io) {
  for (let last = false; ; last = true) {
    try {
      const was = await io.readText(path);
      const draft = was === null ? mergeDraft(questions, null, mine, null) : mergeDraft(questions, base, mine, choiceOf(JSON.parse(was)));
      if (io.still && !io.still()) return null;
      const text = JSON.stringify({ choice: draft });
      if (text !== was) await io.writeText(path, text, was);
      return draft;
    } catch (e) { if (last) throw e; } // someone wrote it in between: once more, over that
  }
}

export class QuickAnswer {
  /** `questions`: ones isQuick() accepted. `savedDraft`: the parsed draft.json, or null.
   *  @param {Question[]} questions @param {unknown} savedDraft */
  constructor(questions, savedDraft) {
    this.qs = questions;
    const saved = choiceOf(savedDraft);
    /** @template T @param {T[] | undefined} v @param {T} empty @returns {T[]} */
    const arr = (v, empty) => questions.map((_, i) => v?.[i] ?? empty);
    /** @type {(number | null)[]} */
    this.picks = questions.map((q, i) => {
      const p = saved?.picks?.[i];
      return Array.isArray(p) && p.length === 1 && this.has(i, p[0]) ? p[0] : null;
    });
    this.other = arr(saved?.other, "");
    this.otherOn = arr(saved?.otherOn, false);
    this.notes = arr(saved?.notes, "");
    this.unclear = arr(saved?.unclear, "");
    const open = this.picks.indexOf(null);
    /** The question on show. */
    this.index = open >= 0 ? open : questions.length - 1;
  }

  /** @param {number} qi @param {number} oi */
  has(qi, oi) { return Number.isInteger(oi) && oi >= 0 && oi < this.qs[qi].options.length; }

  get position() { return `${this.index + 1} of ${this.qs.length}`; }
  get complete() { return this.picks.every((p) => p !== null); }

  /** Answers the question on show and moves to the next open one. Picking the same option again keeps it.
   *  @param {number} option @returns {boolean} false when there's no such option */
  pick(option) {
    const from = this.index;
    if (!this.has(from, option)) return false;
    this.picks[from] = option;
    this.otherOn[from] = false;
    const n = this.qs.length;
    for (let k = 1; k < n; k++) {
      const i = (from + k) % n;
      if (this.picks[i] === null) { this.index = i; break; }
    }
    return true;
  }

  /** @returns {boolean} false on the first question */
  back() {
    if (this.index === 0) return false;
    this.index--;
    return true;
  }

  /** What draft.json keeps under `choice`. @returns {ChoiceDraft} */
  toDraft() {
    return { picks: this.picks.map((p) => (p === null ? [] : [p])), other: this.other, otherOn: this.otherOn, notes: this.notes, unclear: this.unclear };
  }

  /** ChoiceForm.result() for these picks. Call it once complete.
   *  @returns {{ answers: Record<string, string> }} */
  result() {
    return { answers: Object.fromEntries(this.qs.map((q, i) => [q.question, q.options[this.picks[i]]?.label ?? ""])) };
  }
}

/** @typedef {"asking" | "holding" | "sending" | "sent" | "failed" | "gone"} HoldState */

/** The wait between the last pick and sending, during which it can be taken back. Immutable: every move returns a
 *  Hold, the same one when the move doesn't apply. */
export class Hold {
  /** @param {HoldState} [state] @param {number} [until] when a holding answer is due */
  constructor(state = "asking", until = 0) {
    this.state = state;
    this.until = until;
  }

  /** @param {number} now @returns {Hold} */
  hold(now) {
    return this.state === "asking" || this.state === "failed" ? new Hold("holding", now + HOLD_MS) : this;
  }

  /** @returns {Hold} */
  undo() { return this.state === "holding" || this.state === "failed" ? new Hold() : this; }

  /** @param {number} now @returns {boolean} */
  due(now) { return this.state === "holding" && now >= this.until; }

  /** @param {number} now @returns {Hold} sending, once due */
  send(now) { return this.due(now) ? new Hold("sending") : this; }

  /** @param {"sent" | "failed" | "gone"} outcome what submit() resolved with @returns {Hold} */
  settle(outcome) { return this.state === "sending" ? new Hold(outcome) : this; }
}

/** @typedef {object} SubmitIo
 *  @property {(path: string) => Promise<unknown>} readJson  parsed, or null
 *  @property {(path: string) => Promise<boolean>} exists
 *  @property {(path: string, text: string) => Promise<unknown>} writeFile  must only create, rejecting when the file
 *    exists: in the mod, `(p, text) => writeTextFile(p, text, null)`
 *  @property {() => number} now */

/** @template T @typedef {T extends unknown ? Omit<T, "at"> : never} WithoutAt */

/** Whether the review in `dir` takes no decision any more: removed, decided or cancelled.
 *  @param {string} dir @param {SubmitIo} io */
const isOver = async (dir, io) => !(await io.exists(dir)) || (await io.exists(`${dir}/decision.json`)) || (await io.exists(`${dir}/cancelled`));

/** How a write that threw ended: another writer got there first, or the disk failed.
 *  @param {string} dir @param {SubmitIo} io @returns {Promise<"gone" | "failed">} */
async function whyNot(dir, io) {
  try { return (await isOver(dir, io)) ? "gone" : "failed"; } catch { return "failed"; }
}

/** Writes `decision` (`at` is added) as the review's decision.json, unless the review is over. Never throws.
 *  "sent": it is the review's decision. A waiting agent picks it up; a send-mode "read" has no agent waiting, and only
 *    takes the document off "Needs you".
 *  "gone": nothing written, and trying again won't help. The folder was removed, someone decided first (the full
 *    view, the notch, the web page), or it is cancelled. In decision mode cancelled means the agent stopped waiting
 *    or asked again. In send mode, where nobody waits, it means a newer version replaced the document or it never
 *    opened: it has already left "Needs you", and "read" would hide that. The web page refuses both too.
 *  "failed": the disk refused and the review still stands, so it can be tried again.
 *  @param {string} dir @param {WithoutAt<Decision>} decision @param {SubmitIo} io
 *  @returns {Promise<"sent" | "gone" | "failed">} */
export async function writeDecision(dir, decision, io) {
  const { decision: what, ...rest } = decision;
  const over = () => isOver(dir, io);
  try {
    if (await over()) return "gone";
    await io.writeFile(`${dir}/decision.json`, JSON.stringify({ decision: what, at: io.now(), ...rest }));
    return "sent";
  } catch { return whyNot(dir, io); }
}

/** Sends the notch's answer: writeDecision(), but also "failed", with nothing sent, when the person has since typed
 *  something in the full view.
 *  @param {string} dir @param {{ answers: Record<string, string>; notes?: Record<string, string> }} answer
 *  @param {SubmitIo} io @returns {Promise<"sent" | "gone" | "failed">} */
export async function submit(dir, answer, io) {
  try { if (draftBlocksQuick(await io.readJson(`${dir}/draft.json`))) return "failed"; }
  catch { return whyNot(dir, io); }
  return writeDecision(dir, { decision: "answer", ...answer }, io);
}

/** Whether a left click opens the review as a card in the notch: a small decision, undecided, with nothing the
 *  person typed in the full view. @param {unknown} req @param {unknown} draft @returns {boolean} */
export const canQuick = (req, draft) => isQuick(req) && !draftBlocksQuick(draft);

/** How long after a question (or the card) comes on show that picks, Back and Send are ignored: the second click of a
 *  double-click lands where the next question has just appeared, and nobody has read it yet. */
export { GUARD_MS };

/** The card for one review: the answer so far, the hold before it goes, and the keyboard's cursor. Only the pick that
 *  fills the last open question, or send() by the person, starts a hold: a resumed, fully picked draft waits, and so
 *  does a correction after Undo. */
export class AnswerCard {
  /** @param {Question[]} questions @param {unknown} savedDraft @param {number} now when it comes on show */
  constructor(questions, savedDraft, now) {
    this.answer = new QuickAnswer(questions, savedDraft);
    this.hold = new Hold();
    this.cursor = -1; // the option the arrows are on; -1: none yet
    this.direction = 1; // 1: the next question came in; -1: went back
    this.shownAt = now;
  }

  /** Whether the person can change the answer (not while it is held or gone). */
  get asking() { return this.hold.state === "asking" || this.hold.state === "failed"; }
  get question() { return this.answer.qs[this.answer.index]; }

  /** The card is on show again (after a failed send, or in a new window): the guard restarts.
   *  @param {number} now */
  show(now) { this.shownAt = now; }

  /** @param {number} now */
  tooSoon(now) { return now - this.shownAt < GUARD_MS; }

  /** Picks an option of the question on show. The last open one starts the hold; once every question is answered, a
   *  pick moves to the next question instead, so each can be corrected.
   *  @param {number} option @param {number} now @returns {boolean} false when nothing changed */
  pick(option, now) {
    if (!this.asking || this.tooSoon(now)) return false;
    const was = this.answer.complete;
    const from = this.answer.index;
    if (!this.answer.pick(option)) return false;
    if (was && from < this.answer.qs.length - 1) this.answer.index = from + 1;
    this.direction = 1;
    this.cursor = -1;
    if (this.hold.state === "failed") this.hold = this.hold.undo();
    if (!was && this.answer.complete) this.hold = this.hold.hold(now);
    if (this.answer.index !== from) this.show(now);
    return true;
  }

  /** Sends a complete answer as it stands (after Undo or a failure, or a resumed draft): holds.
   *  @param {number} now @returns {boolean} */
  send(now) {
    if (!this.asking || this.tooSoon(now) || !this.answer.complete) return false;
    this.hold = this.hold.hold(now);
    return true;
  }

  /** @param {number} now @returns {boolean} */
  back(now) {
    if (!this.asking || this.tooSoon(now) || !this.answer.back()) return false;
    this.direction = -1;
    this.cursor = -1;
    this.show(now);
    return true;
  }

  /** Takes a held answer back. Never guarded itself; the card it brings back is.
   *  @param {number} now */
  undo(now) {
    this.hold = this.hold.undo();
    this.show(now);
  }

  /** A key while the notch has the keyboard. "fold": the card should close (Esc); true: handled. `held`: the key is
   *  repeating, which only the arrows do.
   *  @param {string} key @param {number} now @param {boolean} [held] @returns {"fold" | boolean} */
  key(key, now, held = false) {
    if (!this.asking) return false;
    const n = this.question.options.length;
    if (key === "up" || key === "down") {
      const at = this.cursor >= 0 ? this.cursor : this.answer.picks[this.answer.index] ?? (key === "down" ? -1 : 0);
      this.cursor = (at + (key === "down" ? 1 : -1) + n) % n;
      return true;
    }
    if (held) return false;
    if (key === "escape") return "fold";
    if (key === "backspace") return this.back(now);
    if (/^[1-4]$/.test(key)) return this.pick(Number(key) - 1, now);
    if (key === "enter") {
      const picked = this.answer.picks[this.answer.index];
      const at = this.cursor >= 0 ? this.cursor : picked;
      if (at === null) return false;
      // Nothing left to change or move to: Enter is the Send button.
      if (this.answer.complete && at === picked && this.answer.index === this.answer.qs.length - 1) return this.send(now);
      return this.pick(at, now);
    }
    return false;
  }
}

/** Why a card (or its held answer) no longer stands, from the review's files; null while it does.
 *  "answered" / "dismissed": decided elsewhere. "replaced" / "stopped": the agent no longer waits for this one.
 *  "removed": the folder is gone. "moved": opened or put away elsewhere (meta.json no longer says it waits here).
 *  @param {{ exists: boolean, decision?: { decision?: string } | null, cancelled?: string | null,
 *    meta?: { pill?: boolean } | null }} files
 *  @returns {"answered" | "dismissed" | "replaced" | "stopped" | "removed" | "moved" | null} */
export function cardFate({ exists, decision, cancelled, meta }) {
  if (!exists) return "removed";
  if (decision?.decision) return decision.decision === "dismissed" ? "dismissed" : "answered";
  if (cancelled !== null && cancelled !== undefined) return cancelled.trim() === "replaced" ? "replaced" : "stopped";
  return meta && !meta.pill ? "moved" : null;
}

/** What the notch says, briefly, for each fate and for how a send ended. @type {Record<string, string>} */
export const FATES = {
  sent: "Sent", answered: "Already answered", dismissed: "Already dismissed", gone: "No longer waiting",
  replaced: "Replaced by a newer question", stopped: "The agent stopped waiting", removed: "No longer waiting",
  moved: "Opened elsewhere", typed: "Being edited in the full view",
};

/** The waiting reviews that may be opened on their own: not the one whose card is up, held or just answered.
 *  @template {{ id: string }} R @param {R[]} records @param {string | null} busy @returns {R[]} */
export const notBusy = (records, busy) => records.filter((r) => r.id !== busy);
