// The inbox's right side: the selected item, all of it (drawn by inbox-detail-view.js). A decision is the real question
// form (choice.js); a plan, an ask or a document is its full text; anything resolved is its outcome first, then what was
// asked.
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
import { CodeBlocks } from "./code.js";
import { ScrollHandle } from "gpui-base";
import * as fs from "fs/promises";
import { notify, readTextFile, watchFolder, writeTextFile } from "herdr";
import { ChoiceForm } from "./choice.js";
import { requestText, toBlocks } from "./content.js";
import { ordered } from "./feedback.js";
import { isOpen, renderDetail, twins, whoOf } from "./inbox-detail-view.js";
import { GUARD_MS } from "./motion.js";
import { mergeDraft, saveChoice, writeDecision } from "./quick.js";
import { STATE_OF, isReviewId, openElsewhere, readDraft, readReview, removeReview, reviewIds, running, spool } from "./spool.js";
import { readJson } from "./util.js";

/** @import { Annotation, Block, Decision, Question, ReviewConfig, ReviewState, Theme } from "./types"
 *  @import { QueueItem } from "./inbox-core.js"
 *  @import { ChoiceDraft } from "./choice.js"
 *  @import { WithoutAt } from "./quick.js"
 *  @import { AsyncContext, Context, Element } from "gpui-kit" */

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

/** @param {import("./types").ReviewRecord} r @returns {Member} */
const memberOf = ({ id, state, at, req }) => ({ id, state, at, created: req.created, terminal: req.terminal, session: req.session ?? null });

const LOST = "Can't read the notes saved with it.";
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
    const back = () => { if (!this.typing) this.opts.refocusList(); };
    // An editor keeps the arrows and Enter, which step through the inbox: a plain click gives them back.
    this.code = new CodeBlocks(cx, { refocus: back, clicked: back });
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
    this.code.release();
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

  /** The form as draft.json (reader.js writes the same). One that can't be written is kept, and the page says so.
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

  /** Fills its container. `narrow`: it is under its own row, which already names it. `focused`: it has the keys.
   *  @param {Theme} t @param {{ narrow?: boolean, focused?: boolean }} [o] @returns {Element} */
  render(t, o) { return renderDetail(this, t, o); }
}
