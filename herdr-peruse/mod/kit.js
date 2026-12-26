// The one home of Peruse's reusable components: the small widgets, their motion, and the controls built from them.
// A component is a plain function, (id, t, options); state (what is picked, open or typed) belongs to the caller.
// ui.js re-exports the older ones, so this file must never import ui.js.
/** @import { Theme } from "./types"
 *  @import { Motion } from "./motion.js"
 *  @import { AsyncContext, Color, Element, Context, MouseButtonEvent } from "gpui-kit"
 *  @import { InputState, TextareaState } from "gpui-base" */
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, Textarea, Scrollbar } from "gpui-base";
import { layoutOptions } from "herdr";
import { roles, TYPE, RADIUS, FILL, FILL_HOVER } from "./tokens.js";
import { ENTER, EXIT, Presence, follow, motion, QUICK, SOFT, SPRING, SPRING_SNAPPY } from "./motion.js";

export const ICONS = "mods/peruse/icons";

/** Appends alpha `a` to a hex color (non-hex colors pass through untouched).
 *  @param {Color} c @param {string} a @returns {Color} */
export const tint = (c, a) => (/^#[0-9a-f]{6}$/i.test(c) ? /** @type {Color} */ (c + a) : c);

// Stops a press from reaching a floating window's drag (and the root's focus grab).
/** @param {MouseButtonEvent} _e @param {Context} cx */
export const stopPress = (_e, cx) => cx.stop_propagation();

/** @param {string} name @param {number} [size] @returns {Element} */
export const icon = (name, size = 14) => svg(`${ICONS}/${name}.svg`).size(size).flex_none();

// ---- motion ------------------------------------------------------------------
// Native transitions only animate a *later* change of target: an element that is new draws one frame at its start
// value (hidden), then `Appear` flips it to shown and the transition carries it in.
// Opacity rides an eased transition; position/size ride a critically damped native spring (no overshoot): surfaces
// glide in and stop. Exits are shorter and ease-in: they get out of the way. What happens many times a minute (the
// block toolbar, the note editor, new notes) uses INSTANT: opacity only, under 100 ms.

/** An old config.json's `ui.motion: "reduced"`, as last read. It was a setting before the layout had its switch; a mod
 *  can't set that switch, so it is honoured until the person deletes the line. */
let reduced = false;
/** readConfig (ui.js) calls this with what it read. @param {boolean} on */
export const setReducedMotion = (on) => { reduced = on; };
/** How things move now: the layout's switch, or Peruse's old setting. Ask while rendering, so a change redraws.
 *  @returns {Motion} */
export const motionNow = () => motion(reduced ? { reduce_motion: true } : layoutOptions());
/** A floating window drops in on a spring, and lifts away fast as it closes. `el` is relative.
 *  @type {<E extends Element>(el: E, shown: boolean, leaving: boolean) => E} */
export const floatIn = (el, shown, leaving) => {
  const m = motionNow();
  return m.to(m.to(el.opacity(shown ? 1 : 0).top(m.shift(leaving ? -6 : shown ? 0 : 12)),
    "opacity", leaving ? EXIT : ENTER), "top", leaving ? SPRING_SNAPPY : SPRING);
};

/** A view's entrances: which keys have been drawn, and when they come in (motion.js Presence, on the real clock). */
export class Appear {
  /** `cx`: any context of the view that draws the elements (init's, or a handler's): its tasks redraw that view.
   *  `changed`: told which keys moved on, just before the redraw.
   *  @param {Context} cx @param {(keys: string[], cx: AsyncContext) => void} [changed] */
  constructor(cx, changed) {
    /** @type {Presence<any>} */
    this.on = new Presence();
    /** @type {AsyncContext | null} */
    this.acx = null;
    /** Call after changing `on`: redraws when something in it is due. */
    this.arm = () => {};
    cx.spawn(async (acx) => { this.acx = acx; this.arm = follow(this.on, acx, changed); this.arm(); });
  }
  /** False the first time `key` is asked about (draw it hidden), true from the next frame on, or from `after` ms on:
   *  a later step of an entrance, e.g. the notch's dot that stops pulsing.
   *  @param {string} key @param {number} [after] @returns {boolean} */
  is(key, after) {
    if (!this.acx && !this.on.phase(key)) this.on.mark(key); // no clock yet: just show it
    const phase = this.on.see(key, Date.now(), after);
    this.arm();
    return phase === "shown";
  }
  /** Already shown, no entrance (e.g. notes restored from a draft).
   *  @param {string} key */
  mark(key) { this.on.mark(key); }
  /** Gone: the next time it's drawn it comes in again.
   *  @param {string} key */
  forget(key) { this.on.forget(key); }
}

/** @typedef {{ spring?: import("gpui-shell").SpringPolicy, delay?: number }} FadeOpts */
/** Fades `el` in and lifts it `dy` px into place once `shown` (dy 0: opacity only). `opts.spring`: the lift springs
 *  (critically damped: it settles, no overshoot) instead of easing; `opts.delay`: ms before it starts. */
/** @type {<E extends import("gpui-kit").Element>(el: E, shown: boolean, dy?: number, policy?: import("gpui-shell").TransitionPolicy, opts?: FadeOpts) => E} */
export const fadeIn = (el, shown, dy = 6, policy = SOFT, opts = {}) => {
  const m = motionNow();
  return m.to(m.to(el.relative().top(shown ? 0 : m.shift(dy)).opacity(shown ? 1 : 0), "opacity", policy, opts.delay),
    "top", opts.spring ?? policy, opts.delay);
};

// ---- marks -------------------------------------------------------------------

// A status dot; `pulse` breathes a halo around it (native loop, no timer). Arrivals only: a review on screen is static.
/** @param {Color} color @param {boolean} [pulse] @param {number} [size] @returns {Element} */
export function dot(color, pulse = false, size = 8) {
  return div().relative().flex_none().w(size).h(size)
    .when(pulse, (el) => el.child(motionNow().pulse(div().absolute().top(-3).left(-3).w(size + 6).h(size + 6).rounded_full()
      .bg(tint(color, "55")), { from: 0.15, to: 0.9, period: 1800 })))
    .child(div().absolute().top(0).left(0).w(size).h(size).rounded_full().bg(color));
}

/** A plain icon in a kind's colour (no ring, no fill): the colour carries the meaning.
 *  @param {string} ic @param {Color} color @param {number} [size] @returns {Element} */
export const kindIcon = (ic, color, size = 13) => div().flex_none().text_color(color).child(icon(ic, size));

/** A key hint: text only, quiet. @param {string} text @param {Color} color @returns {Element} */
export function kbd(text, color) {
  return div().flex_none().text_size(TYPE.xs).text_color(color).opacity(0.7).child(text);
}

/** The 2px rail down a card's left edge, in the card's colour. It stops where the corners start to curve: Herdr clips to the
 *  card's box, not to its rounded corners, so a full-height rail would stick out of them. The card is relative.
 *  @param {Color} color @returns {Element} */
export const rail = (color) => div().absolute().top(RADIUS.card).bottom(RADIUS.card).left(0).w(2).rounded_full().bg(color);

/** Tactile press: the element dips 1px and dims slightly while held. Pair with `.id()` and a click handler.
 *  @type {<E extends Element>(el: E) => E} */
export const pressable = (el) => el.relative().active((s) => s.top(1).opacity(0.82));

/** Fades a disabled control to 0.4; enabling and disabling ease rather than snap.
 *  @type {<E extends Element>(el: E, disabled: boolean) => E} */
const dimmed = (el, disabled) => motionNow().to(el.opacity(disabled ? 0.4 : 1), "opacity", QUICK);

// ---- buttons and picks -------------------------------------------------------

// variant: ghost (default) | solid | tinted. `color` tints solid (its fill) and tinted (its text and hover fill).
// `split`: the left half of a split button (square right corners); `chevron` is the right half.
/**
 * @param {string} id
 * @param {Record<string, import("gpui-kit").Color>} t
 * @param {import("./types").BtnOpts} opts
 */
export function btn(id, t, { label, ic, variant = "ghost", color, kbd: k, disabled = false, active = false, tooltip, onClick, split = false }) {
  const r = roles(t);
  const c = color ?? r.primary;
  const fg = variant === "solid" ? r.onPrimary : variant === "tinted" ? c : active ? r.ink : r.ink2;
  let el = h_flex().id(id).h(28).flex_none().items_center().gap(6).text_size(TYPE.sm).font_medium()
    .px(label ? 10 : 7).text_color(fg);
  el = split ? el.rounded_l(RADIUS.control) : el.rounded(RADIUS.control);
  if (variant === "solid") el = el.bg(c);
  else if (variant === "tinted") el = el.bg(tint(c, FILL));
  else el = el.when(active, (e) => e.bg(r.sunken));
  return dimmed(el, disabled)
    .when(!disabled, (e) => pressable(e.cursor_pointer()
      .hover((s) => (variant === "solid" ? s.opacity(0.9) : variant === "tinted" ? s.bg(tint(c, FILL_HOVER)) : s.bg(r.sunken).text_color(r.ink)))
      .on_click((_e, cx) => onClick(cx))))
    .when(!!tooltip, (e) => e.tooltip(tooltip))
    .when(!!ic, (e) => e.child(icon(ic, 14)))
    .when(!!label, (e) => e.child(label))
    .when(!!k, (e) => e.child(kbd(k, fg)));
}

/** The right half of a split button (pairs with `btn(..., {split: true})`): a ▾ that opens a menu. The press is the
 *  Popover's (it wraps this as its trigger), so there is no click handler here.
 *  @param {string} id @param {Theme} t
 *  @param {{ variant?: "ghost" | "tinted" | "solid"; color?: Color; disabled?: boolean; open?: boolean; tooltip?: string }} opts
 *  @returns {Element} */
export function chevron(id, t, { variant = "tinted", color, disabled = false, open = false, tooltip }) {
  const r = roles(t);
  const c = color ?? r.primary;
  const fg = variant === "solid" ? r.onPrimary : variant === "tinted" ? c : r.ink2;
  // A 1px gap from the left half is the divider.
  let el = h_flex().id(id).h(28).w(24).ml(1).flex_none().items_center().justify_center().rounded_r(RADIUS.control).text_size(9).text_color(fg);
  if (variant === "solid") el = el.bg(c);
  else if (variant === "tinted") el = el.bg(tint(c, open ? FILL_HOVER : FILL));
  return dimmed(el, disabled)
    .when(!disabled, (e) => pressable(e.cursor_pointer()
      .hover((s) => (variant === "solid" ? s.opacity(0.9) : variant === "tinted" ? s.bg(tint(c, FILL_HOVER)) : s.bg(r.sunken)))))
    .when(!!tooltip, (e) => e.tooltip(tooltip))
    .child(open ? "▴" : "▾");
}

/** A generous guess at a label's width: nothing in a mod can measure text.
 *  @param {string} text @param {number} size */
const textWidth = (text, size) => text.length * size * 0.62;

/** A segmented control: equal-width options over a thumb that slides to the picked one. `width`: the control's
 *  outer width in px (the slide animates in pixels); without it the thumb jumps. `wrap`: when `width` can't hold
 *  every label at equal widths, the options wrap onto more lines instead (no thumb).
 *  @param {string} id @param {Theme} t
 *  @param {{ key: string, label: string, count?: number }[]} items @param {string} value
 *  @param {(key: string, cx: Context) => void} onPick
 *  @param {{ width?: number, sz?: (n: number) => number, wrap?: boolean }} [o]
 *  @returns {Element} */
export function segmented(id, t, items, value, onPick, o = {}) {
  const r = roles(t);
  const sz = o.sz ?? ((/** @type {number} */ n) => n);
  const n = Math.max(1, items.length);
  const at = Math.max(0, items.findIndex((it) => it.key === value));
  // The track has an edge: in some themes its fill is the colour of what it sits on. Edge and padding make 3px.
  const pad = 2;
  const inner = o.width ? o.width - 6 : 0;
  const widest = Math.max(0, ...items.map((it) => textWidth(it.label, sz(TYPE.sm)) + (it.count ? textWidth(` ${it.count}`, sz(TYPE.xs)) + 6 : 0) + 16));
  const wrapped = !!o.wrap && !!o.width && widest * n > inner;
  /** @param {{ key: string, label: string, count?: number }} it @returns {Element} */
  const option = (it) => {
    const on = it.key === value;
    let el = h_flex().id(`${id}-${it.key}`).gap(6).justify_center().items_center()
      .text_size(sz(TYPE.sm)).font_medium().cursor_pointer().text_color(on ? r.ink : r.ink2)
      .hover((s) => s.text_color(r.ink))
      .on_click((_e, cx) => { if (!on) onPick(it.key, cx); });
    el = wrapped ? el.flex_auto().h(24).px(8).rounded(RADIUS.control - 1).border_1().border_color(on ? r.line : "#00000000")
      .when(on, (e) => e.bg(r.surface).shadow_sm()) : el.flex_1().h_full();
    return pressable(el).child(it.label)
      .when(!!it.count, (e) => e.child(div().text_size(sz(TYPE.xs)).text_color(r.ink3).child(String(it.count))));
  };
  const box = h_flex().id(id).relative().when(!!o.width, (el) => el.w(/** @type {number} */ (o.width))).p(pad).rounded(RADIUS.control + 2)
    .bg(r.sunken).border_1().border_color(r.line);
  if (wrapped) return box.max_w_full().flex_wrap().gap(2).children(items.map(option));
  const thumb = div().absolute().top(pad).bottom(pad).rounded(RADIUS.control - 1).bg(r.surface).shadow_sm()
    .border_1().border_color(r.line);
  const placed = inner
    ? motionNow().to(thumb.left(pad + (inner / n) * at).w(inner / n), "left", QUICK)
    : thumb.left(/** @type {`${number}%`} */ (`${(100 / n) * at}%`)).w(/** @type {`${number}%`} */ (`${100 / n}%`));
  return box.h(30).child(placed).children(items.map(option));
}

/** An option chip (```choice blocks and the decision form). Picking it fills it with a light `ok` tint and slides a check
 *  open (its width animates 0 → 14), so the pick is felt, not just seen.
 *  @param {Theme} t @param {string} id @param {string} label @param {boolean} on
 *  @param {{ open?: boolean, sz?: (n: number) => number, tooltip?: string, kbd?: string | null, onPick?: (cx: Context) => void }} [o]
 *  @returns {Element} */
export function choiceChip(t, id, label, on, o = {}) {
  const r = roles(t);
  const sz = o.sz ?? ((/** @type {number} */ n) => n);
  const open = o.open ?? true;
  let el = h_flex().id(id).h(30).px(10).items_center().rounded(RADIUS.control).border_1()
    .border_color(on ? tint(r.ok, "66") : r.line).bg(on ? tint(r.ok, FILL) : r.surface).text_size(sz(TYPE.sm))
    .child(motionNow().to(div().flex_none().overflow_hidden().w(on ? 18 : 0), "width", QUICK).text_color(r.ok).child(icon("check", 12)))
    .child(div().font_medium().text_color(on ? r.ink : r.ink2).child(label))
    .when(!!o.kbd, (e) => e.child(div().ml(8).child(kbd(/** @type {string} */ (o.kbd), r.ink3))));
  if (o.tooltip) el = el.tooltip(o.tooltip);
  return open && o.onPick
    ? pressable(el.cursor_pointer().hover((s) => s.border_color(on ? r.ok : r.lineStrong))
      .on_click((_e, cx) => { cx.stop_propagation(); o.onPick?.(cx); }))
    : el;
}

/** A vertical single choice for long labels, each with a line about it, as one group.
 *  @param {string} id @param {Theme} t
 *  @param {{ items: { key: string, label: string, description?: string }[], value: string,
 *    onPick: (key: string, cx: Context) => void, disabled?: boolean }} o
 *  @returns {Element} */
export function optionList(id, t, { items, value, onPick, disabled = false }) {
  const r = roles(t);
  // Herdr doesn't clip to rounded corners, so the end options round their own fill.
  const corner = RADIUS.card - 1;
  return dimmed(v_flex().id(id).w_full().min_w(0).rounded(RADIUS.card).border_1().border_color(r.line).bg(r.surface), disabled)
    .children(items.map((it, i) => {
      const on = it.key === value;
      const mark = div().flex_none().mt(1).w(16).h(16).rounded_full().border_1().border_color(on ? r.primary : r.lineStrong)
        .flex().items_center().justify_center()
        .when(on, (el) => el.child(div().w(8).h(8).rounded_full().bg(r.primary)));
      return h_flex().id(`${id}-${it.key}`).w_full().gap(10).px(12).py(8).items_start()
        .when(i === 0, (el) => el.rounded_t(corner))
        .when(i === items.length - 1, (el) => el.rounded_b(corner))
        .when(i > 0, (el) => el.border_t_1().border_color(r.line))
        .when(on, (el) => el.bg(tint(r.ink, "12")))
        .when(!disabled, (el) => pressable(el.cursor_pointer().when(!on, (e) => e.hover((s) => s.bg(t.hover)))
          .on_click((_e, cx) => { if (!on) onPick(it.key, cx); })))
        .child(mark)
        .child(v_flex().flex_1().min_w(0).gap(2)
          .child(div().text_size(TYPE.md).font_medium().text_color(on ? r.ink : r.ink2).whitespace_normal().child(it.label))
          .when(!!it.description, (el) => el.child(div().text_size(TYPE.sm).text_color(r.ink2).whitespace_normal().child(it.description))));
    }));
}

// ---- controls ----------------------------------------------------------------

/** A sliding switch, in a 30px box so it lines up with the other controls.
 *  @param {string} id @param {Theme} t
 *  @param {{ on: boolean, onToggle: (on: boolean, cx: Context) => void, disabled?: boolean }} o
 *  @returns {Element} */
export function toggle(id, t, { on, onToggle, disabled = false }) {
  const r = roles(t);
  const track = div().id(id).relative().flex_none().w(34).h(20).rounded_full()
    .bg(on ? t.accent : t.raised).border_1().border_color(on ? t.accent : t.border)
    .when(!disabled, (el) => pressable(el.cursor_pointer().hover((s) => (on ? s.opacity(0.9) : s.border_color(r.lineStrong)))
      .on_click((_e, cx) => onToggle(!on, cx))))
    .child(motionNow().to(div().id(`${id}-knob`).absolute().top(2).left(on ? 16 : 2), "left", SPRING_SNAPPY)
      .w(14).h(14).rounded_full().bg(on ? t.background : t.muted));
  return dimmed(h_flex().flex_none().h(30).items_center(), disabled).child(track);
}

/** Where stepping from "Default" starts: the text size in effect then. */
const STEP_FROM = 13;

/** Minus, the value, plus. A value of 0 means "Default".
 *  @param {string} id @param {Theme} t
 *  @param {{ value: number, min: number, max: number, onChange: (value: number, cx: Context) => void,
 *    unit?: string, disabled?: boolean }} o
 *  @returns {Element} */
export function stepper(id, t, { value, min, max, onChange, unit = "", disabled = false }) {
  /** @param {number} d @returns {(cx: Context) => void} */
  const step = (d) => (cx) => onChange(Math.min(max, Math.max(min, (value || STEP_FROM) + d)), cx);
  // Each button dims itself: fading the whole row too would dim them twice.
  return h_flex().id(id).flex_none().h(30).gap(4).items_center()
    .child(btn(`${id}-dn`, t, { label: "−", disabled: disabled || (value > 0 && value <= min), onClick: step(-1) }))
    .child(dimmed(div().w(56).text_center().text_size(TYPE.md).font_medium(), disabled).child(value ? `${value}${unit}` : "Default"))
    .child(btn(`${id}-up`, t, { label: "+", disabled: disabled || value >= max, onClick: step(1) }));
}

/** An Input (or with `multiline`, a Textarea) around the caller's state, which holds the placeholder. It keeps its own
 *  left press: whatever is around it would take the keyboard back, and the field couldn't be typed in.
 *  `width`: the input's width in px; without it the field fills its row.
 *  @param {string} id @param {Theme} t
 *  @param {{ state: InputState | TextareaState, multiline?: boolean, width?: number, invalid?: boolean, unit?: string }} o
 *  @returns {Element} */
export function field(id, t, { state, multiline = false, width, invalid = false, unit }) {
  const r = roles(t);
  const input = multiline
    ? Textarea.new(/** @type {TextareaState} */ (state)).p(8)
    : Input.new(/** @type {InputState} */ (state)).h(30).px(9).items_center();
  const framed = input.rounded(RADIUS.control).border_1().border_color(invalid ? r.remove : t.input ?? r.line).bg(r.surface)
    .focus((s) => s.border_color(invalid ? r.remove : r.primary));
  return h_flex().id(id).gap(6).items_center().min_w(0).max_w_full().text_size(TYPE.md).text_color(r.ink)
    .when(!width, (el) => el.w_full())
    .on_mouse_down("left", stopPress)
    .child(width ? framed.w(width) : framed.flex_1().min_w(0))
    .when(!!unit, (el) => el.child(div().flex_none().text_size(TYPE.xs).text_color(r.ink3).child(unit)));
}

// The select's list: row height (28 + 1 gap), how tall it gets, and how many rows it draws before "keep typing".
const SELECT_ROW = 29;
const SELECT_LIST_H = 240;
const SELECT_CAP = 200;

/** A button that opens a list inside the page. The caller keeps `open` and the `search` state (leave it out for no
 *  search field), and closes the list in `onPick`. An option's `font` previews it. `appear` grows the list open.
 *  @param {string} id @param {Theme} t
 *  @param {{ items: { key: string, label: string, font?: string }[], value: string, open: boolean,
 *    onToggle: (open: boolean, cx: Context) => void, onPick: (key: string, cx: Context) => void,
 *    search?: InputState | null, appear?: Appear, width?: number, disabled?: boolean }} o
 *  @returns {Element} */
export function select(id, t, { items, value, open, onToggle, onPick, search, appear, width = 200, disabled = false }) {
  const r = roles(t);
  const cur = items.find((it) => it.key === value);
  const button = dimmed(h_flex().id(id).w(width).max_w_full().h(30).px(10).gap(8).items_center().rounded(RADIUS.control).border_1()
    .border_color(open ? r.primary : r.line).bg(r.surface).text_size(TYPE.md).text_color(r.ink), disabled)
    .when(!disabled, (el) => pressable(el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => onToggle(!open, cx))))
    .child(div().flex_1().min_w(0).truncate().when(!!cur?.font, (el) => el.font_family(cur.font)).child(cur?.label ?? value))
    .child(div().flex_none().text_size(9).text_color(r.ink2).child(open ? "▴" : "▾"));
  if (!open || disabled) { appear?.forget(`${id}-list`); return button; }

  const q = (search?.value() ?? "").trim().toLowerCase();
  const matches = q ? items.filter((it) => it.label.toLowerCase().includes(q)) : items;
  const shown = matches.slice(0, SELECT_CAP);
  const rows = shown.map((it) => {
    const on = it.key === value;
    return pressable(h_flex().id(`${id}-opt-${it.key}`).flex_none().h(28).px(10).items_center().rounded(RADIUS.control).cursor_pointer()
      .text_size(TYPE.md).when(on, (el) => el.bg(t.selected)).hover((s) => s.bg(t.hover))
      .on_click((_e, cx) => onPick(it.key, cx)))
      .child(div().flex_1().min_w(0).truncate().when(!!it.font, (el) => el.font_family(it.font)).child(it.label))
      .when(on, (el) => el.child(div().text_color(r.primary).child(icon("check", 12))));
  });
  /** @param {string} text @returns {Element} */
  const note = (text) => div().flex_none().px(10).py(6).text_size(TYPE.xs).text_color(r.ink3).child(text);
  if (matches.length > shown.length) rows.push(note(`${matches.length - shown.length} more: keep typing to narrow it down`));
  if (!matches.length) rows.push(note("Nothing matches"));

  // A definite height with the scroll area pinned inside it (absolute, inset 0) and its own bar: a max-height scroll
  // area nested in the page's scroll area never got a viewport of its own, so it didn't scroll.
  const grown = appear ? appear.is(`${id}-list`) : true, m = motionNow();
  const height = grown ? Math.min(SELECT_LIST_H, rows.length * SELECT_ROW + 4) : 0;
  return v_flex().gap(6).w_full().min_w(0)
    .child(button)
    .child(v_flex().p(6).gap(4).rounded(RADIUS.card).border_1().border_color(r.line).bg(r.popover)
      .when(!!search, (el) => el.child(field(`${id}-search`, t, { state: /** @type {InputState} */ (search) })))
      .child(m.to(m.to(div().id(`${id}-frame`).relative().w_full().overflow_hidden().h(height).opacity(grown ? 1 : 0),
        "height", SOFT), "opacity", QUICK)
        // The list takes the wheel: the page doesn't scroll along with it.
        .on_scroll_wheel((_e, cx) => cx.stop_propagation())
        .child(v_flex().id(`${id}-list`).absolute().inset_0().overflow_y_scroll().gap(1).pr(8).children(rows))
        .child(Scrollbar.vertical(`${id}-list`).absolute().inset_0())));
}

// ---- layout ------------------------------------------------------------------

/** The least a setting's text column gets before its control moves below it. */
const TEXT_MIN = 220;

/** A setting: its label, hint, changed dot with reset, and error, beside `control` or (`stacked`) above it. Beside,
 *  the control also wraps below by itself when the text would get too narrow.
 *  @param {string} id @param {Theme} t
 *  @param {{ label: string, control: Element, hint?: string, changed?: boolean, onReset?: (cx: Context) => void,
 *    error?: string, stacked?: boolean }} o
 *  @returns {Element} */
export function settingRow(id, t, { label, control, hint, changed = false, onReset, error, stacked = false }) {
  const r = roles(t);
  const head = h_flex().gap(6).items_center().flex_wrap().min_w(0)
    .child(div().min_w(0).whitespace_normal().text_size(TYPE.md).font_medium().text_color(r.ink).child(label))
    .when(changed, (el) => el.child(div().flex_none().w(6).h(6).rounded_full().bg(t.accent))
      .child(pressable(div().id(`${id}-reset`).flex_none().px(4).rounded(RADIUS.control).text_size(TYPE.xs).text_color(r.ink3).cursor_pointer()
        .tooltip("Back to the default").hover((s) => s.bg(r.sunken).text_color(r.ink))
        .on_click((_e, cx) => onReset?.(cx))).child("reset")));
  const text = v_flex().min_w(stacked ? 0 : TEXT_MIN).gap(2).when(!stacked, (el) => el.flex_1()).child(head)
    .when(!!hint, (el) => el.child(div().text_size(TYPE.xs).text_color(r.ink3).whitespace_normal().child(hint)))
    .when(!!error, (el) => el.child(div().text_size(TYPE.xs).text_color(r.remove).whitespace_normal().child(error)));
  const row = stacked ? v_flex().gap(8) : h_flex().flex_wrap().gap_x(16).gap_y(8).items_center();
  return row.id(id).w_full().min_w(0).py(10)
    .child(text)
    .child((stacked ? div().w_full() : div().flex_none()).min_w(0).max_w_full().child(control));
}

/** A surface with a border; `rail` colours its left edge. Add the content with `.child()`, or pass setting `rows`:
 *  they get a hairline between them and sit as far from the card's edges as from its sides.
 *  @param {string} id @param {Theme} t @param {{ rail?: Color, rows?: Element[] }} [o]
 *  @returns {Element} */
export function card(id, t, { rail: color, rows } = {}) {
  const r = roles(t);
  const out = v_flex().id(id).relative().w_full().min_w(0).px(12).when(!!color, (el) => el.pl(16))
    .rounded(RADIUS.card).bg(r.surface).border_1().border_color(r.line).overflow_hidden()
    .when(!!color, (el) => el.child(rail(/** @type {Color} */ (color))));
  // A row has 10px above and below of its own.
  if (!rows) return out.py(12).gap(8);
  return out.py(2).children(rows.map((row, i) => div().w_full().min_w(0)
    .when(i > 0, (el) => el.border_t_1().border_color(r.line)).child(row)));
}

/** A group's heading. @param {string} id @param {Theme} t @param {{ title: string, note?: string }} o
 *  @returns {Element} */
export function section(id, t, { title, note }) {
  const r = roles(t);
  return v_flex().id(id).w_full().pt(14).pb(4).gap(2)
    .child(div().text_size(TYPE.sm).font_semibold().text_color(r.ink).child(title))
    .when(!!note, (el) => el.child(div().text_size(TYPE.xs).text_color(r.ink3).whitespace_normal().child(note)));
}

/** A menu's row: icon (in `color`), label, a line about it, and its key.
 *  @param {string} id @param {Theme} t
 *  @param {{ ic: string, label: string, onClick: (cx: Context) => void, description?: string, color?: Color,
 *    kbd?: string | null, disabled?: boolean }} o
 *  @returns {Element} */
export function menuRow(id, t, { ic, label, onClick, description, color, kbd: k, disabled = false }) {
  const r = roles(t);
  return dimmed(h_flex().id(id).w_full().min_h(30).gap(10).px(10).py(6).items_start().rounded(RADIUS.control), disabled)
    .when(!disabled, (el) => pressable(el.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => onClick(cx))))
    .child(div().flex_none().pt(1).text_color(color ?? r.ink2).child(icon(ic, 14)))
    .child(v_flex().flex_1().min_w(0).gap(2)
      .child(div().text_size(TYPE.sm).font_medium().text_color(r.ink).child(label))
      .when(!!description, (el) => el.child(div().text_size(TYPE.xs).text_color(r.ink3).whitespace_normal().child(description))))
    .when(!!k, (el) => el.child(kbd(/** @type {string} */ (k), r.ink3)));
}

/** A header that shows and hides a body. The body fades and lifts in when opened (`appear`) and goes at once when
 *  closed: its height is unknown, and only a known height can ease. `body` is built only while open.
 *  @param {string} id @param {Theme} t
 *  @param {{ title: string, open: boolean, onToggle: (open: boolean, cx: Context) => void, body: () => Element,
 *    appear?: Appear }} o
 *  @returns {Element} */
export function collapsible(id, t, { title, open, onToggle, body, appear }) {
  const r = roles(t);
  const head = pressable(h_flex().id(`${id}-head`).w_full().h(30).px(6).gap(8).items_center().rounded(RADIUS.control).cursor_pointer()
    .hover((s) => s.bg(t.hover)).on_click((_e, cx) => onToggle(!open, cx)))
    .child(div().flex_none().w(10).text_size(9).text_color(r.ink2).child(open ? "▾" : "▸"))
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.sm).font_medium().text_color(r.ink).child(title));
  const out = v_flex().id(id).w_full().min_w(0).gap(4).child(head);
  if (!open) { appear?.forget(`${id}-body`); return out; }
  return out.child(fadeIn(v_flex().id(`${id}-body`).w_full(), appear ? appear.is(`${id}-body`) : true, -4).child(body()));
}
