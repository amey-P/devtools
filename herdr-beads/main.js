// Beads: the focused repo's beads (`bd`). With `props().sidebar` it is
// a section of the sidebar; opened with mod.open or open.js it is the board window.
// It follows the focused terminal's folder, or `props().folder` when given.
//
// This file holds the state; read.js and facts.js do the reading, actions.js the writing.
// The views (sidebar.js, board.js, detail.js) are functions that get the instance as `v`.
//
// Read these fields. Those marked * a view may also set, followed by cx.notify().
//   state      BeadsState. `snap` is there when kind is "ready" or "stale".
//   model      Model of that snapshot, null without one. Same object until the next read.
//   view       View: model through `filter`, null without a model.
//   filter     Filter. Change it with setFilter().
//   sel        Selected bead's ID or null. Always listed in `view`. Change it with select() or open().
//   parent     A parent shown in detail in place of `sel`, or null: parents have no card. Set by showParent().
//   shown      `parent` or `sel`: the bead that detail shows and that keys and controls act on.
//   spot       { column, index } of `sel` in `view`, or null.
//   reveal     * True after a move from the keyboard or a link: scroll `sel` into view, then set it to false.
//   panel      The detail panel is open. Open it with showPanel(), or its text is not read.
//   focus      * "list" or "detail": which half the keys move in.
//   typing     The search field has the keyboard, so no board key acts.
//   reasoning  The close reason field has the keyboard.
//   closing    The bead whose reason field is open, or null. See askClose().
//   jumped     The bead that a read put in place of the selected one, until a key or click said so. See introduced().
//   db         The database shown, on its machine. The same ID in another one is another bead.
//   settledGen The generation whose beads bd has confirmed: the ones shown may be written only while it is the current one.
//   prefix     * A `p` waiting for its digit, bound to its bead, or null. Read it with pending() in keys.js.
//   result     { text, bad, id } the footer's last message, or null. Set by say().
//   trouble    * What bd refused or left unanswered, for the bead it names, or null.
//   menu       * The open menu's name, or null.
//   limit      * How many closed beads are listed. Grows by itself to include `sel`.
//   detail     BeadDetail of `sel`, or null while it loads or when it failed.
//   detailError  Why it failed, or null. retryDetail() asks again.
//   git        { repo, name, on, rows, here, agents, error }. The window only fills rows and here.
//              rows: WorktreeSummary[], every worktree. here: the row of the focused one, or null.
//              agents: Map from a row's path to its PaneInfo[], live. error: a failed read (rows are then old).
//   links      CommitLinks. Window only, empty until read.
//   size       { width, height } of this copy in the px you write.
//   cards      Layout cache for card.js, emptied when the snapshot changes.
//   reading    A bd read is running.
//   handle, search, scroll   Focus handle, search InputState, one ScrollHandle per column and "stack", "detail".
import { View, div } from "gpui-kit";
import { v_flex, InputState, ScrollHandle } from "gpui-base";
import { checking, spaces, panes, focused, props, run, exec, home, readTextFile, theme, settings,
  nextCommand, layoutOptions, notify, window as hostWindow } from "herdr";
import { READ } from "./git/load.js";
import { samePath, within } from "./git/paths.js";
import { roles } from "./git/ui.js";
import { agentsByWorktree } from "./git/worktrees.js";
import { readDetail, readGit, readLinks } from "./facts.js";
import { findBd } from "./load.js";
import { view as filtered } from "./model.js";
import { forgetWrites, keepDraft, letGo } from "./actions.js";
import { createLane, createTurns } from "./lane.js";
import { followTerminal } from "./paste.js";
import { dbOf, folders } from "./place.js";
import { settleSelection, shownOf, spotOf } from "./select.js";
import { takePlace } from "./open.js";
import { board } from "./board.js";
import { boardKey } from "./keys.js";
import { unwatch } from "./watch.js";
import { forgetSeen, readBeads, recall, remembered } from "./read.js";
import { stillAsked } from "./sizes.js";
import { sidebar } from "./sidebar.js";

/** @import { BeadDetail, BeadsState, Column, CommitLinks, Exec, Filter, Model, RunIn, View as Listed } from "./types" */
/** @import { ExecResult, Page, Repo, Scan, WorktreeSummary } from "./git/types" */
/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { Props } from "gpui-shell" */
/** @import { PaneInfo } from "herdr" */
/** @import { Folders, Place } from "./place.js" */
/** @typedef {{ repo: Repo | null, name: string, on: string | null, rows: WorktreeSummary[], here: WorktreeSummary | null, agents: Map<string, PaneInfo[]>, error: string | null }} GitFacts */

const BEADS_POLL = 30000, GIT_POLL = 10000, BD_TIMEOUT = 20000;
/** Closed beads listed at first, and how many each step adds. */
export const CLOSED = { first: 4, step: 30 };
// Herdr runs this module once for all its copies, so these are shared.
/** The bd to run, by machine. @type {Map<string | null, string>} */
const bds = new Map();
const newTurns = () => createTurns(BD_TIMEOUT + 5000);
let turns = newTurns();
/** For tests. */
export const forget = () => { forgetSeen(); bds.clear(); turns = newTurns(); forgetWrites(); };

/** This copy is the sidebar section. @returns {boolean} */
export const inSidebar = () => Boolean(props()?.sidebar);

export default class Beads extends View {
  /** @param {Props | undefined} _props @param {AsyncContext} cx */
  init(_props, cx) {
    this.handle = cx.focus_handle();
    /** The first layout has reported a size; until then `size` is a guess. */
    this.measured = false;
    this.size = inSidebar() ? { width: 248, height: 320 } : { width: 1400, height: 900 };
    /** @type {Record<Column | "stack" | "detail", ScrollHandle>} */
    this.scroll = { run: ScrollHandle.new(), ready: ScrollHandle.new(), blocked: ScrollHandle.new(), closed: ScrollHandle.new(),
      stack: ScrollHandle.new(), detail: ScrollHandle.new() };
    this.typing = false;
    this.search = InputState.new({ placeholder: "Search" });
    // Also fires for a text set by us, which is no new search.
    this.search.on("change", (_e, cx) => { if (this.search.value() !== this.filter.query) this.setFilter({ query: this.search.value() }, cx); });
    this.search.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.search.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.reasoning = false;
    this.reason = InputState.new({ placeholder: "What was done" });
    this.reason.on("change", (_e, cx) => { keepDraft(this, this.reason.value()); cx.notify(); });
    this.reason.on("focus", (_e, cx) => { this.reasoning = true; cx.notify(); });
    this.reason.on("blur", (_e, cx) => { this.reasoning = false; cx.notify(); });
    /** Where a paste goes: the last terminal that had the keyboard, and its tab. @type {string | null} */
    this.terminal = null;
    /** @type {string | null | undefined} */
    this.terminalTab = undefined;
    this.pasting = false;
    /** What to do once the write that is going on has ended well. @type {(() => void) | null} */
    this.leaving = null;
    /** Blocked is folded in the sidebar; remembered per copy. */
    this.folded = false;
    try { this.folded = localStorage.getItem("folded") === "1"; } catch { /* storage unavailable */ }

    const overlay = props()?.overlay;
    /** Where to open, once there are beads. @type {import("./open.js").Where | null} */
    this.asked = inSidebar() || checking() ? null : { ...(overlay ? takePlace(overlay) : null), ...props() };
    /** A folder to stay at, whatever has the keyboard. @type {{ folder: string, on: string | null } | null} */
    this.pin = this.asked?.pinned ?? null;
    this.generation = 0;
    this.settledGen = -1;
    this.watchGen = 0;
    this.pending = false;
    /** The size last asked for with layout.resize. */
    this.asksize = "";
    /** @type {string} */
    this.context = "";
    /** Where the last look was. @type {Folders | null} */
    this.at = null;
    /** The next read has to look for the folder's beads again. */
    this.relocate = false;
    /** The next read has to read the beads, not only where they are. @type {boolean} */
    this.stale = true;
    /** Something changed while this copy was out of sight. */
    this.missed = false;
    /** @type {string | null} */
    this.watched = null;
    /** @type {import("herdr").FolderWatch | null} */
    this.watcher = null;
    this.reset();

    this.beadsLane = createLane((cx) => readBeads(this, cx));
    this.gitLane = createLane((cx) => readGit(this, cx));
    this.linksLane = createLane((cx) => readLinks(this, cx));
    this.detailLane = createLane((cx) => readDetail(this, cx));
    if (checking()) return;
    // First: what has the keyboard now says where to look.
    this.moved(cx);
    if (!inSidebar()) this.handle.focus();

    cx.timer.every(2000, (cx) => {
      if (this.away()) this.missed = true;
      else if (this.missed) this.refresh(cx);
    });
    cx.timer.every(BEADS_POLL, (cx) => { if (!this.away() && !this.beadsLane.busy) this.reread(cx); });
    if (!inSidebar()) cx.timer.every(GIT_POLL, (cx) => { if (!this.away() && !this.gitLane.busy) this.gitLane.ask(cx); });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.handle.focus();
        else if (c === "refresh") this.refresh(cx);
        cx.notify();
      }
    });
  }

  /** This copy goes away, and its tasks with it. A write it leaves behind is told, since nobody waits for the answer. */
  close() {
    turns.leave(this);
    const left = letGo(this);
    if (left) {
      notify({ title: `The ${left.verb} of ${left.id} was not confirmed`, level: "warning",
        body: left.sent ? "The board closed before bd's answer was seen. Look at the bead again." : "The board closed first, so nothing was written." });
    }
  }

  /** Nobody can see this copy: the window is hidden, or the layout's switch for the section is off. */
  away() { return !(hostWindow()?.visible ?? false) || (inSidebar() && layoutOptions()?.show_board === false); }

  /** Forgets everything about the folder shown. */
  reset() {
    /** @type {Place | null} */
    this.place = null;
    /** @type {BeadsState} */
    this.state = { kind: "loading" };
    /** @type {Filter} */
    this.filter = { epic: null, readyOnly: false, query: "" };
    /** @type {{ text: string, bad: boolean, id: string | null } | null} */
    this.result = null;
    this.reveal = false;
    this.panel = true;
    /** @type {"list" | "detail"} */
    this.focus = "list";
    /** @type {string | null} */
    this.menu = null;
    this.limit = CLOSED.first;
    /** @type {Scan<Page> | null} */
    this.scanned = null;
    /** @type {GitFacts} */
    this.git = { repo: null, name: "", on: null, rows: [], here: null, agents: new Map(), error: null };
    /** What list.js last drew, by list. @type {Map<string, import("./list.js").Drawn>} */
    this.lists = new Map();
    this.forgetBeads();
    unwatch(this);
  }

  /** Forgets everything that is about beads of one database: the same ID in another one is another bead. */
  forgetBeads() {
    /** @type {Model | null} */
    this.model = null;
    /** @type {Listed | null} */
    this.view = null;
    /** @type {string | null} */
    this.sel = null;
    /** @type {string | null} */
    this.parent = null;
    /** @type {string | null} */
    this.jumped = null;
    /** Nothing is selected until the person picks a bead. */
    this.unpicked = false;
    /** @type {import("./select.js").Spot | null} */
    this.spot = null;
    /** @type {string | null} */
    this.closing = null;
    // The keyboard goes nowhere: on the board, the rest of the sentence would be keys.
    if (this.reasoning) this.reason.blur();
    this.reasoning = false;
    /** @type {{ id: string, at: string, filter: Filter } | null} */
    this.prefix = null;
    /** @type {import("./actions.js").Trouble | null} */
    this.trouble = null;
    /** @type {BeadDetail | null} */
    this.detail = null;
    /** @type {string | null} */
    this.detailError = null;
    /** The bead and version `detail` was read for. @type {string} */
    this.detailKey = "";
    /** @type {CommitLinks} */
    this.links = new Map();
    /** @type {string} */
    this.linksKey = "";
    /** @type {Map<string, any>} */
    this.cards = new Map();
  }

  get db() { return dbOf(this.place); }
  get reading() { return this.beadsLane.busy; }
  get shown() { return shownOf(this); }

  // ── Where to look ─────────────────────────────────────────────────────

  /** The folder to show may have changed. @param {Context | AsyncContext} cx */
  moved(cx) {
    const now = focused();
    if (!inSidebar()) followTerminal(this, now);
    this.at = folders({ props: this.pin ?? props(), panes: panes(), focused: now, spaces: spaces() }, this.at);
    const { candidates: [first] } = this.at, context = JSON.stringify(this.at.candidates);
    if (context === this.context) return;
    this.context = context;
    // The folder shown is still the first: a `cd` in a terminal beside it changes nothing.
    if (first && this.place && this.settledGen === this.generation && first.cwd === this.place.cwd && first.on === this.place.on && first.sure === this.place.sure) return;
    // From here on the beads shown are read-only, until bd has said that they are this folder's.
    this.generation++;
    this.relocate = true;
    // Inside the repo shown it nearly always ends at the same beads: they stay on screen meanwhile.
    const root = first && this.place && first.on === this.place.on && this.place.repo?.root;
    if (root && (samePath(first.cwd, root) || within(first.cwd, root))) { this.beadsLane.ask(cx); return; }
    // Not now: this may be called from render.
    if (this.filter.query) cx.spawn(async () => this.search.set_value(""));
    if (this.reasoning) { this.reasoning = false; cx.spawn(async () => this.reason.blur()); }
    this.reset();
    this.stale = true;
    recall(this, remembered(context), cx);
    this.beadsLane.ask(cx);
  }

  /** Reads everything again, and looks for it again. @param {Context | AsyncContext} cx */
  refresh(cx) {
    this.missed = false;
    this.relocate = true;
    this.detailKey = "";
    this.gitLane.ask(cx);
    this.reread(cx);
    cx.notify();
  }

  /** Reads the beads again. @param {Context | AsyncContext} cx @returns {Promise<void>} when a read that started after this has ended */
  reread(cx) {
    this.stale = true;
    return this.beadsLane.ask(cx);
  }

  /** True until the folder to show changes. @returns {() => boolean} */
  guard() {
    const generation = this.generation;
    return () => this.generation === generation;
  }

  /** @param {string | null} on @returns {Exec} */
  runner(on) {
    return ([cmd, ...args], cwd) => exec(cmd, args, { cwd, on, timeout: BD_TIMEOUT });
  }

  /** Runs `work` with bd's database on a machine to itself. Its commands go through the `exec` it gets.
   * @template T @param {string | null} on @param {AsyncContext} cx @param {(exec: import("./lane.js").TurnExec, bd: string | null) => Promise<T>} work */
  async inTurn(on, cx, work) {
    const bd = await this.io(on, cx).bd();
    return turns.take(on, this, cx, this.runner(on), (exec) => work(exec, bd));
  }

  /** bd may have moved since it was found. @param {string | null} on */
  forgetBd(on) { bds.delete(on); }

  /** What locate() needs on a machine. @param {string | null} on @param {AsyncContext} cx @returns {import("./place.js").Io} */
  io(on, cx) {
    /** @type {Exec} */
    const one = (argv, cwd) => turns.take(on, this, cx, this.runner(on), (exec) => exec(argv, cwd));
    return {
      exec: one,
      bd: async () => {
        const bd = bds.get(on) ?? await findBd(one, { home: on ? undefined : home() });
        if (bd) bds.set(on, bd);
        return bd;
      },
      git: (args, cwd) => exec("git", args, { cwd, on }),
      read: (path) => readTextFile(path, { on }),
    };
  }

  /** Git for the repo shown, on its machine. */
  runners() {
    const { repo, on } = this.git, cwd = repo.root ?? repo.gitDir;
    /** @param {string} path @param {string[]} args @returns {Promise<ExecResult>} */
    const gitAt = (path, args) => exec("git", [...READ, ...args], { cwd: path, on });
    /** @type {RunIn} */
    const git = (args) => gitAt(cwd, args);
    return { git, gitAt, read: (/** @type {string} */ path) => readTextFile(path, { on }) };
  }

  /** @param {Context} cx */
  retryDetail(cx) {
    this.detailError = null;
    this.detailKey = "";
    this.detailLane.ask(cx);
    cx.notify();
  }

  // ── Changing what is shown ────────────────────────────────────────────

  /** Applies the filter and keeps the selection on a listed bead. @param {string | null} [parent] shown in detail */
  relist(parent = null) {
    this.view = this.model && filtered(this.model, this.filter);
    const none = !this.view || inSidebar() || this.unpicked || this.asked?.sel;
    this.setSel(none ? null : settleSelection(this.view, this.sel, this.spot), parent);
  }

  /** Back to a listed bead, after the reason field kept one that no longer is. */
  settleSel() {
    if (this.parent || !this.view || spotOf(this.view, this.sel)) return;
    this.relist();
    this.jumped = this.shown;
  }

  /** @param {string | null} id @param {string | null} [parent] */
  setSel(id, parent = null) {
    const before = this.shown;
    this.sel = id;
    this.parent = parent;
    if (this.shown !== before) {
      this.detail = null;
      this.detailError = null;
      this.detailKey = "";
      // The first bead after a read of another folder replaces none: what was said stays.
      if (before) this.result = null;
      this.jumped = null;
      if (this.closing !== this.shown) this.endClose();
    }
    this.spot = spotOf(this.view, id);
    if (this.spot?.column === "closed" && this.spot.index >= this.limit) {
      this.limit = Math.ceil((this.spot.index + 1) / CLOSED.step) * CLOSED.step;
    }
  }

  /** @param {Partial<Filter>} change @param {Context} cx */
  setFilter(change, cx) {
    this.filter = { ...this.filter, ...change };
    if (change.query === "" && this.search.value()) this.search.set_value("");
    this.relist();
    this.detailLane.ask(cx);
    cx.notify();
  }

  /** Selects a listed bead. @param {string} id @param {Context | AsyncContext} cx @param {{ reveal?: boolean }} [opts] */
  select(id, cx, { reveal = false } = {}) {
    if (!spotOf(this.view, id)) return;
    this.unpicked = false;
    if (id !== this.sel) this.result = null;
    this.setSel(id);
    this.jumped = null;
    this.reveal = reveal;
    this.detailLane.ask(cx);
    cx.notify();
  }

  /** Goes to any bead: a parent becomes the filter, and a filter that hides the bead is cleared.
   * @param {string} id @param {Context | AsyncContext} cx */
  open(id, cx) {
    if (!this.model?.byId.has(id)) return;
    const parent = this.model.isParent(id);
    if (parent || !spotOf(this.view, id)) {
      this.filter = { epic: parent ? id : null, readyOnly: false, query: "" };
      if (this.search.value()) this.search.set_value("");
      this.relist();
    }
    if (!parent) { this.panel = true; this.select(id, cx, { reveal: true }); }
    else { this.reveal = true; this.detailLane.ask(cx); cx.notify(); }
  }

  /** Shows a parent in detail, with its beads in the lists. @param {string} id @param {Context} cx */
  showParent(id, cx) {
    this.menu = null;
    this.setFilter({ epic: id, readyOnly: false, query: "" }, cx);
    this.setSel(this.sel, id);
    this.jumped = null;
    this.showPanel(cx);
  }

  /** @param {Context} cx */
  showPanel(cx) {
    this.panel = true;
    this.detailLane.ask(cx);
  }

  /** Puts the panel away, and with it what only the panel shows. @param {Context} cx */
  hidePanel(cx) {
    this.panel = false;
    this.focus = "list";
    this.setSel(this.sel);
    this.endClose();
    this.settleSel();
    cx.notify();
  }

  /** The footer's message. @param {string} text @param {{ bad?: boolean, id?: string | null }} [about] */
  say(text, { bad = false, id = null } = {}) { this.result = { text, bad, id }; }

  /** Puts the reason field away. What was typed is kept in actions.js. */
  endClose() {
    this.closing = null;
    this.leaveReason();
  }

  /** The keyboard goes from the reason field back to the board. */
  leaveReason() {
    if (!this.reasoning) return;
    this.reasoning = false;
    this.reason.blur();
    this.handle.focus();
  }

  /** Selects the first bead of a column. @param {Column} column @param {Context | AsyncContext} cx */
  jump(column, cx) {
    const first = this.view?.columns[column][0];
    if (first) this.select(first.id, cx, { reveal: true });
  }

  /** Folds Blocked in the sidebar. @param {Context} cx */
  fold(cx) {
    this.folded = !this.folded;
    try { localStorage.setItem("folded", this.folded ? "1" : "0"); } catch { /* storage unavailable */ }
    cx.notify();
  }

  /** Shares the sidebar with git, or gives the room back when there is nothing to list. */
  fit() {
    const id = props()?.block, { state } = this;
    if (!inSidebar() || !id || checking() || state.kind === "loading") return;
    const size = this.model?.snap.beads.length ? { weight: 1 } : { px: state.kind === "error" && state.why === "failed" ? 84 : 28 };
    if (JSON.stringify(size) === this.asksize) return;
    this.asksize = JSON.stringify(size);
    run("layout.resize", { id, ...size });
  }

  /** @param {Context} cx */
  render(cx) {
    if (!checking()) this.moved(cx);
    const t = roles(theme()), side = inSidebar();
    if (!side) this.git.agents = agentsByWorktree(this.git.rows.map((w) => w.path), panes(), spaces(), this.git.on);
    const root = v_flex().id("beads").size_full().min_h(0).font_family("Geist").text_size(13).text_color(t.foreground)
      .bg(side ? t.chrome : t.background)
      .on_size_change((size, cx) => {
        const zoom = Number(settings().zoom) || 1;
        this.size = { width: size.width / zoom, height: size.height / zoom };
        this.measured = true;
        this.asksize = stillAsked(this.asksize, this.size.height);
        this.fit();
        cx.notify();
      });
    if (side) return root.child(sidebar(this, cx, t));
    return root.track_focus(this.handle).on_key_down((e, cx) => boardKey(this, e, cx)).child(board(this, cx, t));
  }
}
