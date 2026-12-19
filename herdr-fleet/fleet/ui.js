// HUD primitives for Fleet: monochrome, hairlines, tracked-out labels, dot-matrix marks.
// Only "blocked" (and error) gets a color, so it is the one thing that jumps out.

import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings } from "herdr";
import { buckets, glyph as cell } from "./activity.js";
import { palette } from "./palette.js";

export { palette } from "./palette.js";

/** @typedef {import("./types").Theme} Theme */
/** @typedef {import("gpui-kit").Element} Element */

/** Fleet's type scale: body/instruction/metadata stay comfortably readable, micro floor 11. */
export const FS = { micro: 11, small: 12, body: 13, title: 14, big: 16 };

/** Shipped UI and HUD families; the terminal family stays for braille/box/fixed columns. */
export const FONT = { ui: "Geist", mono: "Geist Mono" };

/** The terminal mono family, for glyphs and fixed-column cells. */
export const term = () => settings().font_family ?? "JetBrains Mono";

/** Native motion tokens: fast press cue, soft state, critically damped settle, restrained pulse. @typedef {import("gpui-shell").TransitionPolicy} TransitionPolicy */
/** @type {TransitionPolicy} */
export const FAST = { duration: 120, easing: "ease-out" };
/** @type {TransitionPolicy} */
export const SOFT = { duration: 200, easing: "ease-out" };
/** @typedef {import("gpui-shell").SpringPolicy} SpringPolicy */
/** @type {SpringPolicy} */
export const SETTLE = { response: 320, damping: 1 };
/** @typedef {import("gpui-shell").LoopPolicy} LoopPolicy */
/** @type {LoopPolicy} */
export const PULSE = { from: 0.55, to: 1, period: 1800, easing: "ease-in-out" };

/** Fleet-owned icon asset path. @param {string} name */
export const ICON = (name) => `mods/fleet/icons/${name}.svg`;

/** A Fleet icon, tinted by the surrounding text color. @param {string} name @param {number} size @param {import("gpui-kit").Color} color */
export const ic = (name, size, color) => svg(ICON(name)).size(size).flex_none().text_color(color);

/** A theme color at an alpha (0..1): themes give #rrggbb, so two hex digits go on the end. @param {import("gpui-kit").Color} color @param {number} a @returns {import("gpui-kit").Color} */
export const alpha = (color, a) => `#${String(color).slice(1, 7)}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0")}`;

/** Tracked-out caps: gpui has no letter-spacing, so hair spaces go between letters. @param {string} s */
export const track = (s) => [...s.toUpperCase()].join("\u200a");

/** A tiny tracked label. @param {Theme} t @param {string} s */
export const label = (t, s) => div().flex_none().font_family(FONT.mono).text_size(FS.micro).text_color(t.muted).whitespace_nowrap().child(track(s));

/** A hairline-boxed tag: HEADLESS, a role, a blocked kind (plain caps: tracking would crowd the card out). @param {Theme} t @param {string} s @param {boolean} [hot] @param {{ shrink?: boolean, tip?: string, dim?: boolean, maxW?: number }} [o] */
export const tag = (t, s, hot = false, o = {}) => div()
  .when(o.shrink, (e) => e.min_w(0).flex_shrink(1).overflow_hidden())
  .when(!o.shrink, (e) => e.flex_none())
  .when(Number.isFinite(o.maxW), (e) => e.max_w(o.maxW))
  .px(5).h(16).flex().items_center().border(1).rounded(2)
  .border_color(o.dim ? (t.hairline ?? alpha(t.muted, 0.35)) : hot ? t.blocked : (t.border ?? alpha(t.muted, 0.45)))
  .font_family(FONT.mono).text_size(FS.micro).text_color(o.dim ? t.muted : hot ? t.blocked : t.muted).whitespace_nowrap()
  .tooltip(o.tip ?? s)
  .child(o.shrink ? div().min_w(0).truncate().child(s.toUpperCase()) : s.toUpperCase());

/** Two digits, the way HUD readouts count. @param {number} n */
export const pad2 = (n) => String(n).padStart(2, "0");

/** @param {number} ms */
export function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h${pad2(m % 60)}` : `${Math.floor(h / 24)}d${pad2(h % 24)}`;
}

/** HH:MM:SS. @param {number} ms */
export function clock(ms) {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

// What an agent puts before its title: a status glyph or spinner and its separator (from the shipped agents mod).
export const clean = (/** @type {string | null | undefined} */ s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]️?(?=\s)|(?!(?:\p{Emoji}️|[#*]⃣))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

/** The program's icon: a one-color glyph or a picture; unmatched-card pictures dim by opacity. @param {any} p @param {number} size @param {import("gpui-kit").Color} color @param {boolean} [dim] */
export function icon(p, size, color, dim = false) {
  if (!p?.icon) return null;
  return p.tint
    ? svg(p.icon).size(size).flex_none().text_color(color)
    : image(p.icon).w(size).h(size).flex_none().when(dim, (e) => e.opacity(0.45));
}

/** The color a state draws in: monochrome brightness, blocked and error in the blocked color. @param {Theme} t @param {string | null | undefined} s */
export function ink(t, s) {
  if (s === "blocked" || s === "error") return t.blocked;
  if (s === "working") return t.foreground;
  if (s === "done") return t.muted;
  return t.dim;
}

/**
 * A state glyph from the Fleet icon set: a spinning arc while working, blocked/error shapes
 * with a separate pulsing ring, done/idle/unknown shapes, and ended for non-live terminals.
 * @param {Theme} t @param {string | null | undefined} s @param {boolean} [live] @param {number} [size] @param {boolean} [dim]
 * @returns {Element}
 */
export function glyph(t, s, live = true, size = 12, dim = false) {
  const box = () => h_flex().w(size + 3).h(size + 3).flex_none().items_center().justify_center();
  const color = () => (dim ? t.dim : ink(t, s));
  if (!live || s === "ended") return box().child(ic("status-ended", size, t.dim));
  if (s === "working") return box().child(ic("status-working", size, color()).spin(900));
  if (s === "blocked" || s === "error") {
    return box().relative()
      .child(div().absolute().left(0).top(0).size(size + 3).rounded(size).border(1)
        .border_color(color()).loop("opacity", PULSE))
      .child(ic(s === "blocked" ? "status-blocked" : "status-error", size, color()));
  }
  const name = s === "done" ? "status-done" : s === "idle" ? "status-idle" : "status-unknown";
  return box().child(ic(name, size, color()));
}

/** A braille progress meter, `cells` wide. @param {number} pct 0..100 @param {number} [cells] */
export function meter(pct, cells = 12) {
  const filled = Math.round((Math.max(0, Math.min(100, pct)) / 100) * cells);
  return "⣿".repeat(filled) + "⣀".repeat(cells - filled);
}

/**
 * A HUD button: hairline box, mono caps, optional leading icon; it stops the press so the window doesn't drag.
 * Shared semantics: button role, accessible label, tab stop when enabled, disabled state and no click
 * handler when off, 26px target, and palette borders that stay visible on dark and light themes.
 * @param {Theme} t @param {string} id @param {string} text @param {() => void} act @param {boolean} [on] @param {string | null} [ico]
 */
export function button(t, id, text, act, on = true, ico = null) {
  const color = on ? t.foreground : t.dim;
  return div().id(id).flex_none().px(8).h(26).min_h(26).flex().items_center().gap(5).border(1).rounded(2)
    .border_color(on ? (t.border ?? alpha(t.muted, 0.5)) : (t.hairline ?? alpha(t.muted, 0.4)))
    .font_family(FONT.mono).text_size(FS.micro).text_color(color).whitespace_nowrap()
    .role("button").accessibility_label(text).disabled(!on)
    .when(Boolean(ico), (e) => e.child(ic(ico, 11, color)))
    .child(track(text))
    .when(on, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover).border_color(t.foreground))
      .active((s) => s.bg(t.hover).border_color(t.foreground).opacity(0.85))
      .focus((s) => s.border_color(t.foreground).bg(t.hover))
      .transition("opacity", FAST)
      .tab_stop(true)
      .on_click((_e, cx) => { cx.stop_propagation(); act(); }))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation());
}

/** ~ for the home folder. @param {string | null} p @param {string} home */
export const tilde = (p, home) => (p && home && p.startsWith(home) ? `~${p.slice(home.length)}` : p ?? "");

/**
 * A braille activity strip: `cols` columns over the last hour, taller where the agent worked,
 * blocked time in the blocked color. Runs of one color make one span each.
 * @param {Theme} t @param {[number, string][] | undefined} list @param {number} now @param {number} cols
 */
export function spark(t, list, now, cols, dim = false) {
  /** @type {{ color: import("gpui-kit").Color, text: string }[]} */
  const runs = [];
  for (const x of buckets(list, now, cols, 3600000 / cols)) {
    const color = dim ? t.dim : x.blocked ? t.blocked : x.busy > 0 ? t.foreground : t.dim;
    const ch = cell(x);
    if (runs.at(-1)?.color === color) runs.at(-1).text += ch;
    else runs.push({ color, text: ch });
  }
  return h_flex().flex_none().font_family(term()).text_size(FS.small).children(runs.map((r) => div().font_family(term()).text_color(r.color).whitespace_nowrap().child(r.text)));
}
