// Git: the repo's commit graph, working-tree status, branches and worktrees, read-only.
// With `props().sidebar` it is a section of the sidebar (sidebar.js); opened with mod.open it is a window.
// It follows the focused terminal's folder (falling back to the space's), or
// `props().folder` when given: the window then opens that worktree in full, at `props().commit`
// if there is one. Works in ordinary checkouts, linked worktrees,
// submodules and bare repos, locally or on a space's machine.
import { View, div, svg, PathBuilder } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, ScrollHandle, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { checking, spaces, panes, focused, props, run, exec, readTextFile, watchFolder, theme, settings, nextCommand, window as hostWindow } from "herdr";
import { createGate } from "./visible.js";
import { layout, rowPaths, ROW, MID } from "./graph.js";
import { discoverFirst } from "./discover.js";
import { READ, LIMIT, parseLog, parseNumstat, output, baseLabel, changeTotals, loadStatus, classifyChange } from "./load.js";
import { createPreviews, previewKey } from "./previews.js";
import { scan, settle } from "./scan.js";
import { norm, repoName, samePath, dragPath } from "./paths.js";
import { ICON, roles, ago, plural } from "./ui.js";
import { sidebar } from "./sidebar.js";
import { action, overview, openWorktree } from "./overview.js";
import { blockSize, canRetry, RETRY, stillAsked } from "./block.js";
import { moveReview, newReview, operationLabel } from "./worktrees.js";
import { createNav } from "./nav.js";

/** @import { Commit, Detail, NumStat, Theme, Repo, ExecResult, WorktreeSummary, Scan, Page, Mode, Range, Oid } from "./types" */
/** @import { AsyncContext, Context, Element } from "gpui-kit" */
/** @import { Props } from "gpui-shell" */

const US = "\x1f";
/**
 * Folders to look for a repo in, best first, and the machine to run git on.
 * A worktree drilled into from the overview wins; then the focused terminal;
 * a terminal cd'd out of any repo falls back to the tab's other terminals,
 * then the space's folder.
 * @param {{ path: string, on: string | null } | null} [target]
 * @returns {{ candidates: string[], on: string | null }}
 */
function location(target = null) {
  const p = props() ?? {};
  if (target) return { candidates: [target.path], on: target.on };
  if (p.folder) return { candidates: [p.folder], on: p.on ?? null };
  const all = panes(), f = focused(), tab = f?.tab;
  const space = spaces().find((s) => s.tabs.some((t) => t.id === tab)) ?? spaces().find((s) => s.active);
  /** @type {string[]} */
  const list = [];
  if (f?.cwd && f.tab === tab) list.push(f.cwd);
  const fp = f?.pane ? all.find((x) => x.pane === f.pane) : null;
  if (fp?.cwd && fp.tab === tab) list.push(fp.cwd);
  for (const x of all) if (x.tab === tab && x.terminal && x.cwd) list.push(x.cwd);
  if (space?.folder) list.push(space.folder);
  return { candidates: list.filter((c, i) => list.findIndex((d) => samePath(c, d)) === i), on: space?.machine ?? null };
}
/** This copy is the sidebar section. @returns {boolean} */
const inSidebar = () => Boolean(props()?.sidebar);

/** @typedef {{ view: "overview" | "detail", target: { path: string, on: string | null } | null, sel: string | null, mode: Mode | "auto", choice: string | null, review: import("./worktrees.js").Review, outside: Commit | null }} NavEntry */

export default class Git extends View {
  /**
   * @param {Props | undefined} _props
   * @param {AsyncContext} cx
   */
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.overviewScroll = ScrollHandle.new();
    this.statusScroll = ScrollHandle.new();
    this.scroll = VirtualListScrollHandle.new();
    this.size = inSidebar() ? { width: 248, height: 320 } : { width: 600, height: 800 };
    /** @type {Mode | "auto"} */
    this.mode = "auto";
    /** @type {string | null} */
    this.choice = null;
    this.picking = false;
    /** @type {string} */
    this.repoKey = "";
    /** @type {Record<string, boolean>} */
    this.folded = {};
    try { this.folded = JSON.parse(localStorage.getItem("folded") ?? "{}") ?? {}; } catch { /* storage unavailable */ }
    this.railFocus = cx.focus_handle();
    /** The sidebar body is open; remembered per copy. */
    this.open = false;
    try { this.open = localStorage.getItem("open") === "1"; } catch { /* storage unavailable */ }
    /** The first layout has reported a size; until then `size` is a guess. */
    this.measured = false;
    /** The block size last asked for. */
    this.asked = "";
    /** @type {"status" | "all" | null} */
    this.pending = null;
    /** The window's page: every worktree, or one in full. Decided on the first load. @type {"overview" | "detail"} */
    this.view = "detail";
    this.generation = 0;
    /** The worktree drilled into from the overview (else the focused terminal's is shown). @type {{ path: string, on: string | null } | null} */
    this.target = null;
    /** Back/forward history, seeded once the first load has chosen the view (window only). @type {ReturnType<typeof createNav<NavEntry>> | null} */
    this.nav = null;
    /** Above zero while an entry is restored: nothing is recorded. */
    this.quiet = 0;
    /** A restored selection waiting for its commits: undefined = none, null = nothing selected. @type {string | null | undefined} */
    this.pendingSel = undefined;
    /** The restored selection's commit, when it was outside the loaded history. @type {Commit | null} */
    this.pendingOutside = null;
    /** A commit asked for by `props().commit`, until a load has found it. @type {string | null} */
    this.wanted = null;
    const p = props() ?? {};
    if (p.folder && !inSidebar()) {
      this.target = { path: p.folder, on: p.on ?? null };
      if (p.commit) this.wanted = String(p.commit);
    }
    this.previews = createPreviews();
    /** @type {Range | null} */
    this.expectedRange = null;
    this.rangeChanged = false;
    this.review = newReview();
    this.revealSelection = false;
    /** @type {import("./worktrees.js").DisplayRow[]} */
    this.displayed = [];
    this.reset();
    if (checking()) return;
    this.refresh(cx);
    // The watch covers local repos; this timer covers remote ones and anything it missed.
    // These three poll only while the window is visible; the gate timer does one full refresh on return.
    this.gate = createGate();
    cx.timer.every(2000, (cx) => { if (this.gate.step(hostWindow()?.visible ?? false) === "resume") this.refresh(cx); });
    cx.timer.every(10000, (cx) => {
      if (!this.gate.paused) this.refresh(cx, this.view === "overview" || !this.watched.length ? "all" : "status");
    });
    cx.timer.every(30000, (cx) => { if (!this.gate.paused && this.view !== "overview") this.refresh(cx); });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.handle.focus();
        else if (c === "refresh") this.refreshOrder(cx);
        else if (c === "next") this.view === "overview" ? this.moveCard(1) : this.move(1, cx);
        else if (c === "prev") this.view === "overview" ? this.moveCard(-1) : this.move(-1, cx);
        else if (c === "close") { this.sel = null; this.detail = null; this.mark(); }
        else if (c === "overview" || c === "back") this.back(cx);
        else if (c === "toggle-all") { this.setMode(this.historyMode === "all" ? "current" : "all", cx); }
        cx.notify();
      }
    });
  }

  /** The page as a history entry. @returns {NavEntry} */
  entry() { return { view: this.view, target: this.target, sel: this.sel, mode: this.mode, choice: this.choice, review: { ...this.review },
    outside: this.sel && this.outside?.hash === this.sel ? this.outside : null }; }
  /** Records the current page in the history (a user-driven change; not while restoring). */
  mark() { if (this.nav && !this.quiet) this.nav.push(this.entry()); }

  /**
   * Steps the history (the mouse's back and forward buttons). Sets view and target, refreshes,
   * then applies the selection once the commits it needs have loaded. Records nothing.
   * @param {"back" | "forward"} dir
   * @param {Context} cx
   */
  step(dir, cx) {
    if (inSidebar() || !this.nav) return;
    const e = dir === "back" ? this.nav.back() : this.nav.forward();
    if (!e) return;
    let { view, target, sel } = e;
    // A worktree that's gone lands on the overview.
    if (target && this.refs?.worktrees.length && !this.refs.worktrees.some((w) => samePath(w.path, target.path) && !w.prunable)) {
      view = "overview"; target = null; sel = null;
    }
    this.review = { ...e.review };
    this.wanted = null;
    this.view = view; this.target = target;
    this.mode = e.mode; this.choice = e.choice;
    this.expectedRange = null; this.rangeChanged = false;
    this.sel = null; this.detail = null;
    this.pendingSel = view === "overview" ? undefined : sel;
    this.pendingOutside = e.outside;
    this.handle.focus();
    this.refresh(cx);
    cx.notify();
  }

  /** Applies a restored selection if its commit is loaded; otherwise nothing is selected. @param {Context} cx */
  applyPending(cx) {
    const s = this.pendingSel;
    if (s === undefined) return;
    this.pendingSel = undefined;
    const kept = this.pendingOutside;
    this.pendingOutside = null;
    if (s && kept?.hash === s && !this.commitAt(s)) this.outside = kept;
    this.quiet++;
    try {
      if (s && this.commitAt(s)) this.select(s, cx, { toggle: false, reveal: true });
      else { this.sel = null; this.detail = null; }
    } finally { this.quiet--; }
  }

  /** A loaded commit, or the one shown from outside them. @param {string} hash @returns {Commit | null | undefined} */
  commitAt(hash) {
    return this.commits.find((c) => c.hash === hash) ?? (this.outside?.hash === hash ? this.outside : null);
  }

  /**
   * Selects the commit the window was opened at: in the shown history, else in all
   * branches, else by itself. Says so when git doesn't know it.
   * @param {(args: string[]) => Promise<ExecResult>} git
   * @param {() => boolean} current
   * @param {Context} cx
   */
  async locate(git, current, cx) {
    const asked = this.wanted;
    const stale = () => !current() || this.wanted !== asked;
    /** @param {string} note */
    const give = (note) => { this.wanted = null; this.note = note; };
    if (!/^[0-9a-f]{7,40}$/i.test(asked)) return give("Not a commit id: " + asked.slice(0, 40));
    const id = asked.toLowerCase();
    const found = await git(["rev-parse", "--verify", "--quiet", "--end-of-options", id + "^{commit}"]);
    if (stale()) return;
    const oid = found.stdout.trim();
    // A branch named like a hash resolves to its tip, which is not the commit asked for.
    if (found.code !== 0 || !oid.startsWith(id)) return give("Git doesn't know commit " + asked);
    if (!this.commitAt(oid)) {
      if (this.historyMode !== "all") {
        const all = output(await git(["rev-list", "--all", "--topo-order", "-n", String(LIMIT), "--"]), "History");
        if (stale()) return;
        if (all.split("\n").includes(oid)) { this.mode = "all"; this.again = "all"; return; }
      }
      const log = await git(["log", "-1", "--format=%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s", oid, "--"]);
      if (stale()) return;
      const [commit] = parseLog(output(log, "Commit"), Object.keys(this.refs.remotes), this.status?.oid ?? null);
      // No graph row: only the details panel draws it.
      this.outside = { ...commit, row: /** @type {Commit["row"]} */ ({ merge: commit.parents.length > 1 }) };
    }
    this.quiet++;
    try { this.select(oid, cx, { toggle: false, reveal: true }); } finally { this.quiet--; }
    this.nav?.replace(this.entry());
  }

  /** Where to look for the repo now. */
  loc() { return location(this.target); }
  /** What the view is showing, as a string to compare: it changes when the repo to show may have. */
  key() { return JSON.stringify([this.loc(), this.mode, this.choice, Boolean(this.target)]); }

  get historyMode() { return this.page?.kind === "detail" ? this.page.mode : "current"; }

  /** @param {Mode} mode @param {Context} cx */
  setMode(mode, cx) {
    if (this.view !== "detail" || inSidebar()) return;
    this.pendingSel = this.sel;
    this.wanted = null;
    this.rangeChanged = false;
    this.mode = mode;
    this.mark();
    this.refresh(cx);
  }

  /** @param {string | null} name @param {Context} cx */
  chooseBase(name, cx) {
    this.picking = false;
    this.handle.focus();
    this.review.expanded = null;
    this.choice = name;
    this.mark();
    this.refresh(cx);
  }

  /** There is more than one checkout to choose from. */
  hasOverview() {
    if (inSidebar()) return false;
    if (!this.repo || !this.refs) return Boolean(this.target);
    return this.repo.kind === "bare" || this.refs.worktrees.filter((w) => !w.bare).length > 1;
  }

  /**
   * Opens one worktree in full. History starts at what it has that the base lacks.
   * @param {WorktreeSummary} w
   * @param {Context} cx
   * @param {"conflicts" | "status" | {range: Range, hash?: Oid}} [focus]
   */
  drill(w, cx, focus = "status") {
    if (w.kind !== "read") return;
    this.review.selected = w.path;
    this.review.frozen ??= this.displayed.map(row => row.path);
    this.nav?.replace(this.entry());
    this.revealConflicts = focus === "conflicts";
    this.target = { path: w.path, on: this.on };
    this.view = "detail";
    const preview = typeof focus === "object" ? focus : null;
    this.mode = preview ? "ahead" : "auto";
    this.expectedRange = preview?.range ?? null;
    this.sel = null; this.detail = null; this.pendingSel = preview?.hash;
    this.wanted = null;
    this.mark();
    this.handle.focus();
    this.refresh(cx);
  }

  /**
   * Back to the overview (Esc, the Back button, the "overview" command).
   * @param {Context} cx
   */
  back(cx) {
    if (inSidebar()) return;
    const was = this.target;
    this.handle.focus();
    this.expectedRange = null; this.rangeChanged = false;
    this.target = null; this.mode = "auto"; this.sel = null; this.detail = null;
    this.view = "overview"; this.pendingSel = undefined;
    this.wanted = null;
    if (was) this.review.selected = was.path;
    this.mark();
    this.refresh(cx);
    cx.notify();
  }

  /**
   * Moves the overview's selection.
   * @param {number} delta
   */
  moveCard(delta) {
    const index = moveReview(this.displayed, this.review, delta);
    if (index >= 0) this.overviewScroll.scroll_to_item(index);
  }

  /** @param {Context} cx */
  refreshOrder(cx) {
    this.review.frozen = null;
    this.revealSelection = true;
    this.refresh(cx);
  }

  /** @param {WorktreeSummary} w @param {Context} cx */
  toggleRow(w, cx) {
    this.handle.focus();
    this.review.selected = w.path;
    this.review.expanded = this.review.expanded === w.path ? null : w.path;
    this.review.preview = w.base?.ahead && this.review.expanded ? this.previewKey(w.base.range) : null;
    this.moveCard(0);
    if (this.review.expanded && w.base?.ahead) this.loadPreview(w, cx);
    cx.notify();
  }

  /** @param {Range} range */
  previewKey(range) { return previewKey(this.on, this.repo.commonDir, range); }

  /** @param {WorktreeSummary} w @param {Context} cx */
  loadPreview(w, cx) {
    const { range } = w.base;
    const key = this.previewKey(range), generation = this.generation;
    const { git } = this.runners(this.repo, this.on);
    cx.spawn(async cx => {
      await this.previews.expand(key, git, range);
      if (generation === this.generation && this.review.expanded === w.path) cx.notify();
    });
  }

  /**
   * Folds or unfolds a section, remembered per copy.
   * @param {string} id
   * @param {boolean} folded
   */
  fold(id, folded) {
    this.folded[id] = folded;
    try { localStorage.setItem("folded", JSON.stringify(this.folded)); } catch { /* storage unavailable */ }
  }

  /** @param {Context} cx */
  toggleOpen(cx) {
    this.open = !this.open;
    try { localStorage.setItem("open", this.open ? "1" : "0"); } catch { /* storage unavailable */ }
    cx.notify();
  }

  /** Sizes the sidebar block to what it draws, and only when that changed. */
  fit() {
    const id = props()?.block;
    if (!id || !this.measured || checking()) return;
    const size = blockSize({ open: this.open, width: this.size.width, loaded: this.loaded, error: this.error });
    if (!size || JSON.stringify(size) === this.asked) return;
    this.asked = JSON.stringify(size);
    run("layout.resize", { id, ...size });
  }

  /** The commit details panel's height. */
  detailsHeight() { return Math.min(260, this.size.height * 0.38); }

  reset() {
    /** @type {string | undefined} */
    this.context = this.context;
    /** @type {Repo | null} */
    this.repo = null;
    /** @type {string | null} */
    this.on = null;
    /** @type {Scan<Page> | null} */
    this.result = null;
    this.graph = null;
    this.moreRecent = false;
    this.remoteOpen = false;
    this.repoOpen = false;
    this.sel = null; this.detail = null;
    /** @type {Commit | null} */
    this.outside = null;
    this.note = "";
    /** @type {string[]} */
    this.watched = this.watched ?? [];
    this.unwatch();
  }

  get page() { return this.result?.kind === "failed" ? null : this.result?.value; }
  get loaded() { return Boolean(this.page); }
  get error() { return this.result && this.result.kind !== "ok" ? this.result.error : null; }
  get refs() { return this.page?.refs; }
  get overview() { return this.page?.kind === "overview" ? this.page.rows : []; }
  get commits() { return this.page?.kind === "detail" ? this.page.commits : []; }
  get status() { return this.page?.kind === "overview" ? null : this.page?.status; }
  get branchName() {
    const s = this.status;
    return s?.branch ?? (s?.oid ? "@ " + s.oid.slice(0, 7) : "Git");
  }
  get comparison() {
    const d = this.baseDelta;
    return [baseLabel(this.base), d && (d.ahead + " ahead"), d?.behind && (d.behind + " behind")].filter(Boolean).join(" · ");
  }
  get upstream() {
    const s = this.status;
    if (!s?.upstream || !(s.ahead || s.behind)) return "";
    return [s.upstream, s.ahead && (s.ahead + " ahead"), s.behind && (s.behind + " behind")].filter(Boolean).join(" · ");
  }
  get op() { return this.page?.kind === "overview" ? null : this.page?.op; }
  get base() { return this.page?.base; }
  get baseDelta() { return this.page?.kind === "overview" ? null : this.page?.delta; }
  get insight() { return this.page?.kind === "sidebar" ? this.page.insight : null; }
  get tip() { return this.insight?.recent[0]; }

  /** Stops the folder watches (each loop ends at its next wake-up). */
  unwatch() { this.watchGen = (this.watchGen ?? 0) + 1; this.watched = []; }

  /**
   * Git for this repo, on its machine.
   * @param {Repo} repo
   * @param {string | null} on
   */
  runners(repo, on) {
    const cwd = repo.root ?? repo.gitDir;
    /** @param {string[]} args @returns {Promise<ExecResult>} */
    const git = (args) => exec("git", [...READ, ...args], { cwd, on });
    /** @param {string} path @param {string[]} args @returns {Promise<ExecResult>} */
    const gitAt = (path, args) => exec("git", [...READ, ...args], { cwd: path, on });
    /** @param {string} path */
    const read = (path) => readTextFile(path, { on });
    return { git, gitAt, read };
  }

  /**
   * Watches the work tree and both git dirs (a linked worktree's HEAD and
   * index live outside its folder). Local machines only: remote ones poll.
   * @param {Repo} repo
   * @param {Context} cx
   */
  watch(repo, cx) {
    if (this.on) return;
    const dirs = [repo.root, repo.gitDir, repo.commonDir].filter(Boolean)
      .filter((d, i, a) => a.findIndex((e) => samePath(d, e)) === i)
      // A main checkout's .git sits inside its root: one watch covers both.
      .filter((d, _i, a) => !a.some((e) => e !== d && norm(d).startsWith(norm(e) + "/")));
    if (dirs.length === this.watched.length && dirs.every((d, i) => samePath(d, this.watched[i]))) return;
    this.unwatch();
    this.watched = dirs;
    const gen = this.watchGen;
    for (const d of dirs) {
      cx.spawn(async (cx) => {
        try {
          while (this.watchGen === gen) {
            const changed = await watchFolder(d);
            if (this.watchGen !== gen || !this.repo) return;
            const kinds = changed.length ? changed.map((p) => classifyChange(p, this.repo)) : ["refs"];
            if (kinds.includes("refs")) this.schedule(cx, "all");
            else if (kinds.includes("status")) this.schedule(cx, "status");
          }
        } catch { if (this.watchGen === gen) this.watched = this.watched.filter((w) => w !== d); }
      });
    }
  }

  /**
   * Coalesces bursts of changes (a checkout touches thousands of files) into one refresh.
   * @param {Context} cx
   * @param {"status" | "all"} level
   */
  schedule(cx, level) {
    const had = this.pending;
    this.pending = had === "all" || level === "all" ? "all" : "status";
    if (had) return;
    cx.timer.after(250, (cx) => { const l = this.pending ?? "all"; this.pending = null; this.refresh(cx, l); });
  }

  /**
   * Reloads. "status" rereads only the working tree (a file saved); "all"
   * also rediscovers the repo and rereads refs, operation and history.
   * @param {Context} cx
   * @param {"status" | "all"} [level]
   */
  refresh(cx, level = "all") {
    const { candidates, on } = this.loc(), context = this.key();
    if (context !== this.context) {
      this.context = context;
      this.generation++;
      this.reset();
      level = "all";
    }
    if (this.loading) { this.again = this.again === "all" || level === "all" ? "all" : "status"; return; }
    if (!candidates.length) { this.result = { kind: "failed", error: "No folder" }; return; }
    const generation = this.generation;
    const current = () => this.generation === generation && this.key() === context;
    this.loading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const page = this.page;
        if (level === "status" && this.result?.kind === "ok" && page && page.kind !== "overview" && page.status) {
          const status = await loadStatus(this.repo, this.runners(this.repo, on).git);
          if (!current()) return;
          if (status.oid !== page.status.oid || status.branch !== page.status.branch ||
              Boolean(status.changes.size) !== Boolean(page.status.changes.size)) { this.again = "all"; return; }
          this.result = { kind: "ok", value: { ...page, status } };
          return;
        }
        const found = await discoverFirst(candidates, (args, cwd) => exec("git", args, { cwd, on }), p => readTextFile(p, { on }));
        if (!current()) return;
        if (!found && this.target) {
          this.pendingSel = undefined;
          this.target = null; this.view = "overview"; this.mode = "auto"; this.again = "all";
          return;
        }
        if (!found) {
          this.reset(); this.cwd = candidates[0];
          this.result = { kind: "failed", error: "Not a git repository" };
          return;
        }
        const { repo } = found;
        const key = JSON.stringify([on, repo.commonDir]);
        if (this.repoKey && this.repoKey !== key) {
          this.choice = null; this.picking = false; this.mode = "auto";
          this.previews = createPreviews(); this.expectedRange = null; this.rangeChanged = false;
          this.nav = null; this.review = newReview(); this.displayed = []; this.pendingSel = undefined;
          if (!current()) { this.again = "all"; return; }
        }
        this.repoKey = key;
        if (this.repo && (!samePath(repo.gitDir, this.repo.gitDir) || !samePath(repo.commonDir, this.repo.commonDir))) this.reset();
        const result = await scan(this.runners(repo, on), repo, {
          surface: inSidebar() ? "sidebar" : "window", incoming: this.remoteOpen, drill: Boolean(this.target), mode: this.mode, choice: this.choice,
        });
        if (!current()) return;
        this.result = settle(this.result, result);
        if (result.kind === "failed") return;
        this.repo = repo; this.on = on;
        this.watch(repo, cx);
        this.view = result.value.kind === "overview" ? "overview" : "detail";
        if (!inSidebar() && !this.nav) this.nav = createNav(this.entry());
        if (result.value.kind === "overview") {
          const keys = this.overview.flatMap(w => w.base?.ahead ? [this.previewKey(w.base.range)] : []);
          this.previews.retain(new Set(keys));
          const expanded = this.overview.find(w => w.path === this.review.expanded);
          const key = expanded?.base?.ahead ? this.previewKey(expanded.base.range) : null;
          if (key !== this.review.preview || (key && !this.previews.get(key))) this.review.expanded = null;
        }
        if (result.value.kind === "detail") {
          const actual = result.value.delta?.range;
          if (this.expectedRange) {
            this.rangeChanged = actual?.head !== this.expectedRange.head || actual?.base !== this.expectedRange.base;
            if (this.rangeChanged) this.pendingSel = undefined;
            this.expectedRange = null;
          }
          if (this.revealConflicts) {
            this.revealConflicts = false;
            if (this.status?.conflicts.length) {
              this.folded.conflicts = false;
              this.statusScroll.scroll_to_item(0);
            }
          }
          const commits = result.value.commits;
          this.graph = layout(commits);
          this.lane = this.graph.cols <= 8 ? 14 : this.graph.cols <= 16 ? 12 : 10;
          commits.forEach((c, i) => { c.row = this.graph.rows[i]; });
          if (this.sel && !this.commitAt(this.sel)) { this.sel = null; this.detail = null; }
          this.applyPending(cx);
          if (this.sel && this.nav && this.nav.current().sel !== this.sel) this.nav.replace(this.entry());
          if (this.wanted) await this.locate(this.runners(repo, on).git, current, cx);
          // The folder asked for may be below the worktree's root, which history compares against.
          if (this.target && repo.root && current() && !samePath(this.target.path, repo.root)) {
            this.target.path = repo.root;
            this.context = this.key();
          }
        }
      } catch (e) {
        if (current()) this.result = settle(this.result, { kind: "failed", error: String(e.message ?? e) });
      } finally {
        this.loading = false;
        if (this.again) { const next = this.again; this.again = null; this.refresh(cx, next); }
        cx.notify();
      }
    });
  }

  /**
   * @param {string} hash
   * @param {Context} cx
   * @param {{ toggle?: boolean, reveal?: boolean }} [opts]
   */
  select(hash, cx, { toggle = true, reveal = false } = {}) {
    this.wanted = null; this.note = "";
    if (toggle && this.sel === hash) { this.sel = null; this.detail = null; this.mark(); cx.notify(); return; }
    this.sel = hash;
    this.mark();
    if (reveal) { const i = this.commits.findIndex((c) => c.hash === hash); if (i >= 0) this.scroll.scroll_to_item(i); }
    const commit = this.commitAt(hash);
    if (!commit || commit.wip) { this.detail = commit ? { hash, wip: true } : null; cx.notify(); return; }
    this.detail = { hash, loading: true };
    const { git } = this.runners(this.repo, this.on);
    const generation = this.generation;
    cx.spawn(async (cx) => {
      try {
        const [body, files] = await Promise.all([
          git(["show", "-s", "--format=%B%x1f%ad%x1f%cn", "--date=format:%a %d %b %Y · %H:%M", hash]),
          git(["show", "--numstat", "--format=", "--diff-merges=first-parent", "-z", "--no-renames", hash]),
        ]);
        if (this.sel !== hash || this.generation !== generation) return;
        const [message, date, committer] = output(body, "Commit").split(US);
        const stats = parseNumstat(output(files, "Commit files"));
        const list = Object.entries(stats).map(([path, s]) => ({ path, ...s }));
        this.detail = { hash, message: (message ?? "").trim(), date: (date ?? "").trim(), committer: (committer ?? "").trim(), files: list };
        cx.notify();
        const present = await this.presentFiles(list.map((f) => f.path));
        if (this.generation !== generation || this.sel !== hash || this.detail?.hash !== hash) return;
        this.detail = { ...this.detail, present };
        cx.notify();
      } catch (e) {
        if (this.sel !== hash || generation !== this.generation) return;
        this.detail = { hash, error: String(e.message ?? e) };
        cx.notify();
      }
    });
    cx.notify();
  }

  /**
   * Which of a commit's files still exist in the worktree: one `git ls-files`, minus
   * anything with a D status entry (staged and unstaged entries are separate).
   * Null when there is nothing to check or too many paths to drag.
   * @param {string[]} paths
   * @returns {Promise<Set<string> | null>}
   */
  async presentFiles(paths) {
    if (!paths.length || paths.length > 500 || !this.repo) return null;
    try {
      const { git } = this.runners(this.repo, this.on);
      const out = await git(["ls-files", "-z", "--", ...paths]);
      if (out.code !== 0) return null;
      const gone = this.deletedPaths();
      return new Set(out.stdout.split("\0").filter((p) => p && !gone.has(p)));
    } catch { return null; }
  }

  /** Paths with any D status entry. @returns {Set<string>} */
  deletedPaths() {
    const s = this.status;
    return new Set(s ? [...s.conflicts, ...s.staged, ...s.modified, ...s.untracked].filter((f) => f.code === "D").map((f) => f.path) : []);
  }

  /**
   * @param {number} delta
   * @param {Context} cx
   */
  move(delta, cx) {
    if (!this.commits.length) return;
    const i = this.commits.findIndex((c) => c.hash === this.sel);
    const next = Math.max(0, Math.min(this.commits.length - 1, i < 0 ? 0 : i + delta));
    this.select(this.commits[next].hash, cx, { toggle: false, reveal: true });
  }

  // ── Pieces ────────────────────────────────────────────────────────────

  /** @param {Theme} t */
  header(t) {
    const refs = this.refs, name = this.repo ? repoName(this.repo.commonDir) : "Git";
    const more = refs && (this.upstream || refs.tag || refs.stashes.length);
    const top = h_flex().h(56).flex_none().px(12).gap(8).items_center()
      .when(this.hasOverview(), e => e.child(action("git-back", "All worktrees (Esc)", t, cx => this.back(cx))
        .px(6).flex_none().text_color(t.muted).child("‹ Worktrees")))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().text_size(15).font_semibold().truncate().text_ellipsis_middle().tooltip(this.branchName).child(this.branchName))
        .when(Boolean(refs), e => e.child(div().truncate().text_size(12).text_color(t.muted)
          .tooltip(name + " · " + this.comparison).child(name + " · " + this.comparison))))
      .when(Boolean(more), e => e.child(action("repo-details", "Repo details", t, cx => {
        this.repoOpen = !this.repoOpen;
        cx.notify();
      }).px(6).text_color(t.muted).child(this.repoOpen ? "Repo details ▾" : "Repo details ›")))
      .when(this.loading && this.loaded, e => e.child(div().text_size(12).text_color(t.dim).child("Refreshing…")))
      .child(action("git-refresh", "Refresh (r)", t, cx => this.refresh(cx)).child(svg(ICON("refresh")).size(14).text_color(t.muted)));
    const box = v_flex().flex_none().child(top);
    if (!more || !this.repoOpen) return box;
    const lines = [
      this.upstream && "Upstream " + this.upstream,
      refs.tag && "Tag " + refs.tag + (refs.tagSince ? " · " + refs.tagSince + " commits since" : ""),
      ...refs.stashes.map(stash => stash.ref + " · " + stash.subject),
    ].filter(Boolean);
    return box.child(v_flex().id("repo-info").max_h(104).overflow_y_scrollbar().px(12).pb(8).text_color(t.muted)
      .children(lines.map(line => div().h(24).flex_none().truncate().tooltip(line).child(line))));
  }

  /** @param {Theme} t */
  opBanner(t) {
    const op = this.op;
    if (!op) return null;
    const label = [operationLabel(op), op.branch, op.onto, op.step && op.total && `${op.step}/${op.total}`].filter(Boolean).join(" · ");
    return h_flex().mx(12).mb(6).h(24).gap(8).flex_none().items_center()
      .child(div().w(2).h(20).bg(t.blocked))
      .child(div().min_w(0).truncate().tooltip(label).font_medium().text_color(t.blocked).child(label));
  }

  /**
   * @param {Theme} t
   * @param {{ maxList?: number }} [opts] maxList caps the file list's height (px)
   * @returns {Element | null}
   */
  statusCard(t, { maxList = 0 } = {}) {
    const s = this.status;
    if (!s) return null;
    const groups = [
      { id: "conflicts", label: "Conflicts", files: s.conflicts },
      { id: "staged", label: "Staged", files: s.staged },
      { id: "modified", label: "Changes", files: s.modified },
      { id: "untracked", label: "Untracked", files: s.untracked },
    ].filter(g => g.files.length);
    const total = s.changes.size;
    const card = v_flex().mx(8).mb(8).flex_none().rounded(5).bg(t.surface).border_1().border_color(t.border).overflow_hidden();
    if (!total) return card.child(h_flex().h(30).px(8).items_center().text_color(t.muted).child("Working tree clean"));
    const { add, del } = changeTotals(s);
    const summary = h_flex().h(32).flex_none().px(8).gap(8).items_center()
      .child(div().flex_1().min_w(0).truncate().font_medium().child(plural(total, "file") + " changed"))
      .when(add > 0, e => e.child(div().text_size(12).font_family("Geist Mono").text_color(t.added).child(`+${add}`)))
      .when(del > 0, e => e.child(div().text_size(12).font_family("Geist Mono").text_color(t.error).child(`−${del}`)));

    // Typed on purpose: inferring this array from the pushes below takes tsc ~10 minutes.
    /** @type {import("gpui-kit").Element[]} */
    const rows = [];
    let height = 0;
    const root = this.repo?.root ?? "", deleted = this.deletedPaths();
    for (const g of groups) {
      const open = !this.folded[g.id];
      rows.push(action("grp-" + g.id, g.label, t, cx => { this.fold(g.id, open); cx.notify(); })
        .h(26).flex_none().px(6).gap(6).justify_start()
        .child(svg(ICON(open ? "chevron" : "chevron-right")).size(12).text_color(t.dim))
        .child(div().font_medium().text_color(g.id === "conflicts" ? t.error : t.foreground).child(g.label))
        .child(div().text_size(12).font_family("Geist Mono").text_color(t.dim).child(String(g.files.length))));
      height += 26;
      if (!open) continue;
      for (const f of g.files.slice(0, 300)) {
        const drag = root ? dragPath(root, f, { deleted }) : null;
        rows.push(this.fileRow(f, t, "f-" + g.id, drag));
        height += 24;
      }
    }
    const max = maxList || Math.max(90, this.size.height * (this.detail ? 0.2 : 0.34));
    return card.child(summary).child(div().h(Math.min(height + 8, max)).relative().border_t(1).border_color(t.border)
      .child(v_flex().id("git-status-list").track_scroll(this.statusScroll).absolute().inset_0().overflow_y_scroll().p(4).children(rows))
      .child(Scrollbar.vertical("git-status-list").absolute().inset_0()));
  }

  /** @param {Commit} commit */
  refNames(commit) {
    return commit.refs.flatMap(r => [
      r.kind === "remote" ? r.remote + "/" + r.name : r.kind === "tag" ? "Tag " + r.name : r.name,
      ...(r.synced ?? []).map(remote => remote + "/" + r.name),
    ]);
  }

  /**
   * @param {Commit} commit
   * @param {Theme} t
   * @param {number} width
   * @returns {Element}
   */
  graphCell(commit, t, width) {
    const row = commit.row, L = this.lane, x = (/** @type {number} */ c) => 10 + c * L;
    if (!row.paths) row.paths = rowPaths(row, x, PathBuilder);
    const cx0 = x(row.col), color = row.col === 0 ? t.foreground : t.lane;
    const cell = div().relative().h(ROW).w(width).flex_none().overflow_hidden()
      .children(row.paths.map((p) => window.paint_path(p.path, p.trunk ? t.foreground : t.lane).absolute().top(0).left(0).size_full()));
    /** @param {number} size */
    const dot = (size) => div().absolute().left(cx0 - size / 2).top(MID - size / 2).size(size).rounded_full();
    if (commit.wip) return cell.child(dot(12).border(2).border_dashed().border_color(t.muted).bg(t.background));
    if (commit.head) {
      if (row.merge) cell.child(dot(16).bg(t.background).border(2).border_color(t.foreground));
      return cell.child(dot(12).bg(t.foreground).border(2).border_color(t.background));
    }
    if (row.merge) return cell.child(dot(10).bg(t.background).border(2).border_color(color));
    return cell.child(dot(9).bg(color));
  }

  /**
   * @param {Commit} commit
   * @param {Theme} t
   * @param {boolean} narrow
   * @param {string} mono
   * @param {number} width
   * @returns {Element}
   */
  commitRow(commit, t, narrow, mono, width) {
    const selected = this.sel === commit.hash;
    const r = h_flex().id(`c-${commit.hash}`).w_full().h(ROW).items_center().relative().pr(12)
      .when(selected, e => e.bg(t.selected).border_1().border_color(t.accent))
      .hover(st => st.bg(selected ? t.selected : t.hover))
      .child(this.graphCell(commit, t, width));
    if (commit.wip) {
      return r.child(div().flex_1().min_w(0).truncate().text_size(14).child("Uncommitted changes"))
        .child(div().text_color(t.muted).font_family(mono).text_size(12).child(this.status.changes.size + " changed"));
    }
    const refs = this.refNames(commit);
    return r
      .when(Boolean(refs.length), e => e.child(h_flex().gap(4).mr(8).max_w(narrow ? 92 : 160).items_center().text_color(t.muted)
        .tooltip(refs.join("\n")).child(div().min_w(0).truncate().text_ellipsis_middle().child(refs[0]))
        .when(refs.length > 1, e => e.child(div().flex_none().text_size(12).child("+" + (refs.length - 1))))))
      .child(div().flex_1().min_w(0).truncate().text_size(14).tooltip(commit.subject)
        .when(commit.head, e => e.font_medium()).child(commit.subject))
      .when(!narrow, e => e
        .child(div().w(40).flex_none().text_right().font_family(mono).text_size(12).text_color(t.dim).child(ago(commit.at)))
        .child(div().w(64).flex_none().text_right().font_family(mono).text_size(12).text_color(t.dim).child(commit.hash.slice(0, 7))));
  }

  /**
   * @param {Theme} t
   * @returns {Element}
   */
  history(t) {
    const narrow = this.size.width < 440, mono = settings().font_family ?? "JetBrains Mono";
    const d = this.baseDelta;
    /** @param {Mode} mode @param {string} label */
    const seg = (mode, label) => {
      const on = mode === this.historyMode;
      return div().id(`seg-${mode}`).h(24).px(8).flex().items_center().rounded(5).text_size(12).cursor_pointer()
        .when(on, (e) => e.bg(t.raised).text_color(t.foreground))
        .when(!on, (e) => e.text_color(t.dim).hover((s) => s.text_color(t.foreground)))
        .on_click((_e, cx) => {
          if (on) return;
          this.setMode(mode, cx);
        })
        .child(label);
    };
    const count = this.commits.filter((c) => !c.wip).length;
    return v_flex().flex_1().min_h(0)
      .child(h_flex().h(34).flex_none().px(16).gap(8).items_center().border_t(1).border_color(t.border)
        .child(div().text_size(12).font_semibold().text_color(t.muted).child("History"))
        .child(div().text_size(12).text_color(t.dim).child(count >= LIMIT ? `latest ${LIMIT}` : String(count)))
        .child(div().flex_1())
        .child(h_flex().p(2).gap(2).rounded(7).bg(t.background).border_1().border_color(t.border)
          .child(seg("all", "All branches")).child(seg("current", "Current"))
          .when(Boolean(d), (e) => e.child(seg("ahead", `Ahead of ${d.ref}`)))))
      .child(div().flex_1().min_h(0).relative()
        .child(v_virtual_list("git-graph", this.commits.length, ROW, (i) => this.commits[i].hash,
          (range) => {
            // The graph column fits the lanes on screen, so a busy stretch far below doesn't push every row right.
            const shown = this.commits.slice(range.start, range.end);
            const near = this.commits.slice(Math.max(0, range.start - 6), range.end + 6);
            const cols = Math.max(1, ...near.map((c) => c.row.cols));
            const width = Math.min(cols * this.lane + 12, 240, Math.max(60, this.size.width * 0.3));
            return shown.map((c) => this.commitRow(c, t, narrow, mono, width));
          })
          .size_full().track_scroll(this.scroll)
          .on_item_click((hash, cx) => { this.handle.focus(); this.select(hash, cx); }))
        .child(Scrollbar.vertical("git-graph").absolute().inset_0())
        .when(!this.commits.length && this.loaded, (e) => e.child(this.historyMode === "ahead"
          ? this.empty(t, `Nothing ahead of ${d?.ref}`, "")
          : this.empty(t, "No commits yet", "Make the first commit and the graph starts here."))));
  }

  /**
   * @param {Theme} t
   * @returns {Element | null}
   */
  details(t) {
    const d = this.detail;
    if (!d) return null;
    const commit = this.commitAt(d.hash);
    if (!commit) return null;
    const mono = settings().font_family ?? "JetBrains Mono";
    const box = v_flex().h(this.detailsHeight()).flex_none().border_t(1).border_color(t.border).bg(t.surface);
    /** @param {Element} label */
    const bar = (label) => h_flex().h(36).flex_none().px(16).gap(8).items_center().border_b(1).border_color(t.border).child(label)
      .child(div().flex_1())
      .child(div().id("git-close").px(6).h(24).flex().items_center().rounded(5).text_size(12).text_color(t.dim).cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click((_e, cx) => { this.sel = null; this.detail = null; this.mark(); cx.notify(); }).child("Esc"));
    if (d.wip) {
      const s = this.status;
      /** @type {[string, import("./types").FileChange[]][]} */
      const sections = [["c", s.conflicts], ["s", s.staged], ["m", s.modified], ["u", s.untracked]];
      const files = sections.flatMap(([section, list]) => list.map((f) => ({ f, section })));
      return box.child(bar(div().text_size(12).font_semibold().child("Uncommitted changes")))
        .child(this.fileList("git-wip-files", files.map(({ f, section }) => ({ key: section, path: f.path, code: f.code, add: f.add ?? 0, del: f.del ?? 0, binary: f.binary })), t));
    }
    const refs = this.refNames(commit);
    const [subject, ...rest] = (d.message ?? commit.subject).split("\n");
    const body = rest.join("\n").trim();
    return box
      .child(bar(h_flex().gap(8).items_center().min_w(0)
        .child(div().font_family(mono).text_size(12).text_color(t.muted).child(commit.hash.slice(0, 10)))
        .child(div().text_size(12).font_medium().truncate().child(commit.author))
        .child(div().text_size(12).text_color(t.dim).truncate().child(d.date ?? ""))))
      .when(!this.commits.some((c) => c.hash === d.hash), e => e.child(div().flex_none().px(16).pt(8).text_size(12)
        .text_color(t.blocked).child("Outside the loaded history")))
      .child(div().flex_1().min_h(0).relative()
        .child(v_flex().id("git-detail").absolute().inset_0().overflow_y_scroll().px(16).py(10).gap(8)
          .child(div().text_size(14).font_semibold().child(subject))
          .when(Boolean(refs.length), e => e.child(div().text_size(12).text_color(t.muted).child(refs.join(" · "))))
          .when(Boolean(body), (e) => e.child(div().text_size(12).text_color(t.muted).child(body)))
          .when(Boolean(d.error), e => e.child(div().id("retry-detail").cursor_pointer().text_color(t.error)
            .on_click((_e, cx) => this.select(d.hash, cx, { toggle: false })).child("Retry · " + d.error)))
          .when(Boolean(d.loading), (e) => e.child(h_flex().gap(6).items_center().text_size(12).text_color(t.dim).child("Loading…")))
          .when(Boolean(d.files), (e) => e.child(this.files(d.files, commit, t))))
        .child(Scrollbar.vertical("git-detail").absolute().inset_0()));
  }

  /**
   * @param {(NumStat & { path: string })[]} files
   * @param {Commit} commit
   * @param {Theme} t
   * @returns {Element}
   */
  files(files, commit, t) {
    const add = files.reduce((n, f) => n + f.add, 0), del = files.reduce((n, f) => n + f.del, 0);
    return v_flex().gap(2).pt(2)
      .when(commit.row.merge, e => e.child(div().text_size(13).text_color(t.muted).child("Compared with first parent")))
      .child(h_flex().gap(8).pb(4).text_size(12).text_color(t.dim)
        .child(div().child(files.length ? `${files.length} file${files.length === 1 ? "" : "s"} changed` : "No file changes"))
        .when(add > 0, (e) => e.child(div().text_color(t.added).child(`+${add}`)))
        .when(del > 0, (e) => e.child(div().text_color(t.error).child(`−${del}`))))
      .children(files.slice(0, 200).map((f) => this.fileRow(f, t, "cf", this.detail?.present && this.repo?.root ? dragPath(this.repo.root, f, { present: this.detail.present }) : null)));
  }

  /**
   * @param {string} id
   * @param {{ key?: string, path: string, code?: string, add: number, del: number, binary?: boolean }[]} files
   * @param {Theme} t
   * @returns {Element}
   */
  fileList(id, files, t) {
    const deleted = this.deletedPaths();
    return div().flex_1().min_h(0).relative()
      .child(v_flex().id(id).absolute().inset_0().overflow_y_scroll().px(16).py(8).gap(2).children(files.slice(0, 300).map((f) => this.fileRow(f, t, id, this.repo?.root ? dragPath(this.repo.root, f, { deleted }) : null))))
      .child(Scrollbar.vertical(id).absolute().inset_0());
  }

  /**
   * @param {{ key?: string, path: string, code?: string, add?: number, del?: number, binary?: boolean }} f
   * @param {Theme} t
   * @param {string} prefix
   * @param {string | null} drag
   */
  fileRow(f, t, prefix, drag) {
    const color = f.code === "D" || f.code === "U" ? t.error : f.code === "A" ? t.added : t.muted;
    const row = h_flex().id(`${prefix}-${f.key ? f.key + "-" : ""}${f.path}`).h(24).flex_none().px(6).gap(6).items_center()
      .tooltip(f.path).hover(st => st.bg(t.hover)).text_size(12).font_family("Geist Mono");
    if (drag) row.drag_paths([drag], { on: this.on });
    return row
      .when(Boolean(f.code), e => e.child(div().w(12).flex_none().text_color(color).child(f.code)))
      .child(div().flex_1().min_w(0).truncate().text_ellipsis_middle().child(f.path))
      .when(Boolean(f.add), e => e.child(div().text_color(t.added).child("+" + f.add)))
      .when(Boolean(f.del), e => e.child(div().text_color(t.error).child("−" + f.del)))
      .when(Boolean(f.binary), e => e.child(div().text_color(t.muted).child("bin")));
  }

  /**
   * @param {Theme} t
   * @param {string} title
   * @param {string} body
   * @returns {Element}
   */
  empty(t, title, body) {
    return v_flex().absolute().inset_0().items_center().justify_center().gap(8).p(24)
      .child(div().size(44).rounded(12).flex().items_center().justify_center().bg(t.raised).child(svg(ICON("branch")).size(20).text_color(t.dim)))
      .child(div().text_size(13).font_semibold().child(title))
      .child(div().text_size(12).text_color(t.dim).text_center().child(body));
  }

  /**
   * @param {Context} cx
   * @returns {Element}
   */
  render(cx) {
    if (!checking() && this.key() !== this.context) this.refresh(cx);
    const t = roles(theme());
    const root = v_flex().id("git").size_full().min_h(0).relative().bg(t.background).text_color(t.foreground).text_size(13)
      .track_focus(this.handle)
      .when(!inSidebar(), (e) => e.on_mouse_down("back", (_e, cx) => this.step("back", cx)).on_mouse_down("forward", (_e, cx) => this.step("forward", cx)))
      .on_size_change((size, cx) => { const zoom = Number(settings().zoom) || 1; this.size = { width: size.width / zoom, height: size.height / zoom }; this.measured = true; this.asked = stillAsked(this.asked, this.size.height); cx.notify(); })
      .on_key_down((e, cx) => {
        const k = e.key;
        if (this.page?.kind === "overview") {
          if (this.picking) {
            if (k === "escape") { this.picking = false; cx.notify(); cx.stop_propagation(); }
            return;
          }
          const pick = () => this.displayed.find((w) => w.path === this.review.selected);
          if (k === "down" || k === "j") this.moveCard(1);
          else if (k === "up" || k === "k") this.moveCard(-1);
          else if (k === "space" || k === " ") { const w = pick(); if (w) this.toggleRow(w, cx); }
          else if (k === "escape") this.review.expanded = null;
          else if (k === "enter") { const w = pick(); if (w) this.drill(w, cx); }
          else if (k === "o") { const w = pick(); if (w?.kind === "read") openWorktree(this.on, w); }
          else if (k === "r") this.refreshOrder(cx);
          else return;
          cx.notify(); cx.stop_propagation(); return;
        }
        if (k === "escape" && !this.detail && this.hasOverview()) { this.back(cx); cx.stop_propagation(); return; }
        if (k === "down" || k === "j") this.move(1, cx);
        else if (k === "up" || k === "k") this.move(-1, cx);
        else if (k === "escape" && this.detail) { this.sel = null; this.detail = null; this.mark(); cx.notify(); }
        else if (k === "r") this.refresh(cx);
        else if (k === "a") { this.setMode(this.historyMode === "all" ? "current" : "all", cx); }
        else return;
        cx.stop_propagation();
      });
    if (canRetry(this.error)) {
      root.child(div().id("git-retry").h(RETRY).px(12).flex_none().text_color(t.error).cursor_pointer()
        .tooltip(this.error).on_click((_e, cx) => this.refresh(cx))
        .child(h_flex().gap(6).items_center().child("Retry").child(div().min_w(0).truncate()
          .child((this.page ? "Stale · " : "") + this.error))));
    }
    if (inSidebar()) { this.fit(); return root.bg(t.chrome).child(sidebar(this, t)); }
    if (this.page?.kind === "overview") return root.child(overview(this, t));
    if (!this.page) {
      return root.child(this.header(t)).child(div().flex_1().relative().child(
        this.loading || !this.error ? this.empty(t, "Reading repository…", "")
          : this.empty(t, this.error, this.error === "Not a git repository" ? `${this.cwd ?? "This folder"} isn't inside a git repo. cd into one in this tab's terminal.` : "")));
    }
    // A bare repo has no tree of its own: its checkouts are the overview.
    if (this.rangeChanged) root.child(div().px(12).text_color(t.blocked).child("Comparison changed. Showing current history."));
    if (this.note) root.child(div().px(12).truncate().text_color(t.blocked).child(this.note));
    const banner = this.opBanner(t), card = this.statusCard(t), details = this.details(t);
    return root.child(this.header(t)).when(Boolean(banner), (e) => e.child(banner)).when(Boolean(card), (e) => e.child(card))
      .child(this.history(t)).when(Boolean(details), (e) => e.child(details));
  }
}
