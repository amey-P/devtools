// Drawing helpers shared by the board, the sidebar and the detail panel.
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";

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

/**
 * Makes an element a button. The press is stopped, or it would drag the window.
 * @param {Element} el @param {string} id @param {string} label @param {(cx: Context) => void} act
 */
export function press(el, id, label, act) {
  return el.id(id).role("button").accessibility_label(label).cursor_pointer()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); act(cx); cx.notify(); });
}

const GLYPH = { run: ["run", "foreground"], ready: ["ready", "dim"], blocked: ["blk", "blocked"], closed: ["done", "lane"] };

/** A column's mark. @param {Column} column @param {Theme} t @param {number} [size] @param {boolean} [empty] */
export function glyph(column, t, size = 14, empty = false) {
  const [name, color] = GLYPH[column];
  return icon(name, empty ? t.lane : t[color], size);
}

/** "P1", red for P0. @param {Bead} bead @param {Theme} t */
export const pri = (bead, t) => mono("P" + bead.priority, bead.priority ? t.dim : t.error).when(!bead.priority, (e) => e.font_medium());
