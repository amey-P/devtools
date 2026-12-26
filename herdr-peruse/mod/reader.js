// A review: a document, block by block, to read, annotate and then send to an agent (or save beside the file). This file
// is its state and all it does; reader-view.js draws it, notes.js changes the notes.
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
// {gentle: true}: it arrived on its own, so it fades in and doesn't take the keyboard. {float: true, overlay}: a floating
// window, dragged by its header; ✕ or Esc closes.
// Send mode types the feedback into the agent's terminal (hc send) and stays open for another round.
//
// Keys: ⌘Enter saves the open note, else requests changes / sends; ⌘⇧Enter approves; with notes it opens the Approve
// menu, and again approves with the notes; Esc cancels. Bindable commands: peruse.submit (⌘Enter's behaviour), .send,
// .approve, .deny, .general, .sidebar, .refresh, .settings, .wide (wide or normal text), .done (Done reading).
/** @import { Annotation, Block, ReviewKind, Seen } from "./types"
 *  @import { AsyncContext, Context, KeyEvent } from "gpui-kit"
 *  @import { ChoiceDraft } from "./choice.js" */
/** A place in the document: `part` (0 to 1) of the way down one of its rows. `src`: the block's text, to find it again.
 *  @typedef {{ row: "head" | number, part: number, src?: string }} Spot */
/** What a floating review hands to the window that replaces it, wide or back to normal: whatever isn't on disk.
 *  `page`: the linked page shown, with the pages Back goes to (the first is the review's own, without its blocks).
 *  @typedef {{ wide: boolean, spot: Spot | null, side: string | null, sideTab: string, selected: string | null, target: string | null,
 *    seq: number, lastSent: any, text: string | null, replyAt: number | null, replySource: string | null,
 *    page: { file: string, serial: number, blocks: Block[], back: { file: string | null, savedBlocks: Block[] }[] } | null }} Carried */
import { TextareaState, ScrollHandle } from "gpui-base";
import * as fs from "fs/promises";
import {
  agents, panes, focused, appHome, home, exec, hc, notify, nextCommand, watchFolder, readTextFile, closeOverlay, window, writeTextFile, settings,
} from "herdr";
import { splitBlocks } from "./blocks.js";
import { ChoiceForm } from "./choice.js";
import { CodeBlocks } from "./code.js";
import { readConfig, scaler } from "./config.js";
import { asMarkdown, fileText, requestText, toBlocks } from "./content.js";
import { toMarkdown } from "./feedback.js";
import { framing } from "./framing.js";
import { Appear, motionNow } from "./kit.js";
import { safe, fileDraftDir, resolveDocLink, hopStack } from "./links.js";
import { EXIT } from "./motion.js";
import { addNote, editNote, holds, isRepeat, lastId, pickOption, reanchor, removeNote, saysSomething } from "./notes.js";
import { approve, clarify, deny, done, send, submitChoice } from "./finish.js";
import { mergeDraft, saveChoice } from "./quick.js";
import { Settings } from "./settings.js";
import { openInboxAction, openReviewWindow, fileKey, openWindow, recordOwnPane, replyKey, spool, writeMeta } from "./spool.js";
import { agentNameOf, base, readJson, store } from "./util.js";
import { createGate } from "./visible.js";

/** The directory part of path `f`. @param {string} f @returns {string} */
const dirOf = (f) => f.replace(/[\\/][^\\/]*$/, "") || "/";
/** `~/…` → the home directory; null/undefined pass through. @param {string | null | undefined} f @returns {string | null | undefined} */
const expand = (f) => (f && f.startsWith("~/") ? home() + f.slice(1) : f);

/** From this width on the sidebar sits beside the document; below, it lies over it. */
export const WIDE = 940;
/** The text getting wider, or narrower again. @type {import("gpui-shell").TransitionPolicy} */
export const WIDEN = { duration: 180, easing: "ease-out" };
/** How long the document's rows must have kept their heights before it counts as laid out, and how long that may take. */
const QUIET_MS = 80, SETTLE_MS = 1000;
/** The empty space under the document's last row. */
export const DOC_END = 120;

export class Reader {
  /** @param {Record<string, any>} p the props @param {AsyncContext} cx */
  constructor(p, cx) {
    this.id = p.id ?? null;
    this.overlay = p.overlay ?? null;  // set when this copy is a floating window
    this.floating = !!this.overlay;
    this.closing = false;
    // Arrived on its own (not opened by the person): fade in, and leave the keyboard where it is.
    this.gentle = !!p.gentle;
    this.appear = new Appear(cx); // entrances (kit.js)
    this.code = new CodeBlocks(cx, { submit: (cx, shift) => (shift ? this.approveKey(cx) : this.submitKey(cx)),
      refocus: () => { if (!this.editing) this.h.focus(); } });
    this.leaving = false;         // a floating window fading out before it closes
    this.h = cx.focus_handle();
    // Scroll positions held by the view, not the frame: an overflow_y_scrollbar() area without a handle
    // loses its position whenever the view re-renders (any click or note), so each one tracks a handle.
    this.docScroll = ScrollHandle.new();
    /** What the document should scroll to at the next render (reader-view.js scrollTo): the last request wins.
     *  @type {{ top: true } | { block: number } | { editor: number } | null} */
    this.docTarget = null;
    this.sideScroll = ScrollHandle.new();
    /** Set when this window replaced a floating one that went wide or back. @type {Carried | null} */
    this.from = p.from ?? null;
    this.wide = !!this.from?.wide;     // the text fills the window (load() reads ui.wide)
    this.moving = false;               // on its way to being replaced by another window
    this.replaced = false;             // that window has been opened
    this.docWidth = 0;                 // of the document area
    /** The text's width on its way: `from` for a frame, then `to`. @type {{ from: number, to: number, on: boolean } | null} */
    this.easing = null;
    /** What stays at the top of the view while the text reflows, until `quiet`. @type {(Spot & { quiet: number }) | null} */
    this.held = null;
    /** The document's rows from the top, and their last known heights. @type {("head" | "editor" | number)[]} */
    this.rowKeys = [];
    /** @type {Record<string, number>} */
    this.heights = {};
    this.viewHeight = 0;               // of the document area, while something is held
    if (!this.gentle) this.h.focus();  // now, so Esc closes the window even while it loads
    // A person-launched review (no spool request): what to show, and where its draft lives.
    this.launch = !this.id && (p.kind === "file" || p.kind === "reply") ? { kind: p.kind, file: expand(p.file ?? null), on: p.on ?? null } : null;
    this.pane = p.pane ?? focused()?.pane ?? null;
    this.tab = p.tab ?? panes().find((x) => x.pane === this.pane)?.tab ?? focused()?.tab ?? null;
    this.dir = this.id ? `${spool()}/${this.id}`
      : (this.launch?.kind === "file" && this.launch.file) ? fileDraftDir(appHome(), this.launch.file)
      : this.launch ? `${spool()}/pane-${safe(this.pane ?? `${this.launch.kind}-${base(this.launch.file)}`)}` : null;
    this.pickedTarget = this.from?.target ?? store.get("target");
    this.lastSent = null;      // {at, md, to} after a send-mode send
    this.newer = false;        // reply: a newer reply arrived while annotating
    this.sending = false;
    this.req = null;
    this.error = null;
    /** @type {Block[]} */
    this.blocks = [];
    /** Back stack of followed links: an entry is a page left behind, with its blocks. The first
     *  entry is the main review's page; while hopped, this.blocks is the shown page.
     *  @type {ReturnType<typeof hopStack<{ file: string | null, savedBlocks: Block[] }>>} */
    this.hops = hopStack();
    /** @type {{ file: string | null, savedBlocks: Block[] } | null} */
    this.mainEntry = null;
    /** The file of the shown page while hopped; null on the main page. @type {string | null} */
    this.hopFile = null;
    /** Bumps on every hop and Back so each hopped page gets fresh TextView ids; the main page keeps serial 0. */
    this.pageSerial = 0;
    /** @type {Annotation[]} */
    this.anns = [];
    this.status = "loading";   // loading | open | sent | cancelled
    this.sent = null;          // the decision this pane wrote or found
    this.editing = null;       // {ann: id | null, block, type, quote, state}
    /** @type {number} */
    this.hovered = -1;         // the block under the pointer (reader-view.js); its toolbar sits inside it
    this.selected = null;      // annotation id picked in the sidebar
    this.approveMenu = false;  // the Approve ▾ menu (approve with notes / discard them) is open
    this.editSeq = 0;          // each editor that opens is new (it fades in)
    this.width = 0;
    this.seq = 0;
    /** @type {string | null} */
    this.side = this.from ? this.from.side : store.get("side"); // "1" | "0" | null (null: open when wide)
    this.sideTab = this.from?.sideTab ?? "notes"; // notes | preview
    this.lastKey = 0;          // dedupes a chord that reaches us twice (key handler + bound command)
    /** The form as it was when it last met draft.json. @type {ChoiceDraft | null} */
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
      // The window this one replaced may be gone before it could write this.
      if (this.from && this.id) await writeMeta(this.id, { overlay: this.overlay, pane: null });
      if (this.id && this.status === "open") this.markSeen({ opened_at: Date.now() });
      if (this.held) this.settle(cx, QUIET_MS);
      cx.notify();
      if (this.cfg?.window?.focus !== false && !this.gentle) this.h.focus();
      if (this.id && !this.floating) this.recordPane();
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
        else if (c === "send") send(this, cx);
        else if (c === "approve") this.approveKey(cx);
        else if (c === "deny") deny(this, cx);
        else if (c === "general") this.startEdit(null, "general", cx);
        else if (c === "sidebar") this.toggleSide(cx);
        else if (c === "refresh") this.reloadContent(cx, true);
        else if (c === "settings") this.toggleSettings(cx);
        else if (c === "wide") this.toggleWide(cx);
        else if (c === "done") done(this, cx);
        cx.notify();
      }
    });
    // Relative times in the sidebar.
    cx.timer.every(60000, (cx) => { if (this.status === "open") cx.notify(); });
  }

  /** The pane it got, when the pill or inbox opened it in a split or tab. */
  async recordPane() {
    const own = await recordOwnPane(this.id);
    if (own) { this.pane = own.pane; this.tab = this.req?.tab ?? own.tab; }
  }

  /** A floating window closes itself (once), after a short fade. */
  closeWindow() {
    if (!this.floating || this.closing) return;
    this.settings?.flush(); // written during the fade: what the window still waits for when it goes is cancelled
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
   *  @param {AsyncContext} cx */
  closeSoon(cx) {
    if (!this.floating || this.mode !== "decision") return;
    cx.timer.after(1200, () => this.closeWindow());
  }

  async close() {
    this.closing = true; // a reopen still saving its notes stops there
    const settings = this.settings?.release();
    this.editing?.state.release();
    this.choice?.release();
    this.code.release();
    // Closed without a decision: later. The agent keeps waiting and the review stays in the inbox
    // (Dismiss is the way to let the agent fall back to its own prompt). Replaced by a wider window isn't closed.
    if (!this.replaced && this.status === "open" && this.id) await this.markSeen({ deferred_at: Date.now() });
    await settings;
  }

  /** Records when this review was opened / put off (seen.json, read by the inbox).
   *  @param {Seen} patch */
  async markSeen(patch) {
    if (!this.id) return;
    const prev = (await readJson(`${this.dir}/seen.json`)) ?? {};
    await fs.writeFile(`${this.dir}/seen.json`, JSON.stringify({ ...prev, ...patch })).catch(() => {});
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

  // ---- data ------------------------------------------------------------------

  /** @returns {ReviewKind} */
  get kind() { return this.req?.kind ?? this.launch?.kind ?? "plan"; }
  get mode() { return this.req?.mode ?? (this.launch ? "send" : "decision"); }
  get file() { return this.req?.file ?? this.launch?.file ?? null; }
  /** On a page followed from a link (not the review's own). */
  get hopped() { return this.hops.depth > 0; }
  /** The review's own blocks, even while a linked page is shown. */
  get mainBlocks() { return this.hopped && this.mainEntry ? this.mainEntry.savedBlocks : this.blocks; }
  /** File content reloads live: file reviews, and send-mode reviews an agent asked for on a file. */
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

  cycleTarget(/** @type {Context} */ cx) {
    const list = this.tabAgents;
    if (list.length < 2) return;
    const i = list.findIndex((a) => a.address === this.target);
    this.pickedTarget = list[(i + 1) % list.length].address;
    store.set("target", this.pickedTarget);
    if (this.kind === "reply") cx.spawn(async (cx) => this.reloadContent(cx, true));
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
      this.seq = lastId(draft);
    }
    this.lastSent = (await readJson(`${this.dir}/sent.json`)) ?? null;
    const from = this.from;
    if (!from) this.wide = !!this.cfg.ui.wide && this.kind !== "choice";
    if (from) {
      Object.assign(this, { seq: Math.max(this.seq, from.seq), selected: from.selected, lastSent: from.lastSent, replyAt: from.replyAt, replySource: from.replySource });
      // As it was shown: a screen reads differently each time, and a file may have gone since.
      if (from.text !== null) this.setContent(from.text);
    }
    const asShown = !!from?.text && from.replySource === "screen";
    if (asShown) this.error = null;
    else if (this.liveFile || this.launch) await this.reloadContent(null, false);
    else this.setContent((await requestText(this.req, readTextFile)).text ?? "");
    if (from) this.takeUp(from);
    this.status = "open";
    await this.refreshStatus();
  }

  /** The page and the place the replaced window was showing, over the content just loaded. @param {Carried} from */
  takeUp({ page, spot }) {
    if (page) {
      this.mainEntry = { ...page.back[0], savedBlocks: this.blocks };
      for (const e of [this.mainEntry, ...page.back.slice(1)]) this.hops.push(e);
      this.hopFile = page.file;
      this.pageSerial = page.serial;
      this.blocks = page.blocks;
    }
    if (!spot) return;
    // The file may have changed meanwhile: the block with that text, else the one now in its place.
    const row = spot.row === "head" || this.blocks[spot.row]?.src === spot.src ? spot.row : this.blocks.findIndex((b) => b.src === spot.src);
    if (row !== "head" && !this.blocks.length) return;
    this.held = { ...spot, row: row === -1 ? Math.min(/** @type {number} */ (spot.row), this.blocks.length - 1) : row, quiet: 0 };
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
    const { notes, moved } = reanchor(this.anns, this.blocks);
    this.anns = notes;
    if (moved) this.saveDraft();
  }

  /** A link clicked in a Markdown block: a markdown file is shown in place (Back returns), anything else opens outside.
   *  @param {string} url @param {Context} cx */
  followLink(url, cx) {
    const r = resolveDocLink(url, this.hopFile ?? this.file, this.req?.cwd ?? null);
    if (!r || r.kind === "anchor") return;
    if (r.kind === "open") { this.openOutside(r.target, cx); return; }
    cx.spawn(async (cx) => {
      const text = await this.readPage(r.path);
      if (text === null) return;
      this.hopTo(r.path, text);
      cx.notify();
    });
  }

  /** Hands a file or URL to the system's opener. @param {string} target @param {Context} cx */
  openOutside(target, cx) {
    cx.spawn(async () => { try { await exec("open", [target]); } catch { try { await exec("xdg-open", [target]); } catch {} } });
  }

  /** A linked page's text; null, and a toast, when it can't be read. @param {string} path @returns {Promise<string | null>} */
  async readPage(path) {
    let text = null;
    try { text = await readTextFile(path, { on: this.launch?.on ?? null }); } catch {}
    if (text === null) notify({ title: "Peruse", body: `Can't open ${path}.`, level: "warning" });
    return text;
  }

  /** Shows `path` (markdown) in place of the current page. @param {string} path @param {string} text */
  hopTo(path, text) {
    this.endEdit();
    const entry = { file: this.hopFile ?? this.file, savedBlocks: this.blocks };
    if (!this.hopped) this.mainEntry = entry;
    this.hops.push(entry);
    this.hopFile = path;
    this.pageSerial++;
    this.hovered = -1;
    this.blocks = splitBlocks(text);
    this.toTop();
  }

  /** Back to the main page from any depth. @param {Context} cx */
  hopHome(cx) { while (this.hopped) this.hopBack(cx); }

  /** Back one page, at its top. @param {Context} cx */
  hopBack(cx) {
    const e = this.hops.pop();
    if (!e) return;
    this.endEdit();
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
   *  @param {Context | null} cx @param {boolean} manual */
  async reloadContent(cx, manual) {
    let text = null;
    if (this.kind === "reply" && !this.id) {
      const t = this.target;
      if (!t) { text = ""; this.error = "No agent in this tab."; }
      else {
        const r = await readJson(`${spool()}/replies/${safe(t)}.json`);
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
   *  @param {AsyncContext} cx */
  watchConfig(cx) {
    cx.spawn(async (cx) => {
      let last = JSON.stringify(this.cfg);
      for (;;) {
        try { await watchFolder(spool()); } catch { return; }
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
   *  @param {AsyncContext} cx */
  toggleSettings(cx) {
    // Whichever comes back in (the document or the settings) fades in.
    this.appear.forget("body");
    this.appear.forget("settings");
    if (this.settings) { this.settings.release(); this.settings = null; this.h.focus(); }
    else {
      if (this.editing) this.saveEdit(cx);
      this.approveMenu = false;
      this.settings = new Settings(null, cx, { onClose: () => {
        this.settings?.release(); this.settings = null; this.appear.forget("body"); this.h.focus();
        this.appear.acx?.notify(); // the click that opened them is over, and its cx with it
      } });
    }
    cx.notify();
  }

  /** @param {AsyncContext} cx */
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
   *  @param {AsyncContext} cx */
  pollContent(cx) {
    const gate = createGate();
    cx.timer.every(2000, (cx) => { if (gate.step(window()?.visible ?? false) === "resume") cx.spawn(async (cx) => this.reloadContent(cx, false)); });
    cx.timer.every(3000, (cx) => { if (!gate.paused) cx.spawn(async (cx) => this.reloadContent(cx, false)); });
  }

  /** @param {AsyncContext} cx */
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
   *  @param {AsyncContext} cx */
  watchReplies(cx) {
    if (this.id) return;
    const dir = `${spool()}/replies`;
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

  /** @param {ChoiceDraft | null} draft */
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
   *  @param {AsyncContext} cx */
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

  /** Where hop-note groups are labelled from: the review's file, else absolute paths with home as `~`. */
  get where() { return { mainFile: this.file, home: home() }; }

  /** What this review is, for the feedback's heading (framing.js). */
  get framed() { return { kind: this.kind, file: this.file, title: this.title }; }

  /** The notes as the markdown the agent receives. */
  get feedback() { return toMarkdown(this.anns, framing(this.framed, this.cfg?.prompts, home()), this.where); }

  /** The blocks of the page a note was made on, when that page is the one in hand (the main page, or the shown hop).
   *  @param {string | undefined} file @returns {Block[]} */
  pageBlocks(file) { return file ? (file === this.hopFile ? this.blocks : []) : this.mainBlocks; }

  // ---- annotations -----------------------------------------------------------

  /** The note editor goes, without saving. */
  endEdit() {
    this.editing?.state.release();
    this.editing = null;
  }

  dropEditor() { this.endEdit(); this.approveMenu = false; }

  /** Open the note editor: for `block` (null: a general note), a new `type`, or editing existing `ann`.
   *  @param {number | null} block @param {Annotation["type"]} type
   *  @param {Context} cx @param {Annotation | null} [ann] */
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

  /** @param {Context} cx */
  saveEdit(cx) {
    const e = this.editing;
    if (!e) return;
    const text = e.state.value();
    if (!saysSomething(e, text)) { this.cancelEdit(cx); return; }
    if (e.ann) this.anns = editNote(this.anns, e.ann, { text, quote: e.quote });
    else {
      const id = this.selected = `n${++this.seq}`;
      this.anns = addNote(this.anns, { id, block: e.block, type: e.type, quote: e.quote, text, created: Date.now(), file: e.file });
    }
    this.endEdit();
    this.saveDraft();
    this.h.focus();
    cx.notify();
  }

  /** Opens the editor on note `a`, first showing the page it was made on: a hop note's file (from the main page one hop is
   *  pushed, from another page the stack becomes that one hop), or the main page. A hop note's unreadable file: a toast, no move.
   *  @param {Annotation} a @param {Context} cx */
  openNote(a, cx) {
    if (this.status !== "open") return;
    // startEdit scrolls to the editor; a choice answer has no editor, so it reveals its block.
    const openOn = (/** @type {Annotation} */ n, /** @type {Context} */ cx) => { if (n.type === "choice") this.reveal(n.block); else this.startEdit(n.block, n.type, cx, n); cx.notify(); };
    const file = a.file ?? null;
    if (file === this.hopFile) { openOn(a, cx); return; }
    if (file === null) { this.hopHome(cx); openOn(this.anns.find((x) => x.id === a.id) ?? a, cx); return; }
    cx.spawn(async (cx) => {
      const text = await this.readPage(file);
      if (text === null) return;
      this.hopHome(cx);
      this.hopTo(file, text);
      openOn(this.anns.find((x) => x.id === a.id) ?? a, cx);
    });
  }

  /** @param {Context} cx */
  cancelEdit(cx) {
    this.endEdit();
    this.h.focus();
    cx.notify();
  }

  /** @param {string} id @param {Context} cx */
  remove(id, cx) {
    this.anns = removeNote(this.anns, id);
    if (this.editing?.ann === id) this.cancelEdit(cx);
    if (this.selected === id) this.selected = null;
    this.saveDraft();
    cx.notify();
  }

  /** @param {Context} cx */
  useCopied(cx) {
    const e = this.editing;
    if (!e || e.block === null) return;
    cx.spawn(async (cx) => {
      let text = "";
      try { text = (await exec("pbpaste", [])).stdout.trim(); } catch {}
      const b = this.blocks[e.block];
      if (!text) notify({ title: "Peruse", body: "The clipboard is empty: select part of the block, ⌘C, then try again.", level: "info" });
      else if (!holds(b, text)) notify({ title: "Peruse", body: "The copied text isn't in this block.", level: "warning" });
      else { e.quote = text; if (e.type === "replace" && e.state.value() === (b?.src ?? "")) e.state.set_value(text); }
      cx.notify();
    });
  }

  /** A click on option `label` of the ```choice block `i`.
   *  @param {number} i @param {string} label @param {Context} cx */
  pickOption(i, label, cx) {
    const b = this.blocks[i];
    if (this.status !== "open" || this.hopped || b?.kind !== "choice") return;
    this.anns = pickOption(this.anns, b, i, label, { id: `n${++this.seq}`, created: Date.now() });
    this.saveDraft();
    cx.notify();
  }

  /** @param {Context} cx */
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

  // ---- wide ----------------------------------------------------------------------

  /** Whether it can be switched at all: not a decision form, and not a floating window about to go. */
  get canWiden() { return this.status !== "loading" && !this.choice && !this.settings && !this.closing && (this.status === "open" || !this.floating); }
  /** Why it can't be switched just now; null when it can. @returns {string | null} */
  get wideWaits() { return this.editing ? "Save or cancel the note first" : this.sending ? "Wait until your notes are sent"
    : this.fills ? "The text already fills this pane" : null; }
  /** Whether a pane's text is as wide as it gets, wide or not. */
  get fills() { return !this.floating && !this.wide && this.docWidth > 0 && this.textWidth(this.docWidth, true) <= this.textWidth(this.docWidth, false); }
  /** The document area has a new width: redraws when that changes what the wide button can do. @param {number} width @param {Context} cx */
  docSized(width, cx) {
    const was = this.fills;
    this.docWidth = width;
    if (this.fills !== was) cx.notify();
  }

  /** Wide or back to normal, for this review only. A pane's text widens in place; Herdr can't resize an open window, so a
   *  floating one is replaced by another. @param {Context | AsyncContext} cx */
  toggleWide(cx) {
    if (!this.canWiden || this.wideWaits || this.moving) return;
    if (!this.floating) { this.widen(cx); return; }
    this.moving = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let why = null;
      try { if (await this.reopen()) { cx.timer.after(100, () => closeOverlay(this.overlay)); return; } } // still here: it had another key
      catch (e) { why = e?.message ?? String(e); }
      this.moving = this.replaced = false;
      if (why) notify({ title: "Peruse", body: `Couldn't change the window's size: ${why}`, level: "error" });
      cx.notify();
    });
  }

  /** Opens the window that replaces this one. False when the review moved on while its notes were being saved.
   *  @returns {Promise<boolean>} */
  async reopen() {
    // The next window reads the notes from the draft, so they must be there first.
    for (let saved = null; saved !== this.anns;) {
      saved = this.anns;
      await fs.writeFile(`${this.dir}/draft.json`, JSON.stringify(saved));
    }
    if (!this.canWiden || this.wideWaits) return false;
    const from = this.carried(), at = { pane: this.pane, tab: this.tab };
    this.replaced = true; // Herdr may close this one before the call returns
    const opened = this.launch ? openWindow(this.launch.kind === "file" ? fileKey(this.launch.file) : replyKey(this.tab), { ...this.launch, ...at }, this.cfg, { from }) : await openReviewWindow(this.id, this.req, this.cfg, { ...at, from });
    if (!opened) throw new Error("Herdr opened no window");
    return true;
  }

  /** @returns {Carried} */
  carried() {
    /** @type {{ file: string | null, savedBlocks: Block[] }[]} */
    const back = [];
    while (this.hops.depth) back.unshift(this.hops.pop());
    for (const e of back) this.hops.push(e);
    return { wide: !this.wide, spot: this.spot(), side: this.side, sideTab: this.sideTab, selected: this.selected, target: this.pickedTarget,
      seq: this.seq, lastSent: this.lastSent, text: this.liveFile || this.launch ? this.text ?? null : null,
      replyAt: this.replyAt ?? null, replySource: this.replySource ?? null,
      page: back.length ? { file: this.hopFile, serial: this.pageSerial, blocks: this.blocks, back: back.map((e, i) => (i ? e : { ...e, savedBlocks: [] })) } : null };
  }

  /** The text's width in a document area `room` px wide, wide or not. @param {number} room @param {boolean} [wide] */
  textWidth(room, wide = this.wide) { return wide ? room - 2 * this.edge : Math.min(this.cfg?.ui?.contentWidth ?? 720, room); }
  /** The space left at each side of wide text: none, then a little more as the window gets very wide. */
  get edge() { return Math.round(Math.min(64, Math.max(0, (this.width / (Number(settings().zoom) || 1) - 1000) / 10))); }

  /** Switches in place: the width eases, and what is at the top of the view stays there.
   *  @param {Context | AsyncContext} cx */
  widen(cx) {
    const room = this.docScroll.viewport_size().width, from = this.textWidth(room), going = this.easing;
    const spot = this.held ?? this.spot(), m = motionNow();
    this.wide = !this.wide;
    const to = this.textWidth(room);
    const time = !m.reduced && room > 0 && (going || from !== to) ? m.wait(WIDEN.duration) + 40 : 0;
    this.easing = null;
    if (time) {
      // Switched back on its way: it turns round from where it is.
      const e = this.easing = { from, to, on: !!going?.on };
      cx.timer.after(16, (cx) => { e.on = true; cx.notify(); });
      cx.timer.after(time, (cx) => { if (this.easing === e) { this.easing = null; cx.notify(); } });
    }
    this.held = spot && { ...spot, quiet: 0 };
    if (this.held) this.settle(cx, time + QUIET_MS);
    cx.notify();
  }

  /** What is at the top of the view; null at the top of the document. @returns {Spot | null} */
  spot() {
    const y = this.docScroll.offset().y;
    if (!(y > 0)) return null;
    let top = 0;
    for (const row of this.rowKeys) {
      const height = this.heights[row] ?? 0;
      if (top + height > y && row !== "editor") return { row, part: (y - top) / height, src: row === "head" ? undefined : this.blocks[row]?.src };
      top += height;
    }
    return null;
  }

  /** Lets go of the held place once `ms` have passed and the rows have kept their heights for a moment.
   *  @param {Context | AsyncContext} cx @param {number} ms */
  settle(cx, ms) {
    const held = this.held, end = Date.now() + ms + SETTLE_MS;
    held.quiet = Date.now() + ms;
    this.viewHeight = this.docScroll.viewport_size().height;
    const look = (/** @type {AsyncContext} */ cx) => {
      if (this.held !== held) { cx.notify(); return; } // something else was scrolled to
      const now = Date.now(), height = this.docScroll.viewport_size().height;
      if (height !== this.viewHeight) { this.viewHeight = height; held.quiet = Math.max(held.quiet, now + QUIET_MS); }
      // Not before it has been laid out once.
      const laid = height > 0 && this.heights[held.row] !== undefined;
      if (now < end && (now < held.quiet || !laid)) cx.timer.after(Math.max(16, Math.min(held.quiet, end) - now), look);
      else this.held = null;
      cx.notify();
    };
    cx.timer.after(ms, look);
  }

  /** A row of the document was laid out at a new height. @param {"head" | "editor" | number} row @param {number} height @param {Context} cx */
  rowSized(row, height, cx) {
    this.heights[row] = height;
    if (!this.held) return;
    this.held.quiet = Math.max(this.held.quiet, Date.now() + QUIET_MS);
    this.viewHeight = this.docScroll.viewport_size().height;
    cx.notify(); // it may have moved the held place: scroll again
  }

  /** The document isn't shown yet: a window that replaced another is still finding its place. */
  get arriving() { return !!this.from && (this.status === "loading" || !!this.held); }

  // ---- keys --------------------------------------------------------------------

  /** Whether ⌘Enter / ⌘⇧Enter is to run: a chord that reaches us twice runs once. */
  dedupe() {
    const now = Date.now();
    if (isRepeat(this.lastKey, now)) return false;
    this.lastKey = now;
    return true;
  }

  /** @param {Context} cx */
  submitKey(cx) {
    if (!this.dedupe()) return;
    if (this.choice) { submitChoice(this, cx); return; }
    if (this.editing) this.saveEdit(cx);
    else if (!this.approveMenu) deny(this, cx);
  }

  /** @param {Context} cx */
  approveKey(cx) {
    if (this.mode !== "decision" || !this.dedupe()) return;
    if (this.choice) { submitChoice(this, cx); return; }
    if (this.approveMenu) approve(this, cx, "notes");
    else approve(this, cx);
  }

  // ---- who asked ---------------------------------------------------------------

  /** The agent feedback goes to, while it runs. */
  get agent() { const t = this.target; return t ? agents().find((a) => a.address === t) ?? null : null; }
  get agentName() { return this.agent?.program?.name ?? agentNameOf(this.req) ?? "The agent"; }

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
   *  @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    if (this.settings) return; // the settings screen has its own keys
    const k = e.keystroke.replace(/^ctrl-/, "cmd-");
    if (this.choice && this.status === "open" && this.choice.onKey(k, cx)) { cx.stop_propagation(); cx.notify(); return; }
    if (this.choice && this.status === "open" && !this.choice.typing && (k === "?" || k === "shift-?" || k === "shift-/")) {
      clarify(this, cx); cx.stop_propagation(); return;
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

  /** Brings block `i` into view. @param {number | null} i */
  reveal(i) { if (i !== null && i >= 0) this.docTarget = { block: i }; }
}
