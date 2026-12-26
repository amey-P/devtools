// What the notch draws: the shape and its header, the list of waiting reviews, and the card that answers one (one question
// at a time) with the one-line states after the last pick. Views only: pill.js (`p`) owns the state and the actions,
// quick.js the answer.
/** @import { Context, Element } from "gpui-kit"
 *  @import { Motion } from "./motion.js"
 *  @import { Pill } from "./pill.js"
 *  @import { AnswerCard } from "./quick.js"
 *  @import { ReviewRecord } from "./types" */
import { div, image, PathBuilder } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { settings, theme } from "herdr";
import { NOTCH, cardMax, notchSize, pillLabel } from "./arrival.js";
import { withFont } from "./config.js";
import { dot, icon, kbd, pressable, stopPress } from "./kit.js";
import { CLOSE, EXIT, OPEN, ROW_IN, STAGGER } from "./motion.js";
import { FATES, HOLD_MS, isQuick } from "./quick.js";
import { isRecommended, shownLabel } from "./review-key.js";
import { NOTCH_INK, TYPE, roles } from "./tokens.js";
import { NOISE, agentNameOf, clip } from "./util.js";

/** Makes `el` a control in the notch: a press never drags the window, and the later clicks of a double-click do nothing,
 *  except with `repeats` (Undo: taking an answer back is always safe).
 *  @param {Element} el @param {(cx: Context) => void} onClick @param {boolean} [repeats] */
const pressOnly = (el, onClick, repeats = false) => pressable(el.cursor_pointer())
  .on_mouse_down("left", stopPress)
  .on_mouse_down("middle", stopPress)
  .on_mouse_down("right", stopPress)
  .on_click((e, cx) => { cx.stop_propagation(); if (repeats || e.click_count <= 1) onClick(cx); });

/** A control at least 28px tall. @param {string} id @param {(cx: Context) => void} onClick @param {{ repeats?: boolean }} [o] @returns {Element} */
const control = (id, onClick, { repeats = false } = {}) => pressOnly(div().id(id).flex_none().h(28).px(10).rounded_full().flex()
  .items_center().justify_center().gap(6).text_size(TYPE.sm).font_medium(), onClick, repeats);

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
  return pressOnly(h_flex().id(`card-option-${i}`).flex_none().w_full().px(10).py(6).gap(10).items_start()
    .rounded(10).border_1().border_color(picked ? NOTCH_INK.strong : at ? NOTCH_INK.line : NOTCH_INK.well)
    .bg(at ? NOTCH_INK.chip : NOTCH_INK.well)
    .hover((s) => s.bg(NOTCH_INK.chip).border_color(picked ? NOTCH_INK.strong : NOTCH_INK.line)), (cx) => act.pick(i, cx))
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
function cardContent(card, act, { shown, m }) {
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
function cardHeader(m, dot, close) {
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
function holdHeader(who, sending, undo, close) {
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
function holdProgress(filling, until, m) {
  const track = NOTCH.width - 40;
  return div().absolute().left(20).bottom(2).w(track).h(2).rounded_full().bg(NOTCH_INK.well)
    .child(m.to(div().id(`card-progress-${until}`).h(2).rounded_full().bg(NOTCH_INK.strong).w(filling ? track : 0),
      "width", { duration: HOLD_MS, easing: "linear" }));
}

/** The header saying how it ended, briefly. @param {string} fate a key of quick.js FATES */
function noteHeader(fate) {
  return h_flex().id("card-header").flex_none().w_full().h(NOTCH.header).px(16).gap(8).items_center().justify_center()
    .on_mouse_down("left", stopPress)
    .when(fate === "sent", (el) => el.child(icon("check", 13)))
    .child(div().font_medium().child(FATES[fate] ?? fate));
}

// ---- the notch itself ---------------------------------------------------------

/** A review's row, as `appear` knows it. @param {ReviewRecord} r */
export const rowKey = (r) => `row-${r.id}`;

/** The concave piece beside the top edge, on the `left` or the right of the body.
 *  @param {boolean} left @returns {import("gpui-kit").Element} */
function shoulder(left) {
  const r = NOTCH.shoulder;
  const path = left
    ? PathBuilder.fill().move_to(0, 0).line_to(r, 0).line_to(r, r).curve_to(0, 0, r, 0).close().build()
    : PathBuilder.fill().move_to(0, 0).line_to(r, 0).curve_to(0, r, 0, 0).line_to(0, 0).close().build();
  return window.paint_path(path, NOTCH_INK.fill).w(r).h(r);
}

/** What a press on a waiting review does, for its tooltip. @param {ReviewRecord} r */
const clickHint = (r) => isQuick(r.req)
  ? "Click to answer here · right-click for the full view"
  : "Click to go to the review · right-click to open here";

/** A 24px round button in the header. `once`: the later clicks of a double-click do nothing.
 *  @param {string} id @param {(cx: Context) => void} onClick @param {boolean} [once] */
const headerButton = (id, onClick, once = false) => pressOnly(div().id(id).flex_none().h(24).rounded_full().flex()
  .items_center().justify_center().text_color(NOTCH_INK.ink3).hover((s) => s.bg(NOTCH_INK.chip).text_color(NOTCH_INK.ink)), onClick, !once);

/** One list row, at `index` in the list: clickable at origin (left) or here (right). `leaving`: its review is
 *  gone and it fades where it was.
 *  @param {Pill} p @param {ReviewRecord} r @param {number} index @param {boolean} leaving @param {boolean} staggering @param {Motion} m
 *  @returns {Element} */
function renderRow(p, r, index, leaving, staggering, m) {
  const shown = !leaving && p.expanded && !p.closing && p.appear.is(rowKey(r));
  const delay = shown && staggering ? Math.min(index, NOTCH.cap - 1) * STAGGER : 0;
  const at = m.to(m.to(div().id(`pill-at-${r.id}`).absolute().left(0).w_full().h(NOTCH.row)
    .top(index * NOTCH.row - (shown || leaving ? 0 : m.shift(6))).opacity(shown ? 1 : 0),
  "opacity", shown ? ROW_IN : EXIT, delay), "top", ROW_IN, delay);
  let row = pressable(h_flex().id(`pill-row-${r.id}`).w_full().h(NOTCH.row - 4).px(10).gap(9).items_center()
    .rounded(10).text_color(NOTCH_INK.ink).cursor_pointer()
    .hover((s) => s.bg(NOTCH_INK.chip)))
    .on_mouse_down("left", stopPress)
    .on_mouse_down("middle", stopPress)
    .child(div().flex_none().w(5).h(5).rounded_full().bg(NOTCH_INK.ink3))
    .child(div().flex_1().min_w(0).truncate().child(clip(pillLabel(r.req), 56)));
  // A row that is fading out takes no presses: it lies over the one that moved into its place.
  if (!leaving) {
    row = row.tooltip(clickHint(r))
      .on_mouse_down("right", (e, cx) => p.press(r, e.button, cx))
      .on_click((e, cx) => { if (e.click_count <= 1) p.press(r, "left", cx); });
  }
  return at.child(row);
}

/** The waiting reviews under the header. It stays mounted while the notch is closed (clipped away).
 *  @param {Pill} p @param {Motion} m @returns {Element} */
function renderRows(p, m) {
  // Rows that are fading keep their room: the springing shape does the shrinking.
  const items = p.appear.on.items(), count = items.length;
  const staggering = p.expanded && !p.appear.is("rows", m.wait((NOTCH.cap - 1) * STAGGER + ROW_IN.duration));
  const rows = items.map((it) => renderRow(p, it.value, it.index, it.leaving, staggering, m));
  return v_flex().id("pill-list").w_full().h(notchSize(count, true).body).px(8)
    .overflow_y_scrollbar().track_scroll(p.scroll)
    .child(div().relative().flex_none().w_full().h(count * NOTCH.row).children(rows));
}

/** What goes under the header: the list, or the card that takes its place. `body`: the card's height, when one is
 *  up; it scrolls when its content is taller. @param {Pill} p @param {number | null} body @param {Motion} m */
function renderBody(p, body, m) {
  const s = p.session;
  if (!s) return renderRows(p, m);
  if (body === null) return null;
  const zoom = Number(settings().zoom) || 1;
  const content = cardContent(s.card, {
    pick: (option, cx) => p.pick(option, cx),
    back: (cx) => p.back(cx),
    send: (cx) => p.send(cx),
    full: (cx) => p.openFull(cx),
  }, { shown: p.appear.is(p.questionKey), m });
  return v_flex().id("card-scroll").flex_none().w_full().h(body).items_center()
    .overflow_y_scrollbar().track_scroll(p.cardScroll)
    .child(v_flex().id("card-measure").flex_none()
      .on_size_change((size, cx) => {
        const h = Math.ceil(size.height / zoom);
        if (h !== p.cardHeight) { p.cardHeight = h; cx.notify(); }
      })
      .child(content));
}

/** The header while a review is being answered: the card's, the hold's, or how it ended.
 *  @param {Pill} p @param {NonNullable<Pill["session"]>} s @returns {Element} */
function sessionHeader(p, s) {
  if (s.note) return noteHeader(s.note);
  const req = s.r.req;
  const who = agentNameOf(req) ?? "An agent";
  const close = laterButton(p, true);
  if (s.card.asking) {
    const where = [req.parent?.space_name, req.parent?.tab_name].filter(Boolean).join(" › ");
    return cardHeader({ who, where, position: s.card.answer.position }, dot(roles(theme()).primary, false, 7), close);
  }
  return holdHeader(who, s.card.hold.state !== "holding", (cx) => p.undo(cx), close);
}

/** ✕. `one`: only the review being answered. @param {Pill} p @param {boolean} [one] @returns {Element} */
function laterButton(p, one = false) {
  return headerButton("pill-later", (cx) => cx.spawn(async (cx) => (one ? p.laterOne(cx) : p.later(cx))), true).w(24)
    .tooltip(one ? "Later: this one waits in the review inbox" : "Later: wait in the review inbox")
    .child(icon("x", 12));
}

/** The header: the newest waiting review, how many more there are, and ✕.
 *  @param {Pill} p @param {ReviewRecord} r @param {Motion} m @returns {Element} */
function renderHeader(p, r, m) {
  const who = agentNameOf(r.req) ?? "An agent";
  const what = `${r.req.kind === "plan" ? "Plan" : r.req.kind === "choice" ? "Decision" : "Review"} from ${who}`;
  const where = [r.req.parent?.space_name, r.req.parent?.tab_name].filter(Boolean).join(" › ");
  // Retracting with nothing left: keep drawing what was there.
  const more = p.items.length ? p.items.length - 1 : Math.max(0, p.more);
  const listOpen = p.expanded && more > 0;
  if (more !== p.more) {
    p.appear.forget(`count-${p.more}`);
    p.more = more;
  }
  // The dot is the one coloured thing: the theme's accent, since an agent waits on you. It pulses three times to
  // catch the eye, then holds still (again for each new arrival).
  const color = roles(theme()).primary;
  const pulsing = !m.reduced && !p.appear.is(`pulse-done-${r.id}`, 3 * 1800);
  const counted = more > 0 && p.appear.is(`count-${more}`);
  const count = m.to(m.to(div().relative().top(counted ? 0 : m.shift(5)).opacity(counted ? 1 : 0), "opacity", ROW_IN), "top", ROW_IN);

  return h_flex().id("pill").flex_none().w_full().h(NOTCH.header).pl(16).pr(8).gap(9).items_center().cursor_pointer()
    .on_mouse_down("left", stopPress)
    .on_mouse_down("middle", stopPress)
    .on_mouse_down("right", (e, cx) => p.headerPress(r, e.button, cx))
    .on_click((e, cx) => { if (e.click_count <= 1) p.headerPress(r, "left", cx); })
    .tooltip(listOpen ? "Click to collapse · ✕ for later"
      : more > 0 ? `Click to unstack ${more + 1} waiting reviews · ✕ for later`
      : `${clickHint(r)} (ctrl-shift-r opens the full view)`)
    .child(div().flex_none().child(dot(color, pulsing, 7)))
    .child(h_flex().flex_1().min_w(0).overflow_hidden().gap(5)
      .child(div().flex_none().font_medium().child(clip(what, 30)))
      .when(!!where, (el) => el.child(div().min_w(0).truncate().text_color(NOTCH_INK.ink3).child(`· ${where}`))))
    .when(more === 0, (el) => el.child(div().flex_none().pr(4).child(kbd("⌃⇧R", NOTCH_INK.ink2))))
    .when(more > 0, (el) => el
      .child(headerButton("pill-more", (cx) => p.toggle(cx)).h(20).px(7).bg(NOTCH_INK.chip)
        .text_size(TYPE.xs).font_medium().text_color(NOTCH_INK.ink2).overflow_hidden()
        .child(count.child(`+${more}`)))
      .child(headerButton("pill-toggle", (cx) => p.toggle(cx)).w(24).text_size(TYPE.md)
        .tooltip(listOpen ? "Collapse" : `Show all (${more + 1})`)
        .child(listOpen ? "▴" : "▾")))
    .child(laterButton(p));
}

/** The notch. `cx`: the render context.
 *  @param {Pill} p @param {Context} cx */
export function renderNotch(p, cx) {
  const s = p.session;
  const r = s?.r ?? p.items[0] ?? (p.closing ? p.last : null);
  if (r) p.last = r;
  const m = p.motion, reduced = m.reduced;
  const listOpen = !s && p.expanded && p.items.length > 1;
  const cardUp = !!s && !s.note && s.card.asking;
  // No taller than the window: past that the card scrolls.
  let body = null;
  if (cardUp) body = Math.min(p.cardHeight, cardMax(window.viewport_size().height / (Number(settings().zoom) || 1)));
  const shown = !!r && !p.closing && p.appear.is("notch");
  const size = notchSize(p.items.length, listOpen, body);
  // Reduced motion never changes the height to come and go, only the opacity. Full drops from and retracts to 0.
  const height = !r ? 0 : reduced ? (p.closing ? p.lastHeight : size.height) : shown ? size.height : 0;
  if (height !== p.lastHeight) {
    p.spring = height > p.lastHeight ? OPEN : CLOSE;
    p.lastHeight = height;
  }
  const visible = reduced ? shown : !p.closing;

  let notch = div().id("notch").relative().flex_none().w(size.width).h(height).text_color(NOTCH_INK.ink)
    .text_size(TYPE.sm)
    .when(reduced, (el) => m.to(el.opacity(shown ? 1 : 0), "opacity", EXIT))
    .when(listOpen, (el) => el.on_mouse_down_out((_e, cx) => p.collapse(cx)))
    .when(cardUp, (el) => el.on_mouse_down_out((_e, cx) => p.fold(cx)));
  notch = m.to(m.to(notch, "width", p.spring), "height", p.spring);
  if (r) {
    // Three layers: the fill with its grain (kept out of the rounded corners, which overflow_hidden doesn't
    // clip), the content cut off at the current height (short of the corner curve), and the shoulders.
    const grain = Array.from({ length: Math.ceil((size.height + 32) / 256) }, (_, row) => [0, 256].map((x) =>
      image(NOISE).absolute().left(x).top(row * 256).w(256).h(256))).flat();
    const corner = (/** @type {boolean} */ left) => m.to(div().absolute().top(0)[left ? "left" : "right"](-NOTCH.shoulder)
      .w(NOTCH.shoulder).h(NOTCH.shoulder).opacity(shown ? 1 : 0), "opacity", EXIT).child(shoulder(left));
    notch = notch
      .child(div().absolute().top(0).left(0).right(0).bottom(0).rounded_bl(NOTCH.radius).rounded_br(NOTCH.radius)
        .bg(NOTCH_INK.fill))
      .child(div().absolute().top(0).left(0).right(0).bottom(NOTCH.radius).overflow_hidden().children(grain))
      .child(m.to(v_flex().absolute().top(0).left(0).right(0).bottom(4).overflow_hidden().opacity(visible ? 1 : 0), "opacity", EXIT)
        .child(s ? sessionHeader(p, s) : renderHeader(p, r, m))
        .children([renderBody(p, body, m)].filter((el) => el !== null)))
      // The hold's progress line (none under reduced motion: the header says it is sending).
      .children(!reduced && s && !s.note && !s.card.asking
        ? [holdProgress(p.appear.is(`hold-${s.card.hold.until}`), s.card.hold.until, m)] : [])
      .child(corner(true))
      .child(corner(false));
  }
  // Every press stops here, so the window can't be dragged away from the edge.
  return withFont(div().id("pill-root"), p.cfg).flex().justify_center().w(NOTCH.window)
    .track_focus(p.h)
    .on_key_down((e, cx) => p.onKey(e, cx))
    .on_mouse_down("left", (_e, cx) => { p.h.focus(); cx.stop_propagation(); })
    .on_mouse_down("middle", stopPress)
    .on_mouse_down("right", stopPress)
    .child(notch);
}
