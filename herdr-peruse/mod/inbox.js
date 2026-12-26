// The review inbox: every review in the spool (data/peruse/<id>/, see bin/bridge.mjs), what needs you first.
//
// Opened as a floating window by the peruse-inbox mod (ctrl-shift-i), which gives the review mod props {inbox: true}.
// This is the window and its left side, the queue; inbox-core.js has its rules (order, filters, versions, arrivals) and
// inbox-detail.js the right side, what the selected item needs from you.
// Selecting writes nothing; the right side does the writing and says how it went (onOutcome). A click selects; a double-click or Enter opens the full review where it was left.
//
//   items      what is listed (inbox-core QueueItems); `latest`: the disk as last read; `unshown`: the N of "N new"
//   sel        the selected item's key: it outlives a new version, a reorder and a reload
//   stays      the selected item stays listed while it is selected, though a reload renamed it out of the filter
//   side       "list" | "detail": which side the keys go to
//   peek       nothing waits, and the person opened a row all the same: it has its right side
//   searching  the search field has the keyboard
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, ScrollHandle } from "gpui-base";
import * as fs from "fs/promises";
import { theme, agents, spaces, run, notify, settings, watchFolder, openOverlay, closeOverlay, window } from "herdr";
import { createGate } from "./visible.js";
import { readConfig, scaler, withFont } from "./config.js";
import { Appear, btn, dot, floatIn, icon, kbd, motionNow, pressable, rail, segmented, stopPress, tint } from "./kit.js";
import { EXIT, GUARD_MS, SOFT } from "./motion.js";
import { openReviewPlaced, readReview, reviewIds, running, spool } from "./spool.js";
import { FILL, RADIUS, TYPE, roles } from "./tokens.js";
import { ago, agentNameOf, plural } from "./util.js";
import { SETTINGS_WINDOW } from "./settings.js";
import { FILTERS, buildQueue, counts, isDoc, matches, mergeArrivals, nextWaiting, resolveSelection } from "./inbox-core.js";
import { Detail, OUTCOME_MS } from "./inbox-detail.js";

/** @import { ReviewConfig, ReviewState, Theme } from "./types"
 *  @import { InboxRecord, QueueItem } from "./inbox-core.js"
 *  @import { Roles } from "./tokens.js"
 *  @import { Color, Element, Context, AsyncContext, KeyEvent } from "gpui-kit" */
/** What the list draws, in order. Each is a direct child of the scroll area: scroll_to_item reaches no deeper.
 *  @typedef {{ kind: "hero" } | { kind: "heading", label: string, n: number }
 *    | { kind: "row", item: QueueItem, first: boolean, last: boolean }} Entry */

/** The inbox's own width from which it has two sides, and the list's share of it. */
const TWO_SIDES = 820;
const LIST_SHARE = 0.44;
/** The list's side margin, and its widest when it has the window to itself. */
const EDGE = 12;
const ALONE = 640;
const FILTERS_W = 440;
/** How long a closing window waits, at most, for the right side's writes. */
const FLUSH_MS = 2000;
/** The outcomes to move on from; after any other the person still has something to do or to read here. */
const SETTLED = ["answered", "clarify", "read", "dismissed", "discarded"];
/** Under its row the detail takes this share of the list's height, so the row stays in view with it. */
const UNDER_ROW = 0.62;

/** What each state shows: a label and its colour. Primary: an agent waits on you; amber: notes, yours or gone back;
 *  ok: settled (a check instead of a dot); grey: nothing is urgent. Nothing pulses: the list is read, not watched.
 *  @type {Record<ReviewState, { label: string, color: (r: Roles) => Color, ink?: (r: Roles) => Color, settled?: boolean }>} */
const STATE = {
  pending: { label: "Needs a decision", color: (r) => r.primary, ink: (r) => r.ink },
  draft: { label: "Unsent notes", color: (r) => r.comment },
  open: { label: "To read", color: (r) => r.ink3, ink: (r) => r.ink2 },
  orphaned: { label: "Agent gone", color: (r) => r.ink3, ink: (r) => r.ink2 },
  approved: { label: "Approved", color: (r) => r.ok, settled: true },
  answered: { label: "Answered", color: (r) => r.ok, settled: true },
  clarify: { label: "Sent back to explain", color: (r) => r.comment },
  changes: { label: "Changes requested", color: (r) => r.comment },
  sent: { label: "Sent", color: (r) => r.ok, settled: true },
  read: { label: "Read", color: (r) => r.ok, settled: true },
  dismissed: { label: "Dismissed", color: (r) => r.ink3, ink: (r) => r.ink2 },
  replaced: { label: "Replaced", color: (r) => r.ink3, ink: (r) => r.ink2 },
  interrupted: { label: "Agent stopped waiting", color: (r) => r.ink3, ink: (r) => r.ink2 },
};
/** @type {typeof STATE.open} */
const DISCARDED = { label: "Discarded", color: (r) => r.ink3, ink: (r) => r.ink2 };
/** @type {typeof STATE.open} */
const REMOVED = { label: "No longer available", color: (r) => r.ink3, ink: (r) => r.ink2 };

/** @param {QueueItem} item @returns {string} */
const kindOf = (item) => {
  const kind = item.req.kind ?? "plan";
  return isDoc(item.req) ? "doc" : kind === "choice" ? "decision" : kind === "plan" ? "plan" : "ask";
};
/** @param {QueueItem} x @returns {boolean} */
const isDecision = (x) => x.req.kind === "choice" && x.state === "pending" && x.needsYou;

export class Inbox {
  /** `overlay`: this floating window's id (closes it), null when shown inside a review. `cx`: the inbox view's init context.
   *  @param {string | null} overlay @param {AsyncContext} cx */
  constructor(overlay, cx) {
    this.overlay = overlay;
    this.h = cx.focus_handle();
    // The list's position, held here rather than in the frame's element state, so re-renders keep it.
    this.scroll = ScrollHandle.new();
    /** @type {QueueItem[]} */
    this.items = [];
    /** @type {QueueItem[]} */
    this.latest = [];
    this.unshown = 0;
    this.loaded = false;
    /** Why the folder can't be read, or null. @type {string | null} */
    this.error = null;
    this.reads = 0;                // loads are numbered: one that finishes after a later one is dropped
    this.applied = 0;
    this.filter = "all";
    this.query = "";
    /** @type {InputState | null} */
    this.search = null;            // made on first use, in a handler
    this.searching = false;
    /** @type {string | null} */
    this.sel = null;
    /** @type {string | null} */
    this.stays = null;
    /** @type {"list" | "detail"} */
    this.side = "list";
    this.peek = false;
    /** What the right side was last given. @type {{ key: string, id: string } | null} */
    this.shown = null;
    /** The row the last single click was on. @type {string | null} */
    this.clicked = null;
    this.opening = false;
    this.width = 0;                // this window's size, before zoom; 0: not known yet
    this.height = 0;
    this.moved = 0;                // counts the person's own moves: one of them calls off moving on after an answer
    this.closing = false;
    this.leaving = false;          // a floating inbox fading out before it closes
    this.released = false;
    this.appear = new Appear(cx);  // the window and its rows come in (kit.js)
    /** @type {ReviewConfig | null} */
    this.cfg = null;
    this.sz = scaler(null);
    this.detail = new Detail({
      sz: this.sz, cfg: this.cfg,
      refocusList: () => { this.searching = false; this.h.focus(); },
      onPress: (cx) => { this.goSide("detail"); this.searching = false; cx.notify(); },
      onShowNewer: (key, cx) => this.showNewer(key, cx),
      onOutcome: (key, outcome, id) => this.onOutcome(key, outcome, id),
      onTouch: () => { this.moved++; },
      openFull: (item) => { this.open(item); },
      goToAgent: (item) => this.goToAgent(item),
    }, cx);
    cx.spawn(async (cx) => { try {
      await this.reload(cx);
      if (!this.searching && !this.detail.typing) this.h.focus();
      for (;;) {
        try { await watchFolder(spool()); } catch { break; }
        // The folder holds config.json too: settings saved elsewhere apply here.
        await this.reload(cx);
      }
      // No watcher: poll gently.
      // Polling pauses while the window is hidden; one load() on return.
      const gate = createGate();
      cx.timer.every(2000, (cx) => { if (gate.step(window()?.visible ?? false) === "resume") cx.spawn((cx) => this.load(cx)); });
      cx.timer.every(3000, (cx) => { if (!gate.paused) cx.spawn((cx) => this.load(cx)); });
    } catch (e) { notify({ title: "Review inbox", body: `Could not load: ${e?.message ?? e}`, level: "error" }); } });
    cx.timer.every(60000, (cx) => cx.notify());
  }

  close() {
    if (this.released) return;
    this.released = true;
    this.detail.release();
    this.search?.release();
    this.search = null;
    this.scroll.release();
  }

  closeWindow() {
    if (this.closing || !this.overlay) return;
    this.closing = true;
    this.detail.leaving = true;
    const overlay = this.overlay;
    const acx = this.appear.acx;
    try {
      if (!acx) throw 0;
      this.leaving = true;
      acx.notify();
      acx.timer.after(motionNow().wait(EXIT.duration + 20), (cx) => {
        // Closing would drop an answer still on its way to disk; a disk that hangs doesn't hold the window for long.
        cx.timer.after(FLUSH_MS, () => closeOverlay(overlay));
        this.detail.flushed().then(() => closeOverlay(overlay));
      });
    } catch { closeOverlay(overlay); }
  }

  // ---- the queue -------------------------------------------------------------

  /** The settings, then the queue. @param {Context} cx */
  async reload(cx) {
    this.cfg = await readConfig();
    this.sz = scaler(this.cfg);
    this.detail.configure({ sz: this.sz, cfg: this.cfg });
    await this.load(cx);
  }

  /** @param {Context} cx */
  async load(cx) {
    const read = ++this.reads;
    /** @type {string[]} */
    let ids = [];
    /** @type {string | null} */
    let error = null;
    try { ids = await reviewIds(); }
    catch (e) { if (await fs.exists(spool())) error = String(e?.message ?? e); } // no folder yet: nothing was ever sent
    const records = (await Promise.all(ids.map(readReview))).filter(Boolean);
    if (read < this.applied || this.released) return;
    this.applied = read;
    this.error = error;
    this.loaded = true;
    if (!error) {
      const live = new Map(agents().map((a) => [a.address, a]));
      this.latest = buildQueue(records.map((r) => {
        const { parent, terminal } = r.req, a = live.get(terminal);
        /** @type {InboxRecord} */
        const record = { ...r, live: running(terminal), silent: !a, who: a?.program?.name ?? agentNameOf(r.req) ?? "Agent",
          where: [a?.space_name ?? parent?.space_name, a?.tab_name ?? parent?.tab_name].filter(Boolean).join(" › ") };
        return record;
      }), Date.now());
      this.settle(cx);
    }
    cx.notify();
  }

  /** Joins the disk with what is listed, then settles the selection and gives it to the right side. Call it after
   *  anything that changes the queue, the filter, the search or the selection.
   *  @param {Context | AsyncContext} cx @param {{ hold?: boolean, auto?: boolean, filtered?: boolean }} [o] hold false:
   *  shows what was held back; auto: the person didn't ask for this; filtered: they changed what is listed */
  settle(cx, { hold = true, auto = false, filtered = false } = {}) {
    const { sel: was, quiet } = this;
    if (filtered) this.stays = null;
    // Twice at most: a selection that moved lets go of the place its old row was holding.
    for (let i = 0; i < 2; i++) {
      const { items, unshown } = mergeArrivals(this.items, this.latest, { hold, selected: this.sel });
      this.items = items;
      this.unshown = unshown;
      const sel = resolveSelection(this.sel, this.visible);
      if (sel === this.sel) break;
      this.sel = sel;
    }
    // The first to wait on an idle inbox.
    if (quiet && !this.selected?.needsYou) this.sel = nextWaiting(null, this.visible)?.key ?? this.sel;
    this.stays = this.sel;
    if (this.selected?.needsYou) this.peek = false;
    // The last one stopped waiting while the person was on it (its agent is gone, say): it doesn't close on them.
    else if (!auto && !quiet && this.idle && this.sel === this.shown?.key) this.peek = true;
    // What the person had selected isn't any more, and they didn't do that.
    if (this.sel !== was) { auto = true; this.reveal(); }
    const item = this.quiet ? null : this.selected;
    if (item?.key !== this.shown?.key) {
      this.side = "list";
      if (this.detail.typing) this.h.focus();
      this.appear.forget("under-row");
    }
    if (item && item.key === this.shown?.key && item.id === this.shown.id) this.detail.update(item, cx);
    else if (item || this.shown) this.detail.show(item, cx, { auto });
    this.shown = item && { key: item.key, id: item.id };
  }

  get visible() { return this.items.filter((x) => x.key === this.stays || matches(x, this.filter, this.query)); }
  get selected() { return this.items.find((x) => x.key === this.sel) ?? null; }
  get idle() { return !this.items.some((x) => x.needsYou); }
  /** Nothing waits on you: history only, with no right side until a row is opened. An item that was just dealt with
   *  elsewhere still says so. */
  get quiet() { return this.idle && !this.peek && !this.selected?.fate; }

  /** @returns {Entry[]} */
  entries() {
    const list = this.visible;
    /** @type {Entry[]} */
    const out = this.quiet ? [{ kind: "hero" }] : [];
    list.forEach((item, i) => {
      const first = list[i - 1]?.section !== item.section;
      if (first) out.push({ kind: "heading", label: item.section === "needs" ? "Needs you" : "Resolved · last 7 days",
        n: list.filter((x) => x.section === item.section).length });
      out.push({ kind: "row", item, first, last: list[i + 1]?.section !== item.section });
    });
    return out;
  }

  // ---- actions ---------------------------------------------------------------

  /** Selects an item by key; one that isn't listed changes nothing. @param {string} key @param {Context} cx */
  select(key, cx) {
    if (!this.visible.some((x) => x.key === key)) return;
    if (key !== this.sel) this.moved++;
    this.sel = key;
    this.settle(cx);
    this.reveal();
    cx.notify();
  }

  /** Scrolls the selected row into view, only as far as needed; the first one brings its heading along. */
  reveal() {
    const entries = this.entries();
    const at = entries.findIndex((e) => e.kind === "row" && e.item.key === this.sel);
    if (at >= 0) this.scroll.scroll_to_item(entries.findIndex((e) => e.kind === "row") === at ? 0 : at);
  }

  /** Moves the selection by `by` rows, stopping at the ends. @param {number} by @param {Context} cx */
  move(by, cx) {
    const list = this.visible;
    const to = Math.min(list.length - 1, Math.max(0, list.findIndex((x) => x.key === this.sel) + by));
    if (list[to]) this.select(list[to].key, cx);
  }

  /** @param {string} f @param {Context} cx */
  setFilter(f, cx) { this.moved++; this.filter = f; this.settle(cx, { filtered: true }); this.reveal(); cx.notify(); }

  /** @param {string} q @param {Context} cx */
  setQuery(q, cx) {
    if (q === this.query) return;
    this.moved++;
    this.query = q;
    if (this.search && this.search.value() !== q) this.search.set_value(q);
    this.settle(cx, { filtered: true });
    this.reveal();
    cx.notify();
  }

  /** @param {Context} cx */
  clearFilters(cx) { this.setQuery("", cx); this.setFilter("all", cx); }

  /** @param {Context} cx */
  showNew(cx) { this.settle(cx, { hold: false }); this.reveal(); cx.notify(); }

  /** One row gives way to the version offered for it; what else is new still waits. @param {string} key @param {Context} cx */
  showNewer(key, cx) {
    this.moved++;
    this.items = this.items.map((x) => (x.key === key && x.newer ? x.newer : x));
    this.settle(cx);
    this.reveal();
    cx.notify();
  }

  /** The person's keys go to this side. @param {"list" | "detail"} side */
  goSide(side) { if (this.side !== side) this.moved++; this.side = side; this.detail.away(); }

  /** Nothing waits, and the person wants to see the selected row all the same. @param {Context} cx */
  openRight(cx) { if (this.quiet && this.selected) { this.peek = true; this.settle(cx); } }

  /** Back to the centred list. @param {Context} cx */
  closeRight(cx) { this.peek = false; this.focusList(); this.settle(cx); this.reveal(); }

  /** The search field takes the keyboard. Call it from a handler: the field is made on first use. @param {Context} cx */
  focusSearch(cx) {
    if (!this.search) {
      const s = InputState.new({ placeholder: "Search title, agent or place", value: this.query });
      s.on("change", (_e, cx) => this.setQuery(s.value(), cx));
      s.on("focus", (_e, cx) => { this.searching = true; this.moved++; this.goSide("list"); cx.notify(); });
      s.on("blur", (_e, cx) => { this.searching = false; cx.notify(); });
      s.on("submit", () => { this.openSelected(); });
      this.search = s;
    }
    this.searching = true;
    this.moved++;
    this.goSide("list");
    // It can take the keyboard only once it has been drawn.
    cx.timer.after(30, () => { if (this.searching) this.search?.focus(); });
    cx.notify();
  }

  /** The list takes the keyboard. */
  focusList() { this.searching = false; this.goSide("list"); this.h.focus(); }

  openSelected() { if (this.selected) this.open(this.selected); }

  /** The full review. @param {QueueItem} item */
  async open(item) {
    // Enter in the search field can arrive twice: as a key and as its submit.
    if (this.opening || item.removed) return;
    this.opening = true;
    // The pill's left click rule (spool.js openReviewPlaced, target "origin"): go to the review; if it is already
    // open (a split/tab pane, or a floating window) reuse that instead of opening a duplicate.
    try { await openReviewPlaced(item.id, item.req, this.cfg ?? (await readConfig()), { target: "origin" }); }
    catch (e) { notify({ title: "Review inbox", body: `Could not open: ${e?.message ?? e}`, level: "error" }); }
    finally { this.opening = false; }
  }

  /** @param {QueueItem} item */
  goToAgent(item) {
    const a = agents().find((x) => x.address === item.req.terminal);
    if (!a) return;
    // agent.focus selects no space or tab of its own.
    const space = spaces().find((s) => s.id === a.space);
    if (space) run("space.select", { id: a.space });
    if (space?.tabs.some((x) => x.id === a.tab)) run("tab.select", { id: a.tab });
    run("agent.focus", { terminal: a.address });
  }

  /** The right side settled an item, or couldn't: the list hears of it, and after a moment the next one waiting is
   *  selected, unless the person has moved. @param {string} key @param {string} outcome @param {string} id */
  onOutcome(key, outcome, id) {
    const moved = this.moved;
    this.appear.acx?.spawn(async (cx) => {
      const shown = new Promise((r) => cx.timer.after(OUTCOME_MS, () => r()));
      await this.load(cx);
      if (!SETTLED.includes(outcome)) return;
      await shown;
      if (this.moved !== moved || this.sel !== key || this.shown?.id !== id || this.closing || this.released || this.detail.asking) return;
      const next = nextWaiting(key, this.visible);
      // Something else waits, behind the filter or the search: this stays rather than jump to an old one.
      if (!next && (this.selected?.newer?.needsYou || this.items.some((x) => x.needsYou && x.key !== key))) return;
      this.sel = next?.key ?? null;
      this.peek = false;
      this.settle(cx, { auto: true });
      this.reveal();
      cx.notify();
    });
  }

  // ---- keys ------------------------------------------------------------------

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    const k = e.keystroke.replace(/^ctrl-/, "cmd-");
    // Held down, a key only moves (or types): what it does, it does once.
    const once = this.searching || this.detail.typing ? /^(enter|cmd-enter|escape)$/.test(k) : !/^(up|down|j|k|home|end|tab|shift-tab)$/.test(k);
    if (this.closing || (e.is_held && once)) { cx.stop_propagation(); return; }
    const form = this.detail.page?.form, focusing = form?.focusing;
    if (!this.key(k, cx)) return;
    // It did something else than reach the field that was about to get the keyboard.
    if (focusing && form.focusing === focusing) form.focusing = null;
    cx.stop_propagation();
    cx.notify();
  }

  /** Whether the key was used. @param {string} k @param {Context} cx @returns {boolean} */
  key(k, cx) {
    if (this.searching) {
      if (k === "escape") this.focusList();
      else if (k === "down") this.move(1, cx);
      else if (k === "up") this.move(-1, cx);
      else if (k === "enter") this.openSelected();
      else return false;
      return true;
    }
    if (this.detail.asking) {
      if (this.detail.onKey(k, cx)) return true;
      this.focusList(); // through the list, whichever side it was asked from
    }
    if (this.side === "detail" || this.detail.typing) {
      const typing = this.detail.typing;
      if (this.detail.onKey(k, cx)) {
        if (typing && k === "escape") this.goSide("detail"); // out of the field, and still on its side
        return true;
      }
      if (this.detail.typing || (k !== "left" && k !== "escape")) return false;
      if (k === "escape" && this.peek && this.idle) this.closeRight(cx);
      else this.focusList();
      return true;
    }
    if (/^([0-9]|cmd-enter)$/.test(k)) return !!this.shown && isDecision(this.selected) && this.detail.onKey(k, cx);
    if (k === "enter" && this.detail.justAsked) return true;
    if (k === "escape") { if (this.peek && this.idle) this.closeRight(cx); else if (this.query) this.setQuery("", cx); else this.closeWindow(); }
    else if (k === "down" || k === "j") this.move(1, cx);
    else if (k === "up" || k === "k") this.move(-1, cx);
    else if (k === "home") this.move(-Infinity, cx);
    else if (k === "end") this.move(Infinity, cx);
    else if (k === "tab" || k === "shift-tab") {
      const n = FILTERS.length, i = FILTERS.findIndex(([f]) => f === this.filter);
      this.setFilter(FILTERS[(i + (k === "tab" ? 1 : n - 1)) % n][0], cx);
    }
    else if (k === "enter") this.openSelected();
    else if (k === "right" && this.selected) { this.openRight(cx); this.goSide("detail"); }
    else if (k === "/") this.focusSearch(cx);
    else if (k === "n" && this.unshown) this.showNew(cx);
    else return false;
    return true;
  }

  // ---- view ------------------------------------------------------------------

  /** @param {Context} _cx @returns {Element} */
  render(_cx) {
    const t = theme();
    const r = roles(t);
    return withFont(v_flex(), this.cfg).id("inbox").relative().track_focus(this.h).size_full().bg(r.paper).text_color(r.ink)
      .on_size_change((size, cx) => {
        const zoom = Number(settings().zoom) || 1, width = size.width / zoom, height = size.height / zoom;
        if (Math.abs(width - this.width) <= 1 && Math.abs(height - this.height) <= 1) return;
        this.width = width;
        this.height = height;
        cx.notify();
      })
      .on_key_down((e, cx) => this.onKey(e, cx))
      .on_mouse_down("left", (_e, cx) => { this.focusList(); cx.notify(); })
      // As its own floating window.
      .when(!!this.overlay, (el) => floatIn(el, !this.leaving && this.appear.is("root"), this.leaving))
      .child(this.renderHeader(t))
      .when(!!this.error && this.items.length > 0, (el) => el.child(this.renderStale(t)))
      // The window drags by its header: presses below it stay here.
      .child(div().id("inbox-body").flex().flex_1().min_h(0).w_full()
        .on_mouse_down("left", (_e, cx) => { this.focusList(); cx.stop_propagation(); cx.notify(); })
        // One side or two depends on the width: until that is known, neither.
        .when(this.width > 0, (el) => this.renderBody(el, t)));
  }

  /** @param {Theme} t @returns {Element} */
  renderHeader(t) {
    const r = roles(t);
    const n = counts(this.items, this.query);
    const waits = [n.decisions && plural(n.decisions, "decision"), n.drafts && plural(n.drafts, "draft"), n.unread && `${n.unread} to read`].filter(Boolean);
    const says = !this.loaded ? "Loading…" : waits.length ? waits.join(" · ")
      : this.items.length ? `${this.items.length} resolved · last 7 days` : this.error ? "Not available" : "Nothing yet";
    const filters = FILTERS.map(([key, label]) => ({ key, label, count: n.filters[key] }));
    const room = this.width - 32 - (this.unshown ? 88 : 0);
    return v_flex().relative().flex_none().bg(r.chrome).border_b_1().border_color(r.line)
      .child(h_flex().h(56).pl(20).pr(10).gap(12).items_center()
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().truncate().text_size(TYPE.title).font_semibold().child("Review inbox"))
          .child(div().id("inbox-counts").truncate().text_size(TYPE.xs).text_color(r.ink2).child(says)))
        .when(this.width > 0, (el) => el.child(this.renderSearch(t)))
        .child(h_flex().flex_none().gap(2).items_center().on_mouse_down("left", (_e, cx) => this.detail.pressed(cx))
          .child(btn("inbox-settings", t, { ic: "settings", tooltip: "Review settings", onClick: () => openOverlay(SETTINGS_WINDOW) }))
          .when(!!this.overlay, (el) => el.child(btn("inbox-close", t, { ic: "x", tooltip: "Close (esc)", onClick: () => this.closeWindow() })))))
      .child(h_flex().h(40).px(16).pb(10).gap(8).items_center()
        .when(this.width > 0, (el) => el
          .child(div().flex_none().on_mouse_down("left", stopPress)
            .child(segmented("inbox-f", t, filters, this.filter, (f, cx) => { this.focusList(); this.setFilter(f, cx); }, { width: Math.max(300, Math.min(FILTERS_W, room)) })))
          .when(this.unshown > 0, (el) => el.child(div().flex_none().on_mouse_down("left", stopPress)
            .child(btn("inbox-new", t, { ic: "arrow-up", label: `${this.unshown} new`, tooltip: "Show what came in since (n)", onClick: (cx) => { this.focusList(); this.showNew(cx); } })
              .bg(r.surface).border_1().border_color(r.line).text_color(r.ink))))));
  }

  /** The field is live once it exists; until then a stand-in makes it on a click. @param {Theme} t @returns {Element} */
  renderSearch(t) {
    const r = roles(t);
    const s = this.search;
    return h_flex().id("inbox-search").flex_none().w(this.width >= TWO_SIDES ? 280 : Math.min(220, Math.max(120, this.width * 0.38))).h(30).px(9).gap(7).items_center()
      .rounded(RADIUS.control).border_1().border_color(this.searching ? r.lineStrong : r.line).bg(r.surface).text_size(TYPE.sm)
      .on_mouse_down("left", stopPress)
      .child(div().flex_none().text_color(r.ink3).child(icon("search", 13)))
      .when(!!s, (el) => el.child(Input.new(s).flex_1().min_w(0).h(26).text_size(TYPE.sm).text_color(r.ink)))
      .when(!s, (el) => el.cursor_text().on_click((_e, cx) => this.focusSearch(cx))
        .child(div().flex_1().min_w(0).truncate().text_color(r.ink3).child("Search title, agent or place")))
      .when(!this.searching && !this.query, (el) => el.child(kbd("/", r.ink3)))
      .when(!!this.query, (el) => el.child(pressable(h_flex().id("inbox-search-clear").flex_none().size(18).items_center().justify_center().rounded(4)
        .cursor_pointer().text_color(r.ink3).hover((h) => h.text_color(r.ink)).tooltip("Clear the search")
        .on_click((_e, cx) => { this.detail.away(); this.setQuery("", cx); })).child(icon("x", 11))));
  }

  /** The folder stopped being readable: what is listed may be out of date. @param {Theme} t @returns {Element} */
  renderStale(t) {
    const r = roles(t);
    return h_flex().id("inbox-stale").flex_none().w_full().h(36).pl(20).pr(12).gap(8).items_center().border_b_1().border_color(r.line).text_size(TYPE.sm)
      .on_mouse_down("left", stopPress)
      .child(dot(r.remove, false, 6))
      .child(div().flex_1().min_w(0).truncate().text_color(r.ink2).child(`Can't read the reviews folder, so this list may be out of date. ${this.error}`))
      .child(this.retry(t));
  }

  /** @param {Theme} t @returns {Element} */
  retry(t) { return btn("inbox-retry", t, { ic: "refresh", label: "Retry", onClick: (cx) => cx.spawn((cx) => this.load(cx)) }); }

  /** @template {Element} E @param {E} body @param {Theme} t @returns {E} */
  renderBody(body, t) {
    if (!this.loaded) return body.child(this.renderNote(t, { title: "Loading…" }));
    if (!this.items.length) return body.child(this.error
      ? this.renderNote(t, { title: "Can't read the reviews folder", text: `${spool()}: ${this.error}`, action: this.retry(t) })
      : this.renderNote(t, { ic: "check", title: "No reviews yet", text: "Plans, documents and questions from your agents show up here." }));
    if (!this.visible.length) return body.child(this.renderNote(t, { ic: "search", title: "No matches",
      text: this.query ? `Nothing here matches “${this.query.trim()}”.` : "Nothing here is of this kind.",
      action: btn("inbox-clear", t, { label: "Clear filters", variant: "tinted", onClick: (cx) => this.clearFilters(cx) }) }));
    const r = roles(t);
    const two = this.width >= TWO_SIDES && !!this.shown;
    const width = two ? Math.round(this.width * LIST_SHARE) : this.width;
    const mx = this.quiet ? Math.max(EDGE, Math.round((width - ALONE) / 2)) : EDGE;
    // The header is 97 tall and the key hints 29.
    const under = this.shown && !two ? Math.max(220, Math.round((this.height - 126) * UNDER_ROW)) : 0;
    return body
      .child(v_flex().id("inbox-left").flex_none().w(width).h_full()
        .child(div().id("inbox-list").flex_1().min_h(0).w_full().overflow_y_scrollbar().track_scroll(this.scroll).pb(12)
          .children(this.entries().map((e) => e.kind === "hero" ? this.renderHero(t)
            : e.kind === "heading" ? this.renderHeading(e, mx, t) : this.renderEntry(e, mx, under, t))))
        .child(this.renderHints(t)))
      .when(two, (el) => el.child(this.rightBox(div().id("inbox-right").flex_1().min_w(0).h_full().border_l_1().border_color(r.line).bg(r.surface))
        .child(this.detail.render(t, { narrow: false, focused: this.side === "detail" }))
        .when(this.peek && !this.appear.is("under-row", GUARD_MS), (el) => this.guard(el.relative(), this.selected))));
  }

  /** Covers the right side just after it opened under the pointer: a double-click's second click must not land in it.
   *  @template {Element} E @param {E} el @param {QueueItem} item @returns {E} */
  guard(el, item) {
    return el.child(div().id("inbox-guard").absolute().inset_0().on_mouse_down("left", stopPress)
      .on_click((ev) => { if (ev.click_count >= 2) this.openClicked(item); }));
  }

  /** The right side's box: a press in it gives it the keys. @template {Element} E @param {E} el @returns {E} */
  rightBox(el) {
    return el.on_mouse_down("left", (_e, cx) => { this.searching = false; this.goSide("detail"); this.h.focus(); cx.stop_propagation(); cx.notify(); });
  }

  /** One centred message in place of the list. @param {Theme} t
   *  @param {{ ic?: string, title: string, text?: string, action?: Element }} o @returns {Element} */
  renderNote(t, { ic, title, text, action }) {
    const r = roles(t);
    return v_flex().id("inbox-note").size_full().pb(48).px(32).gap(8).items_center().justify_center()
      .when(!!ic, (el) => el.child(div().mb(2).text_color(r.ink3).child(icon(ic, 20))))
      .child(div().text_size(TYPE.read).font_medium().text_color(r.ink2).child(title))
      .when(!!text, (el) => el.child(div().max_w(420).text_size(TYPE.sm).text_center().whitespace_normal().text_color(r.ink3).child(text)))
      .when(!!action, (el) => el.child(div().mt(6).child(action)));
  }

  /** @param {Theme} t @returns {Element} */
  renderHero(t) {
    const r = roles(t);
    return v_flex().id("inbox-hero").w_full().pt(40).pb(20).px(24).gap(6).items_center()
      .child(div().mb(4).text_color(r.ok).child(icon("check", 20)))
      .child(div().text_size(TYPE.title).font_semibold().child("Nothing waiting on you"))
      .child(div().text_size(TYPE.sm).text_center().whitespace_normal().text_color(r.ink2).child("Plans, documents and questions from your agents wait here."));
  }

  /** @param {{ label: string, n: number }} e @param {number} mx @param {Theme} t @returns {Element} */
  renderHeading({ label, n }, mx, t) {
    const r = roles(t);
    return h_flex().mx(mx).px(2).pt(16).pb(8).gap(6).items_center().text_size(TYPE.xs)
      .child(div().font_semibold().text_color(r.ink2).child(label))
      .child(div().text_color(r.ink3).child(String(n)));
  }

  /** A row, and in one column the right side under the selected one (`under` tall), as one child of the list, so that
   *  scrolling to it shows both. @param {Extract<Entry, { kind: "row" }>} e @param {number} mx @param {number} under @param {Theme} t @returns {Element} */
  renderEntry(e, mx, under, t) {
    if (!under || e.item.key !== this.sel) return this.renderRow(e, t).mx(mx);
    const r = roles(t);
    const guarded = !this.appear.is("under-row", GUARD_MS);
    return v_flex().id("inbox-open").mx(mx)
      .child(this.renderRow({ ...e, last: false }, t))
      .child(this.rightBox(div().id("inbox-under").relative().w_full().h(under).overflow_hidden().border_1().border_t_0().border_color(r.line).bg(r.surface)
        .when(e.last, (el) => el.rounded_b(RADIUS.card)))
        .child(this.detail.render(t, { narrow: true, focused: this.side === "detail" }))
        .when(guarded, (el) => this.guard(el, e.item)));
  }

  /** A double-click opens what its first click was on: selecting that may have moved the rows since.
   *  @param {QueueItem} under the row it ended on */
  openClicked(under) { this.open(this.items.find((x) => x.key === this.clicked) ?? under); }

  /** @param {Extract<Entry, { kind: "row" }>} e @param {Theme} t @returns {Element} */
  renderRow({ item, first, last }, t) {
    const r = roles(t);
    const { req } = item;
    const st = item.removed ? (this.detail.mine.get(item.id)?.removed ? DISCARDED : REMOVED) : STATE[item.state] ?? STATE.interrupted;
    const color = st.color(r);
    const sel = item.key === this.sel;
    const version = req.version > 1 ? req.version : item.versions;
    const xs = this.sz(TYPE.xs);
    // Each row fades in once (opacity only: a list is scanned, not watched). The selected one is tinted with the ink: in
    // some themes `sunken` is the surface's own colour.
    const row = motionNow().to(h_flex().id(`inbox-r-${item.id}`).relative().px(14).py(10).gap(12).items_center()
      .bg(sel ? tint(r.ink, FILL) : r.surface).border_1().when(!first, (el) => el.border_t_0()).border_color(r.line)
      .when(first, (el) => el.rounded_t(RADIUS.card)).when(last, (el) => el.rounded_b(RADIUS.card))
      .opacity(this.appear.is(`row-${item.key}`) ? 1 : 0), "opacity", SOFT);
    return row.cursor_pointer().when(!sel, (el) => el.hover((s) => s.bg(r.sunken)))
      .on_click((e, cx) => {
        if (e.click_count >= 2) { this.openClicked(item); return; }
        this.clicked = item.key;
        this.select(item.key, cx);
        this.openRight(cx);
      })
      // Which row the right side belongs to, in the accent while the list has the keys.
      .when(sel, (el) => el.child(rail(this.side === "list" ? r.primary : r.lineStrong)))
      .child(div().flex_none().text_color(item.needsYou || sel ? r.ink : r.ink2).child(icon(kindOf(item), 16)))
      .child(v_flex().flex_1().min_w(0).gap(3)
        .child(h_flex().w_full().gap(12).items_center()
          .child(h_flex().flex_1().min_w(0).gap(6).items_center()
            .child(div().min_w(0).truncate().text_size(this.sz(TYPE.md)).font_semibold().child(req.title || "Review"))
            .when(version > 1, (el) => el.child(div().flex_none().text_size(xs).text_color(r.ink3).child(`v${version}`))))
          .child(h_flex().flex_none().gap(6).items_center().text_size(xs).font_medium().text_color(st.ink?.(r) ?? color)
            .child(st.settled ? icon("check", 11) : dot(color, false, 6))
            .child(item.state === "draft" && !item.removed ? plural(item.notes, "unsent note") : st.label)))
        .child(h_flex().w_full().gap(12).items_center().text_size(xs).text_color(r.ink2)
          .child(div().flex_1().min_w(0).truncate().child([item.who, item.where].filter(Boolean).join(" · ")))
          .child(div().flex_none().text_color(r.ink3).child(ago(item.needsYou ? req.created : item.at)))));
  }

  /** @param {Theme} t @returns {Element} */
  renderHints(t) {
    const r = roles(t);
    const hints = this.side === "detail" ? ["esc back to the list"]
      : ["↑↓ select", ...(this.shown ? ["→ work on it"] : this.selected ? ["→ see it"] : []), "↵ full review", "tab filter", "/ search"];
    return h_flex().flex_none().w_full().h(29).px(16).items_center().border_t_1().border_color(r.line).text_size(TYPE.xs).text_color(r.ink3)
      .child(div().min_w(0).truncate().child(hints.join("  ·  ")));
  }
}
