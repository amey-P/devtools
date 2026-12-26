// Code blocks: their look, and the owner of their editors. An EditorState can't be made while rendering and has to be
// released, so a view keeps one CodeBlocks: it calls frame() as it starts drawing a page, draw() for each block, and
// release() when it closes. Just after the frame the editors that are new get made and those no longer drawn released.
// Until a block has its editor it shows its plain text at the same height.
/** @import { ReviewConfig, Theme } from "./types"
 *  @import { AsyncContext, Context, Element } from "gpui-kit" */
import { div } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { exec, settings } from "herdr";
import { icon, pressable, tint } from "./kit.js";
import { ALIASES, diffKind, fence, linePitch, syntaxFor } from "./syntax.js";
import { FILL, RADIUS, TYPE, roles } from "./tokens.js";

/** How long the copy button stays a tick. */
const TICK_MS = 1500;

/** @param {ReviewConfig | null} cfg 0 (the default) follows the text size, a little smaller as monospace looks large. */
export const codeSize = (cfg) => cfg?.ui?.codeSize || Math.round((cfg?.ui?.textSize || TYPE.read) * 0.87);

export class CodeBlocks {
  /** `cx`: the view's own context (init's or longer lived): its tasks redraw that view. `submit`: ⌘Enter (`shift`: with
   *  Shift) pressed while an editor has the keyboard, which the view's key handler doesn't see.
   *  @param {Context} cx @param {{ submit?: (cx: Context, shift: boolean) => void }} [o] */
  constructor(cx, { submit } = {}) {
    this.submit = submit;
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

  /** A page is about to be drawn. */
  frame() {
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
    for (const [key, state] of this.held) if (!this.wanted.has(key)) { state?.release(); this.held.delete(key); }
    let made = false;
    for (const [key, opts] of this.wanted) {
      if (this.held.has(key)) continue;
      this.held.set(key, this.create(opts));
      made = true;
    }
    if (made) cx.notify();
  }

  /** @param {Record<string, any>} opts @returns {EditorState | null} */
  create(opts) {
    let state = null;
    try { state = EditorState.new(opts); }
    catch { try { state = EditorState.new({ ...opts, language: "text" }); } catch { return null; } }
    state.on("submit", (e, cx) => { if (e?.secondary) this.submit?.(cx, !!e.shift); });
    return state;
  }

  release() {
    if (this.released) return;
    this.released = true;
    for (const state of this.held.values()) state?.release();
    this.held.clear();
  }

  /** One code block. `src`: the fence, as written. `onPress`: text keeps its own presses, so this must stop them.
   *  @param {string} id @param {string} src @param {Theme} t @param {ReviewConfig | null} cfg
   *  @param {{ onPress?: (cx: Context) => void }} [o] @returns {Element} */
  draw(id, src, t, cfg, { onPress } = {}) {
    const r = roles(t), { lang, code } = fence(src);
    const language = ALIASES[lang] ?? (lang || "text");
    const size = codeSize(cfg), pitch = linePitch(size), font = cfg?.ui?.codeFont || "";
    const lines = code.split("\n");
    let body;
    if (language === "diff") body = this.diff(lines, t, size, pitch, font);
    else {
      const state = this.editor(language, code, size, font, syntaxFor(cfg?.ui?.codeTheme ?? "herdr", t, !!settings().dark));
      // The editor doesn't size itself to its text.
      body = div().id(`${id}-text`).w_full().px(3).h(lines.length * pitch)
        .child(state ? Editor.new(state).size_full() : plain(lines, size, pitch, font).px(7).text_color(r.ink));
    }
    const hover = this.hovered === id, done = this.copied === id;
    const copy = pressable(h_flex().id(`${id}-copy`).w(22).h(20).justify_center().items_center().rounded(RADIUS.control - 2)
      .opacity(hover || done ? 1 : 0).cursor_pointer().text_color(done ? r.ok : r.ink3).tooltip("Copy the code")
      .hover((s) => s.bg(t.hover).text_color(done ? r.ok : r.ink))
      .on_click((_e, cx) => { cx.stop_propagation(); this.copy(id, code, cx); }))
      .child(icon(done ? "check" : "copy", 12));
    const box = v_flex().id(`${id}-code`).w_full().min_w(0).pb(8).rounded(RADIUS.control).bg(r.sunken).overflow_hidden()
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
    return box;
  }

  /** The editor for this text, if it has been made; asks for it otherwise.
   *  @param {string} language @param {string} value @param {number} size @param {string} font
   *  @param {Record<string, string>} syntax @returns {EditorState | null} */
  editor(language, value, size, font, syntax) {
    const what = JSON.stringify([language, size, font, syntax, value]);
    const nth = this.seen.get(what) ?? 0;
    this.seen.set(what, nth + 1);
    const key = `${nth} ${what}`;
    this.wanted.set(key, { language, value, readonly: true, line_numbers: false, folding: false, soft_wrap: false,
      font_size: size, syntax, ...(font ? { font_family: font } : {}) });
    return this.held.get(key) ?? null;
  }

  /** A diff, drawn line by line: the editor has no grammar for it. Long lines wrap, as a sideways scroll area here would
   *  take the wheel from the page.
   *  @param {string[]} lines @param {Theme} t @param {number} size @param {number} pitch @param {string} font */
  diff(lines, t, size, pitch, font) {
    const r = roles(t);
    const ink = { add: r.ok, remove: r.remove, hunk: r.ink3, file: r.ink3, "": r.ink };
    return v_flex().w_full().text_size(size).font_family(font || String(settings().font_family))
      .children(lines.map((line) => {
        const kind = diffKind(line);
        return div().w_full().min_h(pitch).px(10).whitespace_normal().text_color(ink[kind])
          .when(kind === "add" || kind === "remove", (el) => el.bg(tint(ink[kind], FILL)))
          .child(line.replaceAll("\t", "    ") || " ");
      }));
  }

  /** @param {string} id @param {string} text @param {Context} cx */
  copy(id, text, cx) {
    cx.spawn(async (cx) => {
      try { await exec("sh", ["-c", 'printf %s "$1" | pbcopy', "sh", text]); } catch { return; }
      this.copied = id;
      cx.notify();
      cx.timer.after(TICK_MS, (cx) => { if (this.copied === id) { this.copied = null; cx.notify(); } });
    });
  }
}

/** The text before its editor is there. @param {string[]} lines @param {number} size @param {number} pitch
 *  @param {string} font */
const plain = (lines, size, pitch, font) => v_flex().size_full().overflow_hidden().text_size(size).font_family(font || String(settings().font_family))
  .children(lines.map((line) => div().flex_none().h(pitch).whitespace_nowrap().child(line.replaceAll("\t", "    "))));
