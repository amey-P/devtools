// The arrival pill: reviews that came in while the person was on another workspace wait here instead of opening
// over their work. The launcher (main.js launch) marks them meta.json {pill: true} and opens this as a small
// frameless window at the top of the Herdr window (props {pill: true}, key "peruse-pill").
//
// Click (or ctrl-shift-r, main.js runLauncher): go to the review: its workspace, tab and pane, and the review there
// (reusing a review that is already open). Right-click: open the newest one here, in the current space/window, without
// leaving where the person is. ✕: later, they wait in the review inbox. Arrivals are routed by the launcher
// (main.js runLauncher): the pill only ever shows reviews that arrived elsewhere (or with arrive "pill"), and
// switching to an item's workspace never opens it by itself.
// Items that are decided, dismissed or cancelled elsewhere drop out; with none left the pill closes itself.
/** @import { ReviewRecord } from "./types"
 *  @import { Context, AsyncContext } from "gpui-kit" */
import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { theme, watchFolder, closeOverlay, run } from "herdr";
import { clickTarget } from "./arrival.js";
import {
  AGENT_NAMES, readJson, readConfig, readReview, isReviewId, spool, dot, icon, tint, stopPress, clip, openReviewPlaced,
  openInboxAction, withFont, Appear, EXIT, CALM, kbd, pressable, roles, TYPE,
} from "./ui.js";

/** Reviews waiting on the pill (meta.json {pill: true}, still needing the person), newest first.
 *  @returns {Promise<ReviewRecord[]>} */
export async function onPill() {
  /** @type {string[]} */
  let ids = [];
  try { ids = (await fs.readdir(spool())).filter(isReviewId); } catch {}
  const metas = await Promise.all(ids.map((id) => readJson(`${spool()}/${id}/meta.json`)));
  const waiting = ids.filter((_id, i) => metas[i]?.pill);
  const all = /** @type {ReviewRecord[]} */ ((await Promise.all(waiting.map(readReview))).filter((r) => r && r.needsYou));
  return all.sort((a, b) => b.req.created - a.req.created);
}

/** The newest review waiting on the pill (ctrl-shift-r opens it), or null. @returns {Promise<ReviewRecord | null>} */
export const newestOnPill = async () => (await onPill())[0] ?? null;

export class Pill {
  /** `overlay`: this frameless window's id (closes it), null when constructed without one.
   *  `cx`: the pill view's init context.
   *  @param {string | null} overlay @param {AsyncContext} cx */
  constructor(overlay, cx) {
    this.overlay = overlay;
    /** @type {ReviewRecord[]} */
    this.items = [];
    this.loaded = false;
    this.appear = new Appear(cx); // the bar draws once hidden, then the native transition brings it in
    this.closing = false;
    this.leaving = false; // the bar is animating out before the window closes
    /** @type {ReviewRecord | null} */
    this.last = null;     // the record last drawn: the leaving bar keeps showing it
    this.cfg = null;
    cx.spawn(async (cx) => {
      this.cfg = await readConfig();
      await this.load();
      if (this.done()) return;
      cx.notify();
      for (;;) {
        try { await watchFolder(spool()); } catch { break; }
        this.cfg = await readConfig();
        await this.load();
        if (this.done()) return;
        cx.notify();
      }
      cx.timer.every(3000, (cx) => { cx.spawn(async (cx) => { await this.load(); if (!this.done()) cx.notify(); }); });
    });
  }

  async load() {
    this.items = await onPill();
    this.loaded = true;
  }

  /** Nothing left: close. True when closed (or closing). */
  done() {
    if (this.loaded && !this.items.length) this.closeWindow();
    return this.closing;
  }

  closeWindow() {
    if (this.closing || !this.overlay) return;
    this.closing = true;
    // The bar (still drawn from `last`) lifts away and fades, then the window goes.
    const acx = this.appear.acx;
    try {
      if (!acx || !this.last) throw 0;
      this.leaving = true;
      acx.notify();
      acx.timer.after(EXIT.duration + 20, () => closeOverlay(/** @type {string} */ (this.overlay)));
    } catch { closeOverlay(this.overlay); }
  }

  close() {}

  /** Opens review `r` at `target`: `"origin"` goes to the review, `"here"` opens it in this space without leaving
   *  it. Either way an already-open review is reused, not duplicated.
   *  @param {ReviewRecord} r @param {"origin" | "here"} target */
  async open(r, target) {
    this.items = this.items.filter((x) => x.id !== r.id);
    // openReviewPlaced rewrites meta.json (no more `pill`), so the watcher won't bring it back.
    await openReviewPlaced(r.id, r.req, this.cfg ?? (await readConfig()), { target });
  }

  /** A press on the bar (left: open at origin; right: open here) opens `r` at what the button asks for (arrival.js
   *  clickTarget) and never reaches the window's drag; other buttons do nothing.
   *  @param {ReviewRecord} r @param {import("gpui-kit").MouseButton} button @param {Context} cx */
  press(r, button, cx) {
    cx.stop_propagation();
    const target = clickTarget(button);
    if (!target) return;
    cx.spawn(async (cx) => { await this.open(r, target); if (!this.done()) cx.notify(); });
  }

  /** ✕: every waiting review goes to the inbox. */
  async later() {
    await Promise.all(this.items.map((r) =>
      fs.writeFile(`${r.dir}/meta.json`, JSON.stringify({ inbox: true, pane: null })).catch(() => {})));
    this.items = [];
    this.closeWindow();
  }

  /** The pill bar. `cx`: the render context.
   *  @param {Context} cx */
  render(cx) {
    const t = theme();
    const r = this.items[0] ?? (this.leaving ? this.last : null);
    const root = div().id("pill-root").size_full().relative();
    if (!r) return root;
    this.last = r;
    const who = AGENT_NAMES[r.req.agent] ?? AGENT_NAMES[r.req.parent?.app] ?? "An agent";
    const what = r.req.kind === "plan" ? `Plan from ${who}` : r.req.kind === "choice" ? `${who} asks you to decide` : `${who} asks for a review`;
    const where = [r.req.parent?.space_name, r.req.parent?.tab_name].filter(Boolean).join(" › ");
    const more = this.items.length - 1;
    const rl = roles(t);
    // The dot is the one coloured thing: the primary colour, since an agent waits on you.
    const color = rl.primary;

    // One calm entrance: a short fade and an 8px slide down, no overshoot. Exit: a quick ease-in lift and fade.
    // The dot pulses three times to catch the eye, then holds still (again for each new arrival).
    const shown = this.appear.is("bar") && !this.leaving;
    const pulsing = !this.appear.stage(`pulse-done-${r.id}`, 3 * 1800);
    const motion = this.leaving ? EXIT : CALM;
    const bar = h_flex().id("pill").absolute().left(0).w_full().top(shown ? 1 : -7)
      .h(36).opacity(shown ? 1 : 0).transition("opacity", motion).transition("top", motion)
      .overflow_hidden().pl(14).pr(6).gap(10).items_center().rounded_full()
      .bg(rl.popover).border_1().border_color(rl.line).shadow_sm()
      .text_color(rl.ink).cursor_pointer()
      .hover((s) => s.border_color(rl.lineStrong))
      .active((s) => s.opacity(0.85))
      .on_mouse_down("left", stopPress)
      .on_mouse_down("middle", stopPress)
      .on_mouse_down("right", (e, cx) => this.press(r, e.button, cx))
      .on_click((_e, cx) => this.press(r, "left", cx))
      .tooltip(more
        ? `Click to go to the review · right-click to open here (${more} more in the inbox, ctrl-shift-i)`
        : "Click to go to the review · right-click to open here (ctrl-shift-r)")
      .child(div().flex_none().child(dot(color, pulsing, 7)))
      .child(h_flex().flex_1().min_w(0).overflow_hidden().gap(5).text_size(TYPE.sm)
        .child(div().flex_none().font_medium().child(clip(what, 30)))
        .when(!!where, (el) => el.child(div().min_w(0).truncate().text_color(rl.ink3).child(`· ${where}`))))
      .child(kbd("⌃⇧R", rl.ink3))
      .when(more > 0, (el) => el.child(pressable(div().id("pill-more").flex_none().h(20).px(7).rounded_full()
        .flex().items_center().text_size(TYPE.xs).font_medium().bg(rl.sunken).text_color(rl.ink2)
        .hover((s) => s.text_color(rl.ink))
        .on_mouse_down("left", stopPress)
        .on_mouse_down("middle", stopPress)
        .on_mouse_down("right", stopPress)
        .on_click((_e, cx) => { cx.stop_propagation(); run(openInboxAction.name, openInboxAction.args); }))
        .child(`+${more}`)))
      .child(pressable(div().id("pill-later").flex_none().w(24).h(24).rounded_full().flex().items_center().justify_center()
        .text_color(rl.ink3).hover((s) => s.bg(rl.sunken).text_color(rl.ink)))
        .tooltip("Later: wait in the review inbox")
        .on_mouse_down("left", stopPress)
        .on_mouse_down("middle", stopPress)
        .on_mouse_down("right", stopPress)
        .on_click((_e, cx) => { cx.stop_propagation(); cx.spawn(async () => this.later()); })
        .child(icon("x", 12)));
    return withFont(root, this.cfg).child(bar);
  }
}
