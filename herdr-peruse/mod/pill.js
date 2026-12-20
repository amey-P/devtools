// The arrival pill: reviews that came in while the person was on another workspace wait here instead of opening
// over their work. The launcher (main.js launch) marks them meta.json {pill: true} and opens this as a small
// frameless window at the top of the Herdr window (props {pill: true}, key "peruse-pill").
//
// Collapsed with one review: click (or ctrl-shift-r, main.js runLauncher) goes to the review: its workspace, tab
// and pane, and the review there (reusing a review that is already open). Right-click opens it here, in the current
// space/window, without leaving where the person is. ✕: later, they wait in the review inbox.
// Collapsed with several: the bar shows the newest plus +N; clicking the bar or +N unstacks them in place as a
// vertical list, newest first (arrival.js pillLabel). Each row is individually clickable (left = origin, right =
// here); the header keeps ✕ = later and a toggle to collapse. The list stays live from the spool watcher and
// collapses when one item remains; with none left the pill closes itself. Esc while focused, the header toggle, and
// a press outside the expanded list (on_mouse_down_out) collapse it; focus loss is only a guarded extra.
// The pill holds the waiting reviews that aren't due (arrival.js dueHere): under arrive "auto", the ones from other
// workspaces. Switching to a review's workspace opens it there (openDue) and drops it from the pill.
/** @import { ReviewRecord } from "./types"
 *  @import { Context, AsyncContext, KeyEvent, MouseButton } from "gpui-kit" */
import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import * as fs from "fs/promises";
import { theme, watchFolder, closeOverlay, openOverlay, props, window, focused } from "herdr";
import { clickTarget, dueHere, pillHeight, pillItems, pillLabel } from "./arrival.js";
import { createGate } from "./visible.js";
import {
  AGENT_NAMES, readJson, readConfig, readReview, isReviewId, spool, dot, icon, stopPress, clip, openReviewPlaced,
  withFont, Appear, EXIT, CALM, kbd, pressable, roles, TYPE, RADIUS, store,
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
  const due = dueHere(cfg.window.arrive, waiting, focused()?.space);
  for (const r of due) await openReviewPlaced(r.id, r.req, cfg, { target: "origin", gentle: true });
  return waiting.filter((r) => !due.includes(r));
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
    const p = props() ?? {};
    // Geometry/state forwarded by main.js openPill when the same-key overlay is replaced in place.
    this.w = typeof p.w === "number" ? p.w : 1200;
    this.expanded = p.expanded !== undefined ? !!p.expanded : store.get("pill-expanded") === "1";
    this.openHeight = typeof p.height === "number" ? p.height : null;
    this.lastGeom = this.openHeight != null
      ? { w: this.w, expanded: this.expanded, height: this.openHeight }
      : null;
    this.h = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.sawActive = false; // focus-loss poll guard (only collapses after active was seen true)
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
      if (this.syncGeom()) return; // props were stale: the replacement instance draws the right height
      if (this.expanded) this.h.focus();
      cx.notify();
      for (;;) {
        try { await watchFolder(spool()); } catch { break; }
        this.cfg = await readConfig();
        await this.load();
        if (this.done()) return;
        if (this.syncGeom()) return;
        cx.notify();
      }
      // Polling pauses while the window is hidden; one load() on return.
      const gate = createGate();
      cx.timer.every(2000, (cx) => { if (gate.step(window()?.visible ?? false) === "resume") cx.spawn(async (cx) => {
        await this.load();
        if (this.done()) return;
        if (this.syncGeom()) return;
        cx.notify();
      }); });
      cx.timer.every(3000, (cx) => { if (!gate.paused) cx.spawn(async (cx) => {
        await this.load();
        if (this.done()) return;
        if (this.syncGeom()) return;
        cx.notify();
      }); });
    });
    // Switching workspace: open what is due there, and the pill keeps the rest.
    this.space = focused()?.space ?? null;
    cx.timer.every(400, (cx) => {
      const space = focused()?.space ?? null;
      if (space === this.space || this.closing) return;
      this.space = space;
      cx.spawn(async (cx) => {
        await openDue(this.cfg ?? (await readConfig()));
        await this.load();
        if (this.done()) return;
        if (this.syncGeom()) return;
        cx.notify();
      });
    });
    // Focus loss is only a guarded extra: window().active is not documented to track an overlay window, so never
    // collapse on a first false reading. Toggle, Esc and on_mouse_down_out always work. Phase 6 verifies the
    // overlay's active value hands-on; if it reports the app window, this collapses when the app loses focus.
    cx.timer.every(750, (cx) => {
      if (!this.expanded || this.closing) { this.sawActive = false; return; }
      const active = window()?.active;
      if (active === true) this.sawActive = true;
      else if (active === false && this.sawActive) { this.sawActive = false; this.collapse(cx); }
    });
  }

  async load() {
    this.items = await onPill();
    this.loaded = true;
    // Auto-collapse when only one item remains (or none): a single review no longer needs the list.
    if (this.expanded && this.items.length <= 1) {
      this.expanded = false;
      store.set("pill-expanded", "0");
    }
  }

  /** Nothing left: close. True when closed (or closing). */
  done() {
    if (this.loaded && !this.items.length) this.closeWindow();
    return this.closing;
  }

  closeWindow() {
    if (this.closing || !this.overlay) return;
    this.closing = true;
    this.expanded = false;
    store.set("pill-expanded", "0");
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

  /** Desired overlay geometry for the current items and expanded state. */
  targetGeom() {
    const expanded = this.expanded && this.items.length > 1;
    const g = pillHeight(this.items.length, expanded);
    return { w: this.w, expanded, width: g.width, height: g.height };
  }

  /** @param {{ w: number, expanded: boolean, height: number } | null} a
   *  @param {{ w: number, expanded: boolean, height: number }} b */
  sameGeom(a, b) {
    return !!a && a.w === b.w && a.expanded === b.expanded && a.height === b.height;
  }

  /** Reopens the pill overlay with the same key when expanded/count actually changes its height. Same-key reopen
   *  replaces it in place (gpui-kit openOverlay) and we recompute the same top-centre `at` so a reset position
   *  still lands correctly. `lastGeom` keeps the launcher and the pill from both reopening in one turn.
   *  @returns {boolean} true when reopened */
  syncGeom() {
    if (this.closing || !this.loaded || !this.items.length) return false;
    const g = this.targetGeom();
    if (this.sameGeom(this.lastGeom, g)) return false;
    this.lastGeom = { w: g.w, expanded: g.expanded, height: g.height };
    openOverlay({ kind: "window", frame: "none", mod: "peruse",
      props: { pill: true, expanded: g.expanded, w: g.w, height: g.height }, key: "peruse-pill",
      at: { x: Math.max(8, Math.round((g.w - g.width) / 2)), y: 10 }, width: g.width, height: g.height });
    return true;
  }

  /** Expands or collapses the unstacked list, persists the flag for the next launcher reopen, and resizes.
   *  @param {Context} cx */
  toggle(cx) {
    if (this.items.length <= 1 || this.closing) return;
    this.expanded = !this.expanded;
    store.set("pill-expanded", this.expanded ? "1" : "0");
    if (this.expanded) { this.sawActive = false; this.h.focus(); }
    if (this.syncGeom()) return;
    cx.notify();
  }

  /** Collapses the unstacked list (Esc, header toggle, click outside).
   *  @param {Context} cx */
  collapse(cx) {
    if (!this.expanded) return;
    this.sawActive = false;
    this.expanded = false;
    store.set("pill-expanded", "0");
    if (this.syncGeom()) return;
    cx.notify();
  }

  /** Opens review `r` at `target`: `"origin"` goes to the review, `"here"` opens it in this space without leaving
   *  it. Either way an already-open review is reused, not duplicated.
   *  @param {ReviewRecord} r @param {"origin" | "here"} target */
  async open(r, target) {
    this.items = this.items.filter((x) => x.id !== r.id);
    // openReviewPlaced rewrites meta.json (no more `pill`), so the watcher won't bring it back.
    await openReviewPlaced(r.id, r.req, this.cfg ?? (await readConfig()), { target });
  }

  /** A press on a pill/row (left: open at origin; right: open here) opens `r` at what the button asks for
   *  (arrival.js clickTarget) and never reaches the window's drag; other buttons do nothing.
   *  @param {ReviewRecord} r @param {MouseButton | string} button @param {Context} cx */
  press(r, button, cx) {
    cx.stop_propagation();
    const target = clickTarget(button);
    if (!target) return;
    cx.spawn(async (cx) => {
      await this.open(r, target);
      if (this.done()) return;
      if (this.expanded && this.items.length <= 1) {
        this.expanded = false;
        store.set("pill-expanded", "0");
      }
      if (this.syncGeom()) return;
      cx.notify();
    });
  }

  /** A press on the header bar: with several waiting it toggles the unstacked list (instead of opening the inbox);
   *  with one it keeps the left = origin / right = here rule. Never reaches the window's drag.
   *  @param {ReviewRecord} r @param {MouseButton | string} button @param {Context} cx */
  headerPress(r, button, cx) {
    cx.stop_propagation();
    if (this.items.length > 1) {
      if (button === "left" || button === "right") this.toggle(cx);
      return;
    }
    const target = clickTarget(button);
    if (!target) return;
    cx.spawn(async (cx) => {
      await this.open(r, target);
      if (this.done()) return;
      if (this.syncGeom()) return;
      cx.notify();
    });
  }

  /** Esc while the pill has focus collapses the expanded list. @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    if (e.keystroke === "escape" && this.expanded) {
      cx.stop_propagation();
      this.collapse(cx);
      cx.notify();
    }
  }

  /** ✕: every waiting review goes to the inbox. */
  async later() {
    await Promise.all(this.items.map((r) =>
      fs.writeFile(`${r.dir}/meta.json`, JSON.stringify({ inbox: true, pane: null })).catch(() => {})));
    this.items = [];
    store.set("pill-expanded", "0");
    this.closeWindow();
  }

  /** One unstacked list row: individually clickable at origin (left) or here (right), newest first.
   *  @param {ReviewRecord} r @param {import("./tokens.js").Roles} rl @returns {import("gpui-kit").Element} */
  renderRow(r, rl) {
    const label = pillLabel(r.req);
    return pressable(h_flex().id(`pill-row-${r.id}`).flex_none().w_full().h(30).px(8).gap(8).items_center()
      .rounded(RADIUS.control + 2).border_1().border_color(rl.line).bg(rl.surface)
      .text_size(TYPE.sm).text_color(rl.ink).cursor_pointer()
      .hover((s) => s.bg(rl.sunken).border_color(rl.lineStrong)))
      .on_mouse_down("left", stopPress)
      .on_mouse_down("middle", stopPress)
      .on_mouse_down("right", (e, cx) => this.press(r, e.button, cx))
      .on_click((_e, cx) => this.press(r, "left", cx))
      .tooltip("Click to go to the review · right-click to open here")
      .child(dot(rl.primary, false, 6))
      .child(div().flex_1().min_w(0).truncate().font_medium().child(clip(label, 44)));
  }

  /** The pill bar (and, when expanded, the unstacked list below it). `cx`: the render context.
   *  @param {Context} cx */
  render(cx) {
    const t = theme();
    const r = this.items[0] ?? (this.leaving ? this.last : null);
    const rl = roles(t);
    const listOpen = this.expanded && this.items.length > 1;
    // Every press in the pill surface stops propagation so the frameless window never starts a drag. As its own
    // overlay window, a press outside the expanded root also collapses the list (on_mouse_down_out).
    const root = withFont(v_flex(), this.cfg).id("pill-root").relative().size_full()
      .track_focus(this.h)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .on_mouse_down("left", (_e, cx) => { this.h.focus(); cx.stop_propagation(); })
      .on_mouse_down("middle", stopPress)
      .on_mouse_down("right", stopPress)
      .when(listOpen, (el) => el.on_mouse_down_out((_e, cx) => this.collapse(cx)));
    if (!r) return root;
    this.last = r;
    const who = AGENT_NAMES[r.req.agent] ?? AGENT_NAMES[r.req.parent?.app] ?? "An agent";
    const what = r.req.kind === "plan" ? `Plan from ${who}` : r.req.kind === "choice" ? `${who} asks you to decide` : `${who} asks for a review`;
    const where = [r.req.parent?.space_name, r.req.parent?.tab_name].filter(Boolean).join(" › ");
    const more = this.items.length - 1;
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
      .on_mouse_down("right", (e, cx) => this.headerPress(r, e.button, cx))
      .on_click((_e, cx) => this.headerPress(r, "left", cx))
      .tooltip(listOpen ? "Click to collapse · ✕ for later"
        : more > 0 ? `Click to unstack ${this.items.length} waiting reviews · ✕ for later`
        : "Click to go to the review · right-click to open here (ctrl-shift-r)")
      .child(div().flex_none().child(dot(color, pulsing, 7)))
      .child(h_flex().flex_1().min_w(0).overflow_hidden().gap(5).text_size(TYPE.sm)
        .child(div().flex_none().font_medium().child(clip(what, 30)))
        .when(!!where, (el) => el.child(div().min_w(0).truncate().text_color(rl.ink3).child(`· ${where}`))))
      .when(more === 0, (el) => el.child(kbd("⌃⇧R", rl.ink3)))
      .when(more > 0, (el) => el.child(pressable(div().id("pill-more").flex_none().h(20).px(7).rounded_full()
        .flex().items_center().text_size(TYPE.xs).font_medium().bg(rl.sunken).text_color(rl.ink2)
        .hover((s) => s.text_color(rl.ink))
        .on_mouse_down("left", stopPress)
        .on_mouse_down("middle", stopPress)
        .on_mouse_down("right", stopPress)
        .on_click((_e, cx) => { cx.stop_propagation(); this.toggle(cx); }))
        .child(`+${more}`)))
      .when(more > 0, (el) => el.child(pressable(div().id("pill-toggle").flex_none().w(24).h(24).rounded_full()
        .flex().items_center().justify_center().text_size(TYPE.xs).text_color(rl.ink3)
        .hover((s) => s.bg(rl.sunken).text_color(rl.ink)))
        .tooltip(listOpen ? "Collapse" : `Show all (${this.items.length})`)
        .on_mouse_down("left", stopPress)
        .on_mouse_down("middle", stopPress)
        .on_mouse_down("right", stopPress)
        .on_click((_e, cx) => { cx.stop_propagation(); this.toggle(cx); })
        .child(listOpen ? "▴" : "▾")))
      .child(pressable(div().id("pill-later").flex_none().w(24).h(24).rounded_full().flex().items_center().justify_center()
        .text_color(rl.ink3).hover((s) => s.bg(rl.sunken).text_color(rl.ink)))
        .tooltip("Later: wait in the review inbox")
        .on_mouse_down("left", stopPress)
        .on_mouse_down("middle", stopPress)
        .on_mouse_down("right", stopPress)
        .on_click((_e, cx) => { cx.stop_propagation(); cx.spawn(async () => this.later()); })
        .child(icon("x", 12)));

    const header = div().id("pill-header").relative().flex_none().w_full().h(40).child(bar);
    const list = listOpen
      ? v_flex().id("pill-list").flex_1().min_h(0).w_full().overflow_y_scrollbar().track_scroll(this.scroll)
        .px(6).pt(2).pb(8).gap(4).children(this.items.map((it) => this.renderRow(it, rl)))
      : null;
    const out = root.child(header);
    return list ? out.child(list) : out;
  }
}
