// The inbox's right side: the selected item, all of it. A decision is the real question form (choice.js); a plan, an
// ask or a document is its full text; anything resolved is its outcome first, then what was asked.
//
// Two items are in play. `item` is the selected one; `page` is what is drawn, with everything it needs loaded. They
// differ only while a new selection loads: the last page stays up, whole (its header, text and buttons agree with each
// other), until the next one can replace it in one frame. So ↑↓ never flashes an empty panel, and never waits for text.
// While they differ the page on its way out takes nothing, by key or press: only what is selected can be acted on.
//
// What it writes, and only when the person does something: a changed form is that review's draft.json; Submit, Explain
// first, Done reading and Dismiss are its decision.json (quick.js writeDecision: the first writer wins); Discard deletes.
// Each takes its review from the page it was drawn on, never from the selection, and writes for one review go one at a
// time, in order (inLine). An item decided here stays decided here (`mine`), however late the list hears of it.
import { div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, TextView } from "gpui-base";
import * as fs from "fs/promises";
import { agents, notify, panes, readTextFile, settings, watchFolder, writeTextFile } from "herdr";
import {
  AGENT_NAMES, ago, base, btn, choiceChip, clip, icon, isReviewId, kindColor, plural, rail, readJson, readReview, reviewIds, roles, running, spool, stopPress, tint, FILL, RADIUS, TYPE,
} from "./ui.js";
import { plain } from "./blocks.js";
import { ChoiceForm } from "./choice.js";
import { HTML, requestText, toBlocks } from "./content.js";
import { fileLabel, ordered } from "./feedback.js";
import { isDoc } from "./inbox-core.js";
import { GUARD_MS } from "./motion.js";
import { mergeDraft, saveChoice, writeDecision } from "./quick.js";

/** @import { Annotation, Block, Decision, Question, ReviewConfig, ReviewState, Theme } from "./types"
 *  @import { QueueItem } from "./inbox-core.js"
 *  @import { ChoiceDraft } from "./choice.js"
 *  @import { WithoutAt } from "./quick.js"
 *  @import { AsyncContext, Color, Context, Element } from "gpui-kit" */

/** @typedef {(n: number) => number} Scale */
/** @typedef {{ sz: Scale, cfg: ReviewConfig | null, refocusList: () => void, onOutcome: (key: string, outcome: string, id: string) => void,
 *    openFull: (item: QueueItem) => void, goToAgent: (item: QueueItem) => void,
 *    onTouch?: () => void, onShowNewer?: (key: string, cx: Context) => void, onPress?: (cx: Context) => void }} DetailOpts */
/** What is being done about a review, and how it went. "gone": someone else settled it first. `later`: how the list said
 *  it stands while the write was on its way. `says`: more than "settled elsewhere".
 *  @typedef {{ item: QueueItem, kind: "answer" | "clarify" | "read" | "dismissed" | "discard", state: "sending" | "done" | "failed" | "gone", says?: string, later?: QueueItem }} Act */
/** The question in the footer. `members`: exactly what Discard would delete, as it was when asked. `refused`: it can't be done.
 *  @typedef {{ kind: "dismissed" | "discard", at: number, onConfirm: boolean, error: string, refused: boolean, members: Member[] }} Ask */
/** What a version was when Discard was asked about. The same folder name with another of these in it is another review.
 *  @typedef {{ id: string, state: ReviewState, at: number, created: number, terminal: string, session: string | null }} Member */
/** A review's draft, as JSON of a ChoiceDraft. `base`: the form as it was when it last met draft.json; `want`: the form
 *  now, while that isn't on disk; `failed`: it couldn't be written; `stamp` changes with each.
 *  @typedef {{ item: QueueItem | null, base: string | null, want: string | null, failed: boolean, stamp: number }} Draft */
/** What is drawn. `serial`: unique, for TextView ids. `loading`: "quiet" draws no text yet, "slow" says so. `limit`: how
 *  many blocks are drawn (see REST_MS). `kept`: the form holds picks that were never sent, though the item is over. `why`: what kept the
 *  last press from doing anything.
 *  @typedef {{ serial: number, item: QueueItem, loading: "quiet" | "slow" | null, form: ChoiceForm | null, kept: boolean,
 *    text: string | null, error: string | null, blocks: Block[], notes: Annotation[], limit: number, why: string,
 *    act: Act | null, ask: Ask | null, heights: number[], stepped: { to: number, from: number } | null }} Page */
/** @typedef {{ color: Color, ic: string, title: string, body: string, when: string, rows: { label: string, text: string, note?: string }[],
 *    md: string }} Outcome */

/** Holding ↑↓ passes over items faster than this; their text is never read. */
export const LOAD_MS = 80;
/** After this long the panel stops showing the last item and says it is loading. */
export const SLOW_MS = 400;
/** A page comes in with its first BLOCKS blocks and gets the others once it has been up this long: every redraw builds
 *  every block again, and a long document would make each ↑↓ pay for that. */
export const REST_MS = 200;
export const BLOCKS = 60;

/** How long an outcome stays up before the inbox moves on. */
export const OUTCOME_MS = 1500;
/** An agent picks its answer up within a second; until this long after it, the answer can't be discarded. */
const READ_MS = 5000;
/** A draft changed elsewhere waits for the field here to lose the keyboard; this is how often it looks. */
const TYPING_MS = 500;
/** How often a file is read again where its folder can't be watched. */
const FOLLOW_MS = 3000;

const DONE = { answer: "Answered", clarify: "Sent back", read: "Read", dismissed: "Dismissed", discard: "Discarded" };
/** @type {Record<"answer" | "clarify" | "read" | "dismissed", ReviewState>} */
const STATE_OF = { answer: "answered", clarify: "clarify", read: "read", dismissed: "dismissed" };

const KIND = { plan: "Implementation plan", doc: "Document", file: "File", reply: "Agent reply", ask: "Review request", choice: "Decision" };
/** @type {Record<Annotation["type"], [icon: string, label: string]>} */
const NOTE = { comment: ["comment", "Comment"], delete: ["trash", "Delete"], replace: ["pencil", "Replace"], general: ["globe", "On the whole document"], choice: ["check", "Decision"] };

/** @param {number} ms @returns {string} */
const since = (ms) => { const a = ago(ms); return a === "just now" ? a : `${a} ago`; };
/** @param {QueueItem} item @returns {string} */
const whoOf = (item) => item.who ?? AGENT_NAMES[item.req.agent] ?? AGENT_NAMES[item.req.parent?.app] ?? "Agent";
/** @param {QueueItem} item @returns {string} */
const whereOf = (item) => item.where ?? [item.req.parent?.space_name, item.req.parent?.tab_name].filter(Boolean).join(" › ");
/** Whether it still takes an answer (or a "read"). @param {QueueItem} item @returns {boolean} */
const isOpen = (item) => item.needsYou && !item.removed;

/** Two questions with the same text: decision.json names its answers by it, so it can hold only one of the two.
 *  @param {QueueItem} item @returns {boolean} */
const twins = ({ req: { questions: qs = [] } }) => new Set(qs.map((q) => q.question)).size < qs.length;

/** @param {import("./types").ReviewRecord} r @returns {Member} */
const memberOf = ({ id, state, at, req }) => ({ id, state, at, created: req.created, terminal: req.terminal, session: req.session ?? null });

const LOST = "Can't read the notes saved with it.";
/** draft.json as it is now. `lost`: it is there and can't be read, which is not the same as no notes.
 *  @param {string} dir @returns {Promise<{ draft: any, lost: boolean }>} */
async function readDraft(dir) {
  const path = `${dir}/draft.json`;
  try { return { draft: JSON.parse(await fs.readFile(path, "utf8")), lost: false }; }
  catch { return { draft: null, lost: await fs.exists(path) }; }
}

/** Whether the full review has it open: in the pane it recorded (meta.json) while that is there; or in a window, of
 *  which Herdr lists none, but the review notes when it was opened and when it was closed undecided (seen.json).
 *  @param {string} dir @returns {Promise<boolean>} */
async function openElsewhere(dir) {
  const [meta, seen] = await Promise.all([readJson(`${dir}/meta.json`), readJson(`${dir}/seen.json`)]);
  if (meta?.pane) return panes().some((p) => p.pane === meta.pane);
  return !!(meta?.overlay || meta?.opening) && (seen?.opened_at ?? 0) > (seen?.deferred_at ?? 0);
}

/** Whether what a form would send is what the decision says. @param {ChoiceForm} f @param {Decision | null} d @returns {boolean} */
function sameAnswer(f, d) {
  /** @param {Record<string, string>} [a] @param {Record<string, string>} [b] */
  const same = (a = {}, b = {}) => f.qs.every((q) => (a[q.question] ?? "") === (b[q.question] ?? ""));
  if (d?.decision === "answer") { const r = f.result(); return same(r.answers, d.answers) && same(r.notes, d.notes); }
  if (d?.decision === "clarify") { const r = f.clarifyResult(); return same(r.asks, d.asks) && same(r.picks, d.picks); }
  return false;
}

/** A sent answer as a form's draft: which options its labels are, and what is left as the Other text (the reverse of
 *  ChoiceForm.answerOf). @param {Question[]} questions @param {{ answers?: Record<string, string>, notes?: Record<string, string> }} decision
 *  @returns {ChoiceDraft} */
export function answerDraft(questions, { answers = {}, notes = {} }) {
  /** @type {Required<Pick<ChoiceDraft, "picks" | "other" | "otherOn" | "notes">>} */
  const out = { picks: [], other: [], otherOn: [], notes: [] };
  for (const q of questions) {
    let left = answers[q.question] ?? "";
    /** @type {number[]} */
    let picks = [];
    const whole = q.options.findIndex((o) => o.label === left);
    if (whole >= 0) { picks = [whole]; left = ""; }
    else if (q.multiSelect) for (;;) {
      // The longest label that fits: "Errors, late" may be one option and "Errors" another.
      const next = q.options.map((o, i) => ({ i, n: o.label.length, fits: left === o.label || left.startsWith(`${o.label}, `) }))
        .filter((o) => o.fits && o.n && !picks.includes(o.i)).sort((x, y) => y.n - x.n)[0];
      if (!next) break;
      picks.push(next.i);
      left = left.slice(next.n + 2);
    }
    out.picks.push(picks);
    out.other.push(left);
    out.otherOn.push(!!left);
    out.notes.push(notes[q.question] ?? "");
  }
  return out;
}

/** What says where a review stands: these go last, and come back if one of them won't. */
const STANDING = ["sent.json", "decision.json", "cancelled", "request.json"];
/** Deletes a review's folder, and only a real folder directly in the spool. A link inside it goes, not what it points
 *  at. When something can't be deleted the review is still whole enough to be listed, as over, and tried again.
 *  @param {string} id */
async function removeReview(id) {
  const dir = `${spool()}/${id}`;
  if (!(await fs.exists(dir))) return;
  if (!(await reviewIds()).includes(id)) throw new Error(`${id} is not a review`);
  /** @param {string} d @param {string[]} [but] */
  const empty = async (d, but = []) => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      if (but.includes(e.name)) continue;
      if (e.isDirectory()) { await empty(`${d}/${e.name}`); await fs.rmdir(`${d}/${e.name}`); }
      else await fs.unlink(`${d}/${e.name}`);
    }
  };
  await empty(dir, STANDING);
  /** @type {[path: string, text: string][]} */
  const gone = [];
  try {
    for (const name of STANDING) {
      const path = `${dir}/${name}`;
      if (!(await fs.exists(path))) continue;
      const text = await fs.readFile(path, "utf8");
      await fs.unlink(path);
      gone.push([path, text]);
    }
  } catch (e) {
    for (const [path, text] of gone) await fs.writeFile(path, text).catch(() => {});
    throw e;
  }
  await fs.rmdir(dir);
}

/** The form, which takes no change while `blocked`. */
class Form extends ChoiceForm {
  /** @param {Question[]} questions @param {ChoiceDraft | null} saved @param {{ onChange: () => void, refocus: () => void, blocked: () => boolean }} opts */
  constructor(questions, saved, opts) { super(questions, saved, opts); this.blocked = opts.blocked; }
  /** @param {number} qi @param {number} oi @param {Context} cx */
  pick(qi, oi, cx) { if (!this.blocked()) super.pick(qi, oi, cx); }
  /** @param {number} qi @param {Context} cx */
  toggleOther(qi, cx) { if (!this.blocked()) super.toggleOther(qi, cx); }
  /** @param {number} qi @param {Context} cx */
  toggleNote(qi, cx) { if (!this.blocked()) super.toggleNote(qi, cx); }
  /** @param {number} qi @param {Context} cx */
  toggleUnclear(qi, cx) { if (!this.blocked()) super.toggleUnclear(qi, cx); }
}

export class Detail {
  /** `cx`: the inbox view's context (init's): this redraws that view.
   *  @param {DetailOpts} opts @param {Context | AsyncContext} cx */
  constructor(opts, cx) {
    this.opts = opts;
    this.sz = opts.sz;
    this.cfg = opts.cfg;
    /** @type {QueueItem | null} */
    this.item = null;
    /** @type {Page | null} */
    this.page = null;
    this.run = 0;     // the current selection: a load from an earlier one is dropped
    this.reads = 0;   // the same for re-reads of one item
    this.serial = 0;
    this.width = 0;   // in the pixels a script writes; 0 until the first layout
    this.released = false;
    this.leaving = false; // the window is on its way out: nothing new starts, and a failure is told outside it
    this.auto = 0;        // the selection (`run`) that the inbox made by itself
    this.until = 0;       // presses that act are ignored until then
    this.askEnd = 0;      // the same, and Enter too, after the footer's question: its buttons were where others are now
    /** On their way to disk, by review. @type {Map<string, Act>} */
    this.acts = new Map();
    /** What was settled here, by review: how its item reads from then on. @type {Map<string, Partial<QueueItem>>} */
    this.mine = new Map();
    /** @type {Map<string, Draft>} */
    this.drafts = new Map();
    /** The last write in line, by review. @type {Map<string, Promise<unknown>>} */
    this.lines = new Map();
    /** Decisions on their way to disk. @type {Set<Promise<unknown>>} */
    this.sending = new Set();
    this.scroll = ScrollHandle.new();
    /** On the folder of the file on show. @type {import("herdr").FolderWatch | null} */
    this.watch = null;
    /** @type {AsyncContext | null} */
    this.acx = null;
    cx.spawn(async (acx) => { this.acx = acx; });
  }

  /** The settings changed. @param {{ sz: Scale, cfg: ReviewConfig | null }} o */
  configure({ sz, cfg }) { this.sz = sz; this.cfg = cfg; }

  /** What is drawn is what is selected. */
  get settled() { return !!this.page && !this.page.loading && this.page.item.id === this.item?.id; }
  /** A text field in here has the keyboard. */
  get typing() { return this.settled && !!this.page.form?.typing; }
  /** The footer is asking whether to dismiss or discard: it takes the keys first. */
  get asking() { return this.settled && !!this.page.ask && !this.page.form?.typing; }
  /** The inbox has just moved here by itself: a press now was meant for what was here before. */
  get guarded() { return (this.auto === this.run && this.page?.item.id !== this.item?.id) || Date.now() < this.until || this.justAsked; }
  /** The footer's question has only just gone. */
  get justAsked() { return Date.now() < this.askEnd; }

  release() {
    if (this.released) return;
    this.released = true;
    this.lastWords();
    this.item = null;
    this.watch?.cancel();
    this.run++;
    this.reads++;
    this.page?.form?.release();
    this.page = null;
    this.scroll.release();
  }

  /** The window goes, now: what it takes with it is said outside it. */
  lastWords() {
    const tell = (/** @type {QueueItem} */ item, /** @type {string} */ what) =>
      notify({ title: "Review inbox", body: `The inbox closed before ${what} on “${item.req.title || "Review"}” ${what === "your decision" ? "was" : "were"} saved. Open it again to check.`, level: "error" });
    for (const act of this.acts.values()) if (act.kind !== "discard") tell(act.item, "your decision");
    for (const [id, d] of this.drafts) if (d.want !== null && d.item && !this.settledHere(id)) tell(d.item, "your picks");
  }

  // ---- what is selected ---------------------------------------------------------

  /** Selects `item`. Reads only. `auto`: the inbox moved here by itself.
   *  @param {QueueItem | null} item @param {Context | AsyncContext} cx @param {{ auto?: boolean }} [o] */
  show(item, cx, { auto = false } = {}) {
    if (this.released) return;
    if (item) item = this.asShown(item);
    if (item && item.id === this.item?.id) { this.update(item, cx); return; }
    this.item = item;
    const run = ++this.run;
    this.reads++;
    this.auto = auto ? run : 0;
    this.until = 0;
    this.away();
    this.watch?.cancel();
    this.watch = null;
    if (!item) { this.swap(null); cx.notify(); return; }
    if (!this.page) this.swap(this.blank(item, "quiet"));
    // A redraw now is one more item gone past: don't build the last one's long tail for it (unless they are down there).
    else if (!(this.scroll.offset().y > 0)) this.page.limit = Math.min(this.page.limit, BLOCKS);
    cx.notify();
    cx.spawn(async (cx) => {
      cx.timer.after(SLOW_MS, (cx) => { if (run === this.run && !this.settled) { this.swap(this.blank(this.item, "slow")); cx.notify(); } });
      if (item.req.kind !== "choice") {
        await new Promise((r) => cx.timer.after(LOAD_MS, () => r()));
        if (run !== this.run) return;
      }
      const stamp = this.draftOf(item.id).stamp;
      const read = await this.read(item);
      if (run !== this.run) return;
      this.swap(this.build(this.item, read, stamp)); // this.item: it may have been updated meanwhile
      cx.notify();
      const page = this.page;
      cx.timer.after(REST_MS, (cx) => {
        if (run !== this.run || page !== this.page) return;
        page.limit = Infinity; // for good: it may still grow
        if (page.blocks.length > BLOCKS) cx.notify();
      });
      await this.follow(run, cx);
    });
  }

  /** The selected item as it is on disk now. What is on screen stays; `fate`, `newer` and `removed` are said above it.
   *  @param {QueueItem} item @param {Context | AsyncContext} cx */
  update(item, cx) {
    item = this.asShown(item);
    if (this.released || !this.item || item.key !== this.item.key) return;
    if (item.id !== this.item.id) { this.show(item, cx); return; }
    const was = this.item;
    this.item = item;
    const act = this.acts.get(item.id);
    if (act) { act.later = item; return; } // finish() takes it from there
    const page = this.page;
    if (!this.settled) { if (page?.item.id === item.id) page.item = item; return; }
    page.item = item;
    if (page.act?.state === "gone" && !isOpen(item)) page.act = null;
    if (page.ask && (item.removed || (page.ask.kind === "dismissed" && !isOpen(item)))) this.endAsk(page);
    cx.notify();
    if (page.form) {
      if (isOpen(was) && !isOpen(item)) this.closeForm(page);
      else if (isOpen(item)) this.takeDraft(page, cx);
      return;
    }
    if (!item.removed) cx.spawn((cx) => this.reread(cx));
  }

  /** The text and the notes of the page on show, as they are now. @param {AsyncContext} cx */
  async reread(cx) {
    const { run, page } = this, n = ++this.reads, { item } = page, read = await this.read(item);
    if (run !== this.run || n !== this.reads || page !== this.page) return;
    if (read.text === page.text && read.error === page.error && JSON.stringify(this.notesOf(read.draft)) === JSON.stringify(page.notes)) return;
    this.take(page, read);
    cx.notify();
  }

  /** @param {Page} page @param {{ draft: any, text: string | null, error: string | null }} read */
  take(page, { draft, text, error }) {
    page.notes = this.notesOf(draft);
    page.error = error;
    // A file that can't be read any more keeps the text it had, under the error.
    if (text !== null && text !== page.text) Object.assign(page, { text }, this.split(text, error, page.item));
  }

  /** A document on a file follows the file for as long as it is selected. @param {number} run @param {AsyncContext} cx */
  async follow(run, cx) {
    const { file, mode } = this.item.req;
    if (!file || mode !== "send") return;
    for (;;) {
      const watch = this.watch = watchFolder(file.replace(/[\\/][^\\/]*$/, "") || "/");
      let polls = false;
      watch.catch(() => { polls = true; });
      if (this.settled && !this.item.removed) await this.reread(cx); // what changed before the watch began
      try { await watch; } catch {}
      if (polls) await new Promise((r) => cx.timer.after(FOLLOW_MS, () => r()));
      if (run !== this.run) return;
    }
  }

  /** The person chose "Show it": the list may go on naming the version that was there, with this one as its `newer`.
   *  What was settled here is, though the list may have been read before that.
   *  @param {QueueItem} item @returns {QueueItem} */
  asShown(item) {
    if (item.newer && item.newer.id === this.item?.id) item = item.newer;
    const mine = this.mine.get(item.id);
    return mine && (item.needsYou || mine.removed) ? { ...item, ...mine } : item;
  }

  /** @param {QueueItem} item @returns {Promise<{ draft: any, text: string | null, error: string | null }>} */
  async read(item) {
    const choice = item.req.kind === "choice";
    const [{ draft, lost }, { text, error }] = await Promise.all([
      readDraft(item.dir),
      choice ? { text: null, error: null } : requestText(item.req, (p) => readTextFile(p)),
    ]);
    return { draft, text, error: error ?? (lost && !choice ? LOST : null) };
  }

  /** @param {any} draft @returns {Annotation[]} */
  notesOf(draft) { return Array.isArray(draft) ? ordered(draft) : []; }

  /** @param {QueueItem} item @param {Page["loading"]} loading @returns {Page} */
  blank(item, loading) {
    return { serial: ++this.serial, item, loading, form: null, kept: false, text: null, error: null, blocks: [], notes: [], limit: BLOCKS, why: "",
      act: this.acts.get(item.id) ?? null, ask: null, heights: [], stepped: null };
  }

  /** `stamp`: the draft's, from before it was read.
   *  @param {QueueItem} item @param {{ draft: any, text: string | null, error: string | null }} read @param {number} stamp @returns {Page} */
  build(item, { draft, text, error }, stamp) {
    const page = this.blank(item, null);
    if (item.req.kind === "choice") {
      const d = this.draftOf(item.id);
      // What was picked here and isn't on disk yet, or got there after this read, is newer than what was read.
      const known = d.want ?? (d.stamp !== stamp ? d.base : null);
      if (known === null) d.base = JSON.stringify(mergeDraft(item.req.questions ?? [], null, null, draft?.choice ?? null));
      page.form = this.newForm(item, JSON.parse(known ?? d.base));
    }
    else Object.assign(page, { text, notes: this.notesOf(draft), ...this.split(text, error, item) });
    return page;
  }

  /** @param {string | null} text @param {string | null} error @param {QueueItem} item @returns {Pick<Page, "blocks" | "error">} */
  split(text, error, item) {
    try { return { blocks: text === null ? [] : toBlocks(text, item.req.file), error }; }
    catch (e) { return { blocks: [], error: `Can't show this text: ${e?.message ?? e}` }; }
  }

  /** The form, with the answer that was sent, else the draft. @param {QueueItem} item @param {ChoiceDraft | null} draft @returns {ChoiceForm} */
  newForm(item, draft) {
    const qs = item.req.questions ?? [], d = item.decision;
    /** @type {Form} */
    const form = new Form(qs, d?.decision === "answer" ? answerDraft(qs, d) : draft, {
      onChange: () => this.changed(item, form), refocus: () => this.opts.refocusList(),
      blocked: () => !this.settled || this.page.form !== form || this.guarded || this.leaving || this.settledHere(item.id) || this.page.act?.state === "gone",
    });
    return form;
  }

  /** The question on screen is over. With nothing filled in, it shows what was answered; else it keeps what the person
   *  had, which was never sent. @param {Page} page */
  closeForm(page) {
    const f = page.form;
    if (f.typing) { f.typing = false; this.opts.refocusList(); }
    page.kept = (f.answered > 0 || [...f.other, ...f.notes, ...f.unclear].some((s) => s.trim())) && !sameAnswer(f, page.item.decision);
    if (page.kept) return;
    f.release();
    page.form = this.newForm(page.item, null);
  }

  /** @param {Page | null} page */
  swap(page) {
    const form = this.page?.form;
    if (form?.typing) this.opts.refocusList();
    form?.release();
    this.page = page;
    if (page) this.scroll.scroll_to_item(0);
    if (page && this.auto === this.run) this.until = Date.now() + GUARD_MS;
  }

  // ---- drafts -------------------------------------------------------------------

  /** @param {string} id @returns {Draft} */
  draftOf(id) {
    let d = this.drafts.get(id);
    if (!d) this.drafts.set(id, d = { item: null, base: null, want: null, failed: false, stamp: 0 });
    return d;
  }

  /** Runs `write` after every earlier write for this review. @template T @param {string} id @param {() => Promise<T>} write @returns {Promise<T>} */
  inLine(id, write) {
    const run = (this.lines.get(id) ?? Promise.resolve()).then(write);
    const end = run.catch(() => {}).then(() => { if (this.lines.get(id) === end) this.lines.delete(id); });
    this.lines.set(id, end);
    return run;
  }

  /** Once everything asked for so far is on disk (or has failed). */
  async flushed() { while (this.lines.size + this.sending.size) await Promise.all([...this.lines.values(), ...this.sending]); }

  /** A pick or a keystroke in the form. A field's change comes from outside a click, so this asks for the redraw.
   *  @param {QueueItem} item @param {ChoiceForm} form */
  changed(item, form) {
    const page = this.page;
    if (page?.form === form) { page.why = ""; if (page.act?.state === "failed") page.act = null; }
    this.opts.onTouch?.();
    if (!this.settledHere(item.id)) this.save(item, form);
    this.acx?.notify();
  }

  /** The form as draft.json (main.js writes the same). One that can't be written is kept, and the page says so.
   *  @param {QueueItem} item @param {ChoiceForm} form */
  save(item, form) {
    const d = this.draftOf(item.id), want = JSON.stringify(form.toDraft());
    if (want === (d.want ?? d.base)) return;
    Object.assign(d, { item, want });
    d.stamp++;
    this.writeDraft(item);
  }

  /** @param {QueueItem} item */
  writeDraft({ id, dir, req }) {
    const d = this.draftOf(id), qs = req.questions ?? [];
    this.inLine(id, async () => {
      if (d.want === null || this.released || this.settledHere(id)) return; // it went with an earlier one, or it is over
      const mine = d.want;
      let there = null;
      try {
        const over = !(await fs.exists(dir)) || (await fs.exists(`${dir}/decision.json`)) || (await fs.exists(`${dir}/cancelled`));
        if (!over) {
          // Whole or not at all, which fs.writeFile doesn't promise.
          there = await saveChoice(`${dir}/draft.json`, qs, JSON.parse(d.base ?? "null"), JSON.parse(mine),
            { readText: (p) => readTextFile(p), writeText: writeTextFile, still: () => !this.released && !this.settledHere(id) });
          if (!there) return;
          d.base = mine;
        }
        if (d.want === mine) d.want = null;
        d.failed = false;
      } catch { d.failed = true; }
      d.stamp++;
      this.acx?.notify();
      // Another view's changes went along: this form hasn't got them yet.
      if (there && this.acx && JSON.stringify(there) !== mine && this.page?.item.id === id) this.takeDraft(this.page, this.acx);
    });
  }

  /** Takes in a draft that the full review or the notch changed, under what was changed here, unless a field has the
   *  keyboard. @param {Page} page @param {Context | AsyncContext} cx */
  takeDraft(page, cx) {
    const { item } = page, d = this.draftOf(item.id), stamp = d.stamp, n = ++this.reads, qs = item.req.questions ?? [];
    if (d.want !== null && !d.failed) return; // that write brings it along
    cx.spawn(async (cx) => {
      const draft = await readJson(`${item.dir}/draft.json`);
      if (n !== this.reads || page !== this.page || !this.settled || d.stamp !== stamp || !isOpen(page.item) || this.settledHere(item.id)) return;
      if (!draft) return; // none, or half written
      const was = page.form, there = mergeDraft(qs, null, null, draft.choice ?? null), theirs = JSON.stringify(there);
      const next = d.want === null ? theirs : JSON.stringify(mergeDraft(qs, JSON.parse(d.base ?? "null"), JSON.parse(d.want), there));
      if (next === JSON.stringify(was.toDraft())) return;
      if (was.typing) { cx.timer.after(TYPING_MS, (cx) => { if (page === this.page) this.takeDraft(page, cx); }); return; }
      d.base = theirs;
      if (d.want !== null) d.want = next === theirs ? null : next;
      d.failed = d.want !== null;
      page.form = this.newForm(page.item, JSON.parse(next));
      page.form.fq = was.fq;
      page.form.fo = was.fo;
      page.form.compare = was.compare;
      was.release();
      cx.notify();
    });
  }

  // ---- actions ------------------------------------------------------------------

  /** Decided or discarded here, or about to be. @param {string} id */
  settledHere(id) { return this.acts.has(id) || this.mine.has(id); }

  /** Whether something can be done about the item on this page now. It must be the one selected: a button drawn for
   *  another page does nothing. @param {Page | null} page @returns {page is Page} */
  free(page) {
    return !!page && page === this.page && this.settled && !this.released && !this.leaving && !this.guarded && !this.settledHere(page.item.id) && page.act?.state !== "gone";
  }

  /** @param {Context} cx @param {Page | null} [page] */
  submit(cx, page = this.page) {
    if (page?.form?.complete && !twins(page.item)) this.decide(page, { decision: "answer", ...page.form.result() }, cx);
  }

  /** @param {Context} cx @param {Page | null} [page] */
  explain(cx, page = this.page) {
    if (page?.form && !twins(page.item)) this.decide(page, { decision: "clarify", ...page.form.clarifyResult() }, cx);
  }

  /** @param {Context} cx @param {Page | null} [page] */
  done(cx, page = this.page) {
    if (page?.item.req.mode === "send" && !page.loading && !page.notes.length) this.decide(page, { decision: "read" }, cx);
  }

  /** Writes the decision on the page's review. @param {Page} page
   *  @param {Extract<WithoutAt<Decision>, { decision: "answer" | "clarify" | "read" }> | { decision: "dismissed" }} decision @param {Context} cx */
  decide(page, decision, cx) {
    if (!this.free(page) || !isOpen(page.item)) return;
    const { item } = page, kind = decision.decision;
    if (kind !== "read" && !running(item.req.terminal)) {
      page.why = `Not sent: ${whoOf(item)} is no longer running, so it would reach nobody`;
      this.opts.onOutcome(item.key, "nobody", item.id);
      cx.notify();
      return;
    }
    const act = this.begin(page, kind, cx);
    cx.spawn(async () => {
      // It waits for nothing of ours: a draft that is slow to save doesn't hold up the answer it is a draft of.
      const sent = this.send(page, decision).catch(() => ({ outcome: /** @type {const} */ ("failed"), says: "" }));
      this.sending.add(sent);
      const { outcome, says = "" } = await sent;
      this.sending.delete(sent);
      if (says) act.says = says;
      this.finish(item, act, outcome, says || (outcome === "failed" && page.form ? "Your picks are kept." : ""));
    });
  }

  /** "kept": nothing was written, or not all is dealt with, and `says` tells why.
   *  @param {Page} page @param {Extract<WithoutAt<Decision>, { decision: "answer" | "clarify" | "read" }> | { decision: "dismissed" }} decision
   *  @returns {Promise<{ outcome: "done" | "failed" | "gone" | "kept", says?: string }>} */
  async send({ item, text }, decision) {
    const { dir, req } = item, kind = decision.decision, read = kind === "read";
    if (read) {
      if (await openElsewhere(dir)) return { outcome: "kept", says: "It is open in the full review: finish it there" };
      const [now, { draft, lost }] = await Promise.all([requestText(req, (p) => readTextFile(p)), readDraft(dir)]);
      if (lost) return { outcome: "kept", says: LOST };
      if (this.notesOf(draft).length) return { outcome: "kept", says: "It has unsent notes" };
      if (now.text !== null && now.text !== text) return { outcome: "kept", says: "It has just changed: this is the new text" };
    }
    let at = Date.now();
    const wrote = await writeDecision(dir, decision, { readJson, exists: (p) => fs.exists(p), writeFile: (p, s) => writeTextFile(p, s, null), now: () => (at = Date.now()) });
    if (wrote !== "sent") return { outcome: wrote };
    /** @type {Partial<QueueItem>} */
    const mine = { state: STATE_OF[kind], needsYou: false, at, decision: /** @type {Decision} */ ({ ...decision, at }) };
    this.mine.set(item.id, mine);
    if (read) {
      // A note saved in the full review in the same moment.
      const { draft, lost } = await readDraft(dir);
      return lost || this.notesOf(draft).length ? { outcome: "kept", says: lost ? LOST : "Marked as read, but it has unsent notes" } : { outcome: "done" };
    }
    if (kind === "dismissed" || !(await fs.exists(`${dir}/cancelled`))) return { outcome: "done" };
    mine.state = "interrupted";
    return { outcome: "gone", says: "The agent stopped waiting before this reached it" };
  }

  /** @param {Page} page @param {Act["kind"]} kind @param {Context} cx @returns {Act} */
  begin(page, kind, cx) {
    /** @type {Act} */
    const act = { item: page.item, kind, state: "sending" };
    page.act = act;
    page.why = "";
    this.acts.set(page.item.id, act);
    this.dropField(page);
    cx.notify();
    return act;
  }

  /** @param {Page} page */
  dropField({ form }) { if (form?.typing) { form.typing = false; this.opts.refocusList(); } }

  /** @param {QueueItem} item @param {Act} act @param {"done" | "failed" | "gone" | "kept"} outcome @param {string} why what there is to add */
  finish(item, act, outcome, why) {
    this.acts.delete(item.id);
    if (this.released) return;
    const { acx } = this, page = this.page?.item.id === item.id ? this.page : null;
    if (outcome !== "kept") act.state = outcome;
    if (this.item?.id === item.id) this.item = this.asShown(act.later ?? this.item);
    if (page) {
      page.act = outcome === "kept" || (outcome === "failed" && page.ask) ? null : act;
      if (outcome === "done") {
        page.item = this.asShown(act.later ?? page.item);
        this.endAsk(page);
        // A little after the inbox moves on, so the buttons don't come back first.
        acx?.timer.after(OUTCOME_MS + 200, (cx) => { if (page.act === act) { page.act = null; cx.notify(); } });
      } else {
        if (page.ask && outcome === "failed" && !page.ask.refused) page.ask.error = act.kind === "discard" ? why : "Could not write it. Nothing was sent.";
        else if (outcome !== "failed") this.endAsk(page);
        if (outcome === "kept") page.why = why;
        // What was typed while it was on its way.
        if (page.form) this.save(item, page.form);
        this.writeDraft(item);
        if (acx && this.item?.id === item.id) this.update(this.item, acx);
      }
    }
    if (outcome !== "done" && act.kind !== "discard" && (!page || page !== this.page || !this.settled || this.leaving)) {
      const said = outcome === "failed" ? "Could not send your decision on" : outcome === "gone" ? "Your decision didn't count on" : "Not done with";
      notify({ title: "Review inbox", body: `${said} “${item.req.title || "Review"}”. ${why || (outcome === "gone" ? "It was settled elsewhere first." : "")}`, level: "error" });
    }
    this.opts.onOutcome(item.key, outcome === "done" ? (act.kind === "discard" ? "discarded" : STATE_OF[act.kind]) : outcome, item.id);
    acx?.notify();
  }

  /** @param {Page} page */
  openFull(page) { if (!this.justAsked) this.opts.openFull(page.item); }

  /** @param {Context} cx @param {Page | null} [page] */
  askDismiss(cx, page = this.page) {
    if (this.free(page) && isOpen(page.item) && page.item.state === "pending") this.ask(page, "dismissed", cx);
  }

  /** @param {Context} cx @param {Page | null} [page] */
  askDiscard(cx, page = this.page) {
    if (page && page === this.page && this.settled && !this.leaving && !this.guarded && !this.acts.has(page.item.id) && !isOpen(page.item) && !page.item.removed && !page.item.newer) this.ask(page, "discard", cx);
  }

  /** @param {Page} page @param {Ask["kind"]} kind @param {Context} cx */
  ask(page, kind, cx) {
    page.act = null;
    page.ask = { kind, at: Date.now(), onConfirm: false, error: "", refused: false,
      members: page.item.members.map(memberOf) };
    this.dropField(page);
    this.opts.refocusList();
    cx.notify();
  }

  /** @param {Context} cx */
  cancelAsk(cx) {
    if (!this.page?.ask || this.acts.has(this.page.item.id)) return;
    this.endAsk(this.page);
    cx.notify();
  }

  /** @param {Page} page */
  endAsk(page) {
    if (!page.ask) return;
    page.ask = null;
    this.askEnd = Date.now() + GUARD_MS;
  }

  /** The person pressed, or took the keys, somewhere else: the footer's question is off, and a field that was about to
   *  get the keyboard doesn't. */
  away() {
    const page = this.page;
    if (!page) return;
    if (page.form) page.form.focusing = null;
    if (!this.acts.has(page.item.id)) this.endAsk(page);
  }

  /** A press on something in here that isn't the footer. @param {Context} cx */
  pressed(cx) { this.away(); cx.stop_propagation(); cx.notify(); }

  /** @param {Context} cx @param {Page | null} [page] */
  confirm(cx, page = this.page) {
    const ask = this.asking && page === this.page ? page.ask : null;
    // The second click of a double-click lands where this button has just appeared.
    if (!ask || ask.refused || this.leaving || Date.now() - ask.at < GUARD_MS || this.acts.has(page.item.id)) return;
    if (ask.kind === "dismissed") this.decide(page, { decision: "dismissed" }, cx);
    else this.discard(page, ask, cx);
  }

  /** Deletes what was asked about, and only that: a version that came since stays. @param {Page} page @param {Ask} ask @param {Context} cx */
  discard(page, ask, cx) {
    const { item } = page, act = this.begin(page, "discard", cx);
    cx.spawn(async () => {
      let why = "";
      await this.inLine(item.id, async () => {
        for (const m of ask.members) {
          try { why = await this.whyKeep(m, item); } catch (e) { why = String(e?.message ?? e); }
          if (why) { ask.refused = true; ask.error = why; return; }
        }
        // Oldest first, and no further than what fails: the newest, which the row stands for, stays for a retry.
        try { for (const { id } of [...ask.members].reverse()) await removeReview(id); } catch (e) { why = String(e?.message ?? e); }
      });
      if (!why) this.mine.set(item.id, { removed: true, needsYou: false });
      else if (!ask.refused) notify({ title: "Review inbox", body: `Could not discard all of “${item.req.title || "Review"}”: ${why}`, level: "error" });
      this.finish(item, act, why ? "failed" : "done", why);
    });
  }

  /** Why this version can't be discarded after all, or "". @param {Member} m @param {QueueItem} item @returns {Promise<string>} */
  async whyKeep(m, item) {
    if (!isReviewId(m.id)) return "It is not a review.";
    if (!(await reviewIds()).includes(m.id)) return (await fs.exists(`${spool()}/${m.id}`)) ? "Its folder is a link to somewhere else." : ""; // gone already
    const rec = await readReview(m.id);
    if (!rec) return "One of its files can't be read.";
    const live = rec.req.mode !== "send" && running(rec.req.terminal);
    if (rec.state === "pending" && live) return `${whoOf(item)} is waiting for an answer on it.`;
    const now = memberOf(rec);
    if (now.state === "pending") now.state = "orphaned";
    if (JSON.stringify(now) !== JSON.stringify(m)) return "It has changed since you asked.";
    if (live && rec.decision && Date.now() - rec.decision.at < READ_MS) return `${whoOf(item)} may not have read the answer yet. Try again in a few seconds.`;
    return "";
  }

  /** @param {string} k ctrl- read as cmd- @param {Context} cx @returns {boolean} whether it was used */
  onKey(k, cx) {
    const page = this.page, f = page?.form;
    if (!this.settled) return false;
    if (this.asking) return this.askKey(page.ask, k, cx);
    this.endAsk(page);
    if (k === "enter" && this.justAsked) return true;
    if (!f || !isOpen(page.item)) {
      if (k !== "enter" || !this.entersFull(page)) return this.step(page, k);
      this.openFull(page);
      return true;
    }
    if (f.onKey(k, cx)) { cx.notify(); return true; }
    if (k === "cmd-enter") {
      if (f.complete || twins(page.item)) this.submit(cx);
      else if (f.firstOpen >= 0) { f.fq = f.firstOpen; f.fo = 0; cx.notify(); }
      return true;
    }
    if (!f.typing && (k === "?" || k === "shift-?" || k === "shift-/")) { this.explain(cx); return true; }
    return false;
  }

  /** Cancel has the focus until it is moved. Moving through the list still works, and cancels.
   *  @param {Ask} ask @param {string} k @param {Context} cx @returns {boolean} */
  askKey(ask, k, cx) {
    if (/^(up|down|j|k|home|end)$/.test(k)) return false;
    if (k === "escape" || (k === "enter" && !ask.onConfirm)) this.cancelAsk(cx);
    else if (k === "enter") this.confirm(cx);
    else if (/^(tab|shift-tab|left|right)$/.test(k) && !ask.refused) { ask.onConfirm = k === "left" ? false : k === "right" ? true : !ask.onConfirm; cx.notify(); }
    return true;
  }

  /** ↑↓ through a text, a block at a time: down reveals the first one that isn't wholly above the panel's end, up the
   *  last one that starts above its top. A block taller than the panel goes from one of its ends to the other: Herdr
   *  can only be asked to reveal a whole child. @param {Page} page @param {string} k @returns {boolean} */
  step(page, k) {
    const down = k === "down" || k === "j";
    if (!down && k !== "up" && k !== "k") return false;
    const from = this.scroll.offset().y, end = from + this.scroll.viewport_size().height, n = page.heights.length;
    // The scroll area's children: a 1px line, the rows, and the space at the end.
    let to = down ? n + 1 : 0, top = 1;
    for (let i = 0; i < n; i++) {
      const bottom = top + (page.heights[i] ?? 0);
      if (down && bottom > end + 1) { to = i + 1; break; }
      if (!down && top < from - 1) to = i + 1;
      top = bottom;
    }
    // Nothing moved last time (it was in view after all): one further.
    if (page.stepped?.to === to && page.stepped.from === from) to = down ? Math.min(n + 1, to + 1) : Math.max(0, to - 1);
    page.stepped = { to, from };
    this.scroll.scroll_to_item(to);
    return true;
  }

  /** Whether the footer's button to the full review wears the ↵. @param {Page} page @returns {boolean} */
  entersFull({ item, form, notes, loading }) {
    return !loading && !item.removed && (!isOpen(item) || (!form && (item.req.mode !== "send" || notes.length > 0)));
  }

  // ---- view ---------------------------------------------------------------------

  /** Fills its container. `narrow`: it is under its own row, which already names it. `focused`: it has the keys.
   *  @param {Theme} t @param {{ narrow?: boolean, focused?: boolean }} [o] @returns {Element} */
  render(t, { narrow = false, focused = false } = {}) {
    // Under a row there is no title of its own: never the last page under the next one's.
    const r = roles(t), page = narrow && this.item && this.page?.item.id !== this.item.id ? this.blank(this.item, "quiet") : this.page;
    const root = v_flex().id("detail").size_full().min_w(0).min_h(0).overflow_hidden().bg(r.surface).text_color(r.ink)
      .on_size_change((s, cx) => {
        const was = this.width >= 640;
        this.width = s.width / (Number(settings().zoom) || 1);
        if (was !== this.width >= 640) cx.notify();
      });
    if (!page) return root;
    const px = narrow ? 16 : 20;
    const banners = [this.renderBanner(page, t, px), this.renderUnsaved(page, t, px)].filter(Boolean), footer = this.renderFooter(page, t, px);
    const rows = this.renderBody(page, t, narrow);
    page.heights.length = rows.length;
    return root
      .child(this.renderHeader(page, t, px, narrow, focused))
      .children(banners)
      .child(div().id("dt-body").flex_1().min_h(0).w_full().overflow_y_scrollbar().track_scroll(this.scroll)
        // scroll_to_item(0) goes here: revealing a taller first child could stop at its end.
        .child(div().h(1))
        .children(rows.map((row, i) => div().id(`dt-row-${page.serial}-${i}`).w_full().min_w(0).px(px)
          .on_size_change((s) => { page.heights[i] = s.height / (Number(settings().zoom) || 1); }).child(row)))
        .child(div().h(24)))
      .when(!!footer, (el) => el.child(footer));
  }

  /** @param {Page} page @param {Theme} t @param {number} px @param {boolean} narrow @param {boolean} focused @returns {Element} */
  renderHeader(page, t, px, narrow, focused) {
    const { item } = page, r = roles(t), req = item.req, who = whoOf(item);
    const version = item.versions > 1 || (req.version ?? 1) > 1 ? `v${req.version ?? item.versions}` : null;
    const age = isOpen(item) && item.state === "pending" ? `waiting ${ago(req.created)}` : since(isOpen(item) ? req.created : item.at);
    const ic = isDoc(req) ? "doc" : req.kind === "choice" ? "decision" : req.kind === "ask" ? "ask" : "plan";
    return h_flex().id("dt-header").flex_none().w_full().h(narrow ? 40 : 56).pl(px).pr(px - 10).gap(10).items_center()
      .border_b_1().border_color(focused ? r.lineStrong : r.line)
      .child(div().flex_none().text_color(r.ink2).child(icon(ic, 16)))
      .child(v_flex().flex_1().min_w(0).gap(1)
        .child(h_flex().w_full().min_w(0).gap(6).items_baseline()
          .child(div().min_w(0).truncate().text_size(this.sz(TYPE.md)).font_semibold().child(KIND[req.kind ?? "plan"] ?? "Review"))
          .when(!!version, (el) => el.child(div().flex_none().text_size(this.sz(TYPE.xs)).text_color(r.ink3).child(version))))
        .when(!narrow, (el) => el.child(div().w_full().min_w(0).truncate().text_size(this.sz(TYPE.xs)).text_color(r.ink3)
          .child([who, whereOf(item), age].filter(Boolean).join(" · ")))))
      .when(!!item.live && !item.silent && !item.removed, (el) => el.child(div().flex_none().on_mouse_down("left", (_e, cx) => this.pressed(cx))
        .child(btn("dt-go", t, { label: "Go to agent", ic: "send", tooltip: `Go to ${who}`, onClick: () => this.opts.goToAgent(item) }))));
  }

  /** One line above the text. @param {string} id @param {string} says @param {Color} ink @param {Theme} t @param {number} px @returns {Element} */
  bar(id, says, ink, t, px) {
    const r = roles(t);
    return h_flex().id(id).flex_none().w_full().min_h(36).py(4).pl(px).pr(px - 10).gap(8).items_center().bg(r.sunken).border_b_1().border_color(r.line)
      .child(div().flex_1().min_w(0).truncate().text_size(this.sz(TYPE.sm)).font_medium().text_color(ink).child(says));
  }

  /** The picks on screen that couldn't be written. @param {Page} page @param {Theme} t @param {number} px @returns {Element | null} */
  renderUnsaved({ item, form }, t, px) {
    if (!form || !isOpen(item) || !this.drafts.get(item.id)?.failed || this.settledHere(item.id)) return null;
    return this.bar("dt-unsaved", "Your picks could not be saved. They are only here.", roles(t).remove, t, px)
      .child(div().flex_none().on_mouse_down("left", (_e, cx) => this.pressed(cx))
        .child(btn("dt-save", t, { label: "Retry", ic: "refresh", onClick: () => this.writeDraft(item) })));
  }

  /** What happened to the item since it was selected. @param {Page} page @param {Theme} t @param {number} px @returns {Element | null} */
  renderBanner(page, t, px) {
    const { item } = page, r = roles(t), newer = item.newer;
    const says = item.removed ? `${this.mine.get(item.id)?.removed ? "Discarded" : "No longer available"}${newer ? ". A newer version is there" : ""}`
      : newer ? (newer.needsYou ? "A newer version is waiting" : "There is a newer version")
      : item.fate !== "answered" || this.mine.has(item.id) ? null
      : item.state === "dismissed" ? "Dismissed elsewhere" : item.state === "read" ? "Marked as read elsewhere" : "Answered elsewhere";
    if (!says) return null;
    return this.bar("dt-banner", says, r.ink2, t, px)
      .when(!!newer, (el) => el.child(div().flex_none().on_mouse_down("left", (_e, cx) => this.pressed(cx))
        .child(btn("dt-newer", t, { label: "Show it", onClick: (cx) => {
          if (page !== this.page || !this.settled) return;
          this.show(newer, cx);
          this.opts.onShowNewer?.(item.key, cx);
        } }))));
  }

  /** The scroll area's rows. @param {Page} page @param {Theme} t @param {boolean} narrow @returns {Element[]} */
  renderBody(page, t, narrow) {
    const r = roles(t), { item, form, blocks } = page;
    /** @param {string} s */
    const caption = (s) => div().pt(8).pb(4).text_size(this.sz(TYPE.xs)).font_semibold().text_color(r.ink2).child(s);
    /** @param {string} s */
    const quiet = (s) => div().py(8).text_size(this.sz(TYPE.md)).text_color(r.ink3).whitespace_normal().child(s);
    const title = item.req.title ?? "Review";
    const rows = [narrow ? div().h(8) : div().id("dt-title").pt(16).pb(10).text_size(this.sz(TYPE.title)).font_semibold().whitespace_normal().child(title)];
    if (page.loading) return page.loading === "slow" ? [...rows, quiet("Loading…")] : rows;

    const outcome = this.outcomeOf(item, t);
    if (outcome) rows.push(div().pb(8).child(this.renderOutcome(outcome, page, t)));
    // Notes that went with a send or an approval are in the outcome.
    if (page.notes.length && (!item.decision || item.decision.decision === "read")) {
      rows.push(caption(plural(page.notes.length, "unsent note")),
        ...page.notes.map((a, i) => div().pb(i === page.notes.length - 1 ? 8 : 6).child(this.renderNote(a, item, t))));
    }
    if (form) {
      if (page.kept) rows.push(caption("What you had here, not sent"));
      else if (outcome) rows.push(caption(form.qs.length > 1 ? "The questions" : "The question"));
      return [...rows, form.qs.length
        ? form.render(t, { open: isOpen(item), sz: this.sz, narrow: this.width < 640 })
        : quiet("No questions to answer.")];
    }
    if (page.error) rows.push(div().pb(8).child(this.renderError(page.error, t)));
    if (outcome || page.notes.length) rows.push(caption(isDoc(item.req) ? "The document" : item.req.kind === "ask" ? "The request" : "The plan"));
    if (!blocks.length) return page.error ? rows : [...rows, quiet("Nothing to read.")];
    const size = this.cfg?.ui?.textSize > 0 ? this.cfg.ui.textSize : TYPE.read;
    // A document that opens with its own title has just been given one, here or by its row.
    const from = blocks[0].kind === "heading" && plain(blocks[0].src).trim() === title.trim() ? 1 : 0;
    return [...rows, ...blocks.slice(from, page.limit).map((b, i) => this.renderBlock(b, i + from, i === 0, page, t).text_size(size))];
  }

  /** @param {string} error @param {Theme} t @returns {Element} */
  renderError(error, t) {
    const r = roles(t);
    return div().id("dt-error").relative().pl(16).pr(12).py(10).rounded(RADIUS.card).bg(tint(r.remove, FILL)).overflow_hidden()
      .child(rail(r.remove))
      .child(div().text_size(this.sz(TYPE.sm)).text_color(r.ink).whitespace_normal().child(error));
  }

  /** Text keeps its own presses (selection, ⌘C), but the keys come to this side. @param {Context} cx */
  pressText(cx) { this.opts.onPress?.(cx); cx.stop_propagation(); }

  /** One block of the text (main.js renderBlock without its notes and toolbar).
   *  @param {Block} b @param {number} i @param {boolean} first @param {Page} page @param {Theme} t @returns {Element} */
  renderBlock(b, i, first, page, t) {
    const r = roles(t), id = `dt-${page.serial}-${i}`, heading = b.kind === "heading";
    const html = HTML.test(page.item.req.file ?? "") && !b.markdown;
    return div().w_full().min_w(0).pl(b.level * 20).pt(!heading ? 3 : first ? 6 : 22).pb(heading ? 6 : 3)
      .child(b.kind === "choice" ? this.renderChoice(b, i, page, t)
        : div().when(b.kind === "table", (el) => el.p(10).rounded(RADIUS.control).bg(r.sunken))
          .when(b.kind === "quote", (el) => el.text_color(r.ink2))
          .on_mouse_down("left", (_e, cx) => this.pressText(cx))
          .child((html ? TextView.html(id, b.html ?? b.src) : TextView.markdown(id, b.markdown ?? b.src)).selectable(true)));
  }

  /** A ```choice block to read; it is answered in the full review. @param {Block} b @param {number} i @param {Page} page
   *  @param {Theme} t @returns {Element} */
  renderChoice(b, i, page, t) {
    const r = roles(t);
    const picked = page.notes.find((a) => a.type === "choice" && a.block === i && !a.file)?.picked ?? [];
    return v_flex().w_full().gap(10).py(4)
      .child(h_flex().w_full().gap(8).items_baseline()
        .child(div().flex_1().min_w(0).font_semibold().whitespace_normal().child(b.question ?? ""))
        .child(div().flex_none().text_size(this.sz(TYPE.xs)).text_color(r.ink3).child(b.multi ? "Pick any" : "Pick one")))
      .child(h_flex().w_full().flex_wrap().gap(6).children((b.options ?? []).map((o, oi) =>
        choiceChip(t, `dt-chip-${i}-${oi}`, o.label, picked.includes(o.label), { open: false, sz: this.sz, tooltip: o.description }))));
  }

  /** @param {Annotation} a @param {QueueItem} item @param {Theme} t @returns {Element} */
  renderNote(a, item, t) {
    const r = roles(t), color = kindColor(a.type, t), [ic, label] = NOTE[a.type] ?? NOTE.comment;
    const quote = a.type === "choice" ? a.question : a.quote;
    const text = a.type === "choice" ? (a.picked ?? []).join(", ") || a.text : a.text;
    return v_flex().id(`dt-note-${a.id}`).relative().w_full().gap(5).pl(14).pr(12).py(8).rounded(RADIUS.card).bg(r.surface)
      .border_1().border_color(r.line).overflow_hidden()
      .child(rail(color))
      .child(h_flex().w_full().gap(8).items_center().text_size(this.sz(TYPE.xs))
        .child(h_flex().flex_none().gap(5).items_center().text_color(color).font_semibold().child(icon(ic, 12)).child(label))
        .child(div().flex_1().min_w(0).truncate().text_color(r.ink3)
          .child([a.file && fileLabel(a.file, item.req.file, undefined), since(a.created ?? Date.now())].filter(Boolean).join(" · "))))
      .when(!!quote, (el) => el.child(div().pl(8).border_l_2().border_color(r.line).text_size(this.sz(TYPE.sm)).italic()
        .text_color(r.ink2).whitespace_normal().when(a.type === "delete", (q) => q.line_through()).child(clip(plain(quote), 200))))
      .when(!!text?.trim(), (el) => el.child(div().text_size(this.sz(TYPE.md)).whitespace_normal()
        .when(a.type === "replace", (e) => e.px(8).py(4).rounded(RADIUS.control - 1).bg(tint(color, FILL))).child(text.trim())));
  }

  /** How it ended; null while it hasn't, or when nobody knows (removed first). Wording as in main.js renderResult.
   *  @param {QueueItem} item @param {Theme} t @returns {Outcome | null} */
  outcomeOf(item, t) {
    if (item.needsYou) return null;
    const r = roles(t), who = whoOf(item), plan = (item.req.kind ?? "plan") === "plan", d = item.decision, s = item.sent;
    // These leave no time of their own: `at` is when it was asked.
    const asked = `Asked ${since(item.req.created)}`, when = since(item.at);
    const late = d && d.decision !== "dismissed" ? " Your answer came after that, and didn't reach it." : "";
    /** @param {Color} color @param {string} ic @param {string} title @param {string} body @param {Partial<Outcome>} [more] @returns {Outcome} */
    const out = (color, ic, title, body, more = {}) => ({ color, ic, title, body, when, rows: [], md: "", ...more });
    switch (item.state) {
      case "answered": {
        const { answers = {}, notes = {} } = d?.decision === "answer" ? d : {};
        return out(r.ok, "check", "Answered", `${who} has your answer.`,
          { rows: Object.entries(answers).map(([label, text]) => ({ label, text, note: notes[label] })) });
      }
      case "clarify": {
        const { asks = {}, picks = {} } = d?.decision === "clarify" ? d : {};
        return out(r.comment, "help", "Sent back to explain", `${who} will explain the options in a document, and you pick there.`,
          { rows: [...new Set([...Object.keys(asks), ...Object.keys(picks)])].map((q) => ({ label: q, text: asks[q] ?? "", note: picks[q] && `Leaning towards: ${picks[q]}` })) });
      }
      case "approved": {
        const notes = d?.decision === "approve" ? d.notes ?? "" : "";
        return out(r.ok, "check", `${plan ? "Plan approved" : "Approved"}${notes ? " with notes" : ""}`,
          notes ? `${who} has your notes.` : plan ? `${who} can start.` : `${who} can continue.`, { md: notes });
      }
      case "changes": return out(r.comment, "send", plan ? "Changes requested" : "Feedback sent",
        plan ? `${who} will revise the plan.` : `${who} has your feedback.`, { md: d?.decision === "deny" ? d.feedback ?? "" : "" });
      case "sent": return out(r.ok, "send", s?.savedTo ? `Saved ${plural(s.count ?? 1, "note")} to ${base(s.savedTo)}` : s?.count ? `Sent ${plural(s.count, "note")}` : "Feedback sent",
        s?.savedTo ? "No agent was there to send them to." : `${who} has your feedback.`, { md: (d?.decision === "deny" ? d.feedback : null) ?? s?.md ?? "" });
      case "read": return out(r.ok, "check", "Read", "You marked it as read.");
      case "dismissed": return out(r.ink3, "x", "Dismissed", "Closed without a decision.");
      case "replaced": return out(r.ink3, "pencil", "Replaced", `A newer ${plan ? "version of this plan" : item.req.kind === "choice" ? "question" : "version"} took its place.${late}`, { when: asked });
      case "interrupted": return out(r.ink3, "x", "No longer waiting", `${who} stopped waiting for this.${late}`, { when: asked });
      case "orphaned": return out(r.ink3, "x", "Agent gone", `${who} is no longer running, so an answer would reach nobody.`, { when: asked });
      default: return null;
    }
  }

  /** @param {Outcome} o @param {Page} page @param {Theme} t @returns {Element} */
  renderOutcome(o, page, t) {
    const r = roles(t);
    const part = () => v_flex().w_full().gap(3).pt(10).border_t_1().border_color(r.line);
    return v_flex().id("dt-outcome").relative().w_full().gap(10).pl(16).pr(14).py(12).rounded(RADIUS.card).bg(tint(o.color, FILL)).overflow_hidden()
      .child(rail(o.color))
      .child(h_flex().w_full().gap(12).items_center()
        .child(div().flex_none().text_color(o.color).child(icon(o.ic, 16)))
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(h_flex().w_full().gap(8).items_baseline()
            .child(div().flex_1().min_w(0).truncate().text_size(this.sz(TYPE.md)).font_semibold().child(o.title))
            .child(div().flex_none().text_size(this.sz(TYPE.xs)).text_color(r.ink3).child(o.when)))
          .child(div().text_size(this.sz(TYPE.sm)).text_color(r.ink2).whitespace_normal().child(o.body))))
      .children(o.rows.map((row) => part()
        .child(div().text_size(this.sz(TYPE.sm)).text_color(r.ink2).whitespace_normal().child(row.label))
        .when(!!row.text, (el) => el.child(div().text_size(this.sz(TYPE.md)).font_medium().whitespace_normal().child(row.text)))
        .when(!!row.note, (el) => el.child(div().text_size(this.sz(TYPE.sm)).text_color(r.ink2).whitespace_normal().child(row.note)))))
      .when(!!o.md.trim(), (el) => el.child(part().text_size(this.sz(TYPE.sm)).on_mouse_down("left", (_e, cx) => this.pressText(cx))
        .child(TextView.markdown(`dt-${page.serial}-out`, o.md).selectable(true))));
  }

  /** What can be done about it: the ways out on the left, the one main action last on the right. None once it's removed.
   *  @param {Page} page @param {Theme} t @param {number} px @returns {Element | null} */
  renderFooter(page, t, px) {
    const r = roles(t), { item, form, act, ask } = page;
    if (item.removed && !act) return null;
    const bar = () => h_flex().id("dt-footer").flex_none().w_full().h(52).pl(px - 10).pr(px).gap(8).items_center().border_t_1().border_color(r.line)
      .on_mouse_down("left", stopPress);
    if (act?.state === "done") return bar().child(div().flex_1()).child(btn("dt-outcome-btn", t, { label: DONE[act.kind], ic: "check", variant: "tinted", color: r.ok, disabled: true }));
    if (ask && !form?.typing) return this.renderAsk(bar(), page, ask, t);
    const open = isOpen(item), busy = act?.state === "sending" || act?.state === "gone";
    /** @type {Element[]} */
    let right;
    let says = act?.state === "failed" ? `Not sent.${form ? " Your picks are kept." : ""}` : act?.state === "gone" ? act.says ?? "Not sent: it was settled elsewhere" : page.why;
    /** The button that did it says how it goes. @param {Act["kind"]} kind @param {string} label */
    const label = (kind, label) => (act?.kind !== kind ? label : act.state === "sending" ? "Sending…" : act.state === "failed" ? "Retry" : label);
    const full = (/** @type {string} */ label, /** @type {"solid" | "tinted" | "ghost"} */ variant) =>
      btn("dt-open", t, { label, variant, kbd: this.entersFull(page) ? "↵" : null, onClick: () => this.openFull(page) });
    if (page.loading) right = [];
    else if (open && form && twins(item)) {
      says ||= "Two questions here read the same: answer them there";
      right = [full("Open full review", "solid")];
    } else if (open && form) {
      if (!says && !form.complete && form.qs.length) says = `${form.answered} of ${form.qs.length} answered`;
      right = [
        btn("dt-explain", t, { label: label("clarify", "Explain first"), ic: "help", disabled: busy, tooltip: "Ask for an explanation before you pick", onClick: (cx) => this.explain(cx, page) }),
        btn("dt-submit", t, { label: label("answer", "Submit"), variant: "solid", kbd: "⌘↵", disabled: busy || !form.complete,
          tooltip: form.complete ? null : "Answer every question first", onClick: (cx) => this.submit(cx, page) }),
      ];
    } else if (open && page.notes.length) right = [full("Continue notes", "solid")];
    else if (open && item.req.mode === "send") right = [full("Open full review", "ghost"), btn("dt-done", t, { label: label("read", "Done reading"), ic: "check", variant: "solid", disabled: busy, onClick: (cx) => this.done(cx, page) })];
    else right = [full("Open full review", open ? "solid" : "tinted")]; // tinted: nothing is waiting for it
    const dismiss = open && item.state === "pending", discard = !open && !item.newer;
    return bar()
      .when(dismiss, (el) => el.child(btn("dt-dismiss", t, { label: label("dismissed", "Dismiss…"), disabled: busy, tooltip: `${whoOf(item)} falls back to its own prompt`, onClick: (cx) => this.askDismiss(cx, page) })))
      .when(discard, (el) => el.child(btn("dt-discard", t, { label: act?.kind === "discard" && busy ? "Discarding…" : item.versions > 1 ? `Discard ${item.versions} versions…` : "Discard…", disabled: busy, onClick: (cx) => this.askDiscard(cx, page) })))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(this.sz(TYPE.xs)).text_color(act?.state === "failed" || page.why ? r.remove : r.ink3).child(says))
      .children(right);
  }

  /** The question, what follows from it, and the two answers; the one Enter would take has the ring.
   *  @param {Element} bar @param {Page} page @param {Ask} ask @param {Theme} t @returns {Element} */
  renderAsk(bar, page, ask, t) {
    const { item } = page, r = roles(t), busy = this.acts.has(item.id), n = ask.members.length, dismiss = ask.kind === "dismissed";
    const what = item.req.kind === "choice" ? "question" : (item.req.kind ?? "plan") === "plan" ? "plan" : "request";
    const title = ask.refused ? "Not discarded" : dismiss ? `Dismiss this ${what}?` : n > 1 ? `Discard ${n} versions?` : "Discard this review?";
    const says = ask.error || (dismiss ? `${whoOf(item)} falls back to its own prompt` : "Deleted for good, with any notes on it");
    /** @param {Element} el @param {boolean} on */
    const ring = (el, on) => el.border_1().border_color(on ? r.ink : r.line);
    return bar
      .child(v_flex().flex_1().min_w(0).pl(10).gap(1)
        .child(div().truncate().text_size(this.sz(TYPE.sm)).font_medium().child(title))
        .child(div().id("dt-ask-says").truncate().text_size(this.sz(TYPE.xs)).text_color(ask.error ? r.remove : r.ink2).child(says)))
      .child(ring(btn("dt-cancel", t, { label: ask.refused ? "Close" : "Cancel", disabled: busy, onClick: (cx) => this.cancelAsk(cx) }), !ask.onConfirm))
      .when(!ask.refused, (el) => el.child(ring(btn("dt-confirm", t, { variant: "solid", color: r.remove, disabled: busy,
        label: busy ? (dismiss ? "Sending…" : "Discarding…") : ask.error ? "Retry" : dismiss ? "Dismiss" : "Discard", onClick: (cx) => this.confirm(cx, page) }), ask.onConfirm)));
  }
}
