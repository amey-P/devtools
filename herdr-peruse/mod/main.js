// Peruse: a document, block by block, to read, annotate and then send to an agent (or save beside the file).
//
// Kinds (what is shown) and modes (how it ends):
//   plan   an agent's plan (bin/bridge.mjs, from the Claude hook / pi submit_plan)   decision: Approve / Request changes
//   doc    an agent published a document to read (bin/peruse.mjs <file>, pi peruse)  send (Done reading), decision with --wait
//   ask    an agent sent text to bin/peruse.mjs on stdin                            decision with --wait, else send
//   choice an agent asks the person to pick (AskUserQuestion, pi ask_user, ask.mjs)  decision: Submit (choice.js)
//   file   props {kind: "file", file, on?}: a file, live-reloaded (markdown's Review)  send
//          or `peruse.mjs open <file>` (bridge, target null): to the tab's agent; with none, Save notes → <file>.notes.md
//   reply  props {kind: "reply"}: the last reply of the agent in this tab (ctrl-shift-r)  send
// Bridge-made reviews get props {id}; the request lives in <app home>/data/peruse/<id>/ (see bridge.mjs).
// Placement (bin/config.mjs, <app home>/data/peruse/config.json): a floating window (default), a split or a tab.
// Opened with `mod.open {name: "peruse"}` (no props, as an overlay), this copy is the launcher: it takes the reviews
// the bridge queued in data/peruse/.float/ and decides how each arrives, without interrupting:
//   arrive "inbox"          a toast; it waits in the inbox
//   arrive "pill"           a pill at the top of the window (pill.js); click it (or +N to unstack several), or
//                           ctrl-shift-r, to open the newest one
//   arrive "auto" (default) it waits, and opens quietly as soon as the person is in its workspace: at once when it
//                           arrives there, else when they switch to it (pill.js openDue). A floating window fades in;
//                           a split or tab opens beside the agent and gives focus back. Until then: the pill.
//   arrive "open"           open at once in the review's workspace and take the keyboard per window.focus: a floating
//                           window over the current one, or a split / tab beside the agent in its workspace
// A request without req.space is never due by workspace (it waits on the pill).
// With none queued (ctrl-shift-r), it opens the newest review waiting on the pill, else the focused tab's reply review
// where the config says. Then it closes.
// Props {gentle: true}: a review that arrived on its own fades in and doesn't take the keyboard.
// Floating copies get props {float: true, overlay}: drag them by the header; ✕ or Esc closes.
// Send mode types the feedback into the agent's terminal (hc send) and stays open for another round.
//
// Hover a block: a toolbar at its top-right offers Comment · Delete · Replace. Select part of a block, ⌘C, then
// "Use copied text" in the note narrows the quote to that span.
// A ```choice block (blocks.js) shows its options as chips: a click picks (a "choice" annotation, sent like the others,
// with Request changes or Approve with notes).
// Keys while the pane has focus: ⌘Enter saves the open note, else requests changes / sends;
// ⌘⇧Enter approves; with notes it opens the Approve menu, and again approves with the notes; Esc cancels.
// The decision buttons follow the state (see renderDecision): no notes, Approve leads; with notes, Request changes
// leads and Approve becomes "Approve with notes ▾" (discarding the notes is only in its menu); while a note is
// being written, both wait.
// Motion (ui.js Appear/fadeIn): the hover toolbar, the editor and new notes appear almost at once (INSTANT); the result
// card fades in; the sidebar slides; a floating window fades out as it closes. Springs never overshoot.
// Bindable commands: peruse.submit (⌘Enter's behaviour), .send, .approve, .deny, .general, .sidebar, .refresh, .settings,
// .done (Done reading).
// Settings (⚙ in the header, settings.js): the window, the look (ui.*) and what the agent is told (prompts.*), saved to
// <app home>/data/peruse/config.json; every open review re-reads it when it changes (watchConfig).
import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, TextView, TextareaState, Textarea, Popover, ScrollHandle } from "gpui-base";
import * as fs from "fs/promises";
import {
  props, theme, settings, agents, panes, focused, appHome, home, exec, hc, notify, nextCommand, watchFolder, readTextFile,
  run, openOverlay, closeOverlay, window, writeTextFile,
} from "herdr";
import { createGate } from "./visible.js";
import { splitBlocks, plain } from "./blocks.js";
import { HTML, asMarkdown, fileText, requestText, toBlocks } from "./content.js";
import { toMarkdown, ordered, fileGroups, fileLabel } from "./feedback.js";
import { quoteRanges, notesForPage } from "./quotes.js";
import {
  AGENT_NAMES, base, green, tint, clip, readJson, plural, ago, readConfig, stopPress, store, icon, dot, kindIcon, btn,
  spool, isReviewId, openReviewWindow, openReviewPlaced, openInboxAction, scaler, withFont, fillText, Appear, fadeIn, floatIn, motionNow, rail, chevron, SOFT, QUICK,
  EXIT, SPRING_SNAPPY, INSTANT, pressable, segmented, choiceChip, roles, kindColor, TYPE, RADIUS, FILL, FILL_HOVER,
} from "./ui.js";
import { safe, fileDraftDir, resolveDocLink, hopStack } from "./links.js";
import { Inbox } from "./inbox.js";
import { Settings } from "./settings.js";
import { Pill, newestOnPill, notchLive, openDue, openNotch } from "./pill.js";
import { ChoiceForm } from "./choice.js";
import { mergeDraft, saveChoice } from "./quick.js";
import { arriveAction } from "./arrival.js";
import { docRows } from "./rows.js";

const DOC_LABEL = { plan: "Implementation plan", doc: "For you to read", file: "File", reply: "Agent reply", ask: "Review request", choice: "Decision" };
/** The directory part of path `f`. @param {string} f @returns {string} */
const dirOf = (f) => f.replace(/[\\/][^\\/]*$/, "") || "/";
/** `~/…` → the home directory; null/undefined pass through. @param {string | null | undefined} f @returns {string | null | undefined} */
const expand = (f) => (f && f.startsWith("~/") ? home() + f.slice(1) : f);

const KINDS = {
  comment: { icon: "comment", label: "Comment", verb: "Comment" },
  delete: { icon: "trash", label: "Delete", verb: "Delete" },
  replace: { icon: "pencil", label: "Replace", verb: "Replace" },
  general: { icon: "globe", label: "Global", verb: "Global comment" },
  choice: { icon: "check", label: "Decision", verb: "Decision" },
};
const WIDE = 940;

export default class Review extends View {
  /** @param {import("gpui-shell").Props | undefined} _props @param {import("gpui-kit").AsyncContext} cx */
  init(_props, cx) {
    const p = props() ?? {};
    // The settings as their own floating window (settings.js).
    if (p.settings && p.float) { this.settingsWindow = new Settings(p.overlay ?? null, cx); return; }
    // mod.open with no props: the launcher (see the top of this file).
    if (p.overlay && !p.id && !p.kind && !p.float && !p.pill) {
      this.launcher = true;
      // The launcher is window-sized (mod.json overlay 1×1): its first size centres the pill.
      this.winSize = null;
      this.sized = new Promise((resolve) => { this.onSized = resolve; });
      cx.spawn(async (cx) => this.runLauncher(p.overlay, cx));
      return;
    }
    // A pill from before the notch, reloaded in place by the upgrade (only it was given a height): its window is
    // fixed at 340x40, so close it and open a notch.
    if (p.pill && typeof p.height === "number") {
      this.launcher = true;
      closeOverlay(p.overlay);
      if (!notchLive()) openNotch(p.w);
      return;
    }
    // The arrival pill (pill.js): reviews that came in while the person was on another workspace.
    if (p.pill) { this.arrivalPill = new Pill(p.overlay ?? null, cx); return; }
    // The review inbox (opened by the peruse-inbox mod): a list, not a review.
    if (p.inbox) { this.inbox = new Inbox(p.overlay ?? null, cx); return; }
    this.id = p.id ?? null;
    this.overlay = p.overlay ?? null;  // set when this copy is a floating window
    this.floating = !!this.overlay;
    this.closing = false;
    // Arrived on its own (not opened by the person): fade in, and leave the keyboard where it is.
    this.gentle = !!p.gentle;
    this.appear = new Appear(cx); // entrances (ui.js)
    this.leaving = false;         // a floating window fading out before it closes
    this.h = cx.focus_handle();
    // Scroll positions held by the view, not the frame: an overflow_y_scrollbar() area without a handle
    // loses its position whenever the view re-renders (any click or note), so each one tracks a handle.
    this.docScroll = ScrollHandle.new();
    /** What the document should scroll to at the next render (flushDocTarget): the last request wins.
     *  @type {{ top: true } | { block: number } | { editor: number } | null} */
    this.docTarget = null;
    this.sideScroll = ScrollHandle.new();
    if (!this.gentle) this.h.focus();  // now, so Esc closes the window even while it loads
    // A person-launched review (no spool request): what to show, and where its draft lives.
    this.launch = !this.id && (p.kind === "file" || p.kind === "reply") ? { kind: p.kind, file: expand(p.file ?? null), on: p.on ?? null } : null;
    this.pane = p.pane ?? focused()?.pane ?? null;
    this.tab = p.tab ?? panes().find((x) => x.pane === this.pane)?.tab ?? focused()?.tab ?? null;
    this.dir = this.id ? `${appHome()}/data/peruse/${this.id}`
      : (this.launch?.kind === "file" && this.launch.file) ? fileDraftDir(appHome(), this.launch.file)
      : this.launch ? `${appHome()}/data/peruse/pane-${safe(this.pane ?? `${this.launch.kind}-${base(this.launch.file)}`)}` : null;
    this.pickedTarget = store.get("target");
    this.lastSent = null;      // {at, md, to} after a send-mode send
    this.newer = false;        // reply: a newer reply arrived while annotating
    this.sending = false;
    this.req = null;
    this.error = null;
    /** @type {import("./types").Block[]} */
    this.blocks = [];
    /** Back stack of followed links (Decision 10): an entry is a page left behind, with its blocks. The first
     *  entry is the main review's page; while hopped, this.blocks is the shown page. */
    /** @type {ReturnType<typeof hopStack<{ file: string | null, savedBlocks: import("./types").Block[] }>>} */
    this.hops = hopStack();
    /** @type {{ file: string | null, savedBlocks: import("./types").Block[] } | null} */
    this.mainEntry = null;
    /** The file of the shown page while hopped; null on the main page. @type {string | null} */
    this.hopFile = null;
    /** Bumps on every hop and Back so each hopped page gets fresh TextView ids; the main page keeps serial 0. */
    this.pageSerial = 0;
    /** @type {import("./types").Annotation[]} */
    this.anns = [];
    this.status = "loading";   // loading | open | sent | cancelled
    this.sent = null;          // the decision this pane wrote or found
    this.editing = null;       // {ann: id | null, block, type, quote, state}
    /** @type {number} */
    this.hovered = -1;         // the block under the pointer (hoverBlock); its toolbar sits inside it
    this.selected = null;      // annotation id picked in the sidebar
    this.approveMenu = false;  // the Approve ▾ menu (approve with notes / discard them) is open
    this.editSeq = 0;          // each editor that opens is new (it fades in)
    this.width = 0;
    this.seq = 0;
    /** @type {string | null} */
    this.side = store.get("side"); // "1" | "0" | null (null: open when wide)
    this.sideTab = "notes";    // notes | preview
    this.lastKey = 0;          // dedupes a chord that reaches us twice (key handler + bound command)
    /** The form as it was when it last met draft.json. @type {import("./choice.js").ChoiceDraft | null} */
    this.choiceBase = null;
    this.choiceSaves = 0;      // on their way to disk, in line behind choiceSaving
    this.choiceSaving = Promise.resolve();
    this.sz = scaler(null);    // text size, scaled by the ui.textSize setting
    this.settings = null;      // the settings screen, while it's shown in place of the document

    if (!this.dir) { this.error = "Nothing to review: give props {id}, {kind: \"file\", file} or {kind: \"reply\"}."; this.status = "cancelled"; return; }

    cx.spawn(async (cx) => {
      // A failed load says so instead of showing "Loading…" for good.
      try { await this.load(); }
      catch (e) { this.error = `Couldn't open this review: ${e?.message ?? e}`; this.status = "cancelled"; this.req = null; this.launch = null; cx.notify(); return; }
      if (this.id && this.status === "open") this.markSeen({ opened_at: Date.now() });
      cx.notify();
      if (this.cfg?.window?.focus !== false && !this.gentle) this.h.focus();
      if (this.id && !this.floating) this.recordOwnPane();
      this.watchConfig(cx);
      if (this.id) this.watchSpool(cx);
      if (this.liveFile) this.watchFile(cx);
      if (this.kind === "reply") this.watchReplies(cx);
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") { if (!this.editing) this.h.focus(); }
        else if (c === "submit") this.submitKey(cx);
        else if (c === "send") this.send(cx);
        else if (c === "approve") this.approveKey(cx);
        else if (c === "deny") this.deny(cx);
        else if (c === "general") this.startEdit(null, "general", cx);
        else if (c === "sidebar") this.toggleSide(cx);
        else if (c === "refresh") this.reloadContent(cx, true);
        else if (c === "settings") this.toggleSettings(cx);
        else if (c === "done") this.done(cx);
        cx.notify();
      }
    });
    // Relative times in the sidebar.
    cx.timer.every(60000, (cx) => { if (this.status === "open") cx.notify(); });
  }

  /** The launcher: opens what the bridge queued (or the reply review), then closes itself.
 *  @param {string} self @param {import("gpui-kit").AsyncContext} cx */
  async runLauncher(self, cx) {
    const cfg = await readConfig();
    const spool = `${appHome()}/data/peruse`;
    const queue = `${spool}/.float`;
    /** @type {string[]} */
    let ids = [];
    try { ids = (await fs.readdir(queue)).filter(isReviewId); } catch {}
    const size = { width: cfg.window.width, height: cfg.window.height };
    for (const id of ids) {
      try { await fs.unlink(`${queue}/${id}`); } catch { continue; } // another launcher took it
      const req = await readJson(`${spool}/${id}/request.json`);
      if (!req) continue;
      /** Writes the launch meta for the bridge. @param {Record<string, unknown>} m @returns {Promise<void>} */
      const meta = (m) => fs.writeFile(`${spool}/${id}/meta.json`, JSON.stringify(m)).catch(() => {});
      if (req.opener === "person") {
        // The person asked for it (peruse.mjs open): open now and take the keyboard. A split / tab: the bridge does it.
        if (cfg.window.place === "float") await openReviewWindow(id, req, cfg);
        else await meta({ direct: true, pane: null });
        continue;
      }
      const action = arriveAction(cfg.window.arrive);
      if (action === "inbox") {
        // Quiet arrival: a toast, and the review waits in the inbox until it's opened.
        const who = AGENT_NAMES[req.agent] ?? AGENT_NAMES[req.parent?.app] ?? "An agent";
        notify({ title: req.kind === "plan" ? `Plan from ${who}` : req.kind === "choice" ? `Question from ${who}` : req.kind === "doc" ? `Something to read from ${who}` : `Review request from ${who}`,
          body: `${req.title ?? "Review"}: waiting in the review inbox.`, level: "info", action: openInboxAction });
        await meta({ inbox: true, pane: null });
        continue;
      }
      if (action === "wait") {
        // It waits (arrive "pill" or "auto"): openDue below opens it if it is due here; else the pill holds it,
        // so nothing covers their work or pulls them away. Click it, or ctrl-shift-r, to open it.
        await meta({ pill: true, pane: null });
        continue;
      }
      // Open (arrive "open"): now, taking the keyboard per window.focus. A floating window opens over the current
      // one; a split or tab opens beside the agent in its workspace via the bridge's direct path.
      if (cfg.window.place === "float") await openReviewWindow(id, req, cfg);
      else await meta({ direct: true, pane: null });
    }
    if (ids.length && (await openDue(cfg)).length) await this.openPill(cx);
    // ctrl-shift-r with nothing queued: the newest review waiting on the pill, if any, else the tab's last reply.
    // It goes to the review (origin): the same rule as the pill's left click and an inbox row.
    const waiting = ids.length ? null : await newestOnPill();
    if (waiting) await openReviewPlaced(waiting.id, waiting.req, cfg, { target: "origin" });
    else if (!ids.length) {
      const f = focused();
      const reply = { kind: "reply", pane: f?.pane ?? null, tab: f?.tab ?? null };
      if (cfg.window.place === "float") openOverlay({ kind: "window", mod: "peruse", props: { ...reply, float: true }, key: `peruse-reply-${safe(f?.tab ?? "")}`, ...size });
      else if (cfg.window.place === "tab") run("tab.new", { space: f?.space, mod: "peruse", props: reply, name: "Peruse" });
      else run("pane.split", { direction: cfg.window.place === "down" ? "down" : "right", mod: "peruse", props: reply });
    }
    closeOverlay(self);
  }

  /** Shows the arrival notch (pill.js). A live one is left alone: it watches the spool and refreshes itself.
 *  @param {import("gpui-kit").AsyncContext} cx */
  async openPill(cx) {
    if (notchLive()) return;
    await Promise.race([this.sized, new Promise((r) => cx.timer.after(300, () => r()))]);
    openNotch(this.winSize?.width ?? 1200);
  }

  /** A review in a split or tab that the pill (or inbox) opened: run() couldn't say which pane it got, so record it
   *  here for the bridge to close after a decision. The bridge records its own splits (meta {here} → {pane}). */
  async recordOwnPane() {
    const meta = await readJson(`${this.dir}/meta.json`);
    if (!meta?.opening || meta.pane) return;
    /** @type {string[]} */
    let ids = [];
    try { ids = (await fs.readdir(spool())).filter((n) => isReviewId(n) && n !== this.id); } catch {}
    const claimed = new Set((await Promise.all(ids.map((n) => readJson(`${spool()}/${n}/meta.json`)))).map((m) => m?.pane).filter(Boolean));
    const mine = panes().filter((x) => x.mod === "peruse" && !claimed.has(x.pane));
    const pane = mine.find((x) => x.focused) ?? mine[mine.length - 1];
    if (!pane) return;
    this.pane = pane.pane;
    this.tab = this.req?.tab ?? pane.tab;
    await fs.writeFile(`${this.dir}/meta.json`, JSON.stringify({ pane: pane.pane, tab: pane.tab })).catch(() => {});
  }

  /** A floating window closes itself (once), after a short fade. */
  closeWindow() {
    if (!this.floating || this.closing) return;
    this.closing = true;
    const acx = this.appear?.acx;
    try {
      if (!acx) throw 0;
      this.leaving = true;
      acx.notify();
      acx.timer.after(motionNow().wait(EXIT.duration + 20), () => closeOverlay(this.overlay));
    } catch { closeOverlay(this.overlay); }
  }

  /** After a decision, a floating window shows the result for a moment, then goes.
 *  @param {import("gpui-kit").AsyncContext} cx */
  closeSoon(cx) {
    if (!this.floating || this.mode !== "decision") return;
    cx.timer.after(1200, () => this.closeWindow());
  }

  async close() {
    if (this.launcher) return;
    if (this.arrivalPill) { this.arrivalPill.close(); return; }
    if (this.settingsWindow) { this.settingsWindow.release(); return; }
    if (this.inbox) { this.inbox.close(); return; }
    this.settings?.release();
    this.editing?.state.release();
    this.choice?.release();
    // Closed without a decision: later. The agent keeps waiting and the review stays in the inbox
    // (Dismiss is the way to let the agent fall back to its own prompt).
    if (this.status === "open" && this.id) await this.markSeen({ deferred_at: Date.now() });
  }

  /** Records when this review was opened / put off (seen.json, read by the inbox).
 *  @param {import("./types").Seen} patch @returns {Promise<any>} */
  async markSeen(patch) {
    if (!this.id) return;
    const prev = (await readJson(`${this.dir}/seen.json`)) ?? {};
    await fs.writeFile(`${this.dir}/seen.json`, JSON.stringify({ ...prev, ...patch })).catch(() => {});
    return prev;
  }

  /** ✕ / Esc on a floating review: put it off. The first time, say where it went. */
  later() {
    if (this.status === "open" && this.id && !store.get("later-told")) {
      store.set("later-told", "1");
      const waits = this.mode === "decision" ? `${this.agentName} keeps waiting. ` : "";
      notify({ title: "Saved for later", body: `${waits}Find it in the review inbox (ctrl-shift-i).`,
        level: "info", timeout: 5000, action: openInboxAction });
    }
    this.closeWindow();
  }

  /** Let the waiting agent fall back to its own prompt (the old ✕).
 *  @param {import("gpui-kit").Context} cx */
  dismiss(cx) {
    if (this.status !== "open" || this.mode !== "decision") return;
    if (this.editing) this.saveEdit(cx);
    cx.spawn(async (cx) => {
      await this.decide("dismissed", cx);
      this.closeWindow();
    });
  }

  // ---- data ------------------------------------------------------------------

  /** @returns {import("./types").ReviewKind} */
  get kind() { return this.req?.kind ?? this.launch?.kind ?? "plan"; }
  get mode() { return this.req?.mode ?? (this.launch ? "send" : "decision"); }
  get file() { return this.req?.file ?? this.launch?.file ?? null; }
  /** File content reloads live: file reviews, and send-mode reviews an agent asked for on a file. */
  /** An HTML document: split and drawn as HTML (blocks.js splitHtmlBlocks), with a browser Preview. */
  get mainIsHtml() { return !!this.file && HTML.test(this.file); }
  /** On a page followed from a link (not the review's own). */
  get hopped() { return this.hops.depth > 0; }
  /** The shown page is an HTML document: only ever the main page (a hop always renders as markdown). */
  get isHtml() { return !this.hopped && this.mainIsHtml; }
  /** The review's own blocks, even while a linked page is shown. */
  get mainBlocks() { return this.hopped && this.mainEntry ? this.mainEntry.savedBlocks : this.blocks; }
  get liveFile() { return !!this.file && this.mode === "send"; }

  /** Opened by the person (peruse.mjs open, target null): notes go to whichever agent is in the tab, if any. */
  get openToTab() { return !!this.req && this.req.target === null; }

  /** Agents in this pane's tab, the candidates to send to. */
  get tabAgents() {
    const all = agents();
    const tab = this.tab ?? panes().find((x) => x.pane === this.pane)?.tab;
    return tab ? all.filter((a) => a.tab === tab) : [];
  }

  /** The terminal feedback goes to (and, for replies, whose reply this is). */
  get target() {
    if (this.req?.target) return this.req.target;
    if (this.req?.terminal && !this.openToTab) return this.req.terminal;
    const list = this.tabAgents;
    if (this.pickedTarget && list.some((a) => a.address === this.pickedTarget)) return this.pickedTarget;
    return list.find((a) => a.focused)?.address ?? list.sort((a, b) => b.seq - a.seq)[0]?.address ?? null;
  }

  cycleTarget(/** @type {import("gpui-kit").Context} */ cx) {
    const list = this.tabAgents;
    if (list.length < 2) return;
    const i = list.findIndex((a) => a.address === this.target);
    this.pickedTarget = list[(i + 1) % list.length].address;
    store.set("target", this.pickedTarget);
    if (this.kind === "reply") this.reloadContent(cx, true);
    cx.notify();
  }

  async load() {
    this.cfg = await readConfig();
    this.sz = scaler(this.cfg);
    if (this.id) {
      this.req = await readJson(`${this.dir}/request.json`);
      if (!this.req) { this.error = "This review is gone."; this.status = "cancelled"; return; }
      if (this.req.tab) this.tab = this.req.tab;
    } else {
      await fs.mkdir(this.dir, { recursive: true }).catch(() => {});
    }
    const draft = await readJson(`${this.dir}/draft.json`);
    if (this.kind === "choice") {
      this.choice = this.newChoice(draft?.choice ?? null);
      this.choiceBase = this.choice.toDraftCopy();
    } else if (Array.isArray(draft)) {
      this.anns = draft;
      for (const a of draft) { this.appear.mark(`note-${a.id}`); this.appear.mark(`side-${a.id}`); }
      this.seq = draft.reduce((m, a) => Math.max(m, Number(String(a.id).slice(1)) || 0), draft.length);
    }
    this.lastSent = (await readJson(`${this.dir}/sent.json`)) ?? null;
    if (this.liveFile || this.launch) await this.reloadContent(null, false);
    else this.setContent((await requestText(this.req, readTextFile)).text ?? "");
    this.status = "open";
    await this.refreshStatus();
  }

  get title() {
    if (this.req?.title) return this.req.title;
    if (this.kind === "file") return base(this.file) || "File";
    if (this.kind === "doc") return base(this.file) || "Document";
    if (this.kind === "reply") return `${this.agentName}'s last reply`;
    return "Review";
  }

  /** New text: re-split, and keep annotations anchored to where their quote is now.
 *  @param {string} text @returns {boolean} */
  setContent(text) {
    if (text === this.text) return false;
    /** @type {string | undefined} */
    this.text = text;
    const blocks = toBlocks(text, this.file);
    // Hopped: the shown page stays; Back shows the new main content (and re-anchors the notes then).
    if (this.hopped && this.mainEntry) { this.mainEntry.savedBlocks = blocks; return true; }
    this.blocks = blocks;
    this.reanchor();
    return true;
  }

  /** Keeps annotations anchored to where their quote is in the main blocks. */
  reanchor() {
    if (this.anns.length) {
      let moved = false;
      this.anns = this.anns.map((a) => {
        // Hop notes index a linked page's blocks, never these: they are not re-anchored.
        if (a.file || a.type === "general" || !a.quote) return a;
        const fits = (/** @type {number} */ i) => i >= 0 && i < this.blocks.length && (this.blocks[i].src.includes(a.quote) || plain(this.blocks[i].src).includes(a.quote));
        if (a.block !== null && fits(a.block)) return a.stale ? { ...a, stale: false } : a;
        // Nearest block that still holds the quote.
        let best = -1;
        for (let i = 0; i < this.blocks.length; i++) {
          if (fits(i) && (best < 0 || Math.abs(i - (a.block ?? i)) < Math.abs(best - (a.block ?? best)))) best = i;
        }
        moved = true;
        return best >= 0 ? { ...a, block: best, stale: false } : { ...a, block: null, stale: true };
      });
      if (moved) this.saveDraft();
    }
  }

  /** A link clicked in a Markdown block: a markdown file is shown in place (Back returns), anything else opens outside.
   *  @param {string} url @param {import("gpui-kit").Context} cx */
  followLink(url, cx) {
    const r = resolveDocLink(url, this.hopFile ?? this.file, this.req?.cwd ?? null);
    if (!r || r.kind === "anchor") return;
    if (r.kind === "open") {
      const target = r.target;
      cx.spawn(async () => { try { await exec("open", [target]); } catch { try { await exec("xdg-open", [target]); } catch {} } });
      return;
    }
    const path = r.path;
    cx.spawn(async (cx) => {
      let text = null;
      try { text = await readTextFile(path, { on: this.launch?.on ?? null }); } catch {}
      if (text === null) { notify({ title: "Peruse", body: `Can't open ${path}.`, level: "warning" }); return; }
      this.hopTo(path, text);
      cx.notify();
    });
  }

  /** Shows `path` (markdown) in place of the current page. @param {string} path @param {string} text */
  hopTo(path, text) {
    this.editing?.state.release();
    this.editing = null;
    const entry = { file: this.hopFile ?? this.file, savedBlocks: this.blocks };
    if (!this.hopped) this.mainEntry = entry;
    this.hops.push(entry);
    this.hopFile = path;
    this.pageSerial++;
    this.hovered = -1;
    this.blocks = splitBlocks(text);
    this.toTop();
  }

  /** Back to the main page from any depth. @param {import("gpui-kit").Context} cx */
  hopHome(cx) { while (this.hopped) this.hopBack(cx); }

  /** Back one page, at its top. @param {import("gpui-kit").Context} cx */
  hopBack(cx) {
    const e = this.hops.pop();
    if (!e) return;
    this.editing?.state.release();
    this.editing = null;
    this.blocks = e.savedBlocks;
    this.hopFile = this.hops.depth ? e.file : null;
    this.pageSerial++;
    if (!this.hops.depth) { this.mainEntry = null; this.reanchor(); }
    this.hovered = -1;
    this.toTop();
    cx.notify();
  }

  toTop() { this.docTarget = { top: true }; }

  /** Reads the file or the reply again. `manual`: the person asked (always replaces a reply).
 *  @param {import("gpui-kit").Context | null} cx @param {boolean} manual */
  async reloadContent(cx, manual) {
    let text = null;
    if (this.kind === "reply" && !this.id) {
      const t = this.target;
      if (!t) { text = ""; this.error = "No agent in this tab."; }
      else {
        const r = await readJson(`${appHome()}/data/peruse/replies/${safe(t)}.json`);
        if (r?.text) { text = r.text; this.replyAt = r.at; this.replySource = "hook"; }
        else {
          // No hook for this agent: its screen and recent history, as one block.
          try { text = (await hc(["read", t, "--lines", "400"])).stdout.replace(/\s+$/, ""); } catch { text = ""; }
          // One fenced chunk per blank-line-separated run, so each part is annotatable.
          text = text ? asMarkdown(text.replace(/```/g, "ˋˋˋ"), "screen.log") : "";
          this.replyAt = Date.now();
          this.replySource = "screen";
        }
        this.error = text ? null : "No reply yet.";
      }
      if (!manual && this.anns.length && this.text !== undefined && text !== this.text) { this.newer = true; cx?.notify(); return; }
    } else if (this.file) {
      const read = await fileText(this.file, (p) => readTextFile(p, { on: this.launch?.on ?? null }));
      this.error = read.error;
      text = read.text ?? this.text ?? "";
    } else return;
    this.newer = false;
    if (this.setContent(text ?? "") || manual) cx?.notify();
  }

  /** Settings saved anywhere (the settings screen, the CLI) apply to this open review.
 *  @param {import("gpui-kit").AsyncContext} cx */
  watchConfig(cx) {
    const dir = `${appHome()}/data/peruse`;
    cx.spawn(async (cx) => {
      let last = JSON.stringify(this.cfg);
      for (;;) {
        try { await watchFolder(dir); } catch { return; }
        const cfg = await readConfig();
        const now = JSON.stringify(cfg);
        if (now === last) continue;
        last = now;
        this.cfg = cfg;
        this.sz = scaler(cfg);
        cx.notify();
      }
    });
  }

  /** The ⚙ button: the settings screen in place of the document, and back.
 *  @param {import("gpui-kit").AsyncContext} cx */
  toggleSettings(cx) {
    // Whichever comes back in (the document or the settings) fades in.
    this.appear.forget("body");
    this.appear.forget("settings");
    if (this.settings) { this.settings.release(); this.settings = null; this.h.focus(); }
    else {
      if (this.editing) this.saveEdit(cx);
      this.approveMenu = false;
      this.settings = new Settings(null, cx, { onClose: () => {
        this.settings?.release(); this.settings = null; this.appear.forget("body"); this.h.focus(); cx.notify();
      } });
    }
    cx.notify();
  }

  /** @param {import("gpui-kit").AsyncContext} cx */
  watchSpool(cx) {
    cx.spawn(async (cx) => {
      for (;;) {
        try { await watchFolder(this.dir); } catch { return; }
        if (await this.refreshStatus()) { cx.notify(); this.closeSoon(cx); }
        else if (this.choice) await this.takeChoice(cx);
      }
    });
  }

  /** Fallback poll for the open file. Pauses while the window is hidden; one reload on return.
   *  @param {import("gpui-kit").AsyncContext} cx */
  pollContent(cx) {
    const gate = createGate();
    cx.timer.every(2000, (cx) => { if (gate.step(window()?.visible ?? false) === "resume") cx.spawn(async (cx) => this.reloadContent(cx, false)); });
    cx.timer.every(3000, (cx) => { if (!gate.paused) cx.spawn(async (cx) => this.reloadContent(cx, false)); });
  }

  /** @param {import("gpui-kit").AsyncContext} cx */
  watchFile(cx) {
    if (this.launch?.on) {
      this.pollContent(cx);
      return;
    }
    cx.spawn(async (cx) => {
      for (;;) {
        try { await watchFolder(dirOf(this.file)); } catch { this.pollContent(cx); return; }
        await this.reloadContent(cx, false);
      }
    });
  }

  /** Reopens the reply review whenever the agent's reply file changes.
 *  @param {import("gpui-kit").AsyncContext} cx */
  watchReplies(cx) {
    if (this.id) return;
    const dir = `${appHome()}/data/peruse/replies`;
    cx.spawn(async (cx) => {
      await fs.mkdir(dir, { recursive: true }).catch(() => {});
      for (;;) {
        try { await watchFolder(dir); } catch { return; }
        await this.reloadContent(cx, false);
      }
    });
  }

  async refreshStatus() {
    if (this.status !== "open") return false;
    const d = await readJson(`${this.dir}/decision.json`);
    if (d?.decision) { this.status = d.decision === "dismissed" ? "cancelled" : "sent"; this.sent = d; this.dropEditor(); return true; }
    if (await fs.exists(`${this.dir}/cancelled`)) {
      let why = "";
      try { why = (await fs.readFile(`${this.dir}/cancelled`, "utf8")).trim(); } catch {}
      this.status = "cancelled";
      this.sent = { decision: "cancelled", reason: why };
      this.dropEditor();
      return true;
    }
    return false;
  }

  saveDraft() {
    if (this.choice) { this.saveChoice(); return; }
    fs.writeFile(`${this.dir}/draft.json`, JSON.stringify(this.anns)).catch(() => {});
  }

  /** @param {import("./choice.js").ChoiceDraft | null} draft */
  newChoice(draft) {
    return new ChoiceForm(this.req?.questions ?? [], draft, { onChange: () => this.saveDraft(), refocus: () => this.h.focus() });
  }

  /** The form over what the inbox or the notch saved meanwhile (quick.js saveChoice), one save at a time. */
  saveChoice() {
    this.choiceSaves++;
    this.choiceSaving = this.choiceSaving.then(async () => {
      const mine = this.choice.toDraftCopy();
      let took = false; // something of another view's came along
      try {
        const there = await saveChoice(`${this.dir}/draft.json`, this.choice.qs, this.choiceBase, mine, { readText: (p) => readTextFile(p), writeText: writeTextFile });
        this.choiceBase = mine;
        took = JSON.stringify(there) !== JSON.stringify(mine);
      } catch {}
      this.choiceSaves--;
      if (took && this.appear.acx) await this.takeChoice(this.appear.acx);
    });
  }

  /** Takes in a draft that changed on disk, under what was changed here, unless a field has the keyboard.
   *  @param {import("gpui-kit").AsyncContext} cx */
  async takeChoice(cx) {
    const draft = (await readJson(`${this.dir}/draft.json`))?.choice, was = this.choice;
    if (!draft || this.status !== "open") return;
    const next = mergeDraft(was.qs, this.choiceBase, was.toDraft(), draft);
    if (JSON.stringify(next) === JSON.stringify(was.toDraft())) return;
    if (this.choiceSaves || was.typing) { cx.timer.after(500, (cx) => cx.spawn((cx) => this.takeChoice(cx))); return; }
    this.choiceBase = mergeDraft(was.qs, null, null, draft);
    this.choice = this.newChoice(next);
    Object.assign(this.choice, { fq: was.fq, fo: was.fo, compare: was.compare });
    was.release();
    cx.notify();
  }

  /** How the feedback is headed for this kind of review. */
  get framing() {
    /** @type {import("./types").ReviewKind} */
    const k = this.kind;
    const fb = this.cfg?.prompts?.feedback;
    const labels = fb ? { intro: fb.intro, sections: fb.sections } : undefined;
    if (k === "plan" || k === "reply") {
      const f = fb?.[k] ?? (k === "plan" ? { heading: "Plan Feedback", subject: "this plan" } : { heading: "Feedback on your last reply", subject: "your last reply" });
      return { heading: fillText(f.heading), subject: fillText(f.subject), labels };
    }
    const name = this.file ? base(this.file) : this.title;
    const path = this.file ? (this.file.startsWith(home()) ? "~" + this.file.slice(home().length) : this.file) : null;
    const f = (k === "doc" ? fb?.doc : null) ?? fb?.file
      ?? (k === "doc" ? { heading: "Notes on {name}", subject: "`{path}`" } : { heading: "Feedback on {name}", subject: "`{path}`" });
    // No file (an ask): the title, in quotes, stands in for the path.
    const vars = { name, path: path ?? this.title };
    const subject = path ? fillText(f.subject, vars) : `"${this.title}"`;
    return { heading: fillText(f.heading, vars), subject, labels };
  }

  /** The header title; it drags the shown page's file into a terminal (nothing when there is no file). */
  titleEl() {
    const file = this.hopped ? this.hopFile : this.file;
    const r = roles(theme());
    const el = div().id("pr-title").text_size(TYPE.title).font_semibold().text_color(r.ink).truncate().child(this.hopped ? base(this.hopFile) : this.title);
    if (file && /^(?:\/|[A-Za-z]:[\\/])/.test(file)) el.drag_paths([file], { on: this.launch?.on ?? null });
    return el;
  }

  /** Where hop-note groups are labelled from: the review's file, else absolute paths with home as `~`. */
  get where() { return { mainFile: this.file, home: home() }; }

  get feedback() { return toMarkdown(this.anns, this.framing, this.where); }

  /** The blocks of the page a note was made on, when that page is the one in hand (the main page, or the shown hop).
   *  @param {string | undefined} file @returns {import("./types").Block[]} */
  pageBlocks(file) { return file ? (file === this.hopFile ? this.blocks : []) : this.mainBlocks; }

  // ---- annotations -----------------------------------------------------------

  dropEditor() {
    this.editing?.state.release();
    this.editing = null;
    this.approveMenu = false;
  }

  /** Open the note editor: for `block` (null: a general note), a new `type`, or editing existing `ann`.
 *  @param {number | null} block @param {import("./types").Annotation["type"]} type
 *  @param {import("gpui-kit").Context} cx @param {import("./types").Annotation | null} [ann] */
  startEdit(block, type, cx, ann = null) {
    // A quick-decision form has no document to note on (the header hides Global there too).
    if (this.status !== "open" || type === "choice" || this.choice) return;
    this.editing?.state.release();
    const b = block === null ? null : this.blocks[block];
    const value = ann?.text ?? (type === "replace" && b ? b.src : "");
    const placeholder = type === "delete" ? "Why delete it? (optional)"
      : type === "replace" ? "What it should say instead"
      : type === "general" ? "Feedback on the plan as a whole" : "Your comment";
    const state = TextareaState.new({ placeholder: `${placeholder}…`, value, rows: 3 });
    state.set_auto_grow(3, 14);
    // The textarea's own bindings take ⌘Enter before our key handler sees it: it arrives as a submit.
    state.on("submit", (e, cx) => { if (e?.secondary) { this.lastKey = Date.now(); this.saveEdit(cx); } });
    // A note keeps the page it was made on; a new one belongs to the shown page (no file on the main page).
    this.editing = { ann: ann?.id ?? null, block, type, quote: ann?.quote ?? b?.src ?? null, state, seq: ++this.editSeq, file: ann ? ann.file : (this.hopFile ?? undefined) };
    this.selected = ann?.id ?? null;
    this.approveMenu = false;
    // Scroll in two steps (requests after this event's page changes, so they win): first the block, so you see what you
    // annotate, then the editor (a row of its own, rows.js), once its textarea has grown to its text. Each step scrolls
    // the least it can, so the second leaves the block in view whenever both fit.
    const seq = this.editing.seq;
    this.docTarget = block !== null && b ? { block } : { editor: seq };
    // A narrow window's sidebar overlays the document: get it out of the editor's way.
    if (this.width < WIDE && this.showSide) this.side = "0";
    cx.notify();
    cx.timer.after(30, (cx) => {
      if (this.editing?.state !== state) return; // cancelled or replaced meanwhile
      state.focus();
      // Prefilled text (a note being edited, a Replace): the caret goes after it (UTF-16 offsets, as JS lengths are).
      if (value) state.set_selected_range({ start: value.length, end: value.length });
      this.docTarget = { editor: seq };
      cx.notify();
    });
  }

  /** @param {import("gpui-kit").Context} cx */
  saveEdit(cx) {
    const e = this.editing;
    if (!e) return;
    const text = e.state.value();
    if (e.type !== "delete" && !text.trim()) { this.cancelEdit(cx); return; }
    if (e.type === "replace" && text.trim() === (e.quote ?? "").trim()) { this.cancelEdit(cx); return; }
    if (e.ann) {
      this.anns = this.anns.map((a) => (a.id === e.ann ? { ...a, text, quote: e.quote } : a));
    } else {
      const id = `n${++this.seq}`;
      this.anns.push({ id, block: e.block, type: e.type, quote: e.quote, text, created: Date.now(), ...(e.file ? { file: e.file } : {}) });
      this.selected = id;
    }
    e.state.release();
    this.editing = null;
    this.saveDraft();
    this.h.focus();
    cx.notify();
  }

  /** Opens the editor on note `a`, first showing the page it was made on: a hop note's file (from the main page one hop is
   *  pushed, from another page the stack becomes that one hop), or the main page. A hop note's unreadable file: a toast, no move.
   *  @param {import("./types").Annotation} a @param {import("gpui-kit").Context} cx */
  openNote(a, cx) {
    if (this.status !== "open") return;
    // startEdit scrolls to the editor; a choice answer has no editor, so it reveals its block.
    const openOn = (/** @type {import("./types").Annotation} */ n) => { if (n.type === "choice") this.reveal(n.block); else this.startEdit(n.block, n.type, cx, n); cx.notify(); };
    const file = a.file ?? null;
    if (file === this.hopFile) { openOn(a); return; }
    if (file === null) { this.hopHome(cx); openOn(this.anns.find((x) => x.id === a.id) ?? a); return; }
    cx.spawn(async (cx) => {
      let text = null;
      try { text = await readTextFile(file, { on: this.launch?.on ?? null }); } catch {}
      if (text === null) { notify({ title: "Peruse", body: `Can't open ${file}.`, level: "warning" }); return; }
      this.hopHome(cx);
      this.hopTo(file, text);
      openOn(this.anns.find((x) => x.id === a.id) ?? a);
    });
  }

  /** @param {import("gpui-kit").Context} cx */
  cancelEdit(cx) {
    this.editing?.state.release();
    this.editing = null;
    this.h.focus();
    cx.notify();
  }

  /** @param {string} id @param {import("gpui-kit").Context} cx */
  remove(id, cx) {
    this.anns = this.anns.filter((a) => a.id !== id);
    if (this.editing?.ann === id) this.cancelEdit(cx);
    if (this.selected === id) this.selected = null;
    this.saveDraft();
    cx.notify();
  }

  /** @param {import("gpui-kit").Context} cx */
  useCopied(cx) {
    const e = this.editing;
    if (!e || e.block === null) return;
    cx.spawn(async (cx) => {
      let text = "";
      try { text = (await exec("pbpaste", [])).stdout.trim(); } catch {}
      const src = this.blocks[e.block]?.src ?? "";
      if (!text) notify({ title: "Peruse", body: "The clipboard is empty: select part of the block, ⌘C, then try again.", level: "info" });
      else if (!src.includes(text) && !plain(src).includes(text)) notify({ title: "Peruse", body: "The copied text isn't in this block.", level: "warning" });
      else { e.quote = text; if (e.type === "replace" && e.state.value() === src) e.state.set_value(text); }
      cx.notify();
    });
  }

  /** A click on option `label` of the ```choice block `i`: one pick per block (several when it's `choice multi`).
 *  @param {number} i @param {string} label @param {import("gpui-kit").Context} cx */
  pickOption(i, label, cx) {
    if (this.status !== "open" || this.hopped) return;
    const b = this.blocks[i];
    if (b?.kind !== "choice") return;
    const prev = this.anns.find((a) => a.type === "choice" && a.block === i);
    const had = new Set(prev?.picked ?? []);
    if (b.multi) { if (had.has(label)) had.delete(label); else had.add(label); }
    else { const again = had.has(label); had.clear(); if (!again) had.add(label); }
    const picked = b.options.map((o) => o.label).filter((l) => had.has(l));
    if (!picked.length) this.anns = this.anns.filter((a) => a !== prev);
    else if (prev) this.anns = this.anns.map((a) => (a === prev ? { ...a, picked, text: picked.join(", "), quote: b.src } : a));
    else this.anns.push({ id: `n${++this.seq}`, block: i, type: "choice", quote: b.src, question: b.question, picked, text: picked.join(", "), created: Date.now() });
    this.saveDraft();
    cx.notify();
  }

  /** @param {import("gpui-kit").Context} cx */
  toggleSide(cx) {
    this.side = this.showSide ? "0" : "1";
    store.set("side", this.side);
    cx.notify();
  }

  get showSide() {
    if (this.side !== null) return this.side === "1";
    const pref = this.cfg?.ui?.sidebar ?? "auto";
    return pref === "auto" ? this.width >= WIDE : pref === "open";
  }

  // ---- decisions -------------------------------------------------------------

  /** Writes decision.json and starts the floating window's goodbye. Callers: the decision buttons,
 *  the choice form and the dismiss command.
 *  @param {"approve" | "deny" | "dismissed" | "answer" | "clarify" | "read"} decision @param {import("gpui-kit").Context} cx
 *  @param {{ feedback?: string; notes?: string } | { answers: Record<string, string>; notes?: Record<string, string> }
 *    | { asks?: Record<string, string>; picks?: Record<string, string> }} [extra] */
  async decide(decision, cx, extra = {}) {
    if (this.status !== "open") return;
    if (!(await fs.exists(`${this.dir}`))) return;
    const d = { decision, at: Date.now(), ...extra };
    try {
      // Create-only: the first writer wins (the notch, the inbox and the web page write this file too).
      await writeTextFile(`${this.dir}/decision.json`, JSON.stringify(d), null);
    } catch (e) {
      // Already decided: show that outcome instead.
      if (await this.refreshStatus()) { cx.notify(); this.closeSoon(cx); }
      else notify({ title: "Peruse", body: `Could not send: ${e?.message ?? e}`, level: "error" });
      return;
    }
    this.status = "sent";
    this.sent = d;
    this.dropEditor();
    // No toast: this view shows the result card itself (renderResult) before it closes.
    cx.notify();
    if (decision === "dismissed") return;
    if (decision === "read") { if (this.floating) cx.timer.after(900, () => this.closeWindow()); return; }
    this.closeSoon(cx);
  }

  /** Send mode: type the feedback into the agent's terminal, then start a fresh round.
 *  @param {import("gpui-kit").Context} cx */
  send(cx) {
    if (this.status !== "open" || this.mode !== "send" || this.sending) return;
    if (this.editing) this.saveEdit(cx);
    if (!this.anns.length) { this.hopHome(cx); this.startEdit(null, "general", cx); return; }
    const to = this.target;
    const agent = agents().find((a) => a.address === to);
    if (!to) { this.saveNotes(cx); return; }
    if (agent?.status === "blocked") {
      notify({ title: "Peruse", body: `${this.agentName} is waiting on a prompt. Answer it first, then send.`, level: "warning" });
      return;
    }
    const md = this.feedback;
    this.sending = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let r = null, err = null;
      try { r = await exec("hc", ["send", to, md], { timeout: 120000 }); } catch (e) { err = e?.message ?? String(e); }
      this.sending = false;
      if (err || r?.code !== 0) {
        notify({ title: "Peruse", body: `Could not send: ${err ?? (r?.stderr || r?.stdout || "hc send failed").trim()}`, level: "error" });
        cx.notify();
        return;
      }
      this.lastSent = { at: Date.now(), md, to, count: this.anns.length };
      fs.writeFile(`${this.dir}/sent.json`, JSON.stringify(this.lastSent)).catch(() => {});
      this.anns = [];
      this.selected = null;
      this.saveDraft();
      cx.notify(); // the sent card (renderSent) says so: no toast
    });
  }

  /** No agent to send to: append the notes to <file>.notes.md beside the file (no file: copy them), then start a
   *  fresh round, as a send does. @param {import("gpui-kit").Context} cx */
  saveNotes(cx) {
    if (!this.anns.length || this.sending) return;
    if (!this.file) { this.copyFeedback(cx); return; }
    const md = this.feedback;
    const to = `${this.file}.notes.md`;
    this.sending = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let prev = "";
      try { prev = await fs.readFile(to, "utf8"); } catch {}
      const stamp = new Date().toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
      const entry = `## ${stamp}\n\n${md.trim()}\n`;
      let err = null;
      try { await fs.writeFile(to, prev ? `${prev.replace(/\s*$/, "")}\n\n${entry}` : `# Notes on ${base(this.file)}\n\n${entry}`); }
      catch (e) { err = e?.message ?? String(e); }
      this.sending = false;
      if (err) { notify({ title: "Peruse", body: `Could not save the notes: ${err}`, level: "error" }); cx.notify(); return; }
      this.lastSent = { at: Date.now(), md, to: null, count: this.anns.length, savedTo: to };
      fs.writeFile(`${this.dir}/sent.json`, JSON.stringify(this.lastSent)).catch(() => {});
      this.anns = [];
      this.selected = null;
      this.saveDraft();
      cx.notify(); // the sent card (renderSent) says so: no toast
    });
  }

  /** Done reading: a document with nothing (more) to send is marked read and leaves "Needs you" in the inbox.
   *  @param {import("gpui-kit").Context} cx */
  done(cx) {
    if (this.status !== "open" || this.mode !== "send") return;
    if (this.editing || this.anns.length) {
      notify({ title: "Peruse", body: "Send or delete your notes first, then mark it read.", level: "info", timeout: 2500 });
      return;
    }
    if (!this.id) { this.closeWindow(); return; }
    cx.spawn(async (cx) => this.decide("read", cx));
  }

  /** A choice: send the answers once every question has one.
 *  @param {import("gpui-kit").Context} cx */
  submitChoice(cx) {
    if (this.status !== "open" || !this.choice) return;
    const f = this.choice;
    if (!f.complete) {
      const i = f.firstOpen;
      if (i >= 0) { f.fq = i; f.fo = 0; }
      notify({ title: "Peruse", body: `Answer every question first (${f.answered} of ${f.qs.length} answered).`, level: "info", timeout: 2500 });
      cx.notify();
      return;
    }
    const r = f.result();
    cx.spawn(async (cx) => this.decide("answer", cx, r));
  }

  /** Explain first: no answer; the questions go back to the agent with what's unclear, and it explains them in a
   *  document (bridge.mjs clarifyText). Needs nothing answered. @param {import("gpui-kit").Context} cx */
  clarify(cx) {
    if (this.status !== "open" || !this.choice) return;
    const r = this.choice.clarifyResult();
    cx.spawn(async (cx) => this.decide("clarify", cx, r));
  }

  /** The Approve decision. `mode`: "notes" approves with the notes, "discard" drops them; a bare Approve
 *  with notes opens the menu. @param {import("gpui-kit").Context} cx @param {"notes" | "discard" | null} [mode] */
  approve(cx, mode = null) {
    if (this.choice) { this.submitChoice(cx); return; }
    if (this.status !== "open" || this.mode !== "decision") return;
    if (this.editing) this.saveEdit(cx);
    // With notes, a bare Approve asks how (the menu): it never drops them on its own.
    if (this.anns.length && !mode) { this.approveMenu = true; cx.notify(); return; }
    this.approveMenu = false;
    const n = this.cfg?.prompts?.notes?.[this.kind === "plan" ? "plan" : "other"]
      ?? (this.kind === "plan" ? { heading: "Implementation notes", intro: "Notes on the approved plan:" } : { heading: "Notes", intro: "Approved, with these notes:" });
    const notes = mode === "notes" ? toMarkdown(this.anns, { heading: fillText(n.heading), intro: fillText(n.intro), labels: this.framing.labels }, this.where) : "";
    cx.spawn(async (cx) => this.decide("approve", cx, notes ? { notes } : {}));
  }

  /** @param {import("gpui-kit").Context} cx */
  deny(cx) {
    if (this.choice) { this.submitChoice(cx); return; }
    if (this.mode === "send") { this.send(cx); return; }
    if (this.status !== "open") return;
    if (this.editing) this.saveEdit(cx);
    if (!this.anns.length) { this.hopHome(cx); this.startEdit(null, "general", cx); return; }
    this.approveMenu = false;
    const feedback = this.feedback;
    cx.spawn(async (cx) => this.decide("deny", cx, { feedback }));
  }

  // ⌘Enter / ⌘⇧Enter, from the key handler or a bound command; a chord seen twice runs once.
  dedupe() {
    const now = Date.now();
    if (now - this.lastKey < 250) return false;
    this.lastKey = now;
    return true;
  }

  /** @param {import("gpui-kit").Context} cx */
  submitKey(cx) {
    if (!this.dedupe()) return;
    if (this.choice) { this.submitChoice(cx); return; }
    if (this.editing) this.saveEdit(cx);
    else if (!this.approveMenu) this.deny(cx);
  }

  /** @param {import("gpui-kit").Context} cx */
  approveKey(cx) {
    if (this.mode !== "decision" || !this.dedupe()) return;
    if (this.choice) { this.submitChoice(cx); return; }
    if (this.approveMenu) this.approve(cx, "notes");
    else this.approve(cx);
  }

  /** @param {import("gpui-kit").Context} cx */
  copyFeedback(cx) {
    const md = this.feedback;
    if (!md) return;
    cx.spawn(async () => {
      const tmp = `${this.dir}/.clip.md`;
      await fs.writeFile(tmp, md);
      await exec("sh", ["-c", 'pbcopy < "$1"', "sh", tmp]);
      notify({ title: "Peruse", body: "Feedback copied.", level: "success", timeout: 2000 });
    });
  }

  // ---- view ------------------------------------------------------------------

  get agent() { const t = this.target; return t ? agents().find((a) => a.address === t) ?? null : null; }
  get agentName() {
    return this.agent?.program?.name ?? AGENT_NAMES[this.req?.agent] ?? AGENT_NAMES[this.req?.parent?.app] ?? "The agent";
  }

  /** The agent that asked (bridge reviews) or that feedback goes to: where it is, and whether it still runs. */
  get parent() {
    const live = this.agent;
    const saved = this.req?.parent ?? null;
    return {
      terminal: this.target,
      live: !!live,
      ended: !!this.req && !live,
      space: live?.space_name ?? saved?.space_name ?? null,
      tab: live?.tab_name ?? saved?.tab_name ?? null,
      title: live?.title ?? null,
    };
  }

  /** Key handler (on_key_down, and the focus handle's bindings). `e.keystroke` has ctrl- read as cmd-.
 *  @param {import("gpui-kit").KeyEvent} e @param {import("gpui-kit").Context} cx */
  onKey(e, cx) {
    if (this.settings) return; // the settings screen has its own keys
    const k = e.keystroke.replace(/^ctrl-/, "cmd-");
    if (this.choice && this.status === "open" && this.choice.onKey(k, cx)) { cx.stop_propagation(); cx.notify(); return; }
    if (this.choice && this.status === "open" && !this.choice.typing && (k === "?" || k === "shift-?" || k === "shift-/")) {
      this.clarify(cx); cx.stop_propagation(); return;
    }
    if (k === "escape") {
      if (this.editing) this.cancelEdit(cx);
      else if (this.approveMenu) { this.approveMenu = false; cx.notify(); }
      else if (this.selected) { this.selected = null; cx.notify(); }
      else if (this.floating) this.later();
      else return;
    } else if (k === "cmd-enter") this.submitKey(cx);
    else if (k === "cmd-shift-enter") this.approveKey(cx);
    else return;
    cx.stop_propagation();
  }

  /** @param {import("gpui-kit").Context} cx @returns {import("gpui-kit").Element} */
  render(cx) {
    if (this.launcher) return div().id("launcher").size_full()
      .on_size_change((size) => { if (!this.winSize) { this.winSize = size; this.onSized?.(); } });
    if (this.arrivalPill) return this.arrivalPill.render(cx);
    if (this.settingsWindow) return withFont(div().size_full(), this.settingsWindow.saved).child(this.settingsWindow.render(theme()));
    if (this.inbox) return this.inbox.render(cx);
    const t = theme();
    // A floating (or quietly arrived) window drops in on a spring; leaving, it lifts away fast (ease-in).
    const enters = this.gentle || this.floating;
    const shown = !this.leaving && (!enters || this.appear.is("root"));
    const root = withFont(v_flex(), this.cfg).id("review").relative().track_focus(this.h).size_full().bg(t.canvas).text_color(t.foreground)
      .on_size_change((size, cx) => { if (Math.abs(size.width - this.width) > 1) { this.width = size.width; cx.notify(); } })
      .on_key_down((e, cx) => this.onKey(e, cx))
      .when(enters, (el) => floatIn(el, shown, this.leaving))
      // Clicks that land outside text and the editor give the keyboard back to the review.
      .on_mouse_down("left", () => this.h.focus());
    // The frame (header, ✕) draws straight away; only the body waits for load().
    if (this.status === "loading") return root.child(this.renderHeader(t))
      .child(div().flex_1().min_h(0).flex().items_center().justify_center()
        .when(this.floating, (el) => el.on_mouse_down("left", (_e, cx) => { this.h.focus(); cx.stop_propagation(); }))
        .child(div().text_size(13).text_color(t.dim).child("Loading…")));
    if (!this.req && !this.launch) return root.items_center().justify_center().child(div().text_size(13).text_color(t.muted).child(this.error ?? "Nothing to review."));
    const wide = this.width >= WIDE;
    const side = this.showSide;
    if (this.settings) return root.child(this.renderHeader(t))
      .child(fadeIn(div().flex_1().min_h(0), this.appear.is("settings"), 6, SOFT, { spring: SPRING_SNAPPY }).child(this.settings.render(t)));
    // The sidebar stays drawn and slides: its width eases between 0 and its own.
    const sw = this.cfg?.ui?.sidebarWidth ?? 320;
    const drawer = motionNow().to(div().id("pr-side-drawer").flex_none().h_full().overflow_hidden().w(side ? sw : 0), "width", SOFT)
      .child(this.renderSide(t));
    return root
      .child(this.renderHeader(t))
      .child(fadeIn(h_flex().flex_1().min_h(0), this.appear.is("body"), 8, SOFT, { spring: SPRING_SNAPPY, delay: 40 })
        // A floating window drags by its header only: presses in the body stay here.
        .when(this.floating, (el) => el.on_mouse_down("left", (_e, cx) => { this.h.focus(); cx.stop_propagation(); }))
        .child(this.renderDoc(t))
        .when(wide && !this.choice, (el) => el.child(drawer))
        .when(!wide && !this.choice, (el) => el.child(div().absolute().top(0).right(0).bottom(0).when(side, (e) => e.shadow_lg()).child(drawer))));
  }

  /** @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  renderHeader(t) {
    const r = roles(t);
    const p = this.agent?.program;
    const ic = p?.icon
      ? (p.tint ? svg(p.icon).size(18).flex_none().text_color(/** @type {import("gpui-kit").Color} */ (p.color ?? r.ink)) : image(p.icon).w(18).h(18).flex_none())
      : div().w(16).h(16).rounded(4).bg(r.line).flex_none();
    const open = this.status === "open";
    const loading = this.status === "loading";
    const n = this.anns.length;
    const compact = this.width > 0 && this.width < 720;
    const d = this.sent?.decision;
    const sendMode = this.mode === "send";
    const plan = this.kind === "plan";
    // Status colour: primary while it waits on you, ok once settled, amber when changes went back, grey when closed.
    const [stColor, stLabel] = /** @type {[import("gpui-kit").Color, string]} */ (loading ? [r.ink3, "Loading…"] : open
      ? (sendMode
        ? (this.sending ? [r.working, "Sending…"]
          : n ? [r.primary, "Ready to send"]
          : this.lastSent ? [r.ok, `${this.lastSent.savedTo ? "Saved" : "Sent"} ${ago(this.lastSent.at)}${ago(this.lastSent.at) === "just now" ? "" : " ago"}`]
          : [r.ink3, this.target ? "Annotate, then send" : this.file ? "Annotate, then save" : "Annotate, then copy"])
        : [r.primary, this.req?.created && ago(this.req.created) !== "just now" ? `Waiting ${ago(this.req.created)}` : this.choice ? "Waiting for your answer" : "Awaiting your review"])
      : d === "approve" ? [r.ok, "Approved"] : d === "answer" ? [r.ok, "Answered"] : d === "clarify" ? [r.comment, "Sent back to explain"] : d === "read" ? [r.ok, "Read"] : d === "deny" ? [r.comment, plan ? "Changes requested" : "Feedback sent"] : [r.ink3, "Closed"]);
    const tabAgents = sendMode && (!this.id || this.openToTab) ? this.tabAgents : [];
    const counts = ["comment", "delete", "replace", "general"].map((k) => [k, this.anns.filter((a) => a.type === k).length]).filter(([, c]) => c);
    const sep = () => div().flex_none().text_color(r.ink3).child("·");

    // The primary group: what finishes this review.
    /** @type {import("gpui-kit").Element[]} */
    const primary = [];
    if (open && this.choice) primary.push(btn("pr-clarify", t, { ic: "help", label: compact ? null : "Explain first",
      kbd: compact ? null : "?", tooltip: `Not sure? Send it back: ${this.agentName} explains the options and trade-offs in a document, then you pick there`,
      onClick: (cx) => this.clarify(cx) }));
    if (open && this.choice) primary.push(btn("pr-submit", t, { ic: "send", label: compact ? "Submit" : "Submit answer",
      variant: "solid", kbd: compact ? null : "⌘↵", disabled: !this.choice.complete,
      tooltip: this.choice.complete ? `Send your answer to ${this.agentName}` : "Answer every question first",
      onClick: (cx) => this.submitChoice(cx) }));
    if (open && !this.choice) {
      if (sendMode && !!this.id && !n && !this.editing) primary.push(btn("pr-done", t, { ic: "check", label: compact ? null : "Done reading",
        tooltip: "Nothing to send: mark it read (it moves to Resolved in the inbox)", onClick: (cx) => this.done(cx) }));
      if (sendMode && this.target) primary.push(btn("pr-send", t, { ic: "send", label: this.sending ? "Sending…" : compact ? "Send" : `Send to ${this.agentName}`,
        variant: "solid", kbd: compact ? null : "⌘↵", disabled: !n || this.sending, onClick: (cx) => this.send(cx) }));
      if (sendMode && !this.target) primary.push(btn("pr-send", t, { ic: this.file ? "check" : "copy",
        label: this.sending ? "Saving…" : this.file ? (compact ? "Save" : "Save notes") : (compact ? "Copy" : "Copy notes"),
        variant: "solid", kbd: compact ? null : "⌘↵", disabled: !n || this.sending,
        tooltip: this.file ? `No agent in this tab: add your notes to ${base(this.file)}.notes.md` : "No agent in this tab: copy your notes as markdown",
        onClick: (cx) => this.send(cx) }));
      if (!sendMode) primary.push(...this.renderDecision(t, compact));
    }

    return h_flex().id("pr-head").relative().h(52).flex_none().pl(16).pr(10).gap(12).items_center().bg(r.chrome)
      .border_b_1().border_color(r.line)
      .child(ic)
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().gap(8).items_center().min_w(0)
          .when(this.hopped, (el) => el.child(div().flex_none().on_mouse_down("left", stopPress)
            .child(btn("pr-back", t, { label: "← Back", tooltip: "Back to the previous page", onClick: (cx) => this.hopBack(cx) }))))
          .child(this.titleEl())
          .when(!!this.req?.version && this.kind !== "file", (el) => el.child(div().flex_none().text_size(TYPE.xs).text_color(r.ink3).child(`v${this.req.version}`)))
          .when(this.newer, (el) => el.child(div().flex_none().on_mouse_down("left", stopPress).child(pressable(fadeIn(h_flex().id("pr-newer"), this.appear.is(`newer-${this.text?.length ?? 0}`), 0, QUICK)
            .flex_none().h(20).px(7).gap(4).rounded(RADIUS.control).items_center().text_size(TYPE.xs).font_medium()
            .bg(tint(r.primary, FILL)).text_color(r.primary).cursor_pointer().hover((s) => s.bg(tint(r.primary, FILL_HOVER)))
            .tooltip("A newer reply arrived. Load it (your annotations stay where their quote still fits)")
            .on_click((_e, cx) => { cx.spawn(async (cx) => this.reloadContent(cx, true)); }))
            .child(icon("refresh", 10)).child("Newer reply")))))
        .child(h_flex().gap(6).items_center().text_size(TYPE.xs).text_color(r.ink3).min_w(0)
          .child(dot(stColor, false, 6))
          .child(div().flex_none().text_color(open ? r.ink2 : stColor).child(stLabel))
          .when(!loading, (el) => el.child(sep()).child(this.renderParent(t, sendMode, tabAgents, compact)))
          .when(!loading && !compact && counts.length > 0, (el) => el.child(sep())
            .children(counts.map(([k, c]) => h_flex().flex_none().gap(3).items_center().text_color(kindColor(/** @type {"comment" | "delete" | "replace" | "general"} */ (k), t))
              .child(icon(KINDS[/** @type {"comment" | "delete" | "replace" | "general"} */ (k)].icon, 11)).child(String(c)))))
          .when(!!this.choice && open && !compact, (el) => el.child(sep())
            .child(div().flex_none().child(`${this.choice.answered} of ${plural(this.choice.qs.length, "question")} answered`)))))
      // Controls keep their presses (a floating window drags by the rest of the header).
      .child(h_flex().relative().flex_none().gap(2).items_center().on_mouse_down("left", stopPress)
        // Quiet tools: icon only, named by their tooltips.
        .when(open && !this.choice, (el) => el
          .child(btn("pr-general", t, { ic: "globe", tooltip: "Global comment", onClick: (cx) => this.startEdit(null, "general", cx) }))
          .child(btn("pr-copy", t, { ic: "copy", tooltip: "Copy feedback as markdown", disabled: !n, onClick: (cx) => this.copyFeedback(cx) }))
          .when(sendMode && (this.kind === "reply" || !!this.file), (el) => el.child(btn("pr-refresh", t, { ic: "refresh",
            tooltip: this.kind === "reply" ? "Load the latest reply" : "Reload the file", onClick: (cx) => { cx.spawn(async (cx) => this.reloadContent(cx, true)); } })))
          // HTML: the styled page (CSS, scripts) in the system browser; this pane draws only its structure.
          .when(this.mainIsHtml && !this.launch?.on && !!this.file?.startsWith("/"), (el) => el.child(btn("pr-browser", t, { ic: "globe",
            tooltip: "Open in browser (with its styles)", onClick: (cx) => {
              // open_url takes only http(s), so a local file goes to the system's opener.
              const f = /** @type {string} */ (this.file);
              cx.spawn(async () => { try { await exec("open", [f]); } catch { try { await exec("xdg-open", [f]); } catch {} } });
            } }))))
        .when(!loading && !this.settings && !this.choice, (el) => el.child(btn("pr-side-toggle", t, { ic: "sidebar", active: this.showSide, tooltip: "Annotations", onClick: (cx) => this.toggleSide(cx) })))
        .when(!loading, (el) => el.child(btn("pr-settings", t, { ic: "settings", active: !!this.settings, tooltip: this.settings ? "Back to the review" : "Settings", onClick: (cx) => this.toggleSettings(cx) })))
        .when(primary.length > 0, (el) => el.child(div().w(1).h(18).mx(8).bg(r.line).flex_none())
          .child(h_flex().flex_none().gap(8).items_center().children(primary)))
        .when(this.floating, (el) => el.child(div().w(4)).child(btn("pr-close", t, { ic: "x",
          tooltip: open && this.id ? "Later: keep it in the review inbox (esc)" : "Close (esc)", onClick: () => this.later() }))));
  }

  /** Request changes · Approve, by state (see the top of this file):
   *    writing a note   both wait (dimmed) until it's saved or cancelled
   *    no notes         Approve leads (solid green); Request changes is quiet (it starts a global comment)
   *    notes            Request changes leads (solid primary, ⌘↵); Approve is "Approve with notes" (tinted green)
   *  Approve always carries a ▾: approve with notes / discard them, and Dismiss (stop waiting here).
   *  @param {import("./types").Theme} t @param {boolean} compact @returns {import("gpui-kit").Element[]} */
  renderDecision(t, compact) {
    const r = roles(t);
    const plan = this.kind === "plan";
    const n = this.anns.length;
    const writing = !!this.editing;
    const wait = writing ? "Save or cancel the note first" : null;
    const deny = btn("pr-deny", t, { label: plan ? (compact ? "Changes" : "Request changes") : (compact ? "Feedback" : "Send feedback"),
      variant: n ? "solid" : "ghost", kbd: compact || !n ? null : "⌘↵", disabled: writing,
      tooltip: wait ?? (n ? null : `Add a global comment, then send it${plan ? " to revise the plan" : ""}`),
      onClick: (cx) => this.deny(cx) });
    const okLabel = plan ? "Approve" : "Looks good";
    const variant = n ? "tinted" : "solid";
    const main = btn("pr-approve", t, { ic: "check", label: n && !compact ? `${okLabel} with notes` : okLabel, variant, color: r.ok, split: true,
      kbd: compact || n ? null : "⌘⇧↵", disabled: writing,
      tooltip: wait ?? (n ? `${okLabel}, and send your ${plural(n, "note")} for ${this.agentName} to follow` : null),
      onClick: (cx) => this.approve(cx, n ? "notes" : null) });
    const arrow = (/** @type {boolean} */ open) => chevron("pr-approve-more", t, { variant, color: r.ok, disabled: writing, open, tooltip: writing ? wait : "More" });
    if (writing) return [deny, h_flex().flex_none().items_center().child(main).child(arrow(false))];
    const menu = Popover.new("pr-approve-menu").anchor("top_right")
      .open(this.approveMenu)
      .on_open_change((/** @type {boolean} */ open, cx) => { this.approveMenu = open; if (!open) this.appear.forget("approve-menu"); cx.notify(); })
      .trigger(arrow(this.approveMenu))
      .content(this.renderApproveMenu(t, okLabel));
    return [deny, h_flex().flex_none().items_center().child(main).child(menu)];
  }

  /** @param {import("./types").Theme} t @param {string} okLabel @returns {import("gpui-kit").Element} */
  renderApproveMenu(t, okLabel) {
    const r = roles(t);
    const n = this.anns.length;
    const shown = this.approveMenu && this.appear.is("approve-menu");
    /** One menu row. `k`: its keystroke, when it has one.
     *  @param {string} id @param {string} ic @param {import("gpui-kit").Color} color @param {string} title
     *  @param {string} sub @param {string | null} k @param {(cx: import("gpui-kit").Context) => void} act */
    const item = (id, ic, color, title, sub, k, act) => pressable(h_flex().id(id).gap(10).px(10).py(8).items_start().rounded(RADIUS.control).cursor_pointer()
      .hover((s) => s.bg(r.sunken))
      .on_click((_e, cx) => { this.approveMenu = false; act(cx); }))
      .child(div().pt(1).text_color(color).child(icon(ic, 14)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().text_size(TYPE.sm).font_medium().text_color(r.ink).child(title))
        .child(div().text_size(TYPE.xs).text_color(r.ink3).whitespace_normal().child(sub)))
      .when(!!k, (el) => el.child(div().pt(1).text_size(TYPE.xs).text_color(r.ink3).child(k)));
    const rule = () => div().mx(8).my(2).h(1).bg(r.line);
    const list = v_flex().id("pr-approve-list").w_full().p(4).gap(1).rounded(RADIUS.card).bg(r.popover).border_1().border_color(r.line).shadow_sm()
      // The menu has the keyboard while it's open: ⌘⇧↵ again approves with the notes.
      .on_key_down((e, cx) => {
        const k = e.keystroke.replace(/^ctrl-/, "cmd-");
        if (k === "cmd-shift-enter" && this.dedupe()) { this.approve(cx, n ? "notes" : null); cx.stop_propagation(); }
      })
      .when(n > 0, (el) => el
        .child(item("pr-am-notes", "check", r.ok, `${okLabel} with notes`,
          `${this.agentName} gets your ${plural(n, "note")} to follow${this.kind === "plan" ? " while implementing" : ""}.`, "⌘⇧↵", (cx) => this.approve(cx, "notes")))
        .child(item("pr-am-discard", "trash", r.ink2, `${okLabel}, discard ${plural(n, "note")}`,
          "Your notes are dropped and not sent.", null, (cx) => this.approve(cx, "discard")))
        .child(rule()))
      .child(item("pr-am-dismiss", "x", r.ink2, "Dismiss",
        `Stop waiting here: ${this.agentName} falls back to its own prompt.`, null, (cx) => this.dismiss(cx)));
    return fadeIn(v_flex().mt(4).w(280), shown, -4, QUICK).child(list);
  }

  /** Who asked for this review (or who feedback goes to), and where that agent is. Click: go to it. */
  /** @param {import("./types").Theme} t @param {boolean} sendMode @param {import("herdr").AgentInfo[]} tabAgents
   *  @param {boolean} compact @returns {import("gpui-kit").Element} */
  renderParent(t, sendMode, tabAgents, compact) {
    const r = roles(t);
    const par = this.parent;
    if (sendMode && !par.terminal) return div().flex_none().child("No agent in this tab");
    const where = [par.space, par.tab].filter(Boolean).join(" › ");
    const tip = [par.title, par.ended ? "This agent is no longer running." : "Go to this agent"].filter(Boolean).join("\n");
    const label = h_flex().gap(5).items_center().min_w(0)
      .child(div().flex_none().text_color(par.ended ? r.ink3 : r.ink2).child(`${(this.id && !this.openToTab) || !sendMode ? "from" : "to"} ${this.agentName}`))
      .when(!!where && !compact, (el) => el.child(div().flex_none().child("·"))
        .child(div().min_w(0).truncate().child(where)))
      .when(par.ended, (el) => el.child(div().flex_none().italic().child("(ended)")));
    const go = h_flex().id("pr-parent").min_w(0).gap(4).items_center().px(4).rounded(4).tooltip(tip).child(label)
      .when(par.live, (el) => pressable(el.cursor_pointer().hover((s) => s.bg(r.sunken))
        .on_click(() => run("agent.focus", { terminal: par.terminal }))));
    return h_flex().min_w(0).gap(2).items_center().on_mouse_down("left", stopPress)
      .child(go)
      .when(tabAgents.length > 1, (el) => el.child(pressable(div().id("pr-target").flex_none().h(18).px(4).rounded(4).flex().items_center()
        .cursor_pointer().text_size(9).text_color(r.ink2).hover((s) => s.bg(r.sunken).text_color(r.ink))
        .tooltip("Send to another agent in this tab").on_click((_e, cx) => this.cycleTarget(cx))).child("▾")));
  }

  /** The reading column: every child of the scroll area sits in one, so blocks and the open editor are direct
   *  children that scroll_to_item reaches (their indices: rows.js). @param {import("gpui-kit").Element} el @returns {import("gpui-kit").Element} */
  column(el) {
    const narrow = this.width > 0 && this.width < 640;
    return el.w_full().max_w(this.cfg?.ui?.contentWidth ?? 720).mx_auto().pl(narrow ? 4 : 12).pr(narrow ? 12 : 36);
  }

  /** Brings block `i` into view (a sidebar click on its note). @param {number | null} i */
  reveal(i) {
    if (i === null || i < 0) return;
    this.docTarget = { block: i };
  }

  /** Runs the pending scroll request once, against this render's rows, if it still names something on the page.
   *  @param {{ editor: number | null, block: (i: number) => number }} rows */
  flushDocTarget(rows) {
    const t = this.docTarget;
    if (!t) return;
    this.docTarget = null;
    const index = "top" in t ? 0
      : "block" in t ? (t.block < this.blocks.length && !this.choice ? rows.block(t.block) : null)
      : this.editing?.seq === t.editor ? rows.editor : null;
    if (index === null) return;
    try { this.docScroll.scroll_to_item(index); } catch {}
  }

  /** @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  renderDoc(t) {
    const r = roles(t);
    const open = this.status === "open";
    const general = notesForPage(this.anns, this.hopFile).filter((a) => a.type === "general");
    const editingGeneral = this.editing?.type === "general";
    const narrow = this.width > 0 && this.width < 640;
    const words = this.blocks.reduce((n, b) => n + plain(b.src).split(/\s+/).filter(Boolean).length, 0);
    const steps = this.blocks.filter((b) => b.kind === "item").length;
    const sections = this.blocks.filter((b) => b.kind === "heading").length;
    const readSize = this.cfg?.ui?.textSize > 0 ? this.cfg.ui.textSize : TYPE.read;
    const facts = [
      DOC_LABEL[this.kind] ?? "Document",
      ...(this.choice ? [plural(this.choice?.qs.length ?? 0, "question"), "1–9 pick · tab next · ⌘↵ submit"] : [
        sections > 0 ? plural(sections, "section") : null,
        steps > 0 ? plural(steps, "step") : null,
        this.cfg?.ui?.readingTime !== false ? `${Math.max(1, Math.round(words / 230))} min read` : null,
      ]),
    ].filter(Boolean);
    if (!general.length && !editingGeneral) this.appear.forget("general-card");
    const g = kindColor("general", t);
    const shownFile = this.hopFile ?? this.file;
    const head = this.column(v_flex()).pt(narrow ? 14 : 28).pb(12).gap(14)
      .when(!open, (el) => el.child(this.renderResult(t)))
      .when(open && this.mode === "send" && !!this.lastSent && !this.anns.length, (el) => el.child(this.renderSent(t)))
      .child(v_flex().pl(32).gap(3)
        .child(div().text_size(this.sz(TYPE.xs)).text_color(r.ink3).child(facts.join("  ·  ")))
        .when(!!shownFile, (el) => el.child(div().min_w(0).truncate().text_size(this.sz(TYPE.xs)).text_color(r.ink3).child(
          shownFile.startsWith(home()) ? "~" + shownFile.slice(home().length) : shownFile)))
        .when(this.kind === "reply" && this.replySource === "screen", (el) => el.child(div().text_size(this.sz(TYPE.xs)).text_color(r.ink3)
          .tooltip("This agent doesn't report its replies, so this is its screen and recent history").child("Read from the screen"))))
      .when(general.length > 0 || editingGeneral, (el) => el.child(div().pl(32).child(fadeIn(v_flex(), this.appear.is("general-card"), 0, INSTANT).gap(8)
        .child(h_flex().gap(6).items_center().text_size(this.sz(TYPE.xs)).font_medium().text_color(r.ink2)
          .child(kindIcon("globe", g, 12)).child(this.kind === "plan" ? "On the whole plan" : "On the whole document"))
        .children(general.map((a) => this.renderNote(a, t))))))
      .when(!!this.choice, (el) => el.child(motionNow().to(div().w_full().opacity(open ? 1 : 0.6), "opacity", SOFT)
        .when(this.choice?.qs.length === 0, (e) => e.child(div().py(30).text_center().text_size(this.sz(TYPE.md)).text_color(r.ink3).child("No questions to answer.")))
        .child(this.choice ? this.choice.render(t, { open, sz: this.sz, narrow }) : div())))
      .when(!this.choice && !this.blocks.length, (el) => el.child(div().py(30).text_center().text_size(this.sz(TYPE.md)).text_color(r.ink3).whitespace_normal()
        .child(this.error ?? (this.kind === "reply" ? `No reply from ${this.agentName} yet. It appears here after its next turn.` : "Nothing to review."))));
    // The page is the canvas itself: no card, no ribbon. Dims (gently) once the review is decided.
    const rowList = [head, ...(this.choice ? [] : this.blocks.map((b, i) => motionNow().to(this.column(div()).text_size(readSize)
      .opacity(open ? 1 : 0.6), "opacity", SOFT).child(this.renderBlock(b, i, t))))];
    const rows = docRows(this.editing, this.choice ? 0 : this.blocks.length);
    if (rows.editor !== null) rowList.splice(rows.editor, 0, this.renderEditorRow(t, readSize));
    this.flushDocTarget(rows);
    return v_flex().id("pr-doc").relative().flex_1().min_w(0).h_full().overflow_y_scrollbar().track_scroll(this.docScroll).bg(r.paper)
      .children(rowList)
      .child(div().flex_none().h(120));
  }

  /** A settled-state card: a rail, an icon, a title and one line. Sent and result cards share it.
   *  @param {import("./types").Theme} t @param {string} key @param {import("gpui-kit").Color} color @param {string} ic
   *  @param {string} title @param {string} body @returns {import("gpui-kit").Element} */
  statusCard(t, key, color, ic, title, body) {
    const r = roles(t);
    return fadeIn(h_flex(), this.appear.is(key), 6, SOFT).gap(12).items_center().pl(16).pr(12).py(12).rounded(RADIUS.card)
      .bg(tint(color, FILL)).overflow_hidden()
      .child(rail(color))
      .child(div().flex_none().text_color(color).child(icon(ic, 16)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(div().text_size(this.sz(TYPE.md)).font_semibold().text_color(r.ink).child(title))
        .child(div().text_size(this.sz(TYPE.sm)).text_color(r.ink2).whitespace_normal().child(body)));
  }

  /** @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  renderSent(t) {
    const s = this.lastSent;
    return this.statusCard(t, `sent-${s.at}`, roles(t).ok, "send",
      s.savedTo ? `Saved ${plural(s.count ?? 1, "note")} to ${base(s.savedTo)}` : `Sent ${plural(s.count ?? 1, "note")} to ${this.agentName}`,
      this.kind === "reply" ? "Annotate its next reply the same way (it loads here when it arrives)."
        : this.liveFile ? "This file reloads when it changes: annotate it again for another round." : "Add more notes for another round.")
      .child(btn("pr-sent-copy", t, { ic: "copy", tooltip: s.savedTo ? "Copy what was saved" : "Copy what was sent", onClick: (cx) => {
        cx.spawn(async () => {
          const tmp = `${this.dir}/.clip.md`;
          await fs.writeFile(tmp, s.md ?? "");
          await exec("sh", ["-c", 'pbcopy < "$1"', "sh", tmp]);
          notify({ title: "Peruse", body: "Copied what was sent.", level: "success", timeout: 2000 });
        });
      } }));
  }

  /** @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  renderResult(t) {
    const r = roles(t);
    const d = this.sent ?? {};
    const who = this.agentName;
    const plan = this.kind === "plan";
    /** Every branch pairs a colour with three strings; the destructured names keep those types. */
    const [color, ic, title, body] = /** @type {[import("gpui-kit").Color, string, string, string]} */ (d.decision === "answer"
      ? [r.ok, "check", "Answered", `${who} has your answer${this.choice?.summary() ? `: ${clip(this.choice.summary(), 120)}` : "."}`]
      : d.decision === "clarify"
      ? [r.comment, "help", "Sent back to explain", `${who} will explain the options and their trade-offs in a document, and you pick there.`]
      : d.decision === "approve"
      ? [r.ok, "check", d.notes ? "Approved with notes" : plan ? "Plan approved" : "Approved",
        d.notes ? `${who} will follow your notes${plan ? " while implementing" : ""}.` : plan ? `${who} can start.` : `${who} can continue.`]
      : d.decision === "deny" ? [r.comment, "send", plan ? "Changes requested" : "Feedback sent",
        plan ? `Your feedback was sent. ${who} will revise the plan.` : `Your feedback was sent to ${who}.`]
      : d.reason === "replaced" ? [r.ink3, "pencil", "Replaced", `A newer ${plan ? "version of this plan" : this.choice ? "question" : "review request"} replaced this review.`]
      : d.decision === "dismissed" ? [r.ink3, "x", "Closed", "Closed without a decision."]
      : d.decision === "read" ? [r.ok, "check", "Read", "Marked as read. It stays in the inbox under Resolved for a week."]
      : [r.ink3, "x", "No longer waiting", this.error ?? "The agent stopped waiting for this review."]);
    return this.statusCard(t, "result", color, ic, title, body);
  }

  /** The options of a ```choice block, as chips to click. A choice block always carries its question
   *  and options (blocks.js parseChoice). @param {import("./types").Block & { question: string; options: { label: string; description?: string }[] }} b
   *  @param {number} i @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  renderChoiceBlock(b, i, t) {
    const r = roles(t);
    const open = this.status === "open";
    const picked = new Set(this.anns.find((a) => a.type === "choice" && a.block === i)?.picked ?? []);
    return v_flex().w_full().gap(10).py(4)
      .child(h_flex().gap(8).items_baseline()
        .child(div().flex_1().min_w(0).font_semibold().whitespace_normal().child(b.question))
        .child(div().flex_none().text_size(this.sz(TYPE.xs)).text_color(r.ink3).child(b.multi ? "Pick any" : "Pick one")))
      .child(h_flex().w_full().flex_wrap().gap(6).children(b.options.map((o, oi) => choiceChip(t, `cb-${i}-${oi}`, o.label, picked.has(o.label), {
        open, sz: this.sz, tooltip: o.description, onPick: (cx) => this.pickOption(i, o.label, cx) }))));
  }

  /** One document block: its text (struck through when deleted / replaced), the hover toolbar, and its notes.
   *  @param {import("./types").Block} b @param {number} i @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  renderBlock(b, i, t) {
    const r = roles(t);
    const hop = this.hopped;
    const page = this.hopped ? this.pageSerial : 0;
    const notes = notesForPage(this.anns, this.hopFile).filter((a) => a.block === i && a.type !== "choice");
    const del = notes.find((a) => a.type === "delete");
    const rep = notes.find((a) => a.type === "replace");
    const com = notes.some((a) => a.type === "comment");
    const editingHere = this.editing?.block === i;
    const open = this.status === "open";
    const hover = open && this.hovered === i;
    const ring = this.selected && notes.some((a) => a.id === this.selected);
    // One colour per block, by what will happen to it: removed, rewritten, or talked about.
    const accent = del ? r.remove : rep ? r.replace : com ? r.comment : null;
    const struck = !!(del || rep);
    const heading = b.kind === "heading";

    // The toolbar sits at the block's top-right, inside the block's own box: GPUI hover is geometric (a child that
    // overflows its parent is not part of the parent's hover) and an element that stops rendering never reports its
    // exit, so a toolbar outside the block would need hover state of its own, which goes stale. Inside, the block's
    // on_hover is the only hover fact. It fades in at once (opacity only, under 100 ms).
    const tbKey = `tb-${i}`;
    const tbShown = hover && !editingHere ? this.appear.is(tbKey) : (this.appear.forget(tbKey), false);
    const tool = (/** @type {"comment" | "delete" | "replace"} */ k) => {
      const c = kindColor(k, t);
      return pressable(h_flex().id(`tb-${k}-${i}`).h(24).w(26).justify_center().items_center().rounded(RADIUS.control - 1)
        .cursor_pointer().text_color(r.ink2).tooltip(KINDS[k].label)
        .hover((s) => s.bg(tint(c, FILL_HOVER)).text_color(c))
        .on_click((_e, cx) => this.startEdit(i, k, cx)))
        .child(icon(KINDS[k].icon, 13));
    };
    const toolbar = motionNow().to(h_flex().id(`tb-${i}`).absolute().top(2).right(2).h(30).px(2).gap(1).items_center().rounded(RADIUS.control + 2)
      .opacity(tbShown ? 1 : 0), "opacity", INSTANT)
      .bg(r.popover).border_1().border_color(r.line).shadow_sm()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(tool("comment")).child(tool("delete")).child(tool("replace"));

    const framed = b.kind === "table";
    const body = div().id(`bw-${i}`).relative().flex_1().min_w(0).px(10).py(heading ? 6 : 3).rounded(RADIUS.control)
      .when(!!accent, (el) => el.bg(tint(accent, FILL)))
      .when(!!ring, (el) => el.border_1().border_color(r.primary))
      .child(div().when(struck, (el) => el.line_through().opacity(0.5))
        .when(framed, (el) => el.p(10).rounded(RADIUS.control).bg(r.sunken))
        // Quotes keep TextView's own rule (a second one here drew two bars).
        .when(b.kind === "quote", (el) => el.text_color(r.ink2))
        // Text keeps its own presses (selection, ⌘C) instead of handing the keyboard to the root.
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(b.kind === "choice" && !hop ? this.renderChoiceBlock(/** @type {import("./types").Block & { question: string; options: { label: string; description?: string }[] }} */ (b), i, t) : this.isHtml && !b.markdown ? TextView.html(`b-${page}-${i}`, b.html ?? b.src).selectable(true).on_link_click((url, cx) => this.followLink(url, cx)) : this.quoteTint(TextView.markdown(`b-${page}-${i}`, b.markdown ?? b.src).selectable(true).on_link_click((url, cx) => this.followLink(url, cx)), b, i, notes, t)))
      .when(open && !editingHere && hover, (el) => el.child(toolbar));

    // Left gutter: the annotation's rail and count, or a quiet rail while you point at the block.
    const railColor = accent ?? (notes.length ? kindColor(notes[0].type, t) : hover ? r.lineStrong : null);
    const gutter = h_flex().w(32).flex_none().self_stretch().gap(5).justify_end().pr(6).py(heading ? 8 : 5)
      .child(div().text_size(this.sz(TYPE.xs)).font_medium().text_color(railColor ?? r.ink3).opacity(notes.length ? 1 : 0)
        .child(notes.length > 1 ? String(notes.length) : ""))
      .child(motionNow().to(div().w(2).h_full().rounded(1).bg(railColor ?? r.line).opacity(railColor ? 1 : 0), "opacity", INSTANT));

    const replacement = rep && rep.text.trim() && div().ml(10).mt(4).px(10).py(4).rounded(RADIUS.control)
      .bg(tint(r.replace, FILL)).border_l_2().border_color(r.replace)
      .child((this.isHtml ? TextView.html(`r-${page}-${i}`, rep.text) : TextView.markdown(`r-${page}-${i}`, rep.text)).selectable(true));

    return v_flex().id(`blk-${i}`).w_full()
      .when(heading && i > 0, (el) => el.mt(16))
      .on_hover((h, cx) => this.hoverBlock(i, h, cx))
      .child(h_flex().w_full().items_start().child(gutter).child(div().w(b.level * 20).flex_none()).child(body))
      .child(v_flex().w_full().pl(32 + b.level * 20)
        .when(!!replacement, (el) => el.child(replacement))
        .when(notes.length > 0, (el) => el.child(v_flex().gap(6).pl(10).py(6).children(notes.map((a) => this.renderNote(a, t))))));
  }

  /** The pointer entered (`h`) or left block `i`. A leave only clears its own block: the next block's enter may
   *  arrive first. @param {number} i @param {boolean} h @param {import("gpui-kit").Context} cx */
  hoverBlock(i, h, cx) {
    const v = h ? i : this.hovered === i ? -1 : this.hovered;
    if (v !== this.hovered) { this.hovered = v; cx.notify(); }
  }

  /** A small type label ("Comment", "Delete"…) in its colour. @param {import("./types").Annotation["type"]} type
   *  @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  pill(type, t) {
    const c = kindColor(type, t);
    return h_flex().flex_none().gap(5).items_center().text_color(c)
      .text_size(this.sz(TYPE.xs)).font_semibold().child(icon(KINDS[type].icon, 12)).child(KINDS[type].verb);
  }

  /** A remove (trash) control for a note card. @param {string} id @param {import("./types").Annotation} a
   *  @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  removeBtn(id, a, t) {
    const r = roles(t);
    return pressable(div().id(id).w(22).h(22).rounded(RADIUS.control - 1).flex().items_center().justify_center()
      .text_color(r.ink3).cursor_pointer().tooltip("Remove annotation")
      .hover((s) => s.bg(tint(r.remove, FILL)).text_color(r.remove))
      .on_click((_e, cx) => { cx.stop_propagation(); this.remove(a.id, cx); }))
      .child(icon("trash", 13));
  }

  /** One annotation as a card: a rail in its colour, one header line, the text.
   *  @param {import("./types").Annotation} a @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  renderNote(a, t) {
    const r = roles(t);
    const color = kindColor(a.type, t);
    const open = this.status === "open";
    const partial = a.quote && a.block !== null && a.quote !== this.pageBlocks(a.file)[a.block]?.src;
    const sel = this.selected === a.id;
    if (this.editing?.ann === a.id) return div();
    const text = a.type === "replace" ? (partial ? "" : "Replacement shown above.") : a.text.trim();
    return pressable(fadeIn(v_flex().id(`note-${a.id}`), this.appear.is(`note-${a.id}`), 0, INSTANT).gap(5).pl(14).pr(8).py(8)
      .rounded(RADIUS.card).bg(r.surface).border_1().border_color(sel ? color : r.line).overflow_hidden()
      .when(open, (el) => el.cursor_pointer().hover((s) => s.border_color(r.lineStrong))
        .on_click((_e, cx) => this.openNote(a, cx))))
      .child(rail(color))
      .child(h_flex().gap(8).items_center().h(22)
        .child(this.pill(a.type, t))
        .child(div().flex_1().text_size(this.sz(TYPE.xs)).text_color(r.ink3).child(ago(a.created ?? Date.now())))
        .when(open, (el) => el.child(this.removeBtn(`rm-${a.id}`, a, t))))
      .when(!!partial, (el) => el.child(div().pl(8).border_l_2().border_color(r.line)
        .text_size(this.sz(TYPE.sm)).italic().text_color(r.ink2).whitespace_normal().child(clip(a.quote, 200))))
      .when(a.type === "replace" && !!partial, (el) => el.child(div().text_size(this.sz(TYPE.md)).px(8).py(4).rounded(RADIUS.control - 1)
        .bg(tint(r.replace, FILL)).text_color(r.ink).whitespace_normal().child(a.text)))
      .when(text !== "", (el) => el.child(div().text_size(this.sz(TYPE.md)).whitespace_normal()
        .text_color(a.type === "replace" ? r.ink3 : r.ink).child(text)));
  }

  /** Chains highlight_range on a Markdown block's TextView for every note's quote (the note being written
   *  included); the focused note (editing, else selected) is stronger.
   *  @param {ReturnType<typeof TextView.markdown>} tv @param {import("./types").Block} b @param {number} i
   *  @param {import("./types").Annotation[]} notes @param {import("./types").Theme} t */
  quoteTint(tv, b, i, notes, t) {
    const e = this.editing;
    const list = /** @type {import("./quotes.js").QuoteNote[]} */ (notes.filter((a) => a.quote));
    if (e && e.block === i && e.ann == null && e.quote) list.push({ id: "\0editing", type: e.type, quote: e.quote });
    const focus = e ? (e.ann ?? "\0editing") : this.selected;
    const color = roles(t).comment;
    for (const rng of quoteRanges(b.markdown ?? b.src, b.src, list, focus)) tv.highlight_range(rng.start, rng.end, tint(color, rng.strong ? "66" : "30"));
    return tv;
  }

  /** The open editor as a row of the document (rows.js), indented like the notes it joins: under the global notes,
   *  or under its block's notes. @param {import("./types").Theme} t @param {number} readSize
   *  @returns {import("gpui-kit").Element} */
  renderEditorRow(t, readSize) {
    const b = this.editing.block === null ? null : this.blocks[this.editing.block];
    const indent = b ? 32 + b.level * 20 + 10 : 32;
    return this.column(div()).text_size(readSize).child(div().pl(indent).pt(b ? 6 : 0).pb(b ? 6 : 12).child(this.renderEditor(t)));
  }

  /** The open note editor (this.editing). @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  renderEditor(t) {
    const r = roles(t);
    const e = this.editing;
    const color = kindColor(e.type, t);
    const partial = e.block !== null && e.quote && e.quote !== this.blocks[e.block]?.src;
    // Shows almost at once (opacity only, under 100 ms): notes are written many times per review.
    const ek = `editor-${e.seq}`;
    const editor = v_flex().id("pr-editor").gap(10).p(12).pt(10).rounded(RADIUS.card).bg(r.popover).border_1().border_color(r.line).shadow_sm()
      .overflow_hidden()
      // The editor keeps its presses: the textarea holds the keyboard while it's open.
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(div().absolute().top(0).left(0).right(0).h(2).bg(color))
      .child(h_flex().gap(8).items_center()
        .child(this.pill(e.type, t))
        .child(div().text_size(this.sz(TYPE.xs)).text_color(r.ink3).child(e.ann ? "Editing" : e.type === "delete" ? "Mark this block for deletion" : "New note")))
      .when(!!partial, (el) => el.child(div().pl(8).border_l_2().border_color(r.line)
        .text_size(this.sz(TYPE.sm)).italic().text_color(r.ink2).whitespace_normal().child(clip(e.quote, 200))))
      .child(Textarea.new(e.state).p(10).rounded(RADIUS.control).border_1().border_color(r.line).bg(r.sunken).text_size(this.sz(TYPE.md)))
      .child(h_flex().gap(6).items_center()
        .when(e.block !== null, (el) => el.child(btn("pr-e-copied", t, { ic: "copy", label: "Use copied text",
          tooltip: "Select part of the block, ⌘C, then narrow the quote to it", onClick: (cx) => this.useCopied(cx) })))
        .child(div().flex_1())
        .child(btn("pr-e-cancel", t, { label: "Cancel", kbd: "esc", onClick: (cx) => this.cancelEdit(cx) }))
        .child(btn("pr-e-save", t, { label: e.type === "delete" ? "Mark for deletion" : "Save", variant: "solid",
          color: e.type === "delete" ? r.remove : r.primary, kbd: "⌘↵", onClick: (cx) => this.saveEdit(cx) })));
    return fadeIn(v_flex(), this.appear.is(ek), 0, INSTANT).child(editor);
  }

  /** The annotations sidebar: tabs, then the notes list or the markdown preview.
   *  @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  renderSide(t) {
    const r = roles(t);
    const list = ordered(this.anns);
    const sw = this.cfg?.ui?.sidebarWidth ?? 320;
    const narrowSide = this.width < WIDE;
    return v_flex().id("pr-side").w(sw).flex_none().h_full().bg(r.chrome).border_l_1().border_color(r.line)
      .child(h_flex().h(48).flex_none().px(10).gap(6).items_center().border_b_1().border_color(r.line)
        .child(segmented("pr-tabs", t, [{ key: "notes", label: "Annotations", count: list.length }, { key: "preview", label: "Preview" }],
          this.sideTab, (/** @type {string} */ k, cx) => { this.sideTab = k; cx.notify(); }, { width: sw - 20 - (narrowSide ? 34 : 0), sz: this.sz }))
        .when(narrowSide, (el) => el.child(btn("pr-side-close", t, { ic: "x", tooltip: "Hide", onClick: (cx) => this.toggleSide(cx) }))))
      .child(div().id("pr-side-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.sideScroll)
        .child(this.sideTab === "preview" ? this.renderPreview(t) : this.renderList(list, t)));
  }

  /** The notes list (the sidebar's "Annotations" tab). @param {import("./types").Annotation[]} list
 *  @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  renderList(list, t) {
    const r = roles(t);
    const open = this.status === "open";
    if (!list.length) {
      return v_flex().px(20).py(32).gap(8).items_center().text_size(this.sz(TYPE.sm)).text_color(r.ink3)
        .child(div().text_color(r.ink3).child(icon("comment", 18)))
        .child(div().text_size(this.sz(TYPE.md)).font_medium().text_color(r.ink2).child("No annotations yet"))
        .child(div().text_center().whitespace_normal().child(this.mode === "send"
          ? "Point at a block and pick Comment, Delete or Replace, then send."
          : `Point at a block and pick Comment, Delete or Replace. Approve when ${this.kind === "plan" ? "the plan" : "it"} looks right.`));
    }
    const groups = fileGroups(list);
    const hopGroups = groups.some((g) => g.file);
    /** @param {string | null} f @returns {import("gpui-kit").Element} */
    const groupHead = (f) => div().id(`side-grp-${f ?? "main"}`).px(4).pt(4).text_size(this.sz(TYPE.xs)).font_semibold().text_color(r.ink3).truncate()
      .child(f ? `From ${fileLabel(f, this.file, home())}` : "Main page");
    return v_flex().p(10).gap(6).children(groups.flatMap((g) => [...(hopGroups ? [groupHead(g.file)] : []), ...g.notes.map((a) => {
      const color = kindColor(a.type, t);
      const where = a.type === "general" ? (this.kind === "plan" ? "Whole plan" : "Whole document")
        : a.type === "choice" ? clip(a.question ?? "", 90) : clip(plain(a.quote ?? this.pageBlocks(a.file)[a.block]?.src ?? ""), 90);
      const sel = this.selected === a.id;
      return pressable(fadeIn(v_flex().id(`side-${a.id}`), this.appear.is(`side-${a.id}`), 0, INSTANT).gap(5).pl(14).pr(8).py(8)
        .rounded(RADIUS.card).bg(r.surface).border_1().border_color(sel ? color : r.line).overflow_hidden().cursor_pointer()
        .hover((s) => s.border_color(r.lineStrong))
        .on_click((_e, cx) => {
          if (open) this.openNote(a, cx); else { this.reveal(a.block); this.selected = a.id; cx.notify(); }
        }))
        .child(rail(color))
        .child(h_flex().gap(8).items_center().h(22)
          .child(this.pill(a.type, t))
          .when(!!a.stale, (el) => el.child(div().flex_none().text_size(this.sz(TYPE.xs)).italic().text_color(r.ink3)
            .tooltip("Its text is no longer in the document. It is still sent, with the quote.").child("stale")))
          .child(div().flex_1().text_size(this.sz(TYPE.xs)).text_color(r.ink3).child(ago(a.created ?? Date.now())))
          .when(open, (el) => el.child(this.removeBtn(`srm-${a.id}`, a, t))))
        .child(div().pl(8).border_l_2().border_color(r.line).text_size(this.sz(TYPE.xs)).italic().text_color(r.ink2)
          .whitespace_normal().child(where))
        .when(a.text.trim() !== "", (el) => el.child(div().text_size(this.sz(TYPE.sm)).text_color(r.ink).whitespace_normal()
          .when(a.type === "replace", (e) => e.font_family(settings().font_family).text_color(r.replace))
          .child(clip(a.text, 260))));
    })]));
  }

  /** The sidebar's "Preview" tab: the markdown the agent receives.
 *  @param {import("./types").Theme} t @returns {import("gpui-kit").Element} */
  renderPreview(t) {
    const r = roles(t);
    const md = this.feedback;
    if (!md) {
      return v_flex().px(20).py(32).gap(8).items_center().text_size(this.sz(TYPE.sm)).text_color(r.ink3)
        .child(div().text_center().whitespace_normal().child(`The feedback the agent receives appears here once you annotate ${this.kind === "plan" ? "the plan" : "it"}.`));
    }
    return v_flex().p(12).gap(10)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().text_size(this.sz(TYPE.xs)).text_color(r.ink3).child(this.mode === "send" ? `Typed into ${this.agentName} on Send`
          : this.kind === "plan" ? "Sent to the agent on Request changes" : "Sent to the agent on Send feedback"))
        .child(btn("pr-prev-copy", t, { ic: "copy", label: "Copy", onClick: (cx) => this.copyFeedback(cx) })))
      .child(div().p(12).rounded(RADIUS.card).bg(r.sunken).text_size(this.sz(TYPE.sm))
        .child(TextView.markdown("pr-preview", md).selectable(true)));
  }
}
