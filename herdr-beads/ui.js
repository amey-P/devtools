// Drawing helpers shared by the board, the sidebar and the detail panel.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layoutOptions } from "herdr";
import { motion } from "./motion.js";

export { NAME, age, waitText } from "./words.js";

/** @import { Color, Context, Element } from "gpui-kit" */
/** @import { Theme } from "./git/types" */
/** @import { Bead, Column } from "./types" */

/** @param {string} name an .svg of this mod @param {Color} color @param {number} [size] */
export const icon = (name, color, size = 14) => svg(`mods/beads/${name}.svg`).size(size).flex_none().text_color(color);

/** @type {Record<number, `${number}px`>} */
const LINE = { 12: "16px", 13: "18px", 14: "20px", 15: "20px" };

/** One line of text. A bare line_height number is a multiplier, so it is always a string.
 * @param {string | number} s @param {Color} color @param {12 | 13 | 14 | 15} [size] */
export const txt = (s, color, size = 13) =>
  div().flex_none().whitespace_nowrap().text_size(size).line_height(LINE[size]).text_color(color).child(String(s));
/** Text that gives way, ending in "…". @param {string} s @param {Color} color @param {12 | 13 | 14 | 15} [size] */
export const cut = (s, color, size) => txt(s, color, size).flex_initial().min_w(0).truncate();
/** The same, taking the free room. @param {string} s @param {Color} color @param {12 | 13 | 14 | 15} [size] */
export const fill = (s, color, size) => cut(s, color, size).flex_1();
/** IDs, counts and ages. @param {string | number} s @param {Color} color */
export const mono = (s, color) => txt(s, color, 12).font_family("Geist Mono");

/** Eases later changes of `prop`; under reduced motion they jump. @type {<E extends Element>(el: E, prop: import("./motion.js").Prop, policy: import("./motion.js").Policy) => E} */
export const ease = (el, prop, policy) => motion(layoutOptions()).to(el, prop, policy);

/** Counts presses anywhere in this mod: a waiting `p` is cancelled by any of them. */
export const clicks = { n: 0 };
/** Stops a press from dragging the window. @param {unknown} _e @param {Context} cx */
export const swallow = (_e, cx) => { clicks.n++; cx.stop_propagation(); };

/**
 * Makes an element a button. The press is stopped, or it would drag the window.
 * @param {Element} el @param {string} id @param {string} label @param {(cx: Context) => void} act
 */
export function press(el, id, label, act) {
  return el.id(id).role("button").accessibility_label(label).cursor_pointer()
    .on_mouse_down("left", swallow)
    .on_click((_e, cx) => { clicks.n++; cx.stop_propagation(); act(cx); cx.notify(); });
}

/**
 * A 28px button with a label. `main` is the one filled with the accent; `off` leaves it drawn and dead.
 * @param {string} id @param {string} label @param {Theme} t @param {(cx: Context) => void} act
 * @param {{ icon?: string, main?: boolean, off?: boolean, tip?: string, height?: number }} [o]
 */
export function button(id, label, t, act, { icon: name, main = false, off = false, tip, height = 28 } = {}) {
  const color = main ? t.background : t.foreground;
  const el = h_flex().flex_none().max_w_full().h(height).px(10).gap(6).items_center().rounded(5).border_1().border_color(main ? t.accent : t.border)
    .when(main, (e) => e.bg(t.accent)).when(!!name, (e) => e.child(icon(/** @type {string} */ (name), color)))
    .child(cut(label, color).when(main, (e) => e.font_medium()));
  if (off) el.id(id).role("button").accessibility_label(label).opacity(0.5).on_mouse_down("left", swallow);
  else press(el, id, label, act).when(!main, (e) => e.hover((s) => s.bg(t.hover)));
  return tip ? el.tooltip(tip) : el;
}

const GLYPH = { run: ["run", "foreground"], ready: ["ready", "dim"], blocked: ["blk", "blocked"], closed: ["done", "lane"] };

/** A column's mark. @param {Column} column @param {Theme} t @param {number} [size] @param {boolean} [empty] */
export function glyph(column, t, size = 14, empty = false) {
  const [name, color] = GLYPH[column];
  return icon(name, empty ? t.lane : t[color], size);
}

/** "P1", red for P0. @param {Bead} bead @param {Theme} t */
export const pri = (bead, t) => mono("P" + bead.priority, bead.priority ? t.dim : t.error).when(!bead.priority, (e) => e.font_medium());
