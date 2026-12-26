// A quick decision (review kind "choice", see bin/bridge.mjs): an agent's questions, each with options to pick.
//
// The questions are AskUserQuestion's shape: [{question, header, multiSelect, options: [{label, description, preview}]}].
// Each question gets a card: option rows (radio, or checkboxes when multiSelect), an "Other…" row with a text field, and
// an optional note. An option's `preview` (markdown) shows beside the options while that option is hovered or focused.
//
// Keys (Reader.onKey hands them here first, unless a text field has the keyboard):
//   1–9   pick that option of the focused question (single choice moves on to the next unanswered question)
//   0     Other…             ↑↓  move between options      space / ↵  pick the focused option     c  Compare
//   tab / shift-tab  next / previous question                      ⌘↵ (the review)  submit
//   ?     Explain first (finish.js): send the questions back to the agent to explain, with what's unclear (per question)
// The answer to a question is its picked labels in option order, joined with ", ", then the Other text, as Claude's
// AskUserQuestion reports them. Submitting needs every question answered; Explain first needs nothing.
//
// Helping the person understand: a question's `context` shows under it, the agent's pick wears a Recommended badge
// (an option's `recommended`, or a "(Recommended)" suffix on Claude's label: shown as a badge, kept in the answer),
// its preview shows by default, and Compare lists every option's description and preview at once.
import { div } from "gpui-kit";
import { v_flex, h_flex, TextView, Input, InputState } from "gpui-base";
/** @import { Question, Theme } from "./types"
 *  @import { Context, Element } from "gpui-kit" */
import { tint, icon, kbd, stopPress, pressable, rail, motionNow } from "./kit.js";
import { QUICK } from "./motion.js";
import { roles, TYPE, RADIUS, FILL } from "./tokens.js";
import { isRecommended, shownLabel } from "./review-key.js";

/** A saved draft of this form (toDraft()): the picked option indexes per question, the Other/note texts, and
 *  whether each Other row / note is on. */
/** @typedef {{ picks?: number[][]; other?: string[]; otherOn?: boolean[]; notes?: string[]; unclear?: string[] }} ChoiceDraft */


/** The per-question render options the review passes down: still taking an answer, the review's text scaler
 *  (config.js scaler), and previews stacked under the options when the window is narrow. */
/** @typedef {{ open: boolean; sz: (n: number) => number; narrow?: boolean }} RenderOpts */

const PLACEHOLDER = { other: "Your answer…", note: "A note for the agent (optional)…",
  unclear: "What's unclear? e.g. what breaks if we change this later (sent with Explain first)…" };

export class ChoiceForm {
  /** `saved`: a draft (toDraft()). `onChange`: called after every change (the review saves the draft). `refocus`: give
   *  the keyboard back to the review (after Enter in a text field). */
  /** @param {Question[]} questions @param {ChoiceDraft | null} saved
   *  @param {{ onChange?: () => void, refocus?: () => void }} [opts] */
  constructor(questions, saved, { onChange, refocus } = {}) {
    this.qs = Array.isArray(questions) ? questions : [];
    const n = this.qs.length;
    /** @template T @param {T[] | undefined} v @param {() => T} f @returns {T[]} */
    const arr = (v, f) => Array.from({ length: n }, (_, i) => (Array.isArray(v) && v[i] !== undefined && v[i] !== null ? v[i] : f()));
    this.picks = arr(saved?.picks, /** @type {() => number[]} */ (() => [])).map((p) => new Set(Array.isArray(p) ? p : []));
    this.other = arr(saved?.other, () => "");
    this.otherOn = arr(saved?.otherOn, () => false);
    this.notes = arr(saved?.notes, () => "");
    this.noteOn = this.notes.map((x) => !!x);
    this.unclear = arr(saved?.unclear, () => "");
    this.unclearOn = this.unclear.map((x) => !!x);
    /** @type {(InputState | null)[]} */
    this.unclearState = new Array(n).fill(null);
    this.compare = new Array(n).fill(false);  // Compare: every option's description and preview at once
    /** @type {(InputState | null)[]} */
    this.otherState = new Array(n).fill(null);  // InputState, made on first use (never in render)
    /** @type {(InputState | null)[]} */
    this.noteState = new Array(n).fill(null);
    this.fq = 0;          // focused question
    this.fo = 0;          // focused option (options.length is "Other…")
    this.typing = false;  // a text field here has the keyboard
    this.onChange = onChange ?? (() => {});
    /** The field that is about to get the keyboard; null once the keys went elsewhere. @type {InputState | null} */
    this.focusing = null;
    this.refocus = () => { this.focusing = null; refocus?.(); };
  }

  release() {
    this.focusing = null;
    for (const s of [...this.otherState, ...this.noteState, ...this.unclearState]) s?.release();
  }

  /** The draft the review saves (the constructor's `saved`).
   *  @returns {ChoiceDraft} */
  toDraft() {
    return { picks: this.picks.map((p) => [...p].sort((a, b) => a - b)), other: this.other, otherOn: this.otherOn, notes: this.notes, unclear: this.unclear };
  }

  /** toDraft(), which goes on sharing the form's own lists, as it is at this moment. @returns {ChoiceDraft} */
  toDraftCopy() { return JSON.parse(JSON.stringify(this.toDraft())); }

  /** The answer to question `i` ("" when none).
   *  @param {number} i @returns {string} */
  answerOf(i) {
    const q = this.qs[i];
    const labels = q.options.filter((_, oi) => this.picks[i].has(oi)).map((o) => o.label);
    if (this.otherOn[i] && this.other[i].trim()) labels.push(this.other[i].trim());
    return labels.join(", ");
  }

  get answered() { return this.qs.filter((_, i) => this.answerOf(i)).length; }
  get complete() { return this.qs.length > 0 && this.answered === this.qs.length; }
  get firstOpen() { return this.qs.findIndex((_, i) => !this.answerOf(i)); }

  /** What decision.json carries: {answers, notes?}.
   *  @returns {{ answers: Record<string, string>; notes?: Record<string, string> }} */
  result() {
    /** @type {Record<string, string>} */
    const answers = {};
    /** @type {Record<string, string>} */
    const notes = {};
    this.qs.forEach((q, i) => {
      answers[q.question] = this.answerOf(i);
      if (this.notes[i].trim()) notes[q.question] = this.notes[i].trim();
    });
    return Object.keys(notes).length ? { answers, notes } : { answers };
  }

  /** What Explain first sends (decision "clarify"): what's unclear per question, and the answers so far (not final).
   *  Needs nothing answered.
   *  @returns {{ asks?: Record<string, string>; picks?: Record<string, string> }} */
  clarifyResult() {
    /** @type {Record<string, string>} */
    const asks = {};
    /** @type {Record<string, string>} */
    const picks = {};
    this.qs.forEach((q, i) => {
      if (this.unclear[i].trim()) asks[q.question] = this.unclear[i].trim();
      const a = this.answerOf(i);
      if (a) picks[q.question] = a;
    });
    return { ...(Object.keys(asks).length ? { asks } : {}), ...(Object.keys(picks).length ? { picks } : {}) };
  }

  /** One line for toasts and the result card.
   *  @returns {string} */
  summary() {
    return this.qs.map((_, i) => this.answerOf(i)).filter(Boolean).join(" · ");
  }

  // ---- changes -----------------------------------------------------------------

  /** @param {number} qi @param {number} oi @param {Context} cx */
  pick(qi, oi, cx) {
    const q = this.qs[qi];
    if (!q) return;
    this.fq = qi;
    this.fo = oi;
    if (oi >= q.options.length) { this.toggleOther(qi, cx); return; }
    const p = this.picks[qi];
    if (q.multiSelect) { if (p.has(oi)) p.delete(oi); else p.add(oi); }
    else {
      const again = p.has(oi);
      p.clear();
      this.otherOn[qi] = false;
      if (!again) p.add(oi);
      // A single choice made: on to the next question still open.
      if (!again) this.advance(qi);
    }
    this.onChange();
  }

  /** @param {number} from */
  advance(from) {
    const n = this.qs.length;
    for (let k = 1; k < n; k++) {
      const i = (from + k) % n;
      if (!this.answerOf(i)) { this.fq = i; this.fo = 0; return; }
    }
  }

  /** @param {number} qi @param {Context} cx */
  toggleOther(qi, cx) {
    const q = this.qs[qi];
    const on = !this.otherOn[qi];
    this.otherOn[qi] = on;
    this.fq = qi;
    this.fo = q.options.length;
    if (on && !q.multiSelect) this.picks[qi].clear();
    if (on) this.focusField("other", qi, cx);
    else if (this.otherState[qi]) this.refocus();
    this.onChange();
  }

  /** "What's unclear?": a question for the agent, sent only by Explain first. @param {number} qi @param {Context} cx */
  toggleUnclear(qi, cx) {
    this.unclearOn[qi] = !this.unclearOn[qi];
    if (this.unclearOn[qi]) this.focusField("unclear", qi, cx);
    else { this.unclear[qi] = ""; this.unclearState[qi]?.set_value(""); this.refocus(); this.onChange(); }
  }

  /** @param {number} qi */
  toggleCompare(qi) { this.compare[qi] = !this.compare[qi]; }

  /** @param {number} qi @param {Context} cx */
  toggleNote(qi, cx) {
    this.noteOn[qi] = !this.noteOn[qi];
    if (this.noteOn[qi]) this.focusField("note", qi, cx);
    else { this.notes[qi] = ""; this.noteState[qi]?.set_value(""); this.refocus(); this.onChange(); }
  }

  /** The text field (made now if it's new: this runs in a handler, not in render) and the keyboard on it.
   *  @param {"other" | "note" | "unclear"} which @param {number} qi @param {Context | undefined} [cx] */
  focusField(which, qi, cx) {
    const states = which === "other" ? this.otherState : which === "unclear" ? this.unclearState : this.noteState;
    const values = which === "other" ? this.other : which === "unclear" ? this.unclear : this.notes;
    if (!states[qi]) {
      const s = InputState.new({ placeholder: PLACEHOLDER[which], value: values[qi] ?? "" });
      s.on("change", () => { values[qi] = s.value(); this.onChange(); });
      s.on("focus", (_e, cx) => { this.typing = true; this.fq = qi; cx.notify(); });
      s.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
      s.on("submit", (_e, cx) => { this.typing = false; this.refocus(); cx.notify(); });
      states[qi] = s;
    }
    const s = states[qi];
    this.focusing = s;
    const go = () => { if (this.focusing === s) { this.focusing = null; s.focus(); } };
    if (cx?.timer) cx.timer.after(30, go);
    else go();
  }

  /** A key for the form; true when it was used. `k` is the keystroke with ctrl- read as cmd-.
   *  @param {string} k @param {Context} cx @returns {boolean} */
  onKey(k, cx) {
    // Esc in a text field: back to the options (the window stays).
    if (this.typing) { if (k !== "escape") return false; this.typing = false; this.refocus(); return true; }
    if (!this.qs.length) return false;
    const q = this.qs[this.fq];
    const rows = q.options.length + 1, { focusing } = this;
    if (/^[1-9]$/.test(k)) {
      const oi = Number(k) - 1;
      if (oi >= q.options.length) return false;
      this.pick(this.fq, oi, cx);
    } else if (k === "0" || k === "o") this.pick(this.fq, q.options.length, cx);
    else if (k === "down" || k === "j") this.fo = (this.fo + 1) % rows;
    else if (k === "up" || k === "k") this.fo = (this.fo - 1 + rows) % rows;
    else if (k === "space" || k === "enter") this.pick(this.fq, this.fo, cx);
    else if (k === "c") this.toggleCompare(this.fq);
    else if (k === "tab") { this.fq = (this.fq + 1) % this.qs.length; this.fo = 0; }
    else if (k === "shift-tab") { this.fq = (this.fq - 1 + this.qs.length) % this.qs.length; this.fo = 0; }
    else return false;
    if (this.focusing === focusing) this.focusing = null;
    return true;
  }

  // ---- view --------------------------------------------------------------------

  /** `open`: the review still takes an answer. `sz`: the review's text scaler. `narrow`: previews go under the options.
   *  @param {Theme} t @param {RenderOpts} opts @returns {Element} */
  render(t, { open, sz, narrow }) {
    return v_flex().w_full().gap(14).children(this.qs.map((q, qi) => this.renderQuestion(q, qi, t, { open, sz, narrow })));
  }

  /** @param {Question} q @param {number} qi @param {Theme} t @param {RenderOpts} opts @returns {Element} */
  renderQuestion(q, qi, t, { open, sz, narrow }) {
    const r = roles(t);
    const focused = open && qi === this.fq;
    const answer = this.answerOf(qi);
    const hasPreview = q.options.some((o) => o.preview);
    const shownPreview = hasPreview ? (q.options[qi === this.fq ? this.fo : -1]?.preview
      ?? q.options.find((_, oi) => this.picks[qi].has(oi))?.preview ?? q.options.find((o) => o.preview && isRecommended(o))?.preview
      ?? q.options.find((o) => o.preview)?.preview) : null;
    const comparing = this.compare[qi];

    const options = v_flex().flex_1().min_w(0).gap(6)
      .children(q.options.map((o, oi) => this.renderOption(q, qi, o, oi, t, { open, sz })))
      .child(this.renderOther(q, qi, t, { open, sz }));
    const preview = !comparing && shownPreview && div().flex_1().min_w(0).p(12).rounded(RADIUS.card).bg(r.sunken)
      .text_size(sz(TYPE.sm)).child(TextView.markdown(`chp-${qi}`, shownPreview).selectable(true));

    // The question in focus gets the primary rail; an answered one, a quiet check.
    return v_flex().id(`chq-${qi}`).relative().w_full().gap(10).pl(18).pr(16).py(16).rounded(RADIUS.card).bg(r.surface).border_1()
      .border_color(focused ? r.lineStrong : r.line).overflow_hidden()
      .when(open, (el) => el.on_mouse_down("left", () => { if (this.fq !== qi) { this.fq = qi; this.fo = 0; } }))
      .child(rail(focused ? r.primary : answer ? r.ok : r.line))
      .child(h_flex().gap(6).items_center().text_size(sz(TYPE.xs)).text_color(r.ink3)
        .child(div().flex_none().child(`Question ${qi + 1} of ${this.qs.length}`))
        .when(!!q.header, (el) => el.child(div().child("·")).child(div().flex_none().font_medium().text_color(r.ink2).child(q.header)))
        .child(div().child("·")).child(div().child(q.multiSelect ? "Pick any" : "Pick one"))
        .child(div().flex_1())
        .when(!!answer, (el) => el.child(h_flex().flex_none().gap(4).items_center().text_color(r.ok)
          .child(icon("check", 11)).child("Answered"))))
      .child(div().text_size(sz(TYPE.read)).font_semibold().text_color(r.ink).whitespace_normal().child(q.question))
      .when(!!q.context, (el) => el.child(div().text_size(sz(TYPE.sm)).text_color(r.ink2).whitespace_normal().child(q.context ?? "")))
      .child(narrow || !preview
        ? v_flex().w_full().gap(10).child(options).when(!!preview, (el) => el.child(preview))
        : h_flex().w_full().gap(12).items_start().child(options).child(preview))
      .when(comparing, (el) => el.child(this.renderCompare(q, qi, t, sz)))
      // The quiet links (a note goes with the answer; What's unclear? goes with Explain first), then their fields.
      .when(open, (el) => el.child(h_flex().w_full().gap(4).flex_wrap().items_center()
        .when(!this.noteOn[qi], (el) => el.child(this.toolLink(`chn-${qi}`, "Add a note", "comment", t, sz, (cx) => { this.toggleNote(qi, cx); cx.notify(); })))
        .when(!this.unclearOn[qi], (el) => el.child(this.toolLink(`chu-${qi}`, "What's unclear?", "help", t, sz, (cx) => { this.toggleUnclear(qi, cx); cx.notify(); })))
        .when(q.options.length > 1, (el) => el.child(this.toolLink(`chc-${qi}`, comparing ? "Hide comparison" : "Compare options",
          "columns", t, sz, (cx) => { this.toggleCompare(qi); cx.notify(); }, comparing)))))
      .when(this.noteOn[qi], (el) => el.child(this.renderNote(qi, t, { open, sz })))
      .when(this.unclearOn[qi], (el) => el.child(this.renderUnclear(qi, t, { open, sz })));
  }

  /** @param {Question} q @param {number} qi @param {Question["options"][number]} o @param {number} oi
   *  @param {Theme} t @param {RenderOpts} opts @returns {Element} */
  renderOption(q, qi, o, oi, t, { open, sz }) {
    const picked = this.picks[qi].has(oi);
    const r = roles(t);
    const focused = open && qi === this.fq && oi === this.fo;
    return h_flex().id(`cho-${qi}-${oi}`).w_full().gap(10).px(12).py(9).items_start().rounded(RADIUS.control + 2).border_1()
      .border_color(picked ? tint(r.ok, "77") : focused ? r.lineStrong : r.line).bg(picked ? tint(r.ok, FILL) : focused ? r.sunken : r.surface)
      .when(open, (el) => pressable(el.cursor_pointer().hover((s) => s.border_color(picked ? r.ok : r.lineStrong))
        .on_hover((h, cx) => { if (h && (this.fq !== qi || this.fo !== oi)) { this.fq = qi; this.fo = oi; cx.notify(); } })
        .on_click((_e, cx) => { this.pick(qi, oi, cx); this.refocus(); cx.notify(); })))
      .child(div().pt(2).child(this.mark(q.multiSelect, picked, t)))
      .child(v_flex().flex_1().min_w(0).gap(2)
        .child(h_flex().gap(6).items_center().flex_wrap()
          .child(div().text_size(sz(TYPE.md)).font_medium().text_color(r.ink).whitespace_normal().child(shownLabel(o)))
          .when(isRecommended(o), (el) => el.child(div().flex_none().h(18).px(6).flex().items_center().rounded(RADIUS.control)
            .text_size(sz(TYPE.xs)).font_medium().text_color(r.primary).bg(tint(r.primary, FILL)).child("Recommended"))))
        .when(!!o.description, (el) => el.child(div().text_size(sz(TYPE.sm)).text_color(r.ink2).whitespace_normal().child(o.description))))
      .when(open && oi < 9, (el) => el.child(div().pt(1).child(kbd(String(oi + 1), r.ink3))));
  }

  /** @param {Question} q @param {number} qi @param {Theme} t @param {RenderOpts} opts @returns {Element} */
  renderOther(q, qi, t, { open, sz }) {
    const on = this.otherOn[qi];
    const oi = q.options.length;
    const r = roles(t);
    const focused = open && qi === this.fq && this.fo === oi;
    const s = this.otherState[qi];
    const row = h_flex().id(`cho-${qi}-other`).w_full().gap(10).px(12).py(9).items_center().rounded(RADIUS.control + 2).border_1()
      .border_color(on ? tint(r.ok, "77") : focused ? r.lineStrong : r.line).bg(on ? tint(r.ok, FILL) : focused ? r.sunken : r.surface)
      .when(open, (el) => pressable(el.cursor_pointer().hover((st) => st.border_color(on ? r.ok : r.lineStrong))
        .on_hover((h, cx) => { if (h && (this.fq !== qi || this.fo !== oi)) { this.fq = qi; this.fo = oi; cx.notify(); } })
        .on_click((_e, cx) => { this.toggleOther(qi, cx); cx.notify(); })))
      .child(this.mark(q.multiSelect, on, t))
      .child(div().flex_1().text_size(sz(TYPE.md)).text_color(on ? r.ink : r.ink2).child("Other…"))
      .when(open, (el) => el.child(kbd("0", r.ink3)));
    // The field: live once it exists; a restored draft shows its text until clicked (states are made in handlers).
    const field = on && (open && s
      ? div().pl(26).on_mouse_down("left", stopPress).child(Input.new(s).w_full().h(32).px(10).items_center().rounded(RADIUS.control).border_1()
        .border_color(r.lineStrong).bg(r.sunken).text_size(sz(TYPE.md)))
      : div().id(`cho-${qi}-other-text`).ml(26).h(32).px(10).flex().items_center().rounded(RADIUS.control).border_1().border_color(r.line)
        .bg(r.sunken).text_size(sz(TYPE.md)).text_color(this.other[qi] ? r.ink : r.ink3)
        .when(open, (el) => el.cursor_text().on_click((_e, cx) => { this.focusField("other", qi, cx); cx.notify(); }))
        .child(this.other[qi] || "Your answer…"));
    return v_flex().w_full().gap(6).child(row).when(!!field, (el) => el.child(field));
  }

  /** @param {number} qi @param {Theme} t @param {RenderOpts} opts @returns {Element} */
  renderNote(qi, t, { open, sz }) {
    const r = roles(t);
    const on = this.noteOn[qi];
    const s = this.noteState[qi];
    if (!on) return div();  // its link is in renderQuestion's row
    const box = open && s
      ? div().flex_1().on_mouse_down("left", stopPress).child(Input.new(s).w_full().h(30).px(10).items_center().rounded(RADIUS.control).border_1()
        .border_color(r.line).bg(r.sunken).text_size(sz(TYPE.sm)))
      : div().id(`chn-${qi}-text`).flex_1().min_h(30).px(10).py(6).rounded(RADIUS.control).border_1().border_color(r.line).bg(r.sunken)
        .text_size(sz(TYPE.sm)).whitespace_normal().text_color(this.notes[qi] ? r.ink : r.ink3)
        .when(open, (el) => el.cursor_text().on_click((_e, cx) => { this.focusField("note", qi, cx); cx.notify(); }))
        .child(this.notes[qi] || "A note for the agent (optional)…");
    return h_flex().w_full().gap(6).items_center()
      .child(div().flex_none().text_color(r.comment).child(icon("comment", 12)))
      .child(box)
      .when(open, (el) => el.child(pressable(div().id(`chn-${qi}-rm`).flex_none().w(22).h(22).rounded(RADIUS.control - 1).flex().items_center().justify_center()
        .text_color(r.ink3).cursor_pointer().tooltip("Remove the note").hover((st) => st.bg(tint(r.remove, FILL)).text_color(r.remove))
        .on_click((_e, cx) => { this.toggleNote(qi, cx); cx.notify(); })).child(icon("trash", 12))));
  }

  /** A quiet text link under a question (Add a note, What's unclear?, Compare options).
   *  @param {string} id @param {string} label @param {string} ic @param {Theme} t @param {(n: number) => number} sz
   *  @param {(cx: Context) => void} onClick @param {boolean} [active] @returns {Element} */
  toolLink(id, label, ic, t, sz, onClick, active = false) {
    const r = roles(t);
    return pressable(div().id(id).flex_none().h(24).px(6).gap(5).flex().items_center().rounded(RADIUS.control).text_size(sz(TYPE.xs))
      .text_color(active ? r.ink : r.ink3).when(active, (el) => el.bg(r.sunken)).cursor_pointer().hover((st) => st.bg(r.sunken).text_color(r.ink))
      .on_click((_e, cx) => onClick(cx)))
      .child(icon(ic, 11)).child(label);
  }

  /** "What's unclear?": a link, then a field whose text goes to the agent with Explain first (never with an answer).
   *  @param {number} qi @param {Theme} t @param {RenderOpts} opts @returns {Element} */
  renderUnclear(qi, t, { open, sz }) {
    const r = roles(t);
    const s = this.unclearState[qi];
    const box = open && s
      ? div().flex_1().on_mouse_down("left", stopPress).child(Input.new(s).w_full().h(30).px(10).items_center().rounded(RADIUS.control).border_1()
        .border_color(r.line).bg(r.sunken).text_size(sz(TYPE.sm)))
      : div().id(`chu-${qi}-text`).flex_1().min_h(30).px(10).py(6).rounded(RADIUS.control).border_1().border_color(r.line).bg(r.sunken)
        .text_size(sz(TYPE.sm)).whitespace_normal().text_color(this.unclear[qi] ? r.ink : r.ink3)
        .when(open, (el) => el.cursor_text().on_click((_e, cx) => { this.focusField("unclear", qi, cx); cx.notify(); }))
        .child(this.unclear[qi] || PLACEHOLDER.unclear);
    return h_flex().w_full().gap(6).items_center()
      .child(div().flex_none().text_color(r.primary).child(icon("help", 12)))
      .child(box)
      .when(open, (el) => el.child(pressable(div().id(`chu-${qi}-rm`).flex_none().w(22).h(22).rounded(RADIUS.control - 1).flex().items_center().justify_center()
        .text_color(r.ink3).cursor_pointer().tooltip("Remove the question").hover((st) => st.bg(tint(r.remove, FILL)).text_color(r.remove))
        .on_click((_e, cx) => { this.toggleUnclear(qi, cx); cx.notify(); })).child(icon("trash", 12))));
  }

  /** Compare: every option with its description and full preview, stacked under headings (nothing is picked here).
   *  @param {Question} q @param {number} qi @param {Theme} t @param {(n: number) => number} sz @returns {Element} */
  renderCompare(q, qi, t, sz) {
    const r = roles(t);
    return v_flex().id(`chcmp-${qi}`).w_full().gap(10).p(12).rounded(RADIUS.card).bg(r.sunken)
      .children(q.options.map((o, oi) => v_flex().w_full().gap(4).when(oi > 0, (el) => el.pt(10).border_t_1().border_color(r.line))
        .child(h_flex().gap(6).items_center()
          .child(div().flex_none().text_size(sz(TYPE.xs)).text_color(r.ink3).child(String(oi + 1)))
          .child(div().text_size(sz(TYPE.md)).font_semibold().text_color(r.ink).whitespace_normal().child(shownLabel(o)))
          .when(isRecommended(o), (el) => el.child(div().flex_none().text_size(sz(TYPE.xs)).font_medium().text_color(r.primary).child("Recommended"))))
        .child(o.description || o.preview
          ? v_flex().gap(6)
            .when(!!o.description, (el) => el.child(div().text_size(sz(TYPE.sm)).text_color(r.ink2).whitespace_normal().child(o.description ?? "")))
            .when(!!o.preview, (el) => el.child(div().text_size(sz(TYPE.sm)).child(TextView.markdown(`chcmp-${qi}-${oi}`, o.preview ?? "").selectable(true))))
          : div().text_size(sz(TYPE.sm)).text_color(r.ink3).child("No details from the agent. Use What's unclear? and Explain first."))));
  }

  /** A radio dot or a checkbox. `multi`: the question's multiSelect (undefined: single choice).
   *  @param {boolean | undefined} multi @param {boolean} on @param {Theme} t @returns {Element} */
  mark(multi, on, t) {
    const r = roles(t);
    const c = r.ok;
    const m = motionNow();
    const box = div().w(16).h(16).flex_none().border_1().border_color(on ? c : r.lineStrong).flex().items_center().justify_center();
    // The inner mark grows in (width and height ease), so a pick lands with a little give.
    const inner = (/** @type {number} */ n) => m.to(m.to(div().w(on ? n : 0).h(on ? n : 0), "width", QUICK), "height", QUICK);
    return multi
      ? box.rounded(4).when(on, (el) => el.bg(c).text_color(r.onPrimary)).child(inner(11).overflow_hidden().flex().items_center().justify_center().child(icon("check", 11)))
      : box.rounded_full().child(inner(8).rounded_full().bg(c));
  }
}
