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
 *  @import { ChoiceDraft } from "./choice.js"
 *  @import { Carried, Spot } from "./wide.js" */
import { TextareaState, ScrollHandle } from "gpui-base";
import * as fs from "fs/promises";
import {
  agents, panes, focused, appHome, home, exec, hc, notify, nextCommand, readTextFile, closeOverlay, settings,
} from "herdr";
import { splitBlocks } from "./blocks.js";
import { ChoiceForm } from "./choice.js";
import { CodeBlocks } from "./code.js";
import { configWriter, readConfig, scaler } from "./config.js";
import { asMarkdown, fileText, requestText, toBlocks } from "./content.js";
import { draftWriter } from "./draft.js";
import { toMarkdown } from "./feedback.js";
import { framing } from "./framing.js";
import { Appear, motionNow } from "./kit.js";
import { safe, fileDraftDir, resolveDocLink, hopStack } from "./links.js";
import { EXIT } from "./motion.js";
import { addNote, editNote, holds, idIn, isRepeat, lastId, mergeNotes, pickOption, reanchor, removeNote, saysSomething } from "./notes.js";
import { approve, clarify, deny, done, send, submitChoice } from "./finish.js";
import { mergeDraft } from "./quick.js";
import { LOOK_MS, Near } from "./near.js";
import { Settings } from "./settings.js";
import { openInboxAction, recordOwnPane, spool, writeMeta } from "./spool.js";
import { LATE, agentNameOf, base, readJson, soon, store } from "./util.js";
import { refreshStatus, watch } from "./watch.js";
import { QUIET_MS, fills, reopen, settle, takeUp, widen } from "./wide.js";

/** `~/…` → the home directory; null/undefined pass through. @param {string | null | undefined} f @returns {string | null | undefined} */
const expand = (f) => (f && f.startsWith("~/") ? home() + f.slice(1) : f);

/** From this width on the sidebar sits beside the document; below, it lies over it. */
export const WIDE = 940;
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
    /** The document's rows, their last known heights, and which of them are drawn. */
    this.near = new Near();
    /** The block pressed last stays drawn, so that text selected in it stays selected. */
    this.pressed = -1;
    this.viewHeight = 0;               // of the document area, while something is held
    if (!this.gentle) this.h.focus();  // now, so Esc closes the window even while it loads
    // A person-launched review (no spool request): what to show, and where its draft lives.
    this.launch = !this.id && (p.kind === "file" || p.kind === "reply") ? { kind: p.kind, file: expand(p.file ?? null), on: p.on ?? null } : null;
    this.pane = p.pane ?? focused()?.pane ?? null;
    this.tab = p.tab ?? panes().find((x) => x.pane === this.pane)?.tab ?? focused()?.tab ?? null;
    this.dir = this.id ? `${spool()}/${this.id}`
      : (this.launch?.kind === "file" && this.launch.file) ? fileDraftDir(appHome(), this.launch.file)
      : this.launch ? `${spool()}/pane-${safe(this.pane ?? `${this.launch.kind}-${base(this.launch.file)}`)}` : null;
    this.pickedTarget = this.from ? this.from.target : store.get("target");
    /** Whose reply is shown: notes on it go to that agent. @type {string | null} */
    this.replyTo = this.from?.replyTo ?? null;
    this.lastSent = null;      // {at, md, to} after a send-mode send
    this.newer = false;        // reply: a newer reply arrived while annotating
    this.sending = false;
    /** The last round of notes going out: settles once it is over and recorded. @type {Promise<unknown> | null} */
    this.round = null;
    this.req = null;
    this.error = null;
    /** @type {Block[]} */
    this.blocks = [];
    /** The blocks last drawn. @type {Block[]} */
    this.laid = [];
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
    this.editing = null;       // {ann: id | null, block, type, quote, state, from: the text it opened with}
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
    /** Writes the notes, or the form (load() makes it). @type {ReturnType<typeof draftWriter<any>> | null} */
    this.draft = null;
    this.config = configWriter(); // the settings' writes, which may outlast a visit to them
    this.leaves = null;        // ✕ was pressed: "saving", then "unsaved" if that failed or "late" while it still goes on
    this.pageAsk = 0;          // the last navigation, or edit: a page that was still being read then isn't shown
    this.sz = scaler(null);    // text size, scaled by the ui.textSize setting
    this.settings = null;      // the settings screen, while it's shown in place of the document

    if (!this.dir) { this.error = "Nothing to review: give props {id}, {kind: \"file\", file} or {kind: \"reply\"}."; this.status = "cancelled"; return; }

    cx.timer.every(LOOK_MS, (cx) => this.scrolled(cx));
    cx.spawn(async (cx) => {
      // A failed load says so instead of showing "Loading…" for good.
      try { await this.load(); }
      catch (e) { this.error = `Couldn't open this review: ${e?.message ?? e}`; this.status = "cancelled"; this.req = null; this.launch = null; cx.notify(); return; }
      // The window this one replaced may be gone before it could write this.
      if (this.from && this.id) await writeMeta(this.id, { overlay: this.overlay, pane: null });
      if (this.id && this.status === "open") this.markSeen({ opened_at: Date.now() });
      if (this.held) settle(this, cx, QUIET_MS);
      cx.notify();
      if (this.cfg?.window?.focus !== false && !this.gentle) this.h.focus();
      if (this.id && !this.floating) this.recordPane();
      watch(this, cx);
    });
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        // The document is hidden: nothing may be decided, sent or noted on it from there.
        if (this.settings && ["submit", "send", "approve", "deny", "general", "done"].includes(c)) continue;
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

  /** A floating window closes itself (once), after a short fade and once its settings are written: what it still waits
   *  for when it goes is cancelled. */
  closeWindow() {
    if (!this.floating || this.closing) return;
    const acx = this.appear?.acx, flushed = (this.settings ? this.settings.flush() : this.config.idle()).then(() => false);
    const done = this.leaves === "late" ? Promise.resolve(false) : soon(acx, flushed, () => true);
    if (this.settings) this.settings.closing = true; // it can't show a failure any more
    this.closing = true;
    const go = () => { done.then((late) => {
      if (late) notify({ title: "Not saved", body: `Your settings couldn't be saved: ${LATE}.`, level: "error" });
      closeOverlay(this.overlay);
    }); };
    try {
      if (!acx) throw 0;
      this.leaving = true;
      acx.notify();
      acx.timer.after(motionNow().wait(EXIT.duration + 20), go);
    } catch { go(); }
  }

  /** Once a send is over and the notes and the settings are on disk: null, or what isn't and why. `late`: it still goes
   *  on, until this settles. @returns {Promise<{ what: "send" | "notes" | "settings", why: string, late?: Promise<unknown> } | null>} */
  saved() {
    /** @type {"send" | "notes" | "settings"} */
    let what = this.sending ? "send" : "notes";
    const settings = this.settings ? this.settings.flush() : this.config.idle();
    const all = (async () => {
      if (this.round) await this.round; // it takes what it sent off the notes
      what = "notes";
      const why = this.status === "open" ? await this.draft.saved() : null;
      if (why) return { what, why };
      what = "settings";
      await settings;
      return null;
    })();
    return soon(this.appear.acx, all, () => ({ what, why: LATE, late: all }));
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
    // Herdr closed it (a split, a tab): what was being written is kept too.
    if (this.status === "open" && !this.replaced) this.keepEdit();
    const notes = this.status === "open" && !this.replaced ? this.draft.last() : null;
    this.endEdit();
    this.choice?.release();
    this.code.release();
    // Closed without a decision: later. The agent keeps waiting and the review stays in the inbox
    // (Dismiss is the way to let the agent fall back to its own prompt). Replaced by a wider window isn't closed.
    if (!this.replaced && this.status === "open" && this.id) await this.markSeen({ deferred_at: Date.now() });
    await Promise.all([notes, settings]);
  }

  /** Records when this review was opened / put off (seen.json, read by the inbox).
   *  @param {Seen} patch */
  async markSeen(patch) {
    if (!this.id) return;
    const prev = (await readJson(`${this.dir}/seen.json`)) ?? {};
    await fs.writeFile(`${this.dir}/seen.json`, JSON.stringify({ ...prev, ...patch })).catch(() => {});
  }

  /** ✕ / Esc on a floating review: put it off, with the note being written, once all is saved. The first time, say where
   *  it went. @param {Context} cx */
  later(cx) {
    if (this.leaves === "saving" || this.closing) return;
    if (this.editing) this.saveEdit(cx);
    if (this.leaves === "late") { this.closeWindow(); return; }
    const again = this.leaves === "unsaved";
    this.leaves = "saving";
    cx.spawn(async () => {
      const left = await this.saved();
      this.leaves = left?.late ? "late" : left ? "unsaved" : null;
      left?.late?.then(() => { if (this.leaves === "late") this.leaves = null; });
      if (left && !again) {
        if (left.what === "send") notify({ title: "Still sending", body: "Your notes are still being sent. Close the window again to leave without waiting.", level: "warning" });
        else notify({ title: "Not saved", body: `Your ${left.what} couldn't be saved: ${left.why}. Close the window again to leave without them.`, level: "error" });
        this.appear.acx?.notify();
        return;
      }
      if (!left && this.status === "open" && this.id && !store.get("later-told")) {
        store.set("later-told", "1");
        const waits = this.mode === "decision" ? `${this.agentName} keeps waiting. ` : "";
        notify({ title: "Saved for later", body: `${waits}Find it in the review inbox (ctrl-shift-i).`,
          level: "info", timeout: 5000, action: openInboxAction });
      }
      this.closeWindow();
    });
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
    // A reply's notes never go to another agent than the one that wrote it, unless the person picks one.
    if (this.replyTo) return this.tabAgents.some((a) => a.address === this.replyTo) ? this.replyTo : null;
    return this.likelyTarget;
  }
  /** The agent in this tab that the person picked, else the one they are in, else the last to work. */
  get likelyTarget() {
    const list = this.tabAgents;
    if (this.pickedTarget && list.some((a) => a.address === this.pickedTarget)) return this.pickedTarget;
    return list.find((a) => a.focused)?.address ?? list.sort((a, b) => b.seq - a.seq)[0]?.address ?? null;
  }

  cycleTarget(/** @type {Context} */ cx) {
    const list = this.tabAgents;
    if (!list.some((a) => a.address !== this.target)) return;
    const i = list.findIndex((a) => a.address === this.target);
    this.pickedTarget = list[(i + 1) % list.length].address;
    store.set("target", this.pickedTarget);
    if (this.kind === "reply" && !this.id) { this.replyTo = this.pickedTarget; cx.spawn(async (cx) => this.reloadContent(cx, true)); }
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
    this.draft = this.kind === "choice" ? this.formWriter() : this.notesWriter();
    const draft = await this.draft.load();
    if (this.kind === "choice") this.choice = this.newChoice(draft);
    else {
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
    if (from) takeUp(this, from);
    this.status = "open";
    await refreshStatus(this);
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
    if (moved) this.draft.save();
  }

  /** A link clicked in a Markdown block: a markdown file is shown in place (Back returns), anything else opens outside.
   *  @param {string} url @param {Context} cx */
  followLink(url, cx) {
    const r = resolveDocLink(url, this.hopFile ?? this.file, this.req?.cwd ?? null);
    if (!r || r.kind === "anchor") return;
    if (r.kind === "open") { this.openOutside(r.target, cx); return; }
    const ask = ++this.pageAsk;
    cx.spawn(async (cx) => {
      const text = await this.readPage(r.path);
      if (text === null || ask !== this.pageAsk) return;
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
    this.pageAsk++;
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
    this.pageAsk++;
    this.endEdit();
    this.blocks = e.savedBlocks;
    this.hopFile = this.hops.depth ? e.file : null;
    this.pageSerial++;
    if (!this.hops.depth) { this.mainEntry = null; this.reanchor(); }
    this.hovered = -1;
    this.toTop();
    cx.notify();
  }

  /** The document's rows from the top. */
  get rowKeys() { return /** @type {("head" | "editor" | number)[]} */ (this.near.keys); }

  /** The page may have been scrolled: redraws when rows are needed that aren't drawn. @param {Context | AsyncContext} cx */
  scrolled(cx) {
    if (this.near.whole || this.settings) return;
    if (this.near.moved(this.docScroll.offset().y, this.docScroll.viewport_size().height)) cx.notify();
  }

  toTop() { this.docTarget = { top: true }; }

  /** Reads the file or the reply again. `manual`: the person asked (always replaces a reply).
   *  @param {Context | null} cx @param {boolean} manual */
  async reloadContent(cx, manual) {
    let text = null;
    if (this.kind === "reply" && !this.id) {
      const t = (this.anns.length && this.text !== undefined ? this.target : null) ?? this.likelyTarget;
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
      this.replyTo = t;
    } else if (this.file) {
      const read = await fileText(this.file, (p) => readTextFile(p, { on: this.launch?.on ?? null }));
      this.error = read.error;
      text = read.text ?? this.text ?? "";
    } else return;
    this.newer = false;
    if (this.setContent(text ?? "") || manual) cx?.notify();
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
      this.settings = new Settings(null, cx, { writer: this.config, onClose: () => {
        this.settings?.release(); this.settings = null; this.appear.forget("body"); this.h.focus();
        this.appear.acx?.notify(); // the click that opened them is over, and its cx with it
      } });
    }
    cx.notify();
  }

  notesWriter() {
    return draftWriter(this.dir, {
      value: () => this.anns, format: (notes) => JSON.stringify(notes), merge: mergeNotes,
      parse: (text) => { const notes = JSON.parse(text); if (!Array.isArray(notes) || notes.some((a) => !a || typeof a !== "object")) throw new Error("not a list of notes"); return notes; },
      take: (next) => {
        if (this.editing) this.editing.ann = idIn(this.anns, this.editing.ann, next);
        this.selected = idIn(this.anns, this.selected, next);
        this.anns = next;
        this.seq = Math.max(this.seq, lastId(next));
        this.appear.acx?.notify();
        return true;
      },
    });
  }

  /** The form is saved over what the inbox or the notch saved meanwhile, and shows it. */
  formWriter() {
    const qs = this.req.questions ?? [];
    let waits = false; // to look again
    return draftWriter(this.dir, {
      value: () => this.choice.toDraftCopy(), format: (choice) => JSON.stringify({ choice }),
      merge: (base, mine, theirs) => mergeDraft(qs, base, mine, theirs),
      parse: (text) => { const draft = JSON.parse(text); if (!draft || typeof draft !== "object") throw new Error("not a draft"); return draft.choice ?? null; },
      take: (next) => {
        const was = this.choice, { acx } = this.appear;
        if (this.status !== "open") return false;
        // Not under a field that has the keyboard.
        if (was.typing) {
          if (acx && !waits) { waits = true; acx.timer.after(500, () => { waits = false; this.draft.look(); }); }
          return false;
        }
        this.choice = this.newChoice(next);
        Object.assign(this.choice, { fq: was.fq, fo: was.fo, compare: was.compare });
        was.release();
        acx?.notify();
        return true;
      },
    });
  }

  /** @param {ChoiceDraft | null} draft */
  newChoice(draft) {
    return new ChoiceForm(this.req?.questions ?? [], draft, { onChange: () => { this.draft.save(); }, refocus: () => this.h.focus() });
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
    if (this.status !== "open" || type === "choice" || this.choice || this.settings) return;
    this.pageAsk++;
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
    this.editing = { ann: ann?.id ?? null, block, type, quote: ann?.quote ?? b?.src ?? null, state, from: value, seq: ++this.editSeq, file: ann ? ann.file : (this.hopFile ?? undefined) };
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

  /** The note being written becomes one of the notes, if it says something, and the editor goes. */
  keepEdit() {
    const e = this.editing;
    if (!e) return;
    const text = e.state.value();
    this.endEdit();
    if (!saysSomething(e, text)) return;
    const was = this.anns.find((a) => a.id === e.ann);
    if (was) { if (text !== was.text || e.quote !== (was.quote ?? null)) this.anns = editNote(this.anns, e.ann, { text, quote: e.quote, edited: Date.now() }); }
    else if (e.ann === null || text !== e.from) { // a new one, or one that was changed here and sent or deleted elsewhere meanwhile
      const id = this.selected = `n${++this.seq}`;
      this.anns = addNote(this.anns, { id, block: e.block, type: e.type, quote: e.quote, text, created: Date.now(), file: e.file });
    }
  }

  /** @param {Context} cx */
  saveEdit(cx) {
    if (!this.editing) return;
    this.keepEdit();
    this.draft.save();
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
    const ask = ++this.pageAsk;
    cx.spawn(async (cx) => {
      const text = await this.readPage(file);
      if (text === null || ask !== this.pageAsk) return;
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
    this.draft.save();
    cx.notify();
  }

  /** @param {Context} cx */
  useCopied(cx) {
    const e = this.editing;
    if (!e || e.block === null) return;
    const text = (cx.read_from_clipboard() ?? "").trim(), b = this.blocks[e.block];
    if (!text) notify({ title: "Peruse", body: "The clipboard is empty: select part of the block, ⌘C, then try again.", level: "info" });
    else if (!holds(b, text)) notify({ title: "Peruse", body: "The copied text isn't in this block.", level: "warning" });
    else { e.quote = text; if (e.type === "replace" && e.state.value() === (b?.src ?? "")) e.state.set_value(text); }
    cx.notify();
  }

  /** A click on option `label` of the ```choice block `i`.
   *  @param {number} i @param {string} label @param {Context} cx */
  pickOption(i, label, cx) {
    const b = this.blocks[i];
    if (this.status !== "open" || this.hopped || b?.kind !== "choice") return;
    this.anns = pickOption(this.anns, b, i, label, { id: `n${++this.seq}`, created: Date.now() });
    this.draft.save();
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
  get canWiden() { return this.status !== "loading" && !this.choice && !this.settings && !this.closing && this.leaves !== "saving" && (this.status === "open" || !this.floating); }
  /** Why it can't be switched just now; null when it can. @returns {string | null} */
  get wideWaits() { return this.editing ? "Save or cancel the note first" : this.sending ? "Wait until your notes are sent"
    : fills(this) ? "The text already fills this pane" : null; }
  /** Wide or back to normal, for this review only. A pane's text widens in place; Herdr can't resize an open window, so a
   *  floating one is replaced by another. @param {Context | AsyncContext} cx */
  toggleWide(cx) {
    if (!this.canWiden || this.wideWaits || this.moving) return;
    if (!this.floating) { widen(this, cx); return; }
    this.moving = true;
    cx.notify();
    cx.spawn(async (cx) => {
      let why = null;
      try { if (await reopen(this)) { cx.timer.after(100, () => closeOverlay(this.overlay)); return; } } // still here: it had another key
      catch (e) { why = e?.message ?? String(e); }
      if (this.closing) return;
      this.moving = this.replaced = false;
      if (why) notify({ title: "Peruse", body: `Couldn't change the window's size: ${why}`, level: "error" });
      cx.notify();
    });
  }

  /** The text's width in a document area `room` px wide, wide or not. @param {number} room @param {boolean} [wide] */
  textWidth(room, wide = this.wide) { return wide ? room - 2 * this.edge : Math.min(this.cfg?.ui?.contentWidth ?? 720, room); }
  /** The space left at each side of wide text: none, then a little more as the window gets very wide. */
  get edge() { return Math.round(Math.min(64, Math.max(0, (this.width / (Number(settings().zoom) || 1) - 1000) / 10))); }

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
      else if (this.floating) this.later(cx);
      else return;
    } else if (k === "cmd-enter") this.submitKey(cx);
    else if (k === "cmd-shift-enter") this.approveKey(cx);
    else return;
    cx.stop_propagation();
  }

  /** Brings block `i` into view. @param {number | null} i */
  reveal(i) { if (i !== null && i >= 0) this.docTarget = { block: i }; }
}
