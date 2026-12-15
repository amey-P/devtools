// HUD primitives for Fleet: monochrome, hairlines, tracked-out labels, dot-matrix marks.
// Only "blocked" (and error) gets a color, so it is the one thing that jumps out.

import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings } from "herdr";
import { buckets, glyph as cell } from "./activity.js";

/** @typedef {import("./types").Theme} Theme */
/** @typedef {import("gpui-kit").Element} Element */

/** Fleet's type scale: nothing is drawn smaller than micro. */
export const FS = { micro: 10, small: 11, body: 12, title: 13, big: 15 };

/** A theme color at an alpha (0..1): themes give #rrggbb, so two hex digits go on the end. @param {import("gpui-kit").Color} color @param {number} a @returns {import("gpui-kit").Color} */
export const alpha = (color, a) => `#${String(color).slice(1, 7)}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0")}`;

/** The code font, as the git mod picks it. */
export const mono = () => settings().font_family ?? "JetBrains Mono";

/** Tracked-out caps: gpui has no letter-spacing, so hair spaces go between letters. @param {string} s */
export const track = (s) => [...s.toUpperCase()].join(" ");

/** A tiny tracked label. @param {Theme} t @param {string} s */
export const label = (t, s) => div().flex_none().text_size(FS.micro).text_color(t.muted).whitespace_nowrap().child(track(s));

/** A hairline-boxed tag: HEADLESS, a role, a blocked kind (plain caps: tracking would crowd the card out). @param {Theme} t @param {string} s @param {boolean} [hot] @param {{ shrink?: boolean, tip?: string }} [o] */
export const tag = (t, s, hot = false, o = {}) => div()
  .when(o.shrink, (e) => e.min_w(0).flex_shrink(1).overflow_hidden())
  .when(!o.shrink, (e) => e.flex_none())
  .px(5).h(16).flex().items_center().border(1).rounded(2)
  .border_color(hot ? t.blocked : alpha(t.muted, 0.45)).text_size(FS.micro).text_color(hot ? t.blocked : t.muted).whitespace_nowrap()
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

/** The program's icon: a one-color glyph or a picture. @param {any} p @param {number} size @param {import("gpui-kit").Color} color */
export function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

/** The color a state draws in: monochrome brightness, blocked and error in the blocked color. @param {Theme} t @param {string | null | undefined} s */
export function ink(t, s) {
  if (s === "blocked" || s === "error") return t.blocked;
  if (s === "working") return t.foreground;
  if (s === "done") return t.muted;
  return t.dim;
}

/**
 * A state glyph: a spinning ring while working, ▲ blocked, ✕ error, ◉ done, ○ idle, · ended.
 * @param {Theme} t @param {string | null | undefined} s @param {boolean} [live] @param {number} [size]
 * @returns {Element}
 */
export function glyph(t, s, live = true, size = 12) {
  const box = () => h_flex().w(size + 3).h(size + 3).flex_none().items_center().justify_center();
  if (!live) return box().text_size(size).text_color(t.dim).child("·");
  if (s === "working") return box().child(svg("mods/workspace-chrome/spinner.svg").size(size - 1).text_color(t.foreground).spin(900));
  const ch = s === "blocked" ? "▲" : s === "error" ? "✕" : s === "done" ? "◉" : s === "idle" ? "○" : "–";
  return box().text_size(size - 1).text_color(ink(t, s)).child(ch);
}

/** A braille progress meter, `cells` wide. @param {number} pct 0..100 @param {number} [cells] */
export function meter(pct, cells = 12) {
  const filled = Math.round((Math.max(0, Math.min(100, pct)) / 100) * cells);
  return "⣿".repeat(filled) + "⣀".repeat(cells - filled);
}

/** A HUD button: hairline box, tracked caps; it stops the press so the window doesn't drag. @param {Theme} t @param {string} id @param {string} text @param {() => void} act @param {boolean} [on] */
export function button(t, id, text, act, on = true) {
  return div().id(id).flex_none().px(8).h(22).flex().items_center().border(1).rounded(2).border_color(alpha(t.muted, 0.5))
    .text_size(FS.micro).text_color(on ? t.foreground : t.dim).whitespace_nowrap()
    .when(on, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => { cx.stop_propagation(); act(); }))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(track(text));
}

/** ~ for the home folder. @param {string | null} p @param {string} home */
export const tilde = (p, home) => (p && home && p.startsWith(home) ? `~${p.slice(home.length)}` : p ?? "");

/**
 * A braille activity strip: `cols` columns over the last hour, taller where the agent worked,
 * blocked time in the blocked color. Runs of one color make one span each.
 * @param {Theme} t @param {[number, string][] | undefined} list @param {number} now @param {number} cols
 */
export function spark(t, list, now, cols) {
  /** @type {{ color: import("gpui-kit").Color, text: string }[]} */
  const runs = [];
  for (const x of buckets(list, now, cols, 3600000 / cols)) {
    const color = x.blocked ? t.blocked : x.busy > 0 ? t.foreground : t.dim;
    const ch = cell(x);
    if (runs.at(-1)?.color === color) runs.at(-1).text += ch;
    else runs.push({ color, text: ch });
  }
  return h_flex().flex_none().text_size(FS.small).children(runs.map((r) => div().text_color(r.color).whitespace_nowrap().child(r.text)));
}
