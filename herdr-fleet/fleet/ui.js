// Primitives for Fleet: calm surfaces, sentence-case sans text, quiet outlines and static marks.
// Color carries state only: working, done, blocked and error each have one gentle hue.

import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { settings } from "herdr";
import { buckets, glyph as cell } from "./activity.js";
import { palette } from "./palette.js";

export { palette } from "./palette.js";

/** @typedef {import("./types").Theme} Theme */
/** @typedef {import("gpui-kit").Element} Element */

/** Fleet's type scale. caption: mono meta (addresses, times, durations, counts, keycaps);
 * label: labels, tags, buttons; body: task lines, values, messages; title: card names; heading: dossier name. */
export const FS = { caption: 12, label: 13, body: 14, title: 15, heading: 18 };

/** Three weights only. */
export const FW = { regular: 400, medium: 500, semibold: 600 };

/** Corner radii: controls, cards and panels, space areas, the window. */
export const R = { control: 4, card: 8, area: 12, window: 10 };

/** Sans for reading; mono for addresses, times and counts; the terminal family for braille/glyph cells. */
export const FONT = { ui: "Geist", mono: "Geist Mono" };

/** The terminal mono family, for glyphs and fixed-column cells. */
export const term = () => settings().font_family ?? "JetBrains Mono";

/** Native motion tokens: fast press cue, soft state, critically damped settle. Nothing loops. @typedef {import("gpui-shell").TransitionPolicy} TransitionPolicy */
/** @type {TransitionPolicy} */
export const FAST = { duration: 120, easing: "ease-out" };
/** @type {TransitionPolicy} */
export const SOFT = { duration: 200, easing: "ease-out" };
/** @typedef {import("gpui-shell").SpringPolicy} SpringPolicy */
/** @type {SpringPolicy} */
export const SETTLE = { response: 320, damping: 1 };

/** Fleet-owned icon asset path. @param {string} name */
export const ICON = (name) => `mods/fleet/icons/${name}.svg`;

/** A Fleet icon, tinted by the surrounding text color. @param {string} name @param {number} size @param {import("gpui-kit").Color} color */
export const ic = (name, size, color) => svg(ICON(name)).size(size).flex_none().text_color(color);

/** A theme color at an alpha (0..1): themes give #rrggbb, so two hex digits go on the end. @param {import("gpui-kit").Color} color @param {number} a @returns {import("gpui-kit").Color} */
export const alpha = (color, a) => `#${String(color).slice(1, 7)}${Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, "0")}`;

/** A small section heading: sentence case, medium weight, secondary text. @param {Theme} t @param {string} s */
export const heading = (t, s) => div().flex_none().text_size(FS.label).font_weight(FW.medium).text_color(t.muted).whitespace_nowrap().child(s);

/** A keycap: the key a control answers to, quiet and mono. @param {Theme} t @param {string} k */
export const keycap = (t, k) => div().flex_none().h(18).px(4).flex().items_center().rounded(R.control).border(1).border_color(t.hairline)
  .font_family(FONT.mono).text_size(FS.caption).text_color(t.dim).whitespace_nowrap().child(k);

/** A pill for the one tag that is a state (a blocked or error kind); other tags are plain text. @param {Theme} t @param {string} s @param {string} status @param {{ tip?: string, maxW?: number }} [o] */
export const pill = (t, s, status, o = {}) => {
  const { ink: color, wash } = tone(t, status);
  return div().min_w(0).flex_shrink(1).overflow_hidden().when(Number.isFinite(o.maxW), (e) => e.max_w(o.maxW))
    .px(6).h(18).flex().items_center().rounded(R.control).bg(wash)
    .text_size(FS.label).font_weight(FW.medium).text_color(color).whitespace_nowrap()
    .tooltip(o.tip ?? s).child(div().min_w(0).truncate().child(s));
};

/** A tag as plain inline text (model, role, tab, headless …). @param {Theme} t @param {string} s @param {{ shrink?: boolean, tip?: string, dim?: boolean, maxW?: number }} [o] */
export const tag = (t, s, o = {}) => div()
  .when(o.shrink, (e) => e.min_w(0).flex_shrink(1).overflow_hidden())
  .when(!o.shrink, (e) => e.flex_none())
  .when(Number.isFinite(o.maxW), (e) => e.max_w(o.maxW))
  .h(18).flex().items_center().text_size(FS.label).text_color(o.dim ? t.dim : t.muted).whitespace_nowrap()
  .tooltip(o.tip ?? s)
  .child(o.shrink ? div().min_w(0).truncate().child(s) : s);

/** Sentence case for a state word: "working" → "Working". @param {string} s */
export const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** Two digits, for clock readouts. @param {number} n */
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

/** A state's ink and wash: working, done, blocked and error have hues; idle, unknown and ended stay neutral.
 * @param {Theme} t @param {string | null | undefined} s @returns {{ ink: import("gpui-kit").Color, wash: import("gpui-kit").Color }} */
export function tone(t, s) {
  if (s === "blocked") return { ink: t.blocked, wash: t.blockedWash ?? t.card };
  if (s === "error") return { ink: t.error ?? t.blocked, wash: t.errorWash ?? t.card };
  if (s === "working") return { ink: t.working ?? t.foreground, wash: t.workingWash ?? t.card };
  if (s === "done") return { ink: t.done ?? t.muted, wash: t.doneWash ?? t.card };
  return { ink: s === "idle" ? t.muted : t.dim, wash: t.card ?? t.background };
}

/** The color a state draws in. @param {Theme} t @param {string | null | undefined} s */
export const ink = (t, s) => tone(t, s).ink;

/**
 * A static state glyph from the Fleet icon set: a ringed dot while working, blocked and error
 * shapes, done/idle/unknown shapes, and ended for non-live terminals. The shape alone tells the
 * states apart; the hue reinforces it. Nothing spins or pulses.
 * @param {Theme} t @param {string | null | undefined} s @param {boolean} [live] @param {number} [size] @param {boolean} [dim]
 * @returns {Element}
 */
export function glyph(t, s, live = true, size = 12, dim = false) {
  const box = () => h_flex().w(size + 2).h(size + 2).flex_none().items_center().justify_center().when(dim, (e) => e.opacity(0.55));
  if (!live || s === "ended") return box().child(ic("status-ended", size, t.dim));
  const name = s === "working" ? "status-working" : s === "blocked" ? "status-blocked" : s === "error" ? "status-error"
    : s === "done" ? "status-done" : s === "idle" ? "status-idle" : "status-unknown";
  return box().child(ic(name, size, ink(t, s)));
}

/** A braille progress meter, `cells` wide. @param {number} pct 0..100 @param {number} [cells] */
export function meter(pct, cells = 12) {
  const filled = Math.round((Math.max(0, Math.min(100, pct)) / 100) * cells);
  return "⣿".repeat(filled) + "⣀".repeat(cells - filled);
}

/**
 * A button: sans sentence-case label, optional leading icon and trailing keycap; it stops the press
 * so the window doesn't drag. Button role, accessible label, tab stop when enabled, disabled state
 * and no click handler when off, 28px target, a 3:1 border, and a focus outline.
 * `primary` fills it with the theme's solid pair: use it for one action per panel.
 * @param {Theme} t @param {string} id @param {string} text @param {() => void} act @param {boolean} [on] @param {string | null} [ico]
 * @param {{ key?: string | null, primary?: boolean, compact?: boolean, inactive?: boolean, tip?: string }} [o]
 */
export function button(t, id, text, act, on = true, ico = null, o = {}) {
  const primary = Boolean(o.primary) && on;
  const color = primary ? (t.primaryText ?? t.background) : on ? t.foreground : t.dim;
  return div().id(id).flex_none().px(o.compact ? 6 : 10).h(28).min_h(28).flex().items_center().gap(6).border(1).rounded(R.control)
    .border_color(on ? t.border : t.hairline)
    .when(primary, (e) => e.bg(t.primary))
    .text_size(FS.label).font_weight(FW.medium).text_color(color).whitespace_nowrap()
    .when(!o.inactive, (e) => e.role("button").accessibility_label(o.key ? `${text} (${o.key})` : text)).disabled(!on)
    .when(Boolean(o.tip), (e) => e.tooltip(o.tip))
    .when(Boolean(ico), (e) => e.child(ic(ico, 12, color)))
    .when(Boolean(text), (e) => e.child(text))
    .when(Boolean(o.key) && !o.compact, (e) => e.child(keycap(t, o.key)))
    .when(on, (e) => e.cursor_pointer()
      .hover((s) => (primary ? s.opacity(0.9) : s.bg(t.hover)))
      .active((s) => s.opacity(0.8))
      .focus((s) => s.border_color(t.focus))
      .transition("opacity", FAST)
      .tab_stop(true)
      .on_click((_e, cx) => { cx.stop_propagation(); act(); }))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation());
}

/** ~ for the home folder. @param {string | null} p @param {string} home */
export const tilde = (p, home) => (p && home && p.startsWith(home) ? `~${p.slice(home.length)}` : p ?? "");

/**
 * A braille activity strip: `cols` columns over the last hour, taller where the agent worked.
 * Busy time draws in the working hue, blocked time in the blocked hue, the idle floor in a quiet
 * border color. Runs of one color make one span each.
 * @param {Theme} t @param {[number, string][] | undefined} list @param {number} now @param {number} cols
 */
export function spark(t, list, now, cols, dim = false) {
  /** @type {{ color: import("gpui-kit").Color, text: string, idle: boolean }[]} */
  const runs = [];
  for (const x of buckets(list, now, cols, 3600000 / cols)) {
    const color = dim ? t.lineDim : x.blocked ? t.blocked : x.busy > 0 ? t.working : t.border;
    const idle = x.known && !x.busy;
    const ch = cell(x);
    if (runs.at(-1)?.color === color && runs.at(-1).idle === idle) runs.at(-1).text += ch;
    else runs.push({ color, text: ch, idle });
  }
  // A short rule spans exactly the known idle columns. Leave unknown time blank.
  return h_flex().flex_none().font_family(term()).text_size(FS.caption).tooltip("Last hour: busy, blocked and idle time")
    .children(runs.map((r) => div().font_family(term()).text_color(r.color).whitespace_nowrap()
      .when(r.idle, (e) => e.relative().child(div().absolute().bottom(2).left(0).w_full().h(2).bg(r.color)))
      .child(r.text)));
}
