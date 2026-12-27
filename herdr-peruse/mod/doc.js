// How a review's content is drawn, for the review (reader-view.js) and the inbox (inbox-detail-view.js): a block of text, a
// ```choice block, a note, and how it ended. `readOnly`: the inbox's version, which is only read.
/** @import { Annotation, Block, ReviewConfig, SentRecord, ReviewKind, ReviewState, Theme } from "./types"
 *  @import { CodeBlocks } from "./code.js"
 *  @import { Color, Context, Element } from "gpui-kit" */
import { div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { WRAP_LINES } from "./code.js";
import { HTML } from "./content.js";
import { card, choiceChip, icon, rail, tint } from "./kit.js";
import { markdownShape } from "./shape.js";
import { ALIASES, fence } from "./syntax.js";
import { FILL, RADIUS, TYPE, kindColor, roles } from "./tokens.js";
import { base, plural } from "./util.js";

/** @typedef {(n: number) => number} Scale */

/** What a review is called, by kind. */
export const KIND_LABEL = { plan: "Implementation plan", doc: "Document", file: "File", reply: "Agent reply", ask: "Review request", choice: "Decision" };

/** Each type of note: its icon, the button that makes one (`label`), and what it is called once made. */
export const NOTE_KINDS = {
  comment: { icon: "comment", label: "Comment", verb: "Comment" },
  delete: { icon: "trash", label: "Delete", verb: "Delete" },
  replace: { icon: "pencil", label: "Replace", verb: "Replace" },
  general: { icon: "globe", label: "Global", verb: "Global comment" },
  choice: { icon: "check", label: "Decision", verb: "Decision" },
};

// ---- blocks ------------------------------------------------------------------

/** One block's text, code included: everything that shows a document's blocks comes through here.
 *  `file`: the page's, which says whether it is HTML. `struck`: it is to go or be rewritten. `ranges`: tints over its
 *  markdown. `onPress`: text keeps its own presses (selection, ⌘C), so this must stop them. `code`: the view's code
 *  blocks (code.js), which draws them highlighted; `cfg`: the settings.
 *  @param {string} id @param {Block} b @param {Theme} t
 *  @param {{ file: string | null, onPress: (cx: Context) => void, onLink?: (url: string, cx: Context) => void, struck?: boolean,
 *    ranges?: { start: number, end: number, color: Color }[], choice?: Element | null, code?: CodeBlocks, cfg?: ReviewConfig | null }} o  `choice`: drawn in place of the text
 *  @returns {Element} */
export function blockText(id, b, t, { file, onPress, onLink, struck = false, ranges = [], choice = null, code, cfg = null }) {
  const r = roles(t), html = HTML.test(file ?? "") && !b.markdown;
  /** @param {string} source @param {typeof ranges} tints */
  const text = (source = b.markdown ?? b.src, tints = ranges) => {
    const tv = (html ? TextView.html(id, b.html ?? b.src) : TextView.markdown(id, source)).selectable(true);
    if (onLink) tv.on_link_click(onLink);
    if (!html) for (const x of tints) tv.highlight_range(x.start, x.end, x.color);
    return tv;
  };
  const shape = choice || html ? null : markdownShape(b);
  // Only TextView can tint part of a text, so partly quoted code gives up its colours. A diff is TextView's anyway,
  // and long code stays the editor's: TextView would wrap it, which moves everything below.
  const editor = !choice && b.kind === "code" && (!ranges.length || isDiff(b.markdown ?? b.src) || isLong(b.markdown ?? b.src)) ? code : undefined;
  const size = cfg?.ui?.textSize || TYPE.read;
  const body = () => {
    if (choice) return choice;
    if (editor) return editor.draw(id, b.markdown ?? b.src, t, cfg, { ranges, block: b });
    if (!shape) return text();
    const shown = text(shape.text, ranges.map((x) => ({ ...x, start: shape.map(x.start), end: shape.map(x.end) })).filter((x) => x.end > x.start));
    if ("callout" in shape) return callout(shape.callout, shown, t, size);
    if ("checked" in shape) return task(shape, shown, t, size);
    const [scale, bold] = HEADINGS[Math.min(shape.level, HEADINGS.length) - 1];
    return div().text_size(Math.round(size * scale)).when(bold, (el) => el.font_bold()).when(!bold, (el) => el.font_semibold())
      .when(shape.level <= 2, (el) => el.pt(6)).child(shown);
  };
  return div().when(struck, (el) => el.line_through().opacity(0.5))
    // Quotes keep TextView's own rule (a second one here drew two bars).
    .when(b.kind === "quote" && !(shape && "callout" in shape), (el) => el.text_color(r.ink2))
    .on_mouse_down("left", (_e, cx) => onPress(cx))
    .child(body());
}

/** @param {string} src a fence */
const isLong = (src) => fence(src).code.split("\n").length > WRAP_LINES;
/** @param {string} src a fence */
const isDiff = (src) => { const { lang } = fence(src); return (ALIASES[lang] ?? lang) === "diff"; };

/** Heading sizes over the text's, by level, and whether bold (else semibold). @type {[number, boolean][]} */
const HEADINGS = [[1.6, true], [1.35, true], [1.15, false], [1, false]];

const CALLOUTS = { note: ["Note", "help"], tip: ["Tip", "check"], important: ["Important", "comment"], warning: ["Warning", "ask"], caution: ["Caution", "x"] };

/** @param {keyof typeof CALLOUTS} kind @param {Element} words @param {Theme} t @param {number} size @returns {Element} */
function callout(kind, words, t, size) {
  const r = roles(t), [title, ic] = CALLOUTS[kind];
  const color = { note: r.primary, tip: r.ok, important: t.ansi5 ?? r.primary, warning: r.comment, caution: r.remove }[kind];
  return v_flex().relative().w_full().gap(4).pl(14).pr(12).py(8).rounded(RADIUS.card).bg(tint(color, FILL)).overflow_hidden()
    .child(rail(color))
    .child(h_flex().gap(6).items_center().text_size(Math.round(size * 0.87)).font_semibold().text_color(color)
      .child(icon(ic, 13)).child(title))
    .child(words);
}

/** A task list item: a read-only box before its words. @param {{ checked: boolean, number: string }} shape
 *  @param {Element} words @param {Theme} t @param {number} size @returns {Element} */
function task({ checked, number }, words, t, size) {
  const r = roles(t);
  return h_flex().w_full().gap(8).items_start()
    .when(!!number, (el) => el.child(div().flex_none().text_color(r.ink2).child(number)))
    // As tall as a line of text, so the box sits level with the first one.
    .child(h_flex().flex_none().h(Math.round(size * 1.5)).items_center()
      .child(h_flex().w(14).h(14).justify_center().items_center().rounded(4).border_1()
        .border_color(checked ? r.ok : r.lineStrong).bg(checked ? r.ok : r.surface).text_color(r.surface)
        .when(checked, (el) => el.child(icon("check", 10)))))
    .child(div().flex_1().min_w(0).child(words));
}

/** The options of a ```choice block, as chips. @param {string} id @param {Block} b @param {Theme} t
 *  @param {{ picked: string[], sz: Scale, open?: boolean, onPick?: (label: string, cx: Context) => void }} o
 *  @returns {Element} */
export function choiceBlock(id, b, t, { picked, sz, open = false, onPick }) {
  return v_flex().w_full().gap(10).py(4)
    .child(h_flex().gap(8).items_baseline()
      .child(div().flex_1().min_w(0).font_semibold().whitespace_normal().child(b.question ?? ""))
      .child(div().flex_none().text_size(sz(TYPE.xs)).text_color(roles(t).ink3).child(b.multi ? "Pick any" : "Pick one")))
    .child(h_flex().w_full().flex_wrap().gap(6).children((b.options ?? []).map((o, i) => choiceChip(t, `${id}-${i}`, o.label, picked.includes(o.label),
      { open, sz, tooltip: o.description, onPick: onPick && ((cx) => onPick(o.label, cx)) }))));
}

// ---- notes -------------------------------------------------------------------

/** A note's type in its colour ("Comment", "Delete"…). @param {Annotation["type"]} type @param {Theme} t @param {string} [label]
 *  @returns {Element} */
export const noteLabel = (type, t, label = NOTE_KINDS[type].verb) => h_flex().flex_none().gap(5).items_center().text_color(kindColor(type, t)).font_semibold()
  .child(icon(NOTE_KINDS[type].icon, 12)).child(label);

/** The words a note is about. @param {string} text @param {Theme} t @param {number} size @returns {Element} */
export const quoteLine = (text, t, size) => div().pl(8).border_l_2().border_color(roles(t).line).text_size(size).italic()
  .text_color(roles(t).ink2).whitespace_normal().child(text);

/** A note as a card: a rail in its colour, one header line, what it is about, what it says. `meta`: after the type (how
 *  old it is). `tags`, `tools`: more for the header, before `meta` and at its end. `quote`, `body`: ready to draw.
 *  @param {string} id @param {Annotation["type"]} type @param {Theme} t
 *  @param {{ meta: string, sz: Scale, label?: string, selected?: boolean, tags?: Element[], tools?: Element[], quote?: Element | null,
 *    body?: Element[], readOnly?: boolean }} o @returns {Element} */
export function noteCard(id, type, t, { meta, sz, label, selected = false, tags = [], tools = [], quote = null, body = [], readOnly = false }) {
  const r = roles(t), color = kindColor(type, t), name = noteLabel(type, t, label), age = div().flex_1().text_color(r.ink3).child(meta);
  const head = h_flex().gap(8).items_center();
  // Read only, the header has no buttons to make room for, and its text may be longer than the line.
  if (readOnly) { head.w_full().text_size(sz(TYPE.xs)); age.min_w(0).truncate(); }
  else { head.h(22); name.text_size(sz(TYPE.xs)); age.text_size(sz(TYPE.xs)); }
  return card(id, t, { rail: color }).gap(5).pl(14).pr(readOnly ? 12 : 8).py(8).when(selected, (el) => el.border_color(color))
    .child(head.child(name).children(tags).child(age).children(tools))
    .when(!!quote, (el) => el.child(quote))
    .children(body);
}

// ---- how it ended ------------------------------------------------------------

/** @typedef {{ color: Color, ic: string, title: string, body: string }} Outcome */

/** How a review ended, in words; null while it hasn't. `here`: said in the review itself, just after the person decided,
 *  so it says what happens next; the inbox looks back on it.
 *  @param {ReviewState} state @param {Theme} t
 *  @param {{ who: string, kind: ReviewKind, notes?: boolean, summary?: string, sent?: SentRecord | null, here?: boolean }} o
 *  @returns {Outcome | null} */
export function outcomeOf(state, t, { who, kind, notes = false, summary = "", sent = null, here = false }) {
  const r = roles(t), plan = kind === "plan";
  /** @param {Color} color @param {string} ic @param {string} title @param {string} body @returns {Outcome} */
  const out = (color, ic, title, body) => ({ color, ic, title, body });
  switch (state) {
    case "answered": return out(r.ok, "check", "Answered", `${who} has your answer${summary ? `: ${summary}` : "."}`);
    case "clarify": return out(r.comment, "help", "Sent back to explain",
      `${who} will explain the options ${here ? "and their trade-offs " : ""}in a document, and you pick there.`);
    case "approved": return out(r.ok, "check", `${plan && !(here && notes) ? "Plan approved" : "Approved"}${notes ? " with notes" : ""}`,
      !notes ? `${who} can ${plan ? "start" : "continue"}.` : here ? `${who} will follow your notes${plan ? " while implementing" : ""}.` : `${who} has your notes.`);
    case "changes": return out(r.comment, "send", plan ? "Changes requested" : "Feedback sent",
      plan ? `${here ? "Your feedback was sent. " : ""}${who} will revise the plan.` : here ? `Your feedback was sent to ${who}.` : `${who} has your feedback.`);
    case "sent": return out(r.ok, "send", sent?.savedTo ? `Saved ${plural(sent.count ?? 1, "note")} to ${base(sent.savedTo)}`
      : here ? `Sent ${plural(sent?.count ?? 1, "note")} to ${who}` : sent?.count ? `Sent ${plural(sent.count, "note")}` : "Feedback sent",
      sent?.savedTo ? "No agent was there to send them to." : `${who} has your feedback.`);
    case "read": return out(r.ok, "check", "Read", here ? "Marked as read. It stays in the inbox under Resolved for a week." : "You marked it as read.");
    case "dismissed": return out(r.ink3, "x", here ? "Closed" : "Dismissed", "Closed without a decision.");
    case "replaced": return out(r.ink3, "pencil", "Replaced",
      `A newer ${plan ? "version of this plan" : kind === "choice" ? "question" : here ? "review request" : "version"} ${here ? "replaced this review" : "took its place"}.`);
    case "interrupted": return out(r.ink3, "x", "No longer waiting", here ? "The agent stopped waiting for this review." : `${who} stopped waiting for this.`);
    case "orphaned": return out(r.ink3, "x", "Agent gone", `${who} is no longer running, so an answer would reach nobody.`);
    default: return null;
  }
}

/** An outcome as a card: a rail, an icon, a title and one line. `when` goes beside the title; `more`: rows under it.
 *  @param {Outcome} o @param {Theme} t @param {{ sz: Scale, when?: string, more?: Element[], readOnly?: boolean }} opts @returns {Element} */
export function outcomeCard(o, t, { sz, when = "", more = [], readOnly = false }) {
  const r = roles(t), title = div().text_size(sz(TYPE.md)).font_semibold().child(o.title);
  const words = v_flex().flex_1().min_w(0).gap(2)
    .child(!readOnly ? title.text_color(r.ink) : h_flex().w_full().gap(8).items_baseline().child(title.flex_1().min_w(0).truncate())
      .child(div().flex_none().text_size(sz(TYPE.xs)).text_color(r.ink3).child(when)))
    .child(div().text_size(sz(TYPE.sm)).text_color(r.ink2).whitespace_normal().child(o.body));
  const mark = div().flex_none().text_color(o.color).child(icon(o.ic, 16));
  const card = (readOnly ? v_flex().relative().w_full().gap(10).pl(16).pr(14) : h_flex().gap(12).items_center().pl(16).pr(12)).py(12).rounded(RADIUS.card)
    .bg(tint(o.color, FILL)).overflow_hidden().child(rail(o.color));
  return readOnly ? card.child(h_flex().w_full().gap(12).items_center().child(mark).child(words)).children(more) : card.child(mark).child(words);
}
