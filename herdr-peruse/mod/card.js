// What the notch draws while a review is answered in it: the card (one question at a time) under its header, and the
// one-line states after the last pick (held with Undo, sent, gone). Views only: pill.js owns the state (quick.js
// AnswerCard) and the actions.
/** @import { Context, Element } from "gpui-kit"
 *  @import { AnswerCard } from "./quick.js"
 *  @import { Motion } from "./motion.js" */
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { HOLD_MS, FATES } from "./quick.js";
import { isRecommended, shownLabel } from "./review-key.js";
import { NOTCH_INK } from "./tokens.js";
import { icon, stopPress, pressable } from "./kit.js";
import { TYPE } from "./tokens.js";
import { clip } from "./util.js";
import { ROW_IN } from "./motion.js";
import { NOTCH } from "./arrival.js";

/** A control in the notch: at least 28px tall, never drags the window. The later clicks of a double-click do nothing,
 *  except with `repeats` (Undo: taking an answer back is always safe).
 *  @param {string} id @param {(cx: Context) => void} onClick @param {{ repeats?: boolean }} [o] @returns {Element} */
export const control = (id, onClick, { repeats = false } = {}) => pressable(div().id(id).flex_none().h(28).px(10).rounded_full().flex()
  .items_center().justify_center().gap(6).cursor_pointer().text_size(TYPE.sm).font_medium())
  .on_mouse_down("left", stopPress)
  .on_mouse_down("middle", stopPress)
  .on_mouse_down("right", stopPress)
  .on_click((e, cx) => { cx.stop_propagation(); if (repeats || e.click_count <= 1) onClick(cx); });

/** A quiet text button. @param {string} id @param {string} label @param {(cx: Context) => void} onClick */
const quiet = (id, label, onClick) => control(id, onClick).text_color(NOTCH_INK.ink2)
  .hover((s) => s.bg(NOTCH_INK.chip).text_color(NOTCH_INK.ink)).child(label);

/** The filled button. @param {string} id @param {string} label @param {(cx: Context) => void} onClick */
const solid = (id, label, onClick) => control(id, onClick).bg(NOTCH_INK.ink).text_color(NOTCH_INK.fill).child(label);

/** @typedef {object} CardActions
 *  @property {(option: number, cx: Context) => void} pick
 *  @property {(cx: Context) => void} back
 *  @property {(cx: Context) => void} send
 *  @property {(cx: Context) => void} full  open the full view instead */

/** One option: its number key, label, Recommended badge and description.
 *  @param {{ label: string, description?: string, recommended?: boolean }} o @param {number} i
 *  @param {AnswerCard} card @param {CardActions} act @returns {Element} */
function option(o, i, card, act) {
  const picked = card.answer.picks[card.answer.index] === i;
  const at = card.cursor === i;
  return pressable(h_flex().id(`card-option-${i}`).flex_none().w_full().px(10).py(6).gap(10).items_start()
    .rounded(10).border_1().border_color(picked ? NOTCH_INK.strong : at ? NOTCH_INK.line : NOTCH_INK.well)
    .bg(at ? NOTCH_INK.chip : NOTCH_INK.well).cursor_pointer()
    .hover((s) => s.bg(NOTCH_INK.chip).border_color(picked ? NOTCH_INK.strong : NOTCH_INK.line)))
    .on_mouse_down("left", stopPress)
    .on_mouse_down("middle", stopPress)
    .on_mouse_down("right", stopPress)
    .on_click((e, cx) => { cx.stop_propagation(); if (e.click_count <= 1) act.pick(i, cx); })
    .child(div().flex_none().w(16).h(18).flex().items_center().justify_center().rounded(4).bg(NOTCH_INK.chip)
      .text_size(TYPE.xs).text_color(NOTCH_INK.ink2).child(String(i + 1)))
    .child(v_flex().flex_1().min_w(0).gap(1)
      .child(h_flex().w_full().gap(8).items_start()
        .child(div().flex_1().min_w(0).text_color(NOTCH_INK.ink).font_medium().whitespace_normal().child(shownLabel(o)))
        .when(isRecommended(o), (el) => el.child(div().flex_none().h(18).px(6).flex().items_center().rounded_full()
          .bg(NOTCH_INK.chip).text_size(TYPE.xs).text_color(NOTCH_INK.ink2).child("Recommended")))
        .when(picked, (el) => el.child(div().flex_none().h(18).flex().items_center().child(icon("check", 12)))))
      .when(!!o.description, (el) => el.child(div().w_full().whitespace_normal().text_color(NOTCH_INK.ink2)
        .child(/** @type {string} */ (o.description)))));
}

/** The question on show, its options and the card's buttons, laid out at the open width. `shown`: this question has
 *  come in (false for its first frame).
 *  @param {AnswerCard} card @param {CardActions} act @param {{ shown: boolean, m: Motion }} o
 *  @returns {Element} */
export function cardContent(card, act, { shown, m }) {
  const q = card.question;
  const failed = card.hold.state === "failed";
  const question = m.to(m.to(v_flex().relative().w_full().gap(8).left(shown ? 0 : m.shift(card.direction * 14))
    .opacity(shown ? 1 : 0), "opacity", ROW_IN), "left", ROW_IN);
  return v_flex().w(NOTCH.openWidth).px(12).pt(2).pb(10).gap(8)
    .child(question
      .child(div().w_full().px(4).whitespace_normal().font_medium().text_size(TYPE.md).child(q.question))
      .when(!!q.context, (el) => el.child(div().w_full().px(4).whitespace_normal().text_color(NOTCH_INK.ink2)
        .child(/** @type {string} */ (q.context))))
      .child(v_flex().w_full().gap(4).children(q.options.map((o, i) => option(o, i, card, act)))))
    .when(failed, (el) => el.child(div().px(4).font_medium().child("Could not send. Your picks are kept.")))
    .child(h_flex().w_full().gap(6).items_center()
      .when(card.answer.index > 0, (el) => el.child(quiet("card-back", "Back", act.back)))
      .child(div().flex_1())
      .child(quiet("card-full", "Open full view", act.full))
      .when(card.answer.complete, (el) => el.child(solid("card-send", failed ? "Retry" : "Send", act.send))));
}

/** The header while a card is up: who asks, where, and which question. `close`: the ✕.
 *  @param {{ who: string, where: string, position: string }} m @param {Element} dot @param {Element} close */
export function cardHeader(m, dot, close) {
  return h_flex().id("card-header").flex_none().w_full().h(NOTCH.header).pl(16).pr(8).gap(9).items_center()
    .on_mouse_down("left", stopPress)
    .child(div().flex_none().child(dot))
    .child(h_flex().flex_1().min_w(0).overflow_hidden().gap(5)
      .child(div().flex_none().font_medium().child(clip(`${m.who} asks`, 30)))
      .when(!!m.where, (el) => el.child(div().min_w(0).truncate().text_color(NOTCH_INK.ink3).child(`· ${m.where}`))))
    .child(div().flex_none().text_size(TYPE.xs).text_color(NOTCH_INK.ink2).child(m.position))
    .child(close);
}

/** The header while the answer is held: what is happening, Undo, ✕.
 *  @param {string} who @param {boolean} sending @param {(cx: Context) => void} undo @param {Element} close */
export function holdHeader(who, sending, undo, close) {
  return h_flex().id("card-header").flex_none().w_full().h(NOTCH.header).pl(16).pr(8).gap(8).items_center()
    .on_mouse_down("left", stopPress)
    .child(div().flex_1().min_w(0).truncate().font_medium().child(`Sending to ${clip(who, 24)}`))
    .when(!sending, (el) => el.child(control("card-undo", undo, { repeats: true }).bg(NOTCH_INK.chip)
      .hover((s) => s.bg(NOTCH_INK.line)).child("Undo")))
    .child(close);
}

/** The line along the notch's bottom edge that fills over the hold, by a native transition (no timer redraws it).
 *  `filling`: false for its first frame. `until`: names the hold, so a new one starts from empty.
 *  @param {boolean} filling @param {number} until @param {Motion} m @returns {Element} */
export function holdProgress(filling, until, m) {
  const track = NOTCH.width - 40;
  return div().absolute().left(20).bottom(2).w(track).h(2).rounded_full().bg(NOTCH_INK.well)
    .child(m.to(div().id(`card-progress-${until}`).h(2).rounded_full().bg(NOTCH_INK.strong).w(filling ? track : 0),
      "width", { duration: HOLD_MS, easing: "linear" }));
}

/** The header saying how it ended, briefly. @param {string} fate a key of quick.js FATES */
export function noteHeader(fate) {
  return h_flex().id("card-header").flex_none().w_full().h(NOTCH.header).px(16).gap(8).items_center().justify_center()
    .on_mouse_down("left", stopPress)
    .when(fate === "sent", (el) => el.child(icon("check", 13)))
    .child(div().font_medium().child(FATES[fate] ?? fate));
}
