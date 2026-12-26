// The inbox's right side: the selected item, all of it. A decision is the real question form (choice.js); a plan, an
// ask or a document is its full text; anything resolved is its outcome first, then what was asked.
//
// Two items are in play. `item` is the selected one; `page` is what is drawn, with everything it needs loaded. They
// differ only while a new selection loads: the last page stays up, whole (its header, text and buttons agree with each
// other), until the next one can replace it in one frame. So ↑↓ never flashes an empty panel, and never waits for text.
// Keys are refused while they differ, so a digit can't land on an item that is on its way out.
//
// Nothing here writes to the spool yet: submit, explain, done, askDismiss and askDiscard are the buttons' empty ends.
import { div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle, TextView } from "gpui-base";
import { readTextFile, settings } from "herdr";
import {
  AGENT_NAMES, ago, base, btn, choiceChip, clip, icon, kindColor, plural, readJson, roles, stopPress, tint, FILL, RADIUS, TYPE,
} from "./ui.js";
import { plain } from "./blocks.js";
import { ChoiceForm } from "./choice.js";
import { HTML, requestText, toBlocks } from "./content.js";
import { fileLabel, ordered } from "./feedback.js";
import { isDoc } from "./inbox-core.js";

/** @import { Annotation, Block, Question, ReviewConfig, Theme } from "./types"
 *  @import { QueueItem } from "./inbox-core.js"
 *  @import { ChoiceDraft } from "./choice.js"
 *  @import { AsyncContext, Color, Context, Element } from "gpui-kit" */

/** @typedef {(n: number) => number} Scale */
/** @typedef {{ sz: Scale, cfg: ReviewConfig | null, refocusList: () => void, onOutcome: (key: string, outcome: string) => void,
 *    openFull: (item: QueueItem) => void, goToAgent: (item: QueueItem) => void }} DetailOpts */
/** What is drawn. `serial`: unique, for TextView ids. `loading`: "quiet" draws no text yet, "slow" says so. `limit`: how
 *  many blocks are drawn (see REST_MS). `kept`: the form holds picks that were never sent, though the item is over.
 *  @typedef {{ serial: number, item: QueueItem, loading: "quiet" | "slow" | null, form: ChoiceForm | null, kept: boolean,
 *    text: string | null, error: string | null, blocks: Block[], notes: Annotation[], limit: number }} Page */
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
    this.scroll = ScrollHandle.new();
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

  release() {
    if (this.released) return;
    this.released = true;
    this.item = null;
    this.run++;
    this.reads++;
    this.page?.form?.release();
    this.page = null;
    this.scroll.release();
  }

  // ---- what is selected ---------------------------------------------------------

  /** Selects `item`. Reads only. @param {QueueItem | null} item @param {Context | AsyncContext} cx */
  show(item, cx) {
    if (this.released) return;
    if (item) item = this.asShown(item);
    if (item && item.id === this.item?.id) { this.update(item, cx); return; }
    this.item = item;
    const run = ++this.run;
    this.reads++;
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
      const read = await this.read(item);
      if (run !== this.run) return;
      this.swap(this.build(this.item, read)); // this.item: it may have been updated meanwhile
      cx.notify();
      const page = this.page;
      cx.timer.after(REST_MS, (cx) => {
        if (run !== this.run || page !== this.page || page.blocks.length <= page.limit) return;
        page.limit = Infinity;
        cx.notify();
      });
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
    const page = this.page;
    if (!this.settled) { if (page?.item.id === item.id) page.item = item; return; }
    page.item = item;
    cx.notify();
    if (page.form) { if (isOpen(was) && !isOpen(item)) this.closeForm(page); return; }
    if (item.removed) return;
    const run = this.run, n = ++this.reads;
    cx.spawn(async (cx) => {
      const { draft, text, error } = await this.read(item);
      if (run !== this.run || n !== this.reads) return;
      page.notes = this.notesOf(draft);
      page.error = error;
      // A file that can't be read any more keeps the text it had, under the error.
      if (text !== null && text !== page.text) Object.assign(page, { text }, this.split(text, error, item));
      cx.notify();
    });
  }

  /** The person chose "Show it": the list may go on naming the version that was there, with this one as its `newer`.
   *  @param {QueueItem} item @returns {QueueItem} */
  asShown(item) { return item.newer && item.newer.id === this.item?.id ? item.newer : item; }

  /** @param {QueueItem} item @returns {Promise<{ draft: any, text: string | null, error: string | null }>} */
  async read(item) {
    const choice = item.req.kind === "choice";
    const [draft, { text, error }] = await Promise.all([
      readJson(`${item.dir}/draft.json`),
      choice ? { text: null, error: null } : requestText(item.req, (p) => readTextFile(p)),
    ]);
    return { draft, text, error };
  }

  /** @param {any} draft @returns {Annotation[]} */
  notesOf(draft) { return Array.isArray(draft) ? ordered(draft) : []; }

  /** @param {QueueItem} item @param {Page["loading"]} loading @returns {Page} */
  blank(item, loading) {
    return { serial: ++this.serial, item, loading, form: null, kept: false, text: null, error: null, blocks: [], notes: [], limit: BLOCKS };
  }

  /** @param {QueueItem} item @param {{ draft: any, text: string | null, error: string | null }} read @returns {Page} */
  build(item, { draft, text, error }) {
    const page = this.blank(item, null);
    if (item.req.kind === "choice") page.form = this.newForm(item, draft?.choice ?? null);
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
    return new ChoiceForm(qs, d?.decision === "answer" ? answerDraft(qs, d) : draft,
      { onChange: () => this.changed(), refocus: () => this.opts.refocusList() });
  }

  /** The question on screen is over. With nothing filled in, it shows what was answered; else it keeps what the person
   *  had, which was never sent. @param {Page} page */
  closeForm(page) {
    const f = page.form;
    if (f.typing) { f.typing = false; this.opts.refocusList(); }
    page.kept = f.answered > 0 || [...f.other, ...f.notes, ...f.unclear].some((s) => s.trim());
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
  }

  // ---- actions ------------------------------------------------------------------

  /** A pick or a keystroke in the form. A field's change comes from outside a click, so this asks for the redraw. */
  changed() { this.acx?.notify(); }

  /** @param {Context} _cx */
  submit(_cx) {}
  /** @param {Context} _cx */
  explain(_cx) {}
  /** @param {Context} _cx */
  done(_cx) {}
  /** @param {Context} _cx */
  askDismiss(_cx) {}
  /** @param {Context} _cx */
  askDiscard(_cx) {}

  /** @param {string} k ctrl- read as cmd- @param {Context} cx @returns {boolean} whether it was used */
  onKey(k, cx) {
    const page = this.page, f = page?.form;
    if (!this.settled || !f || !isOpen(page.item)) return false;
    if (f.onKey(k, cx)) { cx.notify(); return true; }
    if (k === "cmd-enter") {
      if (f.complete) this.submit(cx);
      else if (f.firstOpen >= 0) { f.fq = f.firstOpen; f.fo = 0; cx.notify(); }
      return true;
    }
    if (!f.typing && (k === "?" || k === "shift-?" || k === "shift-/")) { this.explain(cx); return true; }
    return false;
  }

  // ---- view ---------------------------------------------------------------------

  /** Fills its container. `narrow`: it is under its own row, which already names it. `focused`: it has the keys.
   *  @param {Theme} t @param {{ narrow?: boolean, focused?: boolean }} [o] @returns {Element} */
  render(t, { narrow = false, focused = false } = {}) {
    const r = roles(t), page = this.page;
    const root = v_flex().id("detail").size_full().min_w(0).min_h(0).overflow_hidden().bg(r.surface).text_color(r.ink)
      .on_size_change((s, cx) => {
        const was = this.width >= 640;
        this.width = s.width / (Number(settings().zoom) || 1);
        if (was !== this.width >= 640) cx.notify();
      });
    if (!page) return root;
    const px = narrow ? 16 : 20;
    const banner = this.renderBanner(page, t, px), footer = this.renderFooter(page, t, px);
    return root
      .child(this.renderHeader(page, t, px, narrow, focused))
      .when(!!banner, (el) => el.child(banner))
      .child(div().id("dt-body").flex_1().min_h(0).w_full().overflow_y_scrollbar().track_scroll(this.scroll)
        // Presses here don't drag the window.
        .on_mouse_down("left", (_e, cx) => { this.opts.refocusList(); cx.stop_propagation(); })
        // scroll_to_item(0) goes here: revealing a taller first child could stop at its end.
        .child(div().h(1))
        .children(this.renderBody(page, t, narrow).map((row) => div().w_full().min_w(0).px(px).child(row)))
        .child(div().h(24)))
      .when(!!footer, (el) => el.child(footer));
  }

  /** @param {Page} page @param {Theme} t @param {number} px @param {boolean} narrow @param {boolean} focused @returns {Element} */
  renderHeader({ item }, t, px, narrow, focused) {
    const r = roles(t), req = item.req, who = whoOf(item);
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
      .when(!!item.live && !item.removed, (el) => el.child(div().flex_none().on_mouse_down("left", stopPress)
        .child(btn("dt-go", t, { label: "Go to agent", ic: "send", tooltip: `Go to ${who}`, onClick: () => this.opts.goToAgent(this.page.item) }))));
  }

  /** What happened to the item since it was selected. @param {Page} page @param {Theme} t @param {number} px @returns {Element | null} */
  renderBanner({ item }, t, px) {
    const r = roles(t), newer = item.newer;
    const says = item.removed ? "No longer available"
      : newer ? (newer.needsYou ? "A newer version is waiting" : "There is a newer version")
      : item.fate !== "answered" ? null
      : item.state === "dismissed" ? "Dismissed elsewhere" : item.state === "read" ? "Marked as read elsewhere" : "Answered elsewhere";
    if (!says) return null;
    return h_flex().id("dt-banner").flex_none().w_full().min_h(36).py(4).pl(px).pr(px - 10).gap(8).items_center().bg(r.sunken).border_b_1().border_color(r.line)
      .child(div().flex_1().min_w(0).truncate().text_size(this.sz(TYPE.sm)).font_medium().text_color(r.ink2).child(says))
      .when(!!newer && !item.removed, (el) => el.child(div().flex_none().on_mouse_down("left", stopPress)
        .child(btn("dt-newer", t, { label: "Show it", onClick: (cx) => this.show(newer, cx) }))));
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
    if (page.notes.length && !item.decision) {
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
      .child(div().absolute().top(0).bottom(0).left(0).w(2).bg(r.remove))
      .child(div().text_size(this.sz(TYPE.sm)).text_color(r.ink).whitespace_normal().child(error));
  }

  /** One block of the text (main.js renderBlock without its notes and toolbar).
   *  @param {Block} b @param {number} i @param {boolean} first @param {Page} page @param {Theme} t @returns {Element} */
  renderBlock(b, i, first, page, t) {
    const r = roles(t), id = `dt-${page.serial}-${i}`, heading = b.kind === "heading";
    const html = HTML.test(page.item.req.file ?? "") && !b.markdown;
    return div().w_full().min_w(0).pl(b.level * 20).py(heading ? 6 : 3).when(heading && !first, (el) => el.mt(16))
      .child(b.kind === "choice" ? this.renderChoice(b, i, page, t)
        : div().when(b.kind === "table", (el) => el.p(10).rounded(RADIUS.control).bg(r.sunken))
          .when(b.kind === "quote", (el) => el.text_color(r.ink2))
          // Text keeps its own presses (selection, ⌘C).
          .on_mouse_down("left", stopPress)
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
      .child(div().absolute().top(0).bottom(0).left(0).w(2).bg(color))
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
      case "replaced": return out(r.ink3, "pencil", "Replaced", `A newer ${plan ? "version of this plan" : item.req.kind === "choice" ? "question" : "version"} took its place.`, { when: asked });
      case "interrupted": return out(r.ink3, "x", "No longer waiting", `${who} stopped waiting for this.`, { when: asked });
      case "orphaned": return out(r.ink3, "x", "Agent gone", `${who} is no longer running, so an answer would reach nobody.`, { when: asked });
      default: return null;
    }
  }

  /** @param {Outcome} o @param {Page} page @param {Theme} t @returns {Element} */
  renderOutcome(o, page, t) {
    const r = roles(t);
    const part = () => v_flex().w_full().gap(3).pt(10).border_t_1().border_color(r.line);
    return v_flex().id("dt-outcome").relative().w_full().gap(10).pl(16).pr(14).py(12).rounded(RADIUS.card).bg(tint(o.color, FILL)).overflow_hidden()
      .child(div().absolute().top(0).bottom(0).left(0).w(2).bg(o.color))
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
      .when(!!o.md.trim(), (el) => el.child(part().text_size(this.sz(TYPE.sm)).on_mouse_down("left", stopPress)
        .child(TextView.markdown(`dt-${page.serial}-out`, o.md).selectable(true))));
  }

  /** What can be done about it: the ways out on the left, the one main action last on the right. None once it's removed.
   *  @param {Page} page @param {Theme} t @param {number} px @returns {Element | null} */
  renderFooter(page, t, px) {
    const r = roles(t), { item, form } = page;
    if (item.removed) return null;
    const open = isOpen(item);
    /** @type {Element[]} */
    let right;
    let says = "";
    const full = (/** @type {string} */ label, /** @type {"solid" | "tinted" | "ghost"} */ variant) =>
      btn("dt-open", t, { label, variant, kbd: variant === "ghost" ? null : "↵", onClick: () => this.opts.openFull(this.page.item) });
    if (page.loading) right = [];
    else if (open && form) {
      if (!form.complete && form.qs.length) says = `${form.answered} of ${form.qs.length} answered`;
      right = [
        btn("dt-explain", t, { label: "Explain first", ic: "help", tooltip: "Ask for an explanation before you pick", onClick: (cx) => this.explain(cx) }),
        btn("dt-submit", t, { label: "Submit", variant: "solid", kbd: "⌘↵", disabled: !form.complete,
          tooltip: form.complete ? null : "Answer every question first", onClick: (cx) => this.submit(cx) }),
      ];
    } else if (open && page.notes.length) right = [full("Continue notes", "solid")];
    else if (open && item.req.mode === "send") right = [full("Open full review", "ghost"), btn("dt-done", t, { label: "Done reading", ic: "check", variant: "solid", onClick: (cx) => this.done(cx) })];
    else right = [full("Open full review", open ? "solid" : "tinted")]; // tinted: nothing is waiting for it
    const dismiss = open && item.state === "pending", discard = !open && !item.newer;
    return h_flex().id("dt-footer").flex_none().w_full().h(52).pl(px - 10).pr(px).gap(8).items_center().border_t_1().border_color(r.line)
      .on_mouse_down("left", stopPress)
      .when(dismiss, (el) => el.child(btn("dt-dismiss", t, { label: "Dismiss…", tooltip: `${whoOf(item)} falls back to its own prompt`, onClick: (cx) => this.askDismiss(cx) })))
      .when(discard, (el) => el.child(btn("dt-discard", t, { label: item.versions > 1 ? `Discard ${item.versions} versions…` : "Discard…", onClick: (cx) => this.askDiscard(cx) })))
      .child(div().flex_1().min_w(0).truncate().text_right().text_size(this.sz(TYPE.xs)).text_color(r.ink3).child(says))
      .children(right);
  }
}
