// The one home of Peruse's reusable components: the small widgets and their motion.
// ui.js re-exports the older ones, so this file must never import ui.js.
/** @import { Theme } from "./types"
 *  @import { Motion } from "./motion.js"
 *  @import { AsyncContext, Color, Element, Context, MouseButtonEvent } from "gpui-kit" */
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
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

/** A segmented control: equal-width options over a thumb that slides to the picked one. `width`: the control's
 *  outer width in px (the slide animates in pixels); without it the thumb jumps.
 *  @param {string} id @param {Theme} t
 *  @param {{ key: string, label: string, count?: number }[]} items @param {string} value
 *  @param {(key: string, cx: Context) => void} onPick @param {{ width?: number, sz?: (n: number) => number }} [o]
 *  @returns {Element} */
export function segmented(id, t, items, value, onPick, o = {}) {
  const r = roles(t);
  const sz = o.sz ?? ((/** @type {number} */ n) => n);
  const n = Math.max(1, items.length);
  const at = Math.max(0, items.findIndex((it) => it.key === value));
  const pad = 3;
  const inner = o.width ? o.width - pad * 2 : 0;
  const thumb = div().absolute().top(pad).bottom(pad).rounded(RADIUS.control - 1).bg(r.surface).shadow_sm()
    .border_1().border_color(r.line);
  const placed = inner
    ? motionNow().to(thumb.left(pad + (inner / n) * at).w(inner / n), "left", QUICK)
    : thumb.left(/** @type {`${number}%`} */ (`${(100 / n) * at}%`)).w(/** @type {`${number}%`} */ (`${100 / n}%`));
  return h_flex().id(id).relative().when(!!o.width, (el) => el.w(/** @type {number} */ (o.width))).h(30).p(pad).rounded(RADIUS.control + 2)
    .bg(r.sunken).child(placed)
    .children(items.map((it) => {
      const on = it.key === value;
      return pressable(h_flex().id(`${id}-${it.key}`).flex_1().h_full().gap(6).justify_center().items_center()
        .text_size(sz(TYPE.sm)).font_medium().cursor_pointer().text_color(on ? r.ink : r.ink2)
        .hover((s) => s.text_color(r.ink))
        .on_click((_e, cx) => { if (!on) onPick(it.key, cx); }))
        .child(it.label)
        .when(!!it.count, (el) => el.child(div().text_size(sz(TYPE.xs)).text_color(r.ink3).child(String(it.count))));
    }));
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
