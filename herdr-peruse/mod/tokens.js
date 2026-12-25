// The design tokens every peruse surface draws with (the review, inbox, pill, settings, and, mirrored as CSS
// variables, web/index.html). Monochrome plus semantic colour: greys for chrome and text; colour only where it
// means something. Each semantic colour appears three ways only: a 2px rail, a ~10% tint fill, and an icon or
// label tint. (The arrival notch is the exception: NOTCH_INK below.) `primary` (the theme accent) is kept for the one primary action and the focus ring.
/** @import { Theme } from "./types"
 *  @import { Color } from "gpui-kit" */

/** Appends alpha `a` to a hex colour (non-hex colours pass through). @param {Color} c @param {string} a @returns {Color} */
const tint = (c, a) => (/^#[0-9a-f]{6}$/i.test(c) ? /** @type {Color} */ (c + a) : c);

/** @typedef {{
 *   ink: Color, ink2: Color, ink3: Color,
 *   paper: Color, surface: Color, sunken: Color, chrome: Color, popover: Color,
 *   line: Color, lineStrong: Color,
 *   primary: Color, onPrimary: Color,
 *   comment: Color, remove: Color, replace: Color, global: Color, ok: Color, working: Color,
 * }} Roles */

/** The roles, from the active Herdr theme. @param {Theme} t @returns {Roles} */
export function roles(t) {
  const green = t.ansi2 ?? t.done;
  return {
    ink: t.foreground, ink2: t.muted, ink3: t.dim,
    paper: t.canvas ?? t.background, surface: t.background, sunken: t.surface ?? t.background,
    chrome: t.chrome ?? t.background, popover: t.popover ?? t.background,
    line: t.border, lineStrong: tint(t.foreground, "38"),
    primary: t.accent, onPrimary: t.background,
    comment: t.ansi3 ?? t.warning ?? t.accent, remove: t.blocked, replace: green, global: t.muted, ok: green,
    working: t.working ?? t.accent,
  };
}

/** The arrival notch is near-black under every theme, like a screen's own notch, so it keeps its own greys. Only
 *  the status dot takes the theme's accent. @type {Record<"fill" | "ink" | "ink2" | "ink3" | "chip" | "well" | "line" | "strong", Color>} */
export const NOTCH_INK = { fill: "#0b0b0d", ink: "#f4f4f6", ink2: "#b4b6bd", ink3: "#83858e", chip: "#ffffff17",
  well: "#ffffff0d", line: "#ffffff24", strong: "#ffffff6b" };

/** Tint strengths, as hex alpha: a fill behind annotated text, a stronger hover fill, a rail at rest. */
export const FILL = "1a";
export const FILL_HOVER = "2a";

/** Type scale (px at the default 13px base; main.js scales it through ui.scaler). */
export const TYPE = { xs: 11, sm: 12, md: 13, read: 15, title: 16 };
/** Corner radii: controls, cards, windows and popovers. */
export const RADIUS = { control: 6, card: 10, window: 14 };

/** An annotation type's colour. @param {"comment" | "delete" | "replace" | "general" | "choice"} type
 *  @param {Theme} t @returns {Color} */
export function kindColor(type, t) {
  const r = roles(t);
  return type === "delete" ? r.remove : type === "replace" || type === "choice" ? r.replace : type === "general" ? r.global : r.comment;
}
