// Beads: the focused repo's beads (`bd`). With `props().sidebar` it is
// a section of the sidebar; opened with mod.open or open.js it is the board window.
// It follows the focused terminal's folder, or `props().folder` when given.
//
// This file holds the state and does the reading; actions.js does the writing.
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
//   panel      * The detail panel is open.
//   focus      * "list" or "detail": which half the keys move in.
//   typing     The search field has the keyboard, so no board key acts.
//   reasoning  The close reason field has the keyboard.
//   closing    The bead whose reason field is open, or null. See askClose().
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
  nextCommand, window as hostWindow } from "herdr";
import { createGate } from "./git/visible.js";
import { READ } from "./git/load.js";
import { repoName, samePath, within } from "./git/paths.js";
import { roles } from "./git/ui.js";
import { agentsByWorktree } from "./git/worktrees.js";
import { readDetail, readGit, readLinks } from "./facts.js";
import { findBd, loadSnapshot, settle } from "./load.js";
import { buildModel, view as filtered } from "./model.js";
import { forgetWrites, keepDraft, letGo } from "./actions.js";
import { createLane, createTurns } from "./lane.js";
import { terminalInUse } from "./paste.js";
import { folders, locate, message } from "./place.js";
import { settleSelection, shownOf, spotOf } from "./select.js";
import { takePlace } from "./open.js";
import { board } from "./board.js";
import { boardKey } from "./keys.js";
import { unwatch, watch } from "./watch.js";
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
const REMEMBER = 8;
// Herdr runs this module once for all its copies, so these are shared: the board
// opens with what the sidebar last read, and reads again behind it.
/** What each folder last showed. @type {Map<string, { place: Place, state: BeadsState }>} */
const seen = new Map();
/** The bd to run, by machine. @type {Map<string | null, string>} */
const bds = new Map();
/** A read is two commands. */
const newTurns = () => createTurns(2 * BD_TIMEOUT + 5000);
let turns = newTurns();
/** For tests. */
export const forget = () => { seen.clear(); bds.clear(); turns = newTurns(); forgetWrites(); };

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
    this.search.on("change", (_e, cx) => this.setFilter({ query: this.search.value() }, cx));
    this.search.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.search.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.reasoning = false;
    this.reason = InputState.new({ placeholder: "What was done" });
    this.reason.on("change", (_e, cx) => { keepDraft(this, this.reason.value()); cx.notify(); });
    this.reason.on("focus", (_e, cx) => { this.reasoning = true; cx.notify(); });
    this.reason.on("blur", (_e, cx) => { this.reasoning = false; cx.notify(); });
    /** Where a paste goes. @type {string | null} */
    this.terminal = inSidebar() || checking() ? null : terminalInUse();
    this.pasting = false;
    /** Blocked is folded in the sidebar; remembered per copy. */
    this.folded = false;
    try { this.folded = localStorage.getItem("folded") === "1"; } catch { /* storage unavailable */ }

    /** Bead, column or epic to open at, once there are beads. @type {{ sel?: string, column?: Column, epic?: string } | null} */
    this.asked = inSidebar() || checking() ? null : { ...takePlace(props()?.overlay ?? null), ...props() };
    this.generation = 0;
    this.watchGen = 0;
    this.pending = false;
    /** The size last asked for with layout.resize. */
    this.asksize = "";
    /** @type {string} */
    this.context = "";
    /** Where the last look was. @type {Folders | null} */
    this.at = null;
    /** The next read has to find the folder's beads again. */
    this.relocate = false;
    /** @type {string | null} */
    this.watched = null;
    /** @type {import("herdr").FolderWatch | null} */
    this.watcher = null;
    this.reset();

    this.beadsLane = createLane((cx) => this.readBeads(cx));
    this.gitLane = createLane((cx) => readGit(this, cx));
    this.linksLane = createLane((cx) => readLinks(this, cx));
    this.detailLane = createLane((cx) => readDetail(this, cx));
    if (checking()) return;
    if (!inSidebar()) this.handle.focus();
    this.moved(cx);

    this.gate = createGate();
    cx.timer.every(2000, (cx) => { if (this.gate.step(hostWindow()?.visible ?? false) === "resume") this.refresh(cx); });
    cx.timer.every(BEADS_POLL, (cx) => { if (!this.gate.paused) this.beadsLane.ask(cx); });
    if (!inSidebar()) cx.timer.every(GIT_POLL, (cx) => { if (!this.gate.paused) this.gitLane.ask(cx); });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.handle.focus();
        else if (c === "refresh") this.refresh(cx);
        cx.notify();
      }
    });
  }

  /** This copy goes away, and its tasks with it. */
  close() {
    turns.leave(this);
    letGo(this);
  }

  /** Forgets everything about the folder shown. */
  reset() {
    /** @type {Place | null} */
    this.place = null;
    /** @type {BeadsState} */
    this.state = { kind: "loading" };
    /** @type {Model | null} */
    this.model = null;
    /** @type {Listed | null} */
    this.view = null;
    /** @type {Filter} */
    this.filter = { epic: null, readyOnly: false, query: "" };
    /** @type {string | null} */
    this.sel = null;
    /** @type {string | null} */
    this.parent = null;
    /** @type {string | null} */
    this.closing = null;
    /** @type {{ id: string, at: string, filter: Filter } | null} */
    this.prefix = null;
    /** @type {{ text: string, bad: boolean, id: string | null } | null} */
    this.result = null;
    /** @type {import("./actions.js").Trouble | null} */
    this.trouble = null;
    /** @type {import("./select.js").Spot | null} */
    this.spot = null;
    this.reveal = false;
    this.panel = true;
    /** @type {"list" | "detail"} */
    this.focus = "list";
    /** @type {string | null} */
    this.menu = null;
    this.limit = CLOSED.first;
    /** @type {BeadDetail | null} */
    this.detail = null;
    /** @type {string | null} */
    this.detailError = null;
    /** The bead and version `detail` was read for. @type {string} */
    this.detailKey = "";
    /** @type {Scan<Page> | null} */
    this.scanned = null;
    /** @type {GitFacts} */
    this.git = { repo: null, name: "", on: null, rows: [], here: null, agents: new Map(), error: null };
    /** @type {CommitLinks} */
    this.links = new Map();
    /** @type {string} */
    this.linksKey = "";
    /** @type {Map<string, any>} */
    this.cards = new Map();
    /** What list.js last drew, by list. @type {Map<string, import("./list.js").Drawn>} */
    this.lists = new Map();
    unwatch(this);
  }

  get reading() { return this.beadsLane.busy; }
  get shown() { return shownOf(this); }

  // ── Where to look ─────────────────────────────────────────────────────

  /** The folder to show may have changed. @param {Context | AsyncContext} cx */
  moved(cx) {
    this.at = folders({ props: props(), panes: panes(), focused: focused(), spaces: spaces() }, this.at);
    const { candidates, on } = this.at, context = JSON.stringify([candidates, on]);
    if (context === this.context) return;
    this.context = context;
    this.generation++;
    this.relocate = true;
    // A cd inside the repo shown nearly always ends at the same beads: keep them on screen meanwhile.
    const root = on === this.git.on && this.place?.repo?.root;
    if (root && candidates[0] && (samePath(candidates[0], root) || within(candidates[0], root))) { this.refresh(cx); return; }
    // Not now: this may be called from render.
    if (this.filter.query) cx.spawn(async () => this.search.set_value(""));
    if (this.reasoning) { this.reasoning = false; cx.spawn(async () => this.reason.blur()); }
    this.reset();
    this.git.on = on;
    const last = seen.get(context);
    if (last) this.settled(last.place, last.state, cx);
    this.beadsLane.ask(cx);
  }

  /** Reads everything again. @param {Context | AsyncContext} cx */
  refresh(cx) {
    this.beadsLane.ask(cx);
    this.gitLane.ask(cx);
    cx.notify();
  }

  /** True until the folder to show changes. @returns {() => boolean} */
  guard() {
    const generation = this.generation;
    return () => this.generation === generation;
  }

  /** The bd found on a machine. @param {string | null} on */
  bdOn(on) { return bds.get(on); }

  /** @param {string | null} on @returns {Exec} */
  runner(on) {
    return ([cmd, ...args], cwd) => exec(cmd, args, { cwd, on, timeout: BD_TIMEOUT });
  }

  /** The same, each command waiting for its turn at the database. @param {string | null} on @param {AsyncContext} cx @returns {Exec} */
  turned(on, cx) {
    const run = this.runner(on);
    return (argv, cwd) => turns.take(on, this, cx, () => run(argv, cwd));
  }

  /** Runs `work` with the database to itself, for a write. `bd` and `cwd` are of the folder shown when the turn came.
   * @template T @param {AsyncContext} cx @param {(exec: Exec, bd: string | undefined, cwd: string | undefined) => Promise<T>} work */
  bdTurn(cx, work) {
    const { on } = this.at;
    return turns.take(on, this, cx, () => work(this.runner(on), bds.get(on), this.place?.cwd));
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

  // ── Reading ───────────────────────────────────────────────────────────

  /** @param {AsyncContext} cx */
  async readBeads(cx) {
    const current = this.guard(), { candidates, on } = this.at;
    cx.notify();
    try {
      const run = this.turned(on, cx);
      const bd = bds.get(on) ?? await findBd(run, { home: on ? undefined : home(), cwd: candidates[0] });
      if (bd) bds.set(on, bd);
      if (!current()) return;
      let place = this.place;
      // Looked up again after a failure, and while there is nothing: `bd init` may have run.
      if (!place?.where || this.relocate || this.state.kind !== "ready") {
        place = await locate(candidates, { exec: run, bd, git: (args, cwd) => exec("git", args, { cwd, on }), read: (p) => readTextFile(p, { on }) });
        if (!current()) return;
        this.relocate = false;
        // Another project's beads must not stay on screen as stale.
        if (!place?.error && place?.where?.path !== this.place?.where?.path) this.state = { kind: "loading" };
      }
      if (!place) { this.settled(null, { kind: "no-repo" }, cx); return; }
      // An unreachable machine fails both; its own error says more than "no bd".
      if (!bd) this.failed(place, on && place.gitError ? "failed" : "no-bd", place.gitError ?? "bd not found", cx);
      else if (place.error) this.failed(place, "failed", place.error, cx);
      else if (!place.where) this.settled(place, place.repo ? { kind: "no-beads" } : { kind: "no-repo" }, cx);
      else {
        // Shown first, so that git can start beside bd.
        if (this.place !== place) this.setPlace(place, cx);
        const { cwd, where } = place;
        // Both commands in one turn: a write between them would give a list and a ready set that disagree.
        const snap = await turns.take(on, this, cx, () => loadSnapshot(this.runner(on), bd, cwd, where));
        if (current()) this.settled(place, { kind: "ready", snap }, cx);
      }
    } catch (e) {
      // It may have moved since it was found.
      bds.delete(on);
      if (current()) this.failed(this.place, "failed", message(e), cx);
    } finally {
      cx.notify();
    }
  }

  /** @param {Place | null} place @param {import("./types").Failure} why @param {string} error @param {AsyncContext} cx */
  failed(place, why, error, cx) {
    this.settled(place, settle(this.state, { kind: "error", why, error }), cx);
  }

  /** @param {Place} place @param {Context | AsyncContext} cx */
  setPlace(place, cx) {
    // A failed lookup knows less than the last good one.
    if (place.where || !this.place?.where) this.place = place;
    const { repo, gitError } = place;
    if (repo && !samePath(repo.gitDir, this.git.repo?.gitDir)) {
      this.scanned = null;
      this.git = { ...this.git, repo, name: repoName(repo.commonDir), rows: [], here: null, error: null };
      this.gitLane.ask(cx);
    } else if (!this.git.repo) this.git.error = gitError;
    watch(this, cx);
  }

  /** Everything that follows from a new state. @param {Place | null} place @param {BeadsState} state @param {Context | AsyncContext} cx */
  settled(place, state, cx) {
    if (place) this.setPlace(place, cx);
    else this.place = null;
    this.state = state;
    const snap = state.kind === "ready" || state.kind === "stale" ? state.snap : null;
    if (snap !== (this.model?.snap ?? null)) {
      this.model = snap && buildModel(snap);
      this.cards.clear();
      if (this.filter.epic && !this.model?.isParent(this.filter.epic)) this.filter = { ...this.filter, epic: null };
      this.relist(this.parent && this.model?.isParent(this.parent) ? this.parent : null);
      this.arrive(cx);
      this.linksLane.ask(cx);
      if (this.shown) this.detailLane.ask(cx);
    }
    if (this.place && state.kind !== "loading") {
      seen.delete(this.context);
      seen.set(this.context, { place: this.place, state });
      if (seen.size > REMEMBER) seen.delete(seen.keys().next().value);
    }
    this.fit();
    cx.notify();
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
    const sel = this.view && !inSidebar() ? settleSelection(this.view, this.sel, this.spot) : null;
    this.setSel(sel, parent);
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
      this.result = null;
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
    this.setSel(id);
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
    this.panel = true;
    this.detailLane.ask(cx);
  }

  /** Puts the panel away, and with it what only the panel shows. @param {Context} cx */
  hidePanel(cx) {
    this.panel = false;
    this.focus = "list";
    this.setSel(this.sel);
    this.endClose();
    this.detailLane.ask(cx);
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

  /** Goes where the sidebar asked, once. @param {Context | AsyncContext} cx */
  arrive(cx) {
    const at = this.asked;
    if (!at || !this.model || inSidebar()) return;
    this.asked = null;
    if (at.epic) this.open(at.epic, cx);
    if (at.sel) this.open(at.sel, cx);
    else if (at.column) this.jump(at.column, cx);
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
