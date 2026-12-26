// Shared by the review (main.js) and the inbox (inbox.js): theme helpers, small widgets, config, spool reads.
/** @import { Theme, ReviewConfig, ReviewRequest, ReviewRecord, ReviewState } from "./types"
 *  @import { Motion } from "./motion.js"
 *  @import { AsyncContext, Color, Element, Path, Context, MouseButtonEvent } from "gpui-kit" */
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import * as fs from "fs/promises";
import { appHome, layoutOptions, openOverlay, agents, panes, spaces, focused, run, terminals } from "herdr";
import * as core from "./config-core.js";
import { roles, TYPE, RADIUS, FILL, FILL_HOVER } from "./tokens.js";
export { roles, TYPE, RADIUS, FILL, FILL_HOVER, kindColor } from "./tokens.js";
import { safe } from "./links.js";
import { ENTER, EXIT, Presence, follow, motion, QUICK, SOFT, SPRING, SPRING_SNAPPY } from "./motion.js";
export { safe };
export const ICONS = "mods/peruse/icons";
/** Display names by agent app. Looked up with any app name, so a miss is undefined. @type {Record<string, string | undefined>} */
export const AGENT_NAMES = { claude: "Claude Code", "claude-code": "Claude Code", pi: "pi", codex: "Codex" };
/** Last path segment of `f` (a file path; null/undefined give ""). `split` always yields at least one
 *  element, so the pop is always a string — the callers (main.js fillText vars) need one.
 *  @param {string | null | undefined} f @returns {string} */
export const base = (f) => /** @type {string} */ ((f ?? "").split(/[\\/]/).pop());

/** Approve / replacement green: the theme's ANSI green (its `done` is blue in some themes).
 *  @param {Theme} t @returns {Color} */
export const green = (t) => t.ansi2 ?? t.done;

/** Appends alpha `a` to a hex color (non-hex colors pass through untouched).
 *  @param {Color} c @param {string} a @returns {Color} */
export const tint = (c, a) => (/^#[0-9a-f]{6}$/i.test(c) ? /** @type {Color} */ (c + a) : c);
/** @param {string} s @param {number} n @returns {string} */
export const clip = (s, n) => { const o = s.replace(/\s+/g, " ").trim(); return o.length > n ? o.slice(0, n - 1) + "…" : o; };
/** Parses the JSON file at `p` (any JSON value); null when it can't be read or parsed.
 *  @param {string} p @returns {Promise<any | null>} */
export const readJson = async (p) => { try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return null; } };
/** @param {number} n @param {string} w @returns {string} */
export const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
/** Rough age of a timestamp, for labels ("3h").
 *  @param {number} ms @returns {string} */
export const ago = (ms) => {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
};
// ---- settings (config-core.js has the rules; bin/config.mjs reads the same files for node) -----------------

// Only if config.defaults.json can't be read: enough to open a window.
/** @type {ReviewConfig} */
const FALLBACK = { window: { place: "float", width: 0.6, height: 0.8, focus: true, arrive: "auto" },
  ui: { font: "", textSize: 0, contentWidth: 720, sidebarWidth: 320, sidebar: "auto", readingTime: true }, prompts: null };
// Read on every call, never cached: in the Herdr runtime a task spawned in a new window's init stalls forever if its
// first await settles without a host call while another window closes in the same turn. A cached value made
// `await readConfig()` exactly that.
export async function configDefaults() {
  return (await readJson(`${appHome()}/mods/peruse/config.defaults.json`)) ?? FALLBACK;
}
export const configPath = () => `${appHome()}/data/peruse/config.json`;
/** config.json as written (an empty object when missing). */
export const readConfigFile = async () => (await readJson(configPath())) ?? {};
/** The settings in effect: {window, ui, prompts} (prompts is null without the defaults file).
 *  @returns {Promise<ReviewConfig>} */
export async function readConfig() {
  const [d, raw] = await Promise.all([configDefaults(), readConfigFile()]);
  const cfg = /** @type {ReviewConfig} */ (core.merge(d, raw));
  reduced = raw.ui?.motion === "reduced";
  return cfg;
}
/** Saves settings `cfg` (keeping only what differs from the defaults, and keys this version doesn't know).
 *  @param {ReviewConfig} cfg */
export async function writeConfig(cfg) {
  const d = await configDefaults();
  let text = null;
  try { text = await fs.readFile(configPath(), "utf8"); } catch {}
  let raw = {};
  if (text !== null && text.trim()) {
    try { raw = JSON.parse(text); } catch { throw new Error("config.json isn't valid JSON: fix it or delete it, then save again"); }
  }
  const next = core.toFile(d, core.merge(d, cfg), raw);
  await fs.mkdir(`${appHome()}/data/peruse`, { recursive: true }).catch(() => {});
  await fs.writeFile(configPath(), JSON.stringify(next, null, 2) + "\n");
  return next;
}
export const fillText = core.text;
/** Text sizes scaled by the `ui.textSize` setting: sizes are designed for 13px text; 0 (the default) leaves them.
 *  @param {ReviewConfig | null} cfg @returns {(n: number) => number} */
export const scaler = (cfg) => { const r = (cfg?.ui?.textSize || 13) / 13; return (n) => Math.round(n * r * 2) / 2; };
/** Applies `ui.font` to an element (text styles inherit, so everything inside follows).
 *  @param {Element} el @param {ReviewConfig | null} cfg @returns {Element} */
export const withFont = (el, cfg) => (cfg?.ui?.font ? el.font_family(cfg.ui.font) : el);

// Stops a press from reaching a floating window's drag (and the root's focus grab).
/** @param {MouseButtonEvent} _e @param {Context} cx */
export const stopPress = (_e, cx) => cx.stop_propagation();

export const store = {
  /** @param {string} k @returns {string | null} */
  get(k) { try { return localStorage.getItem(k) ?? null; } catch { return null; } },
  /** @param {string} k @param {string} v */
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

/** @param {string} name @param {number} [size] @returns {Element} */
export const icon = (name, size = 14) => svg(`${ICONS}/${name}.svg`).size(size).flex_none();

// ---- motion ------------------------------------------------------------------
// Native transitions only animate a *later* change of target: an element that is new draws one frame at its start
// value (hidden), then `Appear` flips it to shown and the transition carries it in.
// Opacity rides an eased transition; position/size ride a critically damped native spring (no overshoot): surfaces
// glide in and stop. Exits are shorter and ease-in: they get out of the way. What happens many times a minute (the
// block toolbar, the note editor, new notes) uses INSTANT: opacity only, under 100 ms.
export { SOFT, QUICK, ENTER, EXIT, INSTANT, SPRING, SPRING_SNAPPY } from "./motion.js";
/** An old config.json's `ui.motion: "reduced"`, as last read (readConfig). It was a setting before the layout had its
 *  switch; a mod can't set that switch, so it is honoured until the person deletes the line. */
let reduced = false;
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
/** How long the notch takes to retract before its window can go. */
export const NOTCH_GONE = 320;
/** The notch's grain (one 256px square tile). */
export const NOISE = "mods/peruse/noise.png";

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
  // Enabling / disabling eases rather than snaps.
  return motionNow().to(el.opacity(disabled ? 0.4 : 1), "opacity", QUICK)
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
  return motionNow().to(el.opacity(disabled ? 0.4 : 1), "opacity", QUICK)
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

// ---- spool -------------------------------------------------------------------

export const spool = () => `${appHome()}/data/peruse`;
/** @param {string} n @returns {boolean} */
export const isReviewId = (n) => /^(rv|pr)-[\w-]+$/.test(n);
/** The reviews in the spool: real folders directly in it, never a link. Rejects when it can't be read.
 *  @returns {Promise<string[]>} */
export const reviewIds = async () => (await fs.readdir(spool(), { withFileTypes: true })).filter((e) => e.isDirectory() && isReviewId(e.name)).map((e) => e.name);
export const openInboxAction = { name: "mod.open", args: { name: "peruse-inbox" } };

/** Writes review `id`'s meta.json (where it opened, or what the launcher should do with it). Every writer writes the
 *  whole object, so meta never keeps stale fields from an earlier open.
 *  @param {string} id @param {Record<string, unknown>} meta */
async function writeMeta(id, meta) {
  await fs.writeFile(`${spool()}/${id}/meta.json`, JSON.stringify(meta)).catch(() => {});
}

/** The name a review's tab gets. @param {ReviewRequest | null} req @returns {string} */
const tabName = (req) => req?.kind === "plan" ? "Plan review" : req?.kind === "choice" ? "Decision" : "Peruse";

/** Opens (or reopens) review `id` as a floating window, one spot per agent, and records where it is
 *  so the bridge can close it after a decision. `extra`: more props ({gentle: true}: fade in, leave the keyboard).
 *  Reopening with the same key replaces the window in place (no duplicate).
 *  Returns the overlay id.
 *  @param {string} id @param {ReviewRequest | null} req @param {ReviewConfig} cfg
 *  @param {{ gentle?: boolean }} extra @returns {Promise<string>} */
export async function openReviewWindow(id, req, cfg, extra = {}) {
  const overlay = openOverlay({ kind: "window", mod: "peruse", props: { id, float: true, ...extra },
    key: `peruse-${safe(req?.terminal ?? id)}`, width: cfg.window.width, height: cfg.window.height });
  await writeMeta(id, { overlay, pane: null });
  return overlay;
}

/** Shows the space, then the tab, then `focus` (an agent terminal, else a pane). pane.focus and agent.focus don't
 *  select a space or tab of their own, so select them first, in that order. Missing ones are skipped.
 *  @param {{ space?: string | null, tab?: string | null }} at @param {{ terminal?: string | null, pane?: string | null }} focus */
function goTo(at, focus) {
  if (at.space && spaces().some((s) => s.id === at.space)) run("space.select", { id: at.space });
  if (at.tab && spaces().some((s) => s.tabs.some((t) => t.id === at.tab))) run("tab.select", { id: at.tab });
  if (focus.terminal) run("agent.focus", { terminal: focus.terminal });
  else if (focus.pane) run("pane.focus", { pane: focus.pane });
}

/** Opens review `id` at `target`, reusing a surface it is already open in (never duplicating it). Two steps: where
 *  it goes, then which surface shows it.
 *  Where: `"origin"` is the review's own place (req: its space, tab and the agent that asked); unless `gentle`, go
 *  there first (left click, ctrl-shift-r, inbox), focusing the review's pane if it is open, else the agent.
 *  `"here"` is where the person is (right click): never switches space or tab.
 *  Surface: a pane it is open in is reused (origin only); a float opens (or replaces its same-key window in
 *  place); a split opens beside the place's pane, else a tab in its space. `gentle` or `"here"`: it fades in without
 *  the keyboard; `gentle` (an arrival) also gives focus back to the pane the person was in after a split.
 *  A split or tab can't report its pane here (run() returns nothing): meta {opening} tells the bridge it is handled,
 *  and the review records its pane itself (main.js recordOwnPane).
 *  @param {string} id @param {ReviewRequest | null} req @param {ReviewConfig} cfg
 *  @param {{ target?: "origin" | "here", gentle?: boolean }} opts @returns {Promise<string | null>} */
export async function openReviewPlaced(id, req, cfg, { target = "origin", gentle = false } = {}) {
  const here = target === "here";
  const quiet = here || gentle;
  const f = focused();
  const at = here
    ? { space: f?.space ?? null, tab: f?.tab ?? null, pane: f?.pane ?? null }
    : { space: req?.space ?? null, tab: req?.tab ?? null, pane: agents().find((a) => a.address === req?.terminal)?.pane ?? null };
  const meta = here ? null : await readJson(`${spool()}/${id}/meta.json`);
  const open = meta?.pane ? panes().find((p) => p.pane === meta.pane) : null;
  if (!here && !gentle) {
    if (open) goTo({ space: spaces().find((s) => s.tabs.some((t) => t.id === open.tab))?.id, tab: open.tab }, { pane: open.pane });
    else goTo(at, { terminal: req?.terminal, pane: at.pane });
  }
  if (open) return null;
  if (cfg.window.place === "float") return openReviewWindow(id, req, cfg, quiet ? { gentle: true } : {});
  const props = quiet ? { id, gentle: true } : { id };
  await writeMeta(id, { pane: null, opening: Date.now() });
  if (cfg.window.place !== "tab" && at.pane) {
    run("pane.split", { pane: at.pane, direction: cfg.window.place === "down" ? "down" : "right", mod: "peruse", props });
    if (gentle && f?.pane) run("pane.focus", { pane: f.pane });
  } else run("tab.new", { space: at.space, mod: "peruse", props, name: tabName(req) });
  return null;
}

/** Whether an agent may still wait there: its terminal runs, whether or not the program in it reports to Herdr.
 *  @param {string} terminal @returns {boolean} */
export const running = (terminal) => agents().some((a) => a.address === terminal) || terminals().some((a) => a.address === terminal);

/** Where review `id` stands, from its spool files (see bin/bridge.mjs):
 *  pending (an agent waits for a decision) · draft (send mode, unsent notes) · open (send mode, nothing unsent)
 *  · approved · changes · answered (a choice) · clarify (a choice sent back: Explain first) · sent · read (Done reading) · dismissed · replaced · interrupted. Null when it has no request.
 *  @param {string} id @returns {Promise<ReviewRecord | null>} */
export async function readReview(id) {
  const dir = `${spool()}/${id}`;
  const req = await readJson(`${dir}/request.json`);
  if (!req) return null;
  const [decision, sent, draft, seen] = await Promise.all(["decision", "sent", "draft", "seen"].map((n) => readJson(`${dir}/${n}.json`)));
  let cancelled = null;
  try { cancelled = (await fs.readFile(`${dir}/cancelled`, "utf8")).trim() || "interrupted"; } catch {}
  const notes = Array.isArray(draft) ? draft.length : 0;
  /** @type {ReviewState} */
  let state;
  // The agent looks for `cancelled` first: an answer that came after it stopped waiting never reached it.
  if (cancelled && req.mode !== "send" && decision?.decision !== "dismissed") state = cancelled === "replaced" ? "replaced" : "interrupted";
  else if (decision?.decision === "approve") state = "approved";
  else if (decision?.decision === "answer") state = "answered";
  else if (decision?.decision === "clarify") state = "clarify";
  else if (decision?.decision === "read") state = "read";
  else if (decision?.decision === "deny") state = req.mode === "send" ? "sent" : "changes";
  else if (decision?.decision === "dismissed") state = "dismissed";
  else if (cancelled) state = cancelled === "replaced" ? "replaced" : "interrupted";
  else if (req.mode === "send") state = notes ? "draft" : sent ? "sent" : "open";
  else state = "pending";
  const at = decision?.at ?? sent?.at ?? req.created;
  return { id, dir, req, state, decision, sent, seen, notes, at, needsYou: state === "pending" || state === "draft" || state === "open" };
}
