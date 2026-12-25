// The arrival notch: reviews that came in while the person was on another workspace wait here instead of opening
// over their work. The launcher (main.js launch) marks them meta.json {pill: true} and opens this as one frameless
// window at the top centre of the Herdr window (props {pill: true}, key "peruse-notch"). The window has a fixed
// width and no height, so it is as tall as the shape inside: a near-black body flush with the top edge, with a
// concave shoulder on each side, that springs between sizes (arrival.js notchSize). It is opened once; while it
// lives it follows the spool by itself (notchLive).
//
// Collapsed with one review: click (or ctrl-shift-r, main.js runLauncher) goes to the review: its workspace, tab
// and pane, and the review there (reusing a review that is already open). Right-click opens it here, in the current
// space/window, without leaving where the person is. ✕: later, they wait in the review inbox.
// Collapsed with several: it shows the newest plus +N; clicking it or +N opens it into a list, newest first
// (arrival.js pillLabel). Each row is individually clickable (left = origin, right = here); the header keeps ✕ =
// later and a toggle to collapse. The list stays live from the spool watcher and collapses when one item remains;
// with none left the notch retracts and its window closes. Esc while focused, the header toggle, and a press outside
// the expanded shape (on_mouse_down_out) collapse it; focus loss is only a guarded extra.
// A small decision (quick.js canQuick) is answered here: a left click on its row (or on the header when it is the
// only one) opens it as a card (card.js), one question at a time. The last pick holds for 3 s with Undo, then writes
// decision.json. Nothing is sent by a notch that has closed or been replaced: the draft stays and the review waits.
// The notch holds the waiting reviews that aren't due (arrival.js dueHere): under arrive "auto", the ones from other
// workspaces. Switching to a review's workspace opens it there (openDue) and drops it from the notch.
//
// Motion: springs for the shape, a short stagger for the rows, never a redraw timer (only one-shot ones). Rows stay
// mounted while it closes so they can fade. `ui.motion: "reduced"` drops the springs, slides, stagger and pulse.
/** @import { ReviewConfig, ReviewRecord } from "./types"
 *  @import { Context, AsyncContext, KeyEvent, MouseButton, Element } from "gpui-kit" */
import { div, image, PathBuilder } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import * as fs from "fs/promises";
import { theme, watchFolder, closeOverlay, openOverlay, props, window as herdrWindow, focused, settings, writeTextFile, run } from "herdr";
import { NOTCH, Retraction, STALE_MS, cardMax, clickTarget, dueHere, isLive, notchLeft, notchSize, pillItems, pillLabel } from "./arrival.js";
import { AnswerCard, HOLD_MS, canQuick, cardFate, draftBlocksQuick, isQuick, notBusy, submit } from "./quick.js";
import { cardContent, cardHeader, holdHeader, holdProgress, noteHeader } from "./card.js";
import { createGate } from "./visible.js";
import { NOTCH_INK } from "./tokens.js";
import {
  AGENT_NAMES, readJson, readConfig, readReview, isReviewId, spool, dot, icon, stopPress, clip, openReviewPlaced,
  withFont, Appear, EXIT, INSTANT, NOTCH_OPEN, NOTCH_CLOSE, NOTCH_GONE, NOISE, ROW_IN, STAGGER, kbd, pressable,
  roles, TYPE,
} from "./ui.js";

/** Reviews waiting on the pill (meta.json {pill: true}, still needing the person), newest first.
 *  @returns {Promise<ReviewRecord[]>} */
export async function onPill() {
  /** @type {string[]} */
  let ids = [];
  try { ids = (await fs.readdir(spool())).filter(isReviewId); } catch {}
  const metas = await Promise.all(ids.map((id) => readJson(`${spool()}/${id}/meta.json`)));
  const waiting = ids.filter((_id, i) => metas[i]?.pill);
  const all = await Promise.all(waiting.map(readReview));
  return pillItems(all.filter(Boolean));
}

/** Opens the waiting reviews that are due where the person is now (arrival.js dueHere): quietly, in place. Run on
 *  arrival (main.js runLauncher) and when the person switches workspace (Pill). Idempotent: opening rewrites
 *  meta.json without `pill`, so a review opens once. Returns the reviews still waiting.
 *  @param {import("./types").ReviewConfig} cfg @returns {Promise<ReviewRecord[]>} */
export async function openDue(cfg) {
  const waiting = await onPill();
  // Never the one being answered in the notch: its card is where the person is dealing with it.
  const due = notBusy(dueHere(cfg.window.arrive, waiting, focused()?.space), live.closed ? null : recent()?.session?.r.id ?? null);
  for (const r of due) await openReviewPlaced(r.id, r.req, cfg, { target: "origin", gentle: true });
  return waiting.filter((r) => !due.includes(r));
}

/** The newest review waiting on the pill (ctrl-shift-r opens it), or null. @returns {Promise<ReviewRecord | null>} */
export const newestOnPill = async () => (await onPill())[0] ?? null;

/** The live notch. Module code is shared by every copy of the mod (the launcher and the notch), so this is how the
 *  launcher knows one is up, and how a copy that replaces it under the same key carries on without a second
 *  entrance. `beat` is refreshed by the notch's own timer, so a window that vanished any other way goes stale.
 *  `closed` is set by close(), which also runs for a copy about to be replaced: that one is still taken over, but
 *  no longer counts as up.
 *  `carry`: the copy about to replace this one takes over its card too (recentre).
 *  @type {{ notch: Pill | null, beat: number, closed: boolean, carry: boolean }} */
const live = { notch: null, beat: 0, closed: false, carry: false };

/** quick.js submit()'s view of the disk. writeFile only creates: the first writer of decision.json wins. */
const io = {
  readJson,
  exists: (/** @type {string} */ p) => fs.exists(p),
  writeFile: (/** @type {string} */ p, /** @type {string} */ text) => writeTextFile(p, text, null),
  now: Date.now,
};
/** How long "Sent" and the other one-line endings stay up. */
const NOTE_MS = { sent: 900, other: 1800 };

/** Whether a notch is up and following the spool. @returns {boolean} */
export const notchLive = () => !!live.notch
  && isLive({ closed: live.closed, age: Date.now() - live.beat, closing: live.notch.closing });
/** The last notch, while its beat is fresh. */
const recent = () => (Date.now() - live.beat < STALE_MS ? live.notch : null);

/** Opens the notch window, centred at the top of a Herdr window `w` px wide. No height: the window is as tall as
 *  what is drawn in it. Opening the same key again replaces the one that is up.
 *  @param {number} w */
export function openNotch(w) {
  openOverlay({ kind: "window", frame: "none", mod: "peruse", props: { pill: true, w }, key: "peruse-notch",
    at: { x: notchLeft(w), y: 0 }, width: NOTCH.window });
}

/** The concave piece beside the top edge, on the `left` or the right of the body.
 *  @param {boolean} left @returns {import("gpui-kit").Element} */
function shoulder(left) {
  const r = NOTCH.shoulder;
  const path = left
    ? PathBuilder.fill().move_to(0, 0).line_to(r, 0).line_to(r, r).curve_to(0, 0, r, 0).close().build()
    : PathBuilder.fill().move_to(0, 0).line_to(r, 0).curve_to(0, r, 0, 0).line_to(0, 0).close().build();
  return window.paint_path(path, NOTCH_INK.fill).w(r).h(r);
}

/** A waiting review's meta.json, moved to the inbox. @param {ReviewRecord} r */
const toInbox = (r) => fs.writeFile(`${r.dir}/meta.json`, JSON.stringify({ inbox: true, pane: null })).catch(() => {});

/** What a press on a waiting review does, for its tooltip. @param {ReviewRecord} r */
const clickHint = (r) => isQuick(r.req)
  ? "Click to answer here · right-click for the full view"
  : "Click to go to the review · right-click to open here";

/** A 24px round button in the header. `once`: the later clicks of a double-click do nothing.
 *  @param {string} id @param {(cx: Context) => void} onClick @param {boolean} [once] */
const headerButton = (id, onClick, once = false) => pressable(div().id(id).flex_none().h(24).rounded_full().flex()
  .items_center().justify_center().cursor_pointer().text_color(NOTCH_INK.ink3)
  .hover((s) => s.bg(NOTCH_INK.chip).text_color(NOTCH_INK.ink)))
  .on_mouse_down("left", stopPress)
  .on_mouse_down("middle", stopPress)
  .on_mouse_down("right", stopPress)
  .on_click((e, cx) => { cx.stop_propagation(); if (!once || e.click_count <= 1) onClick(cx); });

export class Pill {
  /** `overlay`: this frameless window's id (closes it), null when constructed without one.
   *  `cx`: the view's init context.
   *  @param {string | null} overlay @param {AsyncContext} cx */
  constructor(overlay, cx) {
    this.overlay = overlay;
    // Replacing a live notch (same key): take over what it showed, so nothing enters twice. One that was retracting
    // has nothing to hand over: this one enters afresh.
    const last = recent();
    const prior = last && !last.closing ? last : null;
    live.notch = this;
    live.beat = Date.now();
    live.closed = false;
    /** @type {ReviewRecord[]} */
    this.items = prior?.items ?? [];
    this.loaded = !!prior;
    /** @type {ReviewConfig | null} */
    this.cfg = prior?.cfg ?? null;
    this.expanded = !!prior?.expanded;
    const p = props() ?? {};
    /** The Herdr window width this was centred for. */
    this.w = typeof p.w === "number" ? p.w : 0;
    this.h = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.sawActive = false; // focus-loss poll guard (only collapses after active was seen true)
    this.appear = new Appear(cx); // drawn hidden once, then the native transition brings it in
    if (prior) for (const k of ["notch", ...this.items.map((r) => `row-${r.id}`), `count-${this.items.length - 1}`]) this.appear.mark(k);
    /** Rows of reviews that just went: they fade where they were. @type {Map<string, { r: ReviewRecord, index: number }>} */
    this.gone = new Map();
    /** Being opened from here: not shown again while its meta.json still says it waits. @type {Set<string>} */
    this.opening = new Set();
    this.generation = 0; // a load that finishes after a newer one (or after ✕) is dropped
    this.staggering = false; // the rows are coming in one after another
    this.retraction = new Retraction();
    this.recentring = false;
    this.lastHeight = 0;
    this.spring = NOTCH_OPEN;
    this.more = this.items.length - 1;
    /** The review being answered here: its record as clicked (a refresh never changes it), the answer so far, and
     *  once it is over, how it ended. @type {{ r: ReviewRecord, card: AnswerCard, note: string | null } | null} */
    this.session = live.carry && prior ? prior.session : null;
    live.carry = false;
    this.session?.card.show(Date.now());
    this.cardScroll = ScrollHandle.new();
    this.cardHeight = 0; // the card's content as laid out, in the px it is written in
    this.saving = Promise.resolve(); // draft writes, in order
    if (this.session) this.appear.mark(this.questionKey);
    /** @type {ReviewRecord | null} */
    this.last = null; // the record last drawn: the retracting notch keeps showing it
    cx.spawn(async (cx) => {
      this.cfg = await readConfig();
      await this.load();
      this.done(cx);
      cx.notify();
      for (;;) {
        try { await watchFolder(spool()); } catch { break; }
        this.cfg = await readConfig();
        await this.load();
        this.done(cx);
        cx.notify();
      }
      // Polling pauses while the window is hidden; one load() on return.
      const gate = createGate();
      const refresh = (/** @type {Context} */ cx) => cx.spawn(async (cx) => {
        await this.load();
        this.done(cx);
        cx.notify();
      });
      cx.timer.every(2000, (cx) => { if (gate.step(herdrWindow()?.visible ?? false) === "resume") refresh(cx); });
      cx.timer.every(3000, (cx) => { if (!gate.paused) refresh(cx); });
    });
    // Switching workspace: open what is due there, and the notch keeps the rest.
    this.space = focused()?.space ?? null;
    cx.timer.every(400, (cx) => {
      if (live.notch === this) live.beat = Date.now();
      this.recentre(cx);
      const space = focused()?.space ?? null;
      if (space === this.space || this.closing) return;
      this.space = space;
      cx.spawn(async (cx) => {
        await openDue(this.cfg ?? (await readConfig()));
        await this.load();
        this.done(cx);
        cx.notify();
      });
    });
    // Focus loss is only a guarded extra: window().active is not documented to track an overlay window, so never
    // collapse on a first false reading. Toggle, Esc and on_mouse_down_out always work.
    cx.timer.every(750, (cx) => {
      if (!this.expanded || this.closing) { this.sawActive = false; return; }
      const active = herdrWindow()?.active;
      if (active === true) this.sawActive = true;
      else if (active === false && this.sawActive) { this.sawActive = false; this.collapse(cx); }
    });
  }

  /** The Herdr window changed width: close and open again, centred for the new one, with no second entrance. An
   *  open under a key that is already up keeps the old window's place, so the close comes first.
   *  @param {Context} cx */
  recentre(cx) {
    if (this.closing || this.recentring || !this.w || !this.overlay) return;
    // Not under a held or just-sent answer: it waits until that is over.
    const s = this.session;
    if (s && (s.note || !s.card.asking)) return;
    let w = 0;
    try { w = window.viewport_size().width; } catch { return; }
    if (!w || Math.abs(w - this.w) <= 1) return;
    this.recentring = true;
    live.carry = true;
    closeOverlay(this.overlay);
    openNotch(w);
  }

  /** Retracting: on its way out. */
  get closing() { return this.retraction.active; }

  get reduced() { return this.cfg?.ui?.motion === "reduced"; }

  async load() {
    const generation = ++this.generation;
    const items = (await onPill()).filter((r) => !this.opening.has(r.id));
    if (generation !== this.generation) return;
    this.show(items);
    this.loaded = true;
    await this.checkSession();
  }

  /** Whether the card's review still stands: decided, cancelled, removed or opened elsewhere, the card says so and
   *  folds, and a held answer is dropped. Once sending, submit() decides instead. */
  async checkSession() {
    const s = this.session;
    if (!s || s.note || s.card.hold.state === "sending") return;
    const { dir } = s.r;
    const [exists, decision, meta] = await Promise.all([fs.exists(dir), readJson(`${dir}/decision.json`), readJson(`${dir}/meta.json`)]);
    let cancelled = null;
    try { cancelled = await fs.readFile(`${dir}/cancelled`, "utf8"); } catch {}
    const fate = cardFate({ exists, decision, cancelled, meta });
    if (!fate || this.session !== s || s.note || /** @type {string} */ (s.card.hold.state) === "sending") return;
    this.end(fate);
  }

  /** The card is over: says how, briefly, then folds and reloads.
   *  @param {string} note a key of quick.js FATES */
  end(note) {
    const s = this.session, acx = this.appear.acx;
    if (!s) return;
    s.note = note;
    s.card.hold = s.card.hold.undo();
    this.giveBack();
    const fold = () => { if (this.session === s) this.session = null; };
    if (!acx) return fold();
    acx.timer.after(note === "sent" ? NOTE_MS.sent : NOTE_MS.other, (cx) => cx.spawn(async (cx) => {
      await this.load(); // before folding, so the header never flashes the review that just ended
      fold();
      this.done(cx);
      cx.notify();
    }));
    acx.notify();
  }

  /** Hands the keyboard back to where the person was, if the notch still has it from their click: once the card is
   *  over, or its answer held (Undo is a click), what they type next must not land here. A window has no blur();
   *  focusing what is already focused is the way Herdr offers. */
  giveBack() {
    if (!this.h.is_focused()) return;
    const f = focused();
    if (f?.pane) run("pane.focus", { pane: f.pane });
    else if (f?.terminal) run("pane.focus", { terminal: f.terminal });
  }

  /** The Appear key of the question on show. */
  get questionKey() { return this.session ? `q-${this.session.r.id}-${this.session.card.answer.index}` : ""; }

  /** A left click on a waiting review: the card when it can be answered here, else the full view.
   *  @param {ReviewRecord} r @param {Context} cx */
  answerOrOpen(r, cx) {
    cx.spawn(async (cx) => {
      const draft = await readJson(`${r.dir}/draft.json`);
      const quick = canQuick(r.req, draft) && !(await fs.exists(`${r.dir}/decision.json`));
      if (this.session || this.closing) return; // another press got here first
      if (!quick) {
        await this.open(r, "origin");
      } else {
        this.session = { r, card: new AnswerCard(/** @type {NonNullable<ReviewRecord["req"]["questions"]>} */ (r.req.questions), draft, Date.now()), note: null };
        this.expanded = false;
        this.cardHeight = 0;
        this.cardScroll = ScrollHandle.new();
        this.appear.forget(this.questionKey);
        this.h.focus();
        await this.checkSession(); // cancelled or replaced since the row was drawn: it says so at once
      }
      this.done(cx);
      cx.notify();
    });
  }

  /** Writes the picks to draft.json, so either view can carry on. Something typed in the full view since the card
   *  opened is never written over: the card folds instead. */
  saveDraft() {
    const s = this.session;
    if (!s) return;
    const text = JSON.stringify({ choice: s.card.answer.toDraft() }); // as it is now, not at write time
    this.saving = this.saving.then(async () => {
      const path = `${s.r.dir}/draft.json`;
      if (draftBlocksQuick(await readJson(path))) { if (this.session === s) this.end("typed"); return; }
      await fs.writeFile(path, text).catch(() => {});
    });
  }

  /** After a change to the answer: save it, show the next question, and start the clock if it is now held.
   *  @param {number} index the question shown before @param {Context} cx */
  answered(index, cx) {
    const s = this.session;
    if (!s) return;
    if (s.card.answer.index !== index) {
      this.appear.forget(this.questionKey);
      this.cardScroll = ScrollHandle.new();
    }
    this.saveDraft();
    if (s.card.hold.state === "holding") {
      this.giveBack();
      this.arm(s, cx, HOLD_MS);
    }
    cx.notify();
  }

  /** @param {number} option @param {Context} cx */
  pick(option, cx) {
    const s = this.session;
    if (!s || s.note) return;
    const index = s.card.answer.index;
    if (s.card.pick(option, Date.now())) this.answered(index, cx);
  }

  /** @param {Context} cx */
  back(cx) {
    const s = this.session;
    if (!s || s.note) return;
    const index = s.card.answer.index;
    if (s.card.back(Date.now())) this.answered(index, cx);
  }

  /** Send / Retry. @param {Context} cx */
  send(cx) {
    const s = this.session;
    if (s && !s.note && s.card.send(Date.now())) this.answered(s.card.answer.index, cx);
  }

  /** Takes a held answer back: the card returns with the picks kept. @param {Context} cx */
  undo(cx) {
    const s = this.session;
    if (!s || s.card.hold.state !== "holding") return;
    s.card.undo(Date.now());
    this.h.focus();
    cx.notify();
  }

  /** The one-shot timer of a hold.
   *  @param {NonNullable<Pill["session"]>} s @param {Context} cx @param {number} ms */
  arm(s, cx, ms) {
    cx.timer.after(ms, (cx) => cx.spawn(async (cx) => this.fire(s, cx)));
  }

  /** Sends the held answer, if it is still due and this notch is still the one up.
   *  @param {NonNullable<Pill["session"]>} s @param {Context} cx */
  async fire(s, cx) {
    const current = () => live.notch === this && !live.closed && this.session === s && !s.note;
    if (!current()) return;
    await this.saving;
    await this.checkSession();
    if (!current() || s.card.hold.state !== "holding") return;
    const now = Date.now();
    if (!s.card.hold.due(now)) {
      // An early timer, or an older hold's (undone and picked again): the newer one has its own.
      if (s.card.hold.until - now < 100) this.arm(s, cx, s.card.hold.until - now + 5);
      return;
    }
    s.card.hold = s.card.hold.send(now);
    cx.notify();
    const outcome = await submit(s.r.dir, s.card.answer.result(), io);
    s.card.hold = s.card.hold.settle(outcome);
    if (this.session !== s) return;
    if (outcome !== "failed") this.end(outcome);
    else s.card.show(Date.now()); // the card is back
    cx.notify();
  }

  /** Folds the card (Esc, a press outside). The picks are already in the draft. `esc`: give the keyboard back (a
   *  press outside has already moved it). @param {Context} cx @param {boolean} [esc] */
  fold(cx, esc = false) {
    if (!this.session || this.session.note || !this.session.card.asking) return;
    if (esc) this.giveBack();
    this.session = null;
    this.done(cx);
    cx.notify();
  }

  /** "Open full view": what a left click did before there was a card. @param {Context} cx */
  openFull(cx) {
    const s = this.session;
    if (!s) return;
    this.session = null;
    cx.spawn(async (cx) => {
      await this.saving; // so the full view starts from these picks
      await this.open(s.r, "origin");
      this.done(cx);
      cx.notify();
    });
  }

  /** Takes over a new list of waiting reviews: rows that left fade where they were, and the list closes when one
   *  review is left (it no longer needs a list).
   *  @param {ReviewRecord[]} items */
  show(items) {
    const ids = new Set(items.map((r) => r.id));
    const left = this.expanded ? this.items.flatMap((r, index) => ids.has(r.id) ? [] : [{ r, index }]) : [];
    this.items = items;
    for (const id of ids) this.gone.delete(id);
    for (const row of left) {
      this.gone.set(row.r.id, row);
      this.appear.forget(`row-${row.r.id}`);
    }
    if (left.length) {
      const acx = this.appear.acx;
      const drop = () => { for (const row of left) if (this.gone.get(row.r.id) === row) this.gone.delete(row.r.id); };
      if (acx) acx.timer.after(EXIT.duration + 100, (cx) => { drop(); cx.notify(); });
      else drop();
    }
    if (this.expanded && items.length <= 1) this.expanded = false;
  }

  /** Nothing left: retract and close. Something arrived while retracting: come back out.
   *  @param {Context} cx */
  done(cx) {
    if (!this.loaded || this.session) return; // a card stays until it is over
    if (!this.items.length) this.retract(cx);
    else this.retraction.cancel();
  }

  /** The notch goes back up into the edge, then its window closes.
   *  @param {Context} cx */
  retract(cx) {
    if (this.closing || !this.overlay) return;
    const token = this.retraction.start();
    this.expanded = false;
    const overlay = this.overlay;
    cx.timer.after(this.reduced ? INSTANT.duration + 20 : NOTCH_GONE, (cx) => cx.spawn(async (cx) => {
      if (!this.retraction.current(token)) return; // cancelled meanwhile
      const items = await onPill(); // one more look: the watcher may not have reported an arrival yet
      if (!this.retraction.current(token)) return;
      if (items.length) {
        this.show(items);
        this.retraction.cancel();
        cx.notify();
        return;
      }
      if (live.notch === this) live.notch = null;
      closeOverlay(overlay);
    }));
    cx.notify();
  }

  close() {
    if (live.notch !== this) return;
    live.closed = true;
    // Closed, not replaced by recentre: a held answer is not sent. Its picks are in the draft.
    const s = this.session;
    if (s && !live.carry && s.card.hold.state === "holding") s.card.hold = s.card.hold.undo();
  }

  /** @param {boolean} expanded @param {Context} cx */
  setExpanded(expanded, cx) {
    this.expanded = expanded;
    this.sawActive = false;
    this.staggering = expanded && !this.reduced;
    if (expanded) {
      this.scroll = ScrollHandle.new(); // a new list starts at the newest
      if (this.staggering) cx.timer.after((NOTCH.cap - 1) * STAGGER + ROW_IN.duration, (cx) => {
        this.staggering = false;
        cx.notify();
      });
    }
    cx.notify();
  }

  /** Expands or collapses the list. @param {Context} cx */
  toggle(cx) {
    if (this.items.length <= 1 || this.closing || this.session) return;
    this.setExpanded(!this.expanded, cx);
    if (this.expanded) this.h.focus();
  }

  /** Collapses the list (Esc, header toggle, click outside). @param {Context} cx */
  collapse(cx) {
    if (this.expanded) this.setExpanded(false, cx);
  }

  /** Opens review `r` at `target`: `"origin"` goes to the review, `"here"` opens it in this space without leaving
   *  it. Either way an already-open review is reused, not duplicated.
   *  @param {ReviewRecord} r @param {"origin" | "here"} target */
  async open(r, target) {
    this.opening.add(r.id);
    this.generation++;
    this.show(this.items.filter((x) => x.id !== r.id));
    // openReviewPlaced rewrites meta.json (no more `pill`), so the watcher won't bring it back.
    try { await openReviewPlaced(r.id, r.req, this.cfg ?? (await readConfig()), { target }); }
    finally { this.opening.delete(r.id); }
  }

  /** A press on the header or a row (left: open at origin; right: open here) opens `r` at what the button asks for
   *  (arrival.js clickTarget) and never reaches the window's drag; other buttons do nothing.
   *  @param {ReviewRecord} r @param {MouseButton | string} button @param {Context} cx */
  press(r, button, cx) {
    cx.stop_propagation();
    const target = clickTarget(button);
    if (!target || this.opening.has(r.id)) return;
    if (target === "origin") return this.answerOrOpen(r, cx);
    cx.spawn(async (cx) => {
      await this.open(r, target);
      this.done(cx);
      cx.notify();
    });
  }

  /** A press on the header: with several waiting it opens or closes the list (instead of opening a review); with
   *  one it keeps the left = origin / right = here rule.
   *  @param {ReviewRecord} r @param {MouseButton | string} button @param {Context} cx */
  headerPress(r, button, cx) {
    if (this.items.length <= 1) return this.press(r, button, cx);
    cx.stop_propagation();
    if (button === "left" || button === "right") this.toggle(cx);
  }

  /** Keys while the notch has focus (from the person's click): the card's (quick.js AnswerCard.key), else Esc
   *  collapses the list. @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    const s = this.session;
    if (s && !s.note) {
      const index = s.card.answer.index;
      const did = s.card.key(e.keystroke, Date.now(), !!e.is_held);
      if (!did) return;
      cx.stop_propagation();
      if (did === "fold") this.fold(cx, true);
      else if (e.keystroke === "up" || e.keystroke === "down") cx.notify();
      else this.answered(index, cx);
    } else if (e.keystroke === "escape" && this.expanded) {
      cx.stop_propagation();
      this.collapse(cx);
    }
  }

  /** ✕: every waiting review goes to the inbox. @param {Context} cx */
  async later(cx) {
    await Promise.all(this.items.map(toInbox));
    this.generation++;
    this.show([]);
    this.retract(cx);
  }

  /** ✕ on a card or a held answer: only that review goes to the inbox, unsent; the others stay. @param {Context} cx */
  async laterOne(cx) {
    const s = this.session;
    if (!s || s.card.hold.state === "sending") return;
    this.giveBack();
    this.session = null; // a held answer is dropped with it
    this.opening.add(s.r.id);
    this.generation++;
    this.show(this.items.filter((r) => r.id !== s.r.id));
    try { await toInbox(s.r); } finally { this.opening.delete(s.r.id); }
    this.done(cx);
    cx.notify();
  }

  /** One list row, at `index` in the list: clickable at origin (left) or here (right). `leaving`: its review is
   *  gone and it fades where it was.
   *  @param {ReviewRecord} r @param {number} index @param {boolean} leaving @returns {Element} */
  renderRow(r, index, leaving) {
    const reduced = this.reduced;
    const shown = !leaving && this.expanded && !this.closing && this.appear.is(`row-${r.id}`);
    const delay = shown && this.staggering ? Math.min(index, NOTCH.cap - 1) * STAGGER : 0;
    const fade = reduced ? INSTANT : shown ? { ...ROW_IN, delay } : EXIT;
    let at = div().id(`pill-at-${r.id}`).absolute().left(0).w_full().h(NOTCH.row)
      .top(index * NOTCH.row - (shown || leaving || reduced ? 0 : 6))
      .opacity(shown ? 1 : 0).transition("opacity", fade);
    if (!reduced) at = at.transition("top", { ...ROW_IN, delay });
    let row = pressable(h_flex().id(`pill-row-${r.id}`).w_full().h(NOTCH.row - 4).px(10).gap(9).items_center()
      .rounded(10).text_color(NOTCH_INK.ink).cursor_pointer()
      .hover((s) => s.bg(NOTCH_INK.chip)))
      .on_mouse_down("left", stopPress)
      .on_mouse_down("middle", stopPress)
      .child(div().flex_none().w(5).h(5).rounded_full().bg(NOTCH_INK.ink3))
      .child(div().flex_1().min_w(0).truncate().child(clip(pillLabel(r.req), 56)));
    // A row that is fading out takes no presses: it lies over the one that moved into its place.
    if (!leaving) {
      row = row.tooltip(clickHint(r))
        .on_mouse_down("right", (e, cx) => this.press(r, e.button, cx))
        .on_click((e, cx) => { if (e.click_count <= 1) this.press(r, "left", cx); });
    }
    return at.child(row);
  }

  /** The waiting reviews under the header. It stays mounted while the notch is closed (clipped away).
   *  @returns {Element} */
  renderRows() {
    // Rows that are fading keep their room: the springing shape does the shrinking.
    const count = this.items.length + this.gone.size;
    const rows = [
      ...this.items.map((r, i) => this.renderRow(r, i, false)),
      ...[...this.gone.values()].map(({ r, index }) => this.renderRow(r, index, true)),
    ];
    return v_flex().id("pill-list").w_full().h(notchSize(count, true).body).px(8)
      .overflow_y_scrollbar().track_scroll(this.scroll)
      .child(div().relative().flex_none().w_full().h(count * NOTCH.row).children(rows));
  }

  /** What goes under the header: the list, or the card that takes its place. `body`: the card's height, when one is
   *  up; it scrolls when its content is taller. @param {number | null} body */
  renderBody(body) {
    const s = this.session;
    if (!s) return this.renderRows();
    if (body === null) return null;
    const zoom = Number(settings().zoom) || 1;
    const content = cardContent(s.card, {
      pick: (option, cx) => this.pick(option, cx),
      back: (cx) => this.back(cx),
      send: (cx) => this.send(cx),
      full: (cx) => this.openFull(cx),
    }, { shown: this.appear.is(this.questionKey), reduced: this.reduced });
    return v_flex().id("card-scroll").flex_none().w_full().h(body).items_center()
      .overflow_y_scrollbar().track_scroll(this.cardScroll)
      .child(v_flex().id("card-measure").flex_none()
        .on_size_change((size, cx) => {
          const h = Math.ceil(size.height / zoom);
          if (h !== this.cardHeight) { this.cardHeight = h; cx.notify(); }
        })
        .child(content));
  }

  /** The header while a review is being answered: the card's, the hold's, or how it ended.
   *  @param {NonNullable<Pill["session"]>} s @returns {Element} */
  renderSessionHeader(s) {
    if (s.note) return noteHeader(s.note);
    const req = s.r.req;
    const who = AGENT_NAMES[req.agent] ?? AGENT_NAMES[req.parent?.app] ?? "An agent";
    const close = this.laterButton(true);
    if (s.card.asking) {
      const where = [req.parent?.space_name, req.parent?.tab_name].filter(Boolean).join(" › ");
      return cardHeader({ who, where, position: s.card.answer.position }, dot(roles(theme()).primary, false, 7), close);
    }
    return holdHeader(who, s.card.hold.state !== "holding", (cx) => this.undo(cx), close);
  }

  /** ✕. `one`: only the review being answered. @param {boolean} [one] @returns {Element} */
  laterButton(one = false) {
    return headerButton("pill-later", (cx) => cx.spawn(async (cx) => (one ? this.laterOne(cx) : this.later(cx))), true).w(24)
      .tooltip(one ? "Later: this one waits in the review inbox" : "Later: wait in the review inbox")
      .child(icon("x", 12));
  }

  /** The header: the newest waiting review, how many more there are, and ✕.
   *  @param {ReviewRecord} r @returns {Element} */
  renderHeader(r) {
    const reduced = this.reduced;
    const who = AGENT_NAMES[r.req.agent] ?? AGENT_NAMES[r.req.parent?.app] ?? "An agent";
    const what = `${r.req.kind === "plan" ? "Plan" : r.req.kind === "choice" ? "Decision" : "Review"} from ${who}`;
    const where = [r.req.parent?.space_name, r.req.parent?.tab_name].filter(Boolean).join(" › ");
    // Retracting with nothing left: keep drawing what was there.
    const more = this.items.length ? this.items.length - 1 : Math.max(0, this.more);
    const listOpen = this.expanded && more > 0;
    if (more !== this.more) {
      this.appear.forget(`count-${this.more}`);
      this.more = more;
    }
    // The dot is the one coloured thing: the theme's accent, since an agent waits on you. It pulses three times to
    // catch the eye, then holds still (again for each new arrival).
    const color = roles(theme()).primary;
    const pulsing = !reduced && !this.appear.stage(`pulse-done-${r.id}`, 3 * 1800);
    const counted = more > 0 && this.appear.is(`count-${more}`);
    let count = div().relative().top(counted || reduced ? 0 : 5).opacity(counted ? 1 : 0)
      .transition("opacity", reduced ? INSTANT : ROW_IN);
    if (!reduced) count = count.transition("top", ROW_IN);

    return h_flex().id("pill").flex_none().w_full().h(NOTCH.header).pl(16).pr(8).gap(9).items_center().cursor_pointer()
      .on_mouse_down("left", stopPress)
      .on_mouse_down("middle", stopPress)
      .on_mouse_down("right", (e, cx) => this.headerPress(r, e.button, cx))
      .on_click((e, cx) => { if (e.click_count <= 1) this.headerPress(r, "left", cx); })
      .tooltip(listOpen ? "Click to collapse · ✕ for later"
        : more > 0 ? `Click to unstack ${more + 1} waiting reviews · ✕ for later`
        : `${clickHint(r)} (ctrl-shift-r opens the full view)`)
      .child(div().flex_none().child(dot(color, pulsing, 7)))
      .child(h_flex().flex_1().min_w(0).overflow_hidden().gap(5)
        .child(div().flex_none().font_medium().child(clip(what, 30)))
        .when(!!where, (el) => el.child(div().min_w(0).truncate().text_color(NOTCH_INK.ink3).child(`· ${where}`))))
      .when(more === 0, (el) => el.child(div().flex_none().pr(4).child(kbd("⌃⇧R", NOTCH_INK.ink2))))
      .when(more > 0, (el) => el
        .child(headerButton("pill-more", (cx) => this.toggle(cx)).h(20).px(7).bg(NOTCH_INK.chip)
          .text_size(TYPE.xs).font_medium().text_color(NOTCH_INK.ink2).overflow_hidden()
          .child(count.child(`+${more}`)))
        .child(headerButton("pill-toggle", (cx) => this.toggle(cx)).w(24).text_size(TYPE.md)
          .tooltip(listOpen ? "Collapse" : `Show all (${more + 1})`)
          .child(listOpen ? "▴" : "▾")))
      .child(this.laterButton());
  }

  /** The notch. `cx`: the render context.
   *  @param {Context} cx */
  render(cx) {
    const s = this.session;
    const r = s?.r ?? this.items[0] ?? (this.closing ? this.last : null);
    if (r) this.last = r;
    const reduced = this.reduced;
    const listOpen = !s && this.expanded && this.items.length > 1;
    const cardUp = !!s && !s.note && s.card.asking;
    // No taller than the window: past that the card scrolls.
    let body = null;
    if (cardUp) body = Math.min(this.cardHeight, cardMax(window.viewport_size().height / (Number(settings().zoom) || 1)));
    const shown = !!r && !this.closing && this.appear.is("notch");
    const size = notchSize(this.items.length, listOpen, body);
    // Reduced motion never changes the height to come and go, only the opacity. Full drops from and retracts to 0.
    const height = !r ? 0 : reduced ? (this.closing ? this.lastHeight : size.height) : shown ? size.height : 0;
    if (height !== this.lastHeight) {
      this.spring = height > this.lastHeight ? NOTCH_OPEN : NOTCH_CLOSE;
      this.lastHeight = height;
    }
    const fade = reduced ? INSTANT : EXIT;
    const visible = reduced ? shown : !this.closing;

    let notch = div().id("notch").relative().flex_none().w(size.width).h(height).text_color(NOTCH_INK.ink)
      .text_size(TYPE.sm)
      .when(reduced, (el) => el.opacity(shown ? 1 : 0).transition("opacity", INSTANT))
      .when(listOpen, (el) => el.on_mouse_down_out((_e, cx) => this.collapse(cx)))
      .when(cardUp, (el) => el.on_mouse_down_out((_e, cx) => this.fold(cx)));
    if (!reduced) notch = notch.spring("width", this.spring).spring("height", this.spring);
    if (r) {
      // Three layers: the fill with its grain (kept out of the rounded corners, which overflow_hidden doesn't
      // clip), the content cut off at the current height (short of the corner curve), and the shoulders.
      const grain = Array.from({ length: Math.ceil((size.height + 32) / 256) }, (_, row) => [0, 256].map((x) =>
        image(NOISE).absolute().left(x).top(row * 256).w(256).h(256))).flat();
      notch = notch
        .child(div().absolute().top(0).left(0).right(0).bottom(0).rounded_bl(NOTCH.radius).rounded_br(NOTCH.radius)
          .bg(NOTCH_INK.fill))
        .child(div().absolute().top(0).left(0).right(0).bottom(NOTCH.radius).overflow_hidden().children(grain))
        .child(v_flex().absolute().top(0).left(0).right(0).bottom(4).overflow_hidden()
          .opacity(visible ? 1 : 0).transition("opacity", fade)
          .child(s ? this.renderSessionHeader(s) : this.renderHeader(r))
          .children([this.renderBody(body)].filter((el) => el !== null)))
        // The hold's progress line (none under reduced motion: the header says it is sending).
        .children(!reduced && s && !s.note && !s.card.asking
          ? [holdProgress(this.appear.is(`hold-${s.card.hold.until}`), s.card.hold.until)] : [])
        .child(div().absolute().top(0).left(-NOTCH.shoulder).w(NOTCH.shoulder).h(NOTCH.shoulder)
          .opacity(shown ? 1 : 0).transition("opacity", fade).child(shoulder(true)))
        .child(div().absolute().top(0).right(-NOTCH.shoulder).w(NOTCH.shoulder).h(NOTCH.shoulder)
          .opacity(shown ? 1 : 0).transition("opacity", fade).child(shoulder(false)));
    }
    // Every press stops here, so the window can't be dragged away from the edge.
    return withFont(div().id("pill-root"), this.cfg).flex().justify_center().w(NOTCH.window)
      .track_focus(this.h)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .on_mouse_down("left", (_e, cx) => { this.h.focus(); cx.stop_propagation(); })
      .on_mouse_down("middle", stopPress)
      .on_mouse_down("right", stopPress)
      .child(notch);
  }
}
