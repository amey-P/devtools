// Code blocks: their look, and the owner of their editors. An EditorState can't be made while rendering and has to be
// released, so a view keeps one CodeBlocks: it calls frame() as it starts drawing a page, draw() for each block, and
// release() when it closes. Just after the frame the editors that are new get made (a few at a time) and those no longer
// drawn released. A block whose text or style changed shows its old editor until the new one is made; a new block shows
// its plain text at the same height. The editor doesn't size itself or say how tall its wrapped text is, so with
// ui.codeWrap an unseen plain copy that wraps at the same places gives the block its height. The editor would scroll
// past its last line, so it is made taller than its text, which leaves it nothing to scroll, and the block cuts it off.
/** @import { Block, ReviewConfig, Theme } from "./types"
 *  @import { AsyncContext, Color, Context, Element } from "gpui-kit" */
import { div } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, TextView } from "gpui-base";
import { settings } from "herdr";
import { icon, pressable, tint } from "./kit.js";
import { ALIASES, diffSource, fence, linePitch, syntaxFor } from "./syntax.js";
import { FILL_HOVER, RADIUS, TYPE, roles } from "./tokens.js";

/** How long the copy button stays a tick. */
const TICK_MS = 1500;
/** Editors made in one go, so that a long code file doesn't hold the window up; the rest come a frame apart. */
const BATCH = 30;
const FRAME_MS = 16;

/** @param {ReviewConfig | null} cfg 0 (the default) follows the text size, a little smaller as monospace looks large. */
export const codeSize = (cfg) => cfg?.ui?.codeSize || Math.round((cfg?.ui?.textSize || TYPE.read) * 0.87);

/** Room the editor keeps beside its text without line numbers, inside its own box (gpui-base's input/base/element.rs). */
const EDITOR_LEFT = 6, EDITOR_RIGHT = 10;
/** The editor indents a wrapped line's next rows by its leading spaces, up to this many. */
const MAX_INDENT = 256;
/** A code editor adds half its own height below its text, and at least 3 rows. This tall (a share of its text's height,
 *  and in rows) it holds both, with some to spare for rounding, so code never moves up or down in its block. */
const EDITOR_HEIGHT = "220%", EDITOR_ROWS = 7;

/** The editor's name for a fence's language. @param {string} lang */
const languageOf = (lang) => ALIASES[lang] ?? (lang || "text");

export class CodeBlocks {
  /** `cx`: the view's own context (init's or longer lived): its tasks redraw that view. `submit`: ⌘Enter (`shift`: with
   *  Shift) pressed while an editor has the keyboard, which the view's key handler doesn't see. `refocus`: the editor
   *  that had the keyboard was released. `clicked`: a click in code that selected nothing, for a view whose keys an
   *  editor would swallow.
   *  @param {Context} cx
   *  @param {{ submit?: (cx: Context, shift: boolean) => void, refocus?: () => void, clicked?: () => void }} [o] */
  constructor(cx, { submit, refocus, clicked } = {}) {
    this.submit = submit;
    this.refocus = refocus;
    this.clicked = clicked;
    /** @type {EditorState | null} the one with the keyboard */
    this.focused = null;
    /** What each block's id showed last. @type {Map<string, { key: string, value: string, language: string, style: string }>} */
    this.last = new Map();
    /** The page being drawn. @type {Block[]} */
    this.blocks = [];
    /** @type {AsyncContext | null} */
    this.acx = null;
    /** @type {Map<string, EditorState | null>} null: it couldn't be made */
    this.held = new Map();
    /** What this frame draws. @type {Map<string, Record<string, any>>} */
    this.wanted = new Map();
    /** @type {Map<string, number>} */
    this.seen = new Map(); // two equal blocks need an editor each
    this.due = false;
    this.released = false;
    /** @type {string | null} */
    this.hovered = null;
    /** @type {string | null} */
    this.copied = null;
    cx.spawn(async (acx) => { this.acx = acx; });
  }

  /** A page is about to be drawn. @param {Block[]} [blocks] its blocks */
  frame(blocks = []) {
    this.blocks = blocks;
    this.wanted.clear();
    this.seen.clear();
    if (this.due || !this.acx || this.released) return;
    this.due = true;
    this.acx.timer.after(0, (cx) => this.sync(cx));
  }

  /** @param {Context} cx */
  sync(cx) {
    this.due = false;
    if (this.released) return;
    for (const [key, state] of this.held) {
      if (this.wanted.has(key)) continue;
      const had = !!state && state === this.focused;
      state?.release();
      this.held.delete(key);
      // Releasing doesn't blur: without this the keys would go nowhere.
      if (had) { this.focused = null; this.refocus?.(); }
    }
    for (const [id, { key }] of this.last) if (!this.wanted.has(key)) this.last.delete(id);
    const missing = [...this.wanted].filter(([key]) => !this.held.has(key));
    for (const [key, opts] of missing.slice(0, BATCH)) this.held.set(key, this.create(opts));
    if (!missing.length) return;
    cx.notify();
    if (missing.length > BATCH && this.acx) {
      this.due = true;
      this.acx.timer.after(FRAME_MS, (cx) => this.sync(cx));
    }
  }

  /** @param {Record<string, any>} opts @returns {EditorState | null} */
  create(opts) {
    let state = null;
    try { state = EditorState.new(opts); }
    catch { try { state = EditorState.new({ ...opts, language: "text" }); } catch { return null; } }
    state.on("submit", (e, cx) => { if (e?.secondary) this.submit?.(cx, !!e.shift); });
    state.on("focus", () => { this.focused = state; });
    state.on("blur", () => { if (this.focused === state) this.focused = null; });
    return state;
  }

  release() {
    if (this.released) return;
    this.released = true;
    for (const state of this.held.values()) state?.release();
    this.held.clear();
  }

  /** One code block. `src`: the fence, as written. `onPress`: text keeps its own presses, so this must stop them.
   *  `ranges`: a diff's note quotes, to tint (other code with one is drawn by doc.js).
   *  @param {string} id @param {string} src @param {Theme} t @param {ReviewConfig | null} cfg
   *  @param {{ onPress?: (cx: Context) => void, ranges?: { start: number, end: number, color: Color }[] }} [o]
   *  @returns {Element} */
  draw(id, src, t, cfg, { onPress, ranges = [] } = {}) {
    const r = roles(t), { lang, code } = fence(src);
    const language = languageOf(lang);
    const size = codeSize(cfg), pitch = linePitch(size), wrap = cfg?.ui?.codeWrap !== false;
    // Wrapping, the editor is told its font, so that the copy is sure to have the same one.
    const font = cfg?.ui?.codeFont || (wrap ? String(settings().font_family) : "");
    const lines = code.split("\n");
    const diff = language === "diff";
    /** @type {EditorState | null} */
    let state = null;
    let body;
    if (diff) body = diffText(id, src, t, ranges);
    else {
      state = this.editor(id, language, code, size, font, syntaxFor(cfg?.ui?.codeTheme ?? "herdr", t, !!settings().dark), wrap);
      body = div().id(`${id}-text`).relative().w_full().px(3).overflow_hidden();
      if (wrap) body.child(wrapped(lines, size, pitch, font).text_color(r.ink).when(!!state, (el) => el.invisible()));
      else body.h(lines.length * pitch).when(!state, (el) => el.child(plain(lines, size, pitch, font).px(7).text_color(r.ink)));
      if (state) body.child(div().absolute().top(0).left(3).right(3).h(EDITOR_HEIGHT).min_h(EDITOR_ROWS * pitch).child(Editor.new(state).size_full()));
    }
    const hover = this.hovered === id, done = this.copied === id;
    const copy = pressable(h_flex().id(`${id}-copy`).w(22).h(20).justify_center().items_center().rounded(RADIUS.control - 2)
      .opacity(hover || done ? 1 : 0).cursor_pointer().text_color(done ? r.ok : r.ink3).tooltip("Copy the code")
      .hover((s) => s.bg(t.hover).text_color(done ? r.ok : r.ink))
      .on_click((_e, cx) => { cx.stop_propagation(); this.copy(id, code, cx); }))
      .child(icon(done ? "check" : "copy", 12));
    const box = v_flex().id(`${id}-code`).w_full().min_w(0)
      // A diff is TextView's, which brings its own surface: a second one would frame it twice.
      .when(!diff, (el) => el.pb(8).rounded(RADIUS.control).bg(r.sunken).overflow_hidden())
      .on_hover((h, cx) => {
        const next = h ? id : this.hovered === id ? null : this.hovered;
        if (next !== this.hovered) { this.hovered = next; cx.notify(); }
      })
      // The label sits over the left of the block: the reader's toolbar takes the top right.
      .child(h_flex().flex_none().h(24).px(10).gap(6).items_center()
        .child(div().text_size(TYPE.xs).text_color(r.ink3).child(lang))
        .child(copy))
      .child(body);
    if (onPress) box.on_mouse_down("left", (_e, cx) => onPress(cx));
    if (this.clicked && state) box.on_mouse_up("left", () => {
      const { start, end } = state.selected_range();
      if (start === end) this.clicked?.();
    });
    return box;
  }

  /** The editor to show for block `id`, asking for one if this text and style have none yet: meanwhile the block keeps
   *  the one it had. Null: draw it plain.
   *  @param {string} id @param {string} language @param {string} value @param {number} size @param {string} font
   *  @param {Record<string, string>} syntax @param {boolean} wrap @returns {EditorState | null} */
  editor(id, language, value, size, font, syntax, wrap) {
    const style = JSON.stringify([size, font, syntax, wrap]), what = JSON.stringify([language, style, value]);
    const nth = this.seen.get(what) ?? 0;
    this.seen.set(what, nth + 1);
    const key = `${nth} ${what}`;
    this.wanted.set(key, { language, value, readonly: true, line_numbers: false, folding: false, soft_wrap: wrap,
      font_size: size, syntax, ...(font ? { font_family: font } : {}) });
    const made = this.held.get(key);
    if (made !== undefined) { this.last.set(id, { key, value, language, style }); return made; }
    const old = this.last.get(id);
    if (!old || this.wanted.has(old.key)) return null;
    // Not one that another block draws further down: its text has only moved, or this block's language changed over it.
    const has = this.blocks.filter((b) => b.kind === "code").map((b) => fence(b.markdown ?? b.src)).filter((b) => b.code === old.value);
    if (old.value !== value ? has.length : old.style === style && has.some((b) => languageOf(b.lang) === old.language)) return null;
    const state = this.held.get(old.key);
    if (state) this.wanted.set(old.key, {});
    return state ?? null;
  }

  /** @param {string} id @param {string} text @param {Context} cx */
  copy(id, text, cx) {
    cx.write_to_clipboard(text);
    this.copied = id;
    cx.notify();
    cx.timer.after(TICK_MS, (cx) => { if (this.copied === id) { this.copied = null; cx.notify(); } });
  }
}

/** A diff as one selectable text, its added and removed lines tinted: the editor has no grammar for it and can't tint.
 *  @param {string} id @param {string} src @param {Theme} t @param {{ start: number, end: number, color: Color }[]} ranges
 *  @returns {Element} */
function diffText(id, src, t, ranges) {
  const r = roles(t), { text, marks, map } = diffSource(src);
  const tv = TextView.markdown(id, text).selectable(true);
  for (const m of marks) tv.highlight_range(m.start, m.end, tint(m.kind === "add" ? r.ok : r.remove, FILL_HOVER));
  for (const x of ranges) tv.highlight_range(map(x.start), map(x.end), x.color);
  return tv;
}

/** Unwrapped text before its editor is there. @param {string[]} lines @param {number} size @param {number} pitch
 *  @param {string} font */
const plain = (lines, size, pitch, font) => v_flex().size_full().overflow_hidden().text_size(size).font_family(font || String(settings().font_family))
  .children(lines.map((line) => div().flex_none().h(pitch).whitespace_nowrap().child(line.replaceAll("\t", "    "))));

/** The text as the editor wraps it, as tall as that takes: a line's leading spaces stay beside all its rows. Tabs go in as
 *  they are, for the text renderer to size as it does in the editor. The editor never breaks between a quote and an opening
 *  bracket, but the text renderer may: no-break spaces there stop it.
 *  @param {string[]} lines @param {number} size @param {number} pitch @param {string} font */
const wrapped = (lines, size, pitch, font) => v_flex().w_full().pl(EDITOR_LEFT).pr(EDITOR_RIGHT).text_size(size).line_height(pitch / size).font_family(font)
  .children(lines.map((line) => {
    const indent = (/^ */.exec(line)?.[0] ?? "").slice(0, MAX_INDENT);
    return h_flex().flex_none().w_full().min_h(pitch).items_start()
      .when(!!indent, (el) => el.child(div().flex_none().whitespace_nowrap().child(indent)))
      .child(div().flex_1().min_w(0).whitespace_normal().child(line.slice(indent.length).replace(/(?<=["'“”‘’«»]) +(?=[([{])/g, (s) => "\u00a0".repeat(s.length))));
  }));
