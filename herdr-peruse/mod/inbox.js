// The review inbox: every review in the spool (data/peruse/<id>/, see bin/bridge.mjs), what needs you first.
//
// Opened as a floating window by the peruse-inbox mod (ctrl-shift-i), which gives the review mod props {inbox: true}.
// Needs you: plans, asks and choices (questions) an agent is waiting on (pending), and send-mode reviews with unsent notes (draft) or not
// yet answered (open). Resolved: approved, changes requested, sent, dismissed, replaced (the last 7 days, as the
// bridge's gc keeps them). Versions collapse into their newest: like the bridge, a new request replaces the one
// the same agent made of the same kind.
// Click or Enter: reopen the review where it was left (its notes are in draft.json). Esc closes the inbox.
import { div, image, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import * as fs from "fs/promises";
import { theme, agents, exec, run, notify, watchFolder, openOverlay, closeOverlay, window, writeTextFile } from "herdr";
import { createGate } from "./visible.js";
import {
  AGENT_NAMES, tint, plural, readJson, ago, readConfig, stopPress, icon, dot, btn,
  spool, isReviewId, readReview, openReviewPlaced, scaler, withFont,
  Appear, SOFT, ENTER, EXIT, SPRING, SPRING_SNAPPY, pressable, segmented, roles, TYPE, RADIUS,
} from "./ui.js";
import { SETTINGS_WINDOW } from "./settings.js";
import { reviewGroupKey } from "./review-key.js";

/** @import { ReviewRecord, ReviewState, ReviewRequest, Theme } from "./types"
 *  @import { Color, Element, Context, AsyncContext, KeyEvent } from "gpui-kit" */

const WEEK = 7 * 86400e3;
const FILTERS = [["all", "All"], ["docs", "Docs"], ["plan", "Plans"], ["ask", "Asks"], ["choice", "Decisions"]];
/** Documents to read: what agents published (doc), files the person opened, and send-mode asks.
 *  @param {ReviewRequest} req @returns {boolean} */
const isDoc = (req) => req.kind === "doc" || req.kind === "file" || (req.kind === "ask" && req.mode === "send");
/** Whether a review shows under filter `f`. @param {ReviewRecord} r @param {string} f @returns {boolean} */
const inFilter = (r, f) => f === "all" || (f === "docs" ? isDoc(r.req) : (r.req.kind ?? "plan") === f && !(f === "ask" && isDoc(r.req)));
/** What each state shows: a label and the colour of its rail and dot. Primary: it waits on you; ok: settled;
 *  amber: changes went back; grey: closed. Nothing pulses: the list is read, not watched. */
/** @type {Record<ReviewState, { label: string; color: (t: Theme) => Color }>} */
const STATE = {
  pending: { label: "Waiting for you", color: (t) => roles(t).primary },
  draft: { label: "Unsent notes", color: (t) => roles(t).primary },
  open: { label: "Feedback wanted", color: (t) => roles(t).primary },
  orphaned: { label: "Agent gone", color: (t) => roles(t).ink3 },
  approved: { label: "Approved", color: (t) => roles(t).ok },
  answered: { label: "Answered", color: (t) => roles(t).ok },
  clarify: { label: "Sent back to explain", color: (t) => roles(t).comment },
  changes: { label: "Changes requested", color: (t) => roles(t).comment },
  sent: { label: "Sent", color: (t) => roles(t).ok },
  read: { label: "Read", color: (t) => roles(t).ok },
  dismissed: { label: "Dismissed", color: (t) => roles(t).ink3 },
  replaced: { label: "Replaced", color: (t) => roles(t).ink3 },
  interrupted: { label: "Agent stopped waiting", color: (t) => roles(t).ink3 },
};

export class Inbox {
  /** `overlay`: this floating window's id (closes it), null when shown inside a review. `cx`: the inbox view's init context.
   *  @param {string | null} overlay @param {AsyncContext} cx */
  constructor(overlay, cx) {
    this.overlay = overlay;
    this.h = cx.focus_handle();
    // The list's position, held here rather than in the frame's element state, so re-renders keep it.
    this.scroll = ScrollHandle.new();
    /** @type {ReviewRecord[]} */
    this.items = [];
    this.loaded = false;
    this.filter = "all";
    this.sel = 0;
    this.closing = false;
    this.leaving = false;          // a floating inbox fading out before it closes
    this.appear = new Appear(cx);  // the window and its rows come in (ui.js)
    this.sz = scaler(null);
    cx.spawn(async (cx) => { try {
      this.cfg = await readConfig();
      this.sz = scaler(this.cfg);
      await this.load();
      cx.notify();
      this.h.focus();
      for (;;) {
        try { await watchFolder(spool()); } catch { break; }
        // The folder holds config.json too: settings saved elsewhere apply here.
        this.cfg = await readConfig();
        this.sz = scaler(this.cfg);
        await this.load();
        cx.notify();
      }
      // No watcher: poll gently.
      // Polling pauses while the window is hidden; one load() on return.
      const gate = createGate();
      cx.timer.every(2000, (cx) => { if (gate.step(window()?.visible ?? false) === "resume") cx.spawn(async (cx) => { await this.load(); cx.notify(); }); });
      cx.timer.every(3000, (cx) => { if (!gate.paused) cx.spawn(async (cx) => { await this.load(); cx.notify(); }); });
    } catch (e) { notify({ title: "Review inbox", body: `Could not load: ${e?.message ?? e}`, level: "error" }); } });
    cx.timer.every(60000, (cx) => cx.notify());
  }

  close() {}

  closeWindow() {
    if (this.closing || !this.overlay) return;
    this.closing = true;
    const overlay = this.overlay;
    const acx = this.appear.acx;
    try {
      if (!acx) throw 0;
      this.leaving = true;
      acx.notify();
      acx.timer.after(EXIT.duration + 20, () => closeOverlay(overlay));
    } catch { closeOverlay(overlay); }
  }

  async load() {
    /** @type {string[]} */
    let ids = [];
    try { ids = (await fs.readdir(spool())).filter(isReviewId); } catch {}
    const all = (await Promise.all(ids.map(readReview))).filter(Boolean);
    const live = new Set(agents().map((a) => a.address));
    for (const r of all) {
      r.live = live.has(r.req.terminal);
      // Waiting, but its agent is gone (killed without cleaning up): nothing will read a decision.
      if (r.state === "pending" && !r.live) { r.state = "orphaned"; r.needsYou = false; }
    }
    // Versions: show the newest, count the rest.
    /** @type {Map<string, ReviewRecord[]>} */
    const groups = new Map();
    for (const r of all) {
      const k = reviewGroupKey(r.req);
      const g = groups.get(k);
      if (!g) groups.set(k, [r]);
      else g.push(r);
    }
    const shown = [];
    for (const g of groups.values()) {
      g.sort((a, b) => b.req.created - a.req.created);
      const top = g[0];
      top.versions = g.length;
      shown.push(top);
    }
    const now = Date.now();
    const needs = shown.filter((r) => r.needsYou)
      .sort((a, b) => (a.state === "pending") === (b.state === "pending") ? a.req.created - b.req.created : a.state === "pending" ? -1 : 1);
    const done = shown.filter((r) => !r.needsYou && now - r.at < WEEK).sort((a, b) => b.at - a.at);
    const prev = this.visible[this.sel]?.id;
    this.items = [...needs, ...done];
    this.loaded = true;
    const i = this.visible.findIndex((r) => r.id === prev);
    this.sel = i >= 0 ? i : Math.min(this.sel, Math.max(0, this.visible.length - 1));
  }

  get visible() {
    return this.items.filter((r) => inFilter(r, this.filter));
  }

  // ---- actions ---------------------------------------------------------------

  /** @param {ReviewRecord} r */
  async open(r) {
    // The pill's left click rule (ui.js openReviewPlaced, target "origin"): go to the review; if it is already
    // open (a split/tab pane, or a floating window) reuse that instead of opening a duplicate.
    await openReviewPlaced(r.id, r.req, this.cfg ?? (await readConfig()), { target: "origin" });
  }

  /** @param {ReviewRecord} r @param {Context} cx */
  async dismiss(r, cx) {
    // Create-only: if it was decided meanwhile, that stands and the reload shows it.
    try { await writeTextFile(`${r.dir}/decision.json`, JSON.stringify({ decision: "dismissed", at: Date.now() }), null); }
    catch (e) {
      if (!(await fs.exists(`${r.dir}/decision.json`))) notify({ title: "Review inbox", body: `Could not dismiss: ${e?.message ?? e}`, level: "error" });
    }
    await this.load();
    cx.notify();
  }

  /** @param {ReviewRecord} r @param {Context} cx */
  async discard(r, cx) {
    // Every version of it.
    const k = reviewGroupKey(r.req);
    let ids = [r.id];
    try {
      const all = (await fs.readdir(spool())).filter(isReviewId);
      const reqs = await Promise.all(all.map((id) => readJson(`${spool()}/${id}/request.json`)));
      ids = all.filter((_, i) => reqs[i] && reviewGroupKey(reqs[i]) === k);
    } catch {}
    try { await exec("rm", ["-rf", ...ids.map((id) => `${spool()}/${id}`)]); }
    catch (e) { notify({ title: "Review inbox", body: `Could not discard: ${e?.message ?? e}`, level: "error" }); }
    await this.load();
    cx.notify();
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    const k = e.keystroke;
    const list = this.visible;
    if (k === "escape") this.closeWindow();
    else if (k === "down" || k === "j") this.sel = Math.min(list.length - 1, this.sel + 1);
    else if (k === "up" || k === "k") this.sel = Math.max(0, this.sel - 1);
    else if (k === "enter" && list[this.sel]) cx.spawn(async () => this.open(list[this.sel]));
    else if (k === "tab") { const i = FILTERS.findIndex(([f]) => f === this.filter); this.filter = FILTERS[(i + 1) % FILTERS.length][0]; this.sel = 0; }
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  // ---- view ------------------------------------------------------------------

  /** @param {Context} cx @returns {Element} */
  render(cx) {
    const t = theme();
    const list = this.visible;
    const needs = list.filter((r) => r.needsYou);
    const done = list.filter((r) => !r.needsYou);
    const rl = roles(t);
    const root = withFont(v_flex(), this.cfg).id("inbox").relative().track_focus(this.h).size_full().bg(rl.paper).text_color(rl.ink)
      .on_key_down((e, cx) => this.onKey(e, cx))
      .on_mouse_down("left", () => this.h.focus())
      // As its own floating window: drops in on a spring, lifts away fast as it closes.
      .when(!!this.overlay, (el) => {
        const shown = !this.leaving && this.appear.is("root");
        return el.opacity(shown ? 1 : 0).transition("opacity", this.leaving ? EXIT : ENTER)
          .top(this.leaving ? -6 : shown ? 0 : 12).spring("top", this.leaving ? SPRING_SNAPPY : SPRING);
      });
    /** @param {string} label @param {number} n @returns {Element} */
    const section = (label, n) => h_flex().px(20).pt(16).pb(8).gap(6).items_center().text_size(TYPE.xs)
      .child(div().font_semibold().text_color(rl.ink2).child(label))
      .child(div().text_color(rl.ink3).child(String(n)));
    let idx = 0;
    /** @param {ReviewRecord[]} rs @returns {Element[]} */
    const rows = (rs) => rs.map((r) => this.renderRow(r, idx++, t));
    return root
      .child(this.renderHeader(t))
      .child(div().id("inbox-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
        // The list keeps its presses (the window drags by its header).
        .on_mouse_down("left", (_e, cx) => { this.h.focus(); cx.stop_propagation(); })
        .when(!this.loaded, (el) => el.child(div().p(24).text_size(TYPE.md).text_color(rl.ink3).child("Loading…")))
        .when(this.loaded && !list.length, (el) => el.child(v_flex().px(30).py(40).gap(8).items_center().text_color(rl.ink3)
          .child(div().child(icon("check", 18)))
          .child(div().text_size(TYPE.md).font_medium().text_color(rl.ink2).child("Nothing here"))
          .child(div().text_size(TYPE.sm).text_center().whitespace_normal().child("Plans, documents and questions agents send you show up here. Close a review with ✕ or Esc to come back to it later."))))
        .when(needs.length > 0, (el) => el.child(section("Needs you", needs.length)).children(rows(needs)))
        .when(done.length > 0, (el) => el.child(section("Resolved · last 7 days", done.length)).children(rows(done)))
        .child(div().px(20).pt(10).pb(14).text_size(TYPE.xs).text_color(rl.ink3).child("↑↓ select · ↵ open · tab filter")));
  }

  /** @param {Theme} t @returns {Element} */
  renderHeader(t) {
    const r = roles(t);
    const waiting = this.items.filter((x) => x.state === "pending").length;
    const items = FILTERS.map(([f, l]) => ({ key: f, label: l, count: this.items.filter((x) => inFilter(x, f)).length }));
    return v_flex().relative().flex_none().bg(r.chrome).border_b_1().border_color(r.line)
      .child(h_flex().relative().h(52).pl(20).pr(10).gap(10).items_center()
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().text_size(TYPE.title).font_semibold().child("Review inbox"))
          .child(h_flex().gap(6).items_center().text_size(TYPE.xs).text_color(r.ink3)
            .child(dot(waiting ? r.primary : r.ink3, false, 6))
            .child(waiting ? `${plural(waiting, "agent")} waiting on you` : "No agent is waiting")))
        .child(h_flex().flex_none().gap(2).items_center().on_mouse_down("left", stopPress)
          .child(btn("inbox-settings", t, { ic: "settings", tooltip: "Review settings", onClick: () => openOverlay(SETTINGS_WINDOW) }))
          .when(!!this.overlay, (el) => el.child(btn("inbox-close", t, { ic: "x", tooltip: "Close (esc)", onClick: () => this.closeWindow() })))))
      .child(h_flex().relative().px(16).pb(10).items_center().on_mouse_down("left", stopPress)
        .child(segmented("inbox-f", t, items, this.filter, (/** @type {string} */ f, cx) => { this.filter = f; this.sel = 0; cx.notify(); }, { width: 440 })));
  }

  /** @param {ReviewRecord} r @param {number} i @param {Theme} t @returns {Element} */
  renderRow(r, i, t) {
    const st = STATE[r.state] ?? STATE.interrupted;
    const c = st.color(t);
    const sel = i === this.sel;
    const req = r.req;
    const live = agents().find((a) => a.address === req.terminal);
    const p = live?.program;
    const who = p?.name ?? AGENT_NAMES[req.agent] ?? AGENT_NAMES[req.parent?.app] ?? "Agent";
    const where = [live?.space_name ?? req.parent?.space_name, live?.tab_name ?? req.parent?.tab_name].filter(Boolean).join(" › ");
    const rl = roles(t);
    const ic = p?.icon
      ? (p.tint ? svg(p.icon).size(16).flex_none().text_color(/** @type {Color} */ (p.color ?? rl.ink)) : image(p.icon).w(16).h(16).flex_none())
      : div().w(14).h(14).rounded(4).bg(rl.line).flex_none();
    const kind = req.kind === "plan" ? "Plan" : req.kind === "choice" ? "Decision" : req.kind === "file" ? "File" : req.mode === "send" || req.kind === "doc" ? "Doc" : "Ask";
    const deferred = r.seen?.deferred_at && r.needsYou;
    const fresh = r.needsYou && !r.seen?.opened_at;
    const time = r.needsYou ? `${r.state === "pending" ? "waiting " : ""}${ago(req.created)}` : ago(r.at);
    const meta = [who, where, time].filter(Boolean);
    /** @param {string} s @returns {Element} */
    const sub = (s) => div().flex_none().child(s);
    // Each row fades in once (opacity only: a list is scanned, not watched); resolved rows rest dimmer.
    const shown = this.appear.is(`row-${r.id}`);
    return pressable(h_flex().id(`inbox-r-${r.id}`).mx(12).mb(6).pl(14).pr(8).py(10).gap(12).items_center().rounded(RADIUS.card)
      .bg(sel ? rl.sunken : rl.surface).border_1().border_color(sel ? rl.lineStrong : rl.line).overflow_hidden()
      .opacity(shown ? (r.needsYou ? 1 : 0.7) : 0).transition("opacity", SOFT)
      .cursor_pointer().hover((s) => s.border_color(rl.lineStrong))
      .on_click((_e, cx) => { this.sel = i; cx.spawn(async () => this.open(r)); cx.notify(); }))
      .child(div().absolute().top(0).bottom(0).left(0).w(2).bg(c))
      .child(ic)
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().gap(8).items_center().min_w(0)
          .child(div().min_w(0).truncate().text_size(this.sz(TYPE.md)).font_semibold().child(req.title ?? "Review"))
          .child(div().flex_none().text_size(this.sz(TYPE.xs)).text_color(rl.ink3).child(kind))
          .when(r.versions > 1 || (req.version ?? 1) > 1, (el) => el.child(div().flex_none().text_size(this.sz(TYPE.xs)).text_color(rl.ink3)
            .child(`v${req.version ?? r.versions}${r.versions > 1 ? ` · ${plural(r.versions, "version")}` : ""}`)))
          .when(fresh, (el) => el.child(div().flex_none().text_size(this.sz(TYPE.xs)).font_semibold().text_color(rl.primary).child("New"))))
        .child(h_flex().gap(6).items_center().text_size(this.sz(TYPE.xs)).text_color(rl.ink3).min_w(0)
          .child(dot(c, false, 6))
          .child(div().flex_none().text_color(r.needsYou ? rl.ink2 : rl.ink3).child(r.state === "open" && isDoc(req) ? "To read" : st.label))
          .children(meta.flatMap((m) => [sub("·"), div().min_w(0).truncate().child(m)]))
          .when(r.notes > 0, (el) => el.child(sub("·")).child(h_flex().flex_none().gap(3).items_center().text_color(rl.comment).child(icon("comment", 10)).child(String(r.notes))))
          .when(!!deferred, (el) => el.child(sub("·")).child(sub(`put off ${ago(r.seen.deferred_at)}`)))))
      .child(h_flex().flex_none().gap(2).items_center().on_mouse_down("left", stopPress)
        .when(r.live, (el) => el.child(btn(`inbox-go-${r.id}`, t, { ic: "send", tooltip: `Go to ${who}`,
          onClick: (cx) => { cx.stop_propagation(); run("agent.focus", { terminal: req.terminal }); } })))
        .when(r.state === "pending", (el) => el.child(btn(`inbox-dis-${r.id}`, t, { ic: "x",
          tooltip: `Dismiss: ${who} falls back to its own prompt`, onClick: (cx) => { cx.stop_propagation(); cx.spawn(async (cx) => this.dismiss(r, cx)); } })))
        .when(r.state !== "pending", (el) => el.child(btn(`inbox-rm-${r.id}`, t, { ic: "trash",
          tooltip: r.versions > 1 ? `Discard all ${r.versions} versions` : "Discard", onClick: (cx) => { cx.stop_propagation(); cx.spawn(async (cx) => this.discard(r, cx)); } }))));
  }
}

