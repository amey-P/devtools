// Review settings screen: draws settings-spec.js and edits <herdr-app home>/data/peruse/config.json (rules in
// config-core.js). Opened by the ⚙ button in a review (in place of the document) or in the review inbox (its own
// floating window), by the peruse.settings command, or by `mod.open {"name": "peruse-settings"}` (the mod-settings
// folder; bindable). There is no Save button: a pick saves at once, a text field when you leave it (also on Enter for
// one line, ⌘S, a tab change and closing). Each save writes that one setting, and every open review and inbox picks
// the change up (they watch data/peruse).
import { div } from "gpui-kit";
import { v_flex, h_flex, InputState, TextareaState, ScrollHandle } from "gpui-base";
import { theme, fonts, home, notify, settings, closeOverlay } from "herdr";
import { CodeBlocks, codeSize } from "./code.js";
import * as core from "./config-core.js";
import { TABS, FIELDS } from "./settings-spec.js";
import { configDefaults, configPath, configWriter, readConfig, readConfigForWrite, scaler, withFont } from "./config.js";
import { btn, stopPress, pressable, Appear, fadeIn, floatIn, motionNow, field, segmented, optionList, toggle, stepper, select, settingRow, card, section } from "./kit.js";
import { SOFT, EXIT, SPRING_SNAPPY } from "./motion.js";
import { roles, TYPE, RADIUS } from "./tokens.js";
import { LATE, soon } from "./util.js";

/** @import { ReviewConfig, Theme } from "./types"
 *  @import { Field, Tab } from "./settings-spec.js"
 *  @import { Element, Context, AsyncContext, KeyEvent } from "gpui-kit" */

/** Fields you type in: they save when you leave them, not on each key. @param {Field} f */
const typed = (f) => f.control === "number" || f.control === "line" || f.control === "text";
/** Below this width controls go under their labels. */
const NARROW = 560;
/** A text area grows this far before it scrolls by itself: far enough that the longest prompt is read on the page. */
const TEXT_ROWS = 1000;
const SAVED_FOR = 2000;
const MONO = /mono|code|consol|courier|menlo|monaco|hack|iosevka|inconsolata|terminal|pragmata/i;
const SAMPLES = [
  '```js\n// Each word has a kind of its own\nexport function total(items) {\n  return items.filter((x) => !x.returned).reduce((n, x) => n + x.price * (x.count ?? 1), 0);\n}\n```',
  '```python\nclass Basket:\n    def add(self, name: str, price: float = 0.5) -> None:\n        self.items[name] = price  # one of each\n```',
];

/** @param {any} v @returns {any} */
const clone = (v) => JSON.parse(JSON.stringify(v));
/** A setting's value as its field shows it. @param {any} v @returns {string} */
const shownAs = (v) => (typeof v === "number" ? String(v) : core.text(v));

export class Settings {
  /** `overlay`: this floating window's id (closes it), or null when shown inside a review (`onClose` goes back).
   *  `cx`: the settings view's init context. `writer`: the review's, as its writes may outlast this screen.
   *  @param {string | null} overlay @param {AsyncContext} cx
   *  @param {{ onClose?: (() => void) | null, writer?: ReturnType<typeof configWriter> }} [opts] */
  constructor(overlay, cx, { onClose = null, writer = configWriter() } = {}) {
    this.overlay = overlay;
    this.onClose = onClose;
    this.h = cx.focus_handle();
    this.scroll = ScrollHandle.new(); // the page's position: re-renders keep it
    this.appear = new Appear(cx); // the window, the tab, the font list and opened texts fade / grow in
    this.writer = writer;
    this.tab = "window";
    this.width = 0;
    this.loaded = false;
    this.released = false;
    this.closing = false;
    this.late = false;    // closing gave up on a save that still goes on: closing again doesn't wait
    this.leaving = false; // a floating settings window fading out before it closes
    /** @type {AsyncContext | null} */
    this.acx = null;
    /** @type {Record<string, InputState | TextareaState>} */
    this.inputs = {};       // path → the field's state
    /** @type {Record<string, TextareaState>} */
    this.long = {};         // one-line settings that hold several lines need a text area instead
    /** @type {Record<string, string>} */
    this.shown = {};        // path → the text last put in the field, or saved from it (not when that failed)
    /** @type {Set<string>} */
    this.edited = new Set();  // typed in, not saved
    /** @type {Record<string, string>} */
    this.errors = {};       // path → why the typed value can't be saved
    /** @type {Record<string, string>} */
    this.failed = {};       // path → why writing it failed
    /** @type {Record<string, number>} */
    this.pending = {};      // path → writes under way
    /** @type {Record<string, number>} */
    this.latest = {};       // path → its last write, the only one whose failure counts
    this.writes = 0;
    /** @type {string | null} */
    this.broken = null;     // why config.json can't be written over
    this.saves = 0;
    this.savedShown = false;
    this.confirming = false; // "Reset all" asked
    /** Opened agent texts. @type {Set<string>} */
    this.open = new Set();
    this.code = new CodeBlocks(cx, { refocus: () => this.h.focus() }); // the Code tab's preview
    /** Whose font list is open. @type {string | null} */
    this.fontOpen = null;
    /** @type {string[]} */
    this.allFonts = [];
    this.filling = false;   // set while fields are filled (their change events aren't edits)
    // Field states can't be made while rendering: make them all now, fill them once the settings are read.
    for (const f of FIELDS) {
      if (f.control === "number" || f.control === "line") this.inputs[f.path] = this.fieldState(f, InputState.new({ placeholder: f.range ? f.range.join("–") : "" }));
      if (f.control === "text") this.inputs[f.path] = this.fieldState(f, this.textarea());
      if (f.control === "line") this.long[f.path] = this.fieldState(f, this.textarea());
    }
    this.fontQuery = InputState.new({ placeholder: "Search fonts" });
    this.fontQuery.on("change", (_e, cx) => cx.notify());
    cx.spawn(async (cx) => {
      this.acx = cx;
      this.defaults = await configDefaults();
      // An earlier visit's saves.
      if (await soon(cx, this.writer.idle().then(() => false), () => true) && !this.released)
        notify({ title: "Review settings", body: `An earlier change isn't saved yet: ${LATE}. It may not show here.`, level: "warning" });
      this.saved = await readConfig();
      try { await readConfigForWrite(); } catch (e) { this.broken = e?.message ?? String(e); }
      try { this.allFonts = [...new Set(fonts())].sort((a, b) => a.localeCompare(b)); } catch {}
      if (this.released) return;
      this.draft = clone(this.saved);
      for (const path of Object.keys(this.inputs)) {
        if (this.long[path] && core.text(core.get(this.draft, path) ?? "").includes("\n")) { this.inputs[path].release(); this.inputs[path] = this.long[path]; }
        this.fill(path);
      }
      this.loaded = true;
      cx.notify();
      this.h.focus();
    });
  }

  textarea() {
    const s = TextareaState.new({ rows: 3 });
    s.set_auto_grow(3, TEXT_ROWS);
    return s;
  }

  /** @template {InputState | TextareaState} S @param {Field} f @param {S} s @returns {S} */
  fieldState(f, s) {
    s.on("change", (_e, cx) => { if (this.input(f.path)) cx.notify(); });
    s.on("blur", (_e, cx) => { this.commit(f.path); cx.notify(); });
    if (f.control !== "text") s.on("submit", (_e, cx) => { this.commit(f.path); cx.notify(); });
    return s;
  }

  /** Puts the draft's value in `path`'s field, if it shows something else.
   *  @param {string} path */
  fill(path) {
    const v = core.get(this.draft, path), s = this.inputs[path];
    if (v === undefined || !s) return;
    const text = shownAs(v);
    this.shown[path] = text;
    if (s.value() === text) return;
    this.filling = true;
    try { s.set_value(text); } finally { this.filling = false; }
  }

  /** The person typed: note whether there is something to save, and whether it can be. False when it wasn't them.
   *  @param {string} path */
  input(path) {
    if (this.filling || !this.loaded || this.released) return false;
    delete this.errors[path];
    if (this.failed[path]) { delete this.failed[path]; core.set(this.draft, path, clone(core.get(this.saved, path))); }
    if (this.inputs[path].value() === this.shown[path]) { this.edited.delete(path); return true; }
    this.edited.add(path);
    const why = core.problem(this.defaults, path, this.parse(path));
    if (why) this.errors[path] = why.replace(/^\S+ /, "");
    return true;
  }

  /** The field's text as the setting's value (NaN for a number that isn't one, which core.problem refuses).
   *  @param {string} path @returns {string | number} */
  parse(path) {
    const raw = this.inputs[path].value();
    if (typeof core.get(this.defaults, path) !== "number") return raw;
    return raw.trim() === "" ? NaN : Number(raw.trim());
  }

  /** Saves what was typed in `path`, if anything and if it can be.
   *  @param {string} path */
  commit(path) {
    if (this.released || !this.edited.has(path) || this.errors[path]) return;
    const value = this.parse(path);
    this.edited.delete(path);
    this.shown[path] = this.inputs[path].value();
    this.change(path, value);
  }

  /** Every typed value, and every save that failed. Resolves when the writes are done. */
  flush() {
    if (this.loaded && !this.released) {
      for (const path of [...this.edited]) this.commit(path);
      for (const path of Object.keys(this.failed)) this.change(path, core.get(this.draft, path));
    }
    return this.writer.idle();
  }

  /** Sets one setting and writes it.
   *  @param {string} path @param {unknown} value */
  change(path, value) {
    core.set(this.draft, path, value);
    delete this.errors[path];
    delete this.failed[path];
    this.pending[path] = (this.pending[path] ?? 0) + 1;
    const write = this.latest[path] = ++this.writes;
    this.writer.save(path, value).then(
      (cfg) => { this.pending[path]--; this.wrote(cfg); },
      (e) => { this.pending[path]--; if (this.latest[path] === write) this.failedToWrite(path, e?.message ?? String(e)); },
    );
  }

  /** A write landed: show what is in effect now, except where the person is ahead of it.
   *  @param {ReviewConfig} cfg */
  wrote(cfg) {
    this.saved = cfg;
    this.broken = null;
    if (this.released) return;
    for (const { path } of FIELDS) {
      if (this.pending[path] || this.edited.has(path) || this.failed[path]) continue;
      core.set(this.draft, path, clone(core.get(cfg, path)));
      this.fill(path);
    }
    this.savedShown = true;
    const save = ++this.saves;
    this.acx?.notify();
    this.acx?.timer.after(SAVED_FOR, (cx) => { if (save === this.saves) { this.savedShown = false; cx.notify(); } });
  }

  /** @param {string} path @param {string} why */
  failedToWrite(path, why) {
    this.savedShown = false;
    // With the window gone there is nowhere left to show it.
    if (this.released || this.closing) { notify({ title: "Review settings", body: `Not saved: ${why}`, level: "error" }); return; }
    this.failed[path] = why;
    // What was typed still needs saving, unless it is typed back to what the file has.
    if (this.inputs[path]) {
      this.shown[path] = shownAs(core.get(this.saved, path));
      if (this.inputs[path].value() !== this.shown[path]) this.edited.add(path);
    }
    this.acx?.notify();
  }

  /** @param {string} path */
  isDefault(path) {
    const v = core.get(this.draft, path), d = core.get(this.defaults, path);
    return typeof d === "string" || Array.isArray(d) ? core.text(v) === core.text(d) : v === d;
  }

  /** @param {string} path */
  resetField(path) {
    const def = clone(core.get(this.defaults, path));
    this.edited.delete(path);
    this.change(path, def);
    this.fill(path);
  }

  resetAll() {
    this.confirming = false;
    this.edited.clear();
    this.errors = {};
    this.failed = {};
    this.latest = {};
    this.writer.reset().then(
      (cfg) => this.wrote(cfg),
      (e) => {
        this.broken = `Could not save: ${e?.message ?? e}`;
        this.acx?.notify();
      },
    );
  }

  /** @param {string} id */
  showTab(id) {
    this.flush();
    this.h.focus(); // the field or search that had the keyboard is no longer drawn
    this.appear.forget(`tab-${id}`);
    this.tab = id;
    this.fontOpen = null;
    this.confirming = false;
    this.scroll.scroll_to_item(0);
  }

  /** Opens or closes an agent text. @param {string} path */
  toggleText(path) {
    if (!this.open.delete(path)) this.open.add(path);
    else { this.commit(path); this.appear.forget(`text-${path}`); }
  }

  /** Saves what was typed, then frees the field states. Resolves when the writes are done. */
  release() {
    const done = this.flush();
    if (this.released) return done;
    this.released = true;
    for (const s of new Set([...Object.values(this.inputs), ...Object.values(this.long)])) s.release?.();
    this.fontQuery.release?.();
    this.code.release();
    this.scroll.release();
    this.h.release();
    return done;
  }

  close() {
    if (this.closing) return;
    if (this.onClose) { this.flush(); this.onClose(); return; }
    if (!this.overlay) return;
    const overlay = this.overlay;
    const acx = this.appear.acx, flushed = this.flush().then(() => false);
    this.closing = true;
    const go = () => { this.release(); closeOverlay(overlay); };
    (this.late ? Promise.resolve(false) : soon(acx, flushed, () => true)).then((late) => {
      if (late) {
        this.closing = false;
        this.late = true;
        flushed.then(() => { this.late = false; });
        notify({ title: "Review settings", body: `Not saved: ${LATE}. Close the window again to leave without saving.`, level: "error" });
        return;
      }
      // Fade out first (the fields stay alive until the window is gone).
      try {
        if (!acx) throw 0;
        this.leaving = true;
        acx.notify();
        acx.timer.after(motionNow().wait(EXIT.duration + 20), go);
      } catch { go(); }
    });
  }

  /** @param {KeyEvent} e @param {Context} cx */
  onKey(e, cx) {
    const k = e.keystroke.replace(/^ctrl-/, "cmd-");
    if (k === "escape") {
      if (this.fontOpen) { this.fontOpen = null; this.h.focus(); }
      else if (this.confirming) this.confirming = false;
      else this.close();
    } else if (k === "cmd-s") this.flush();
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  // ---- view ------------------------------------------------------------------

  get narrow() { return this.width > 0 && this.width < NARROW; }
  /** The page's side padding. */
  get pad() { return this.narrow ? 12 : 20; }
  /** The width inside a card: the page, less its padding and the card's. */
  get room() { return Math.min(720, this.width || 720) - 2 * this.pad - 26; }

  /** @param {Theme} [t] @returns {Element} */
  render(t = theme()) {
    const root = v_flex().id("settings").relative().track_focus(this.h).size_full().bg(t.canvas).text_color(t.foreground)
      .on_size_change((size, cx) => {
        const width = size.width / (Number(settings().zoom) || 1); // window px, and ours are zoomed
        if (Math.abs(width - this.width) > 1) { this.width = width; cx.notify(); }
      })
      .on_key_down((e, cx) => this.onKey(e, cx))
      // Inside a review, the review would take the keyboard back from here.
      .on_mouse_down("left", (_e, cx) => { this.h.focus(); if (this.onClose) cx.stop_propagation(); })
      // As its own floating window.
      .when(!!this.overlay, (el) => floatIn(el, !this.leaving && this.appear.is("root"), this.leaving));
    if (!this.loaded) return root.items_center().justify_center().child(div().text_size(TYPE.md).text_color(t.dim).child("Loading…"));
    const tab = /** @type {Tab} */ (TABS.find((x) => x.id === this.tab));
    const shown = this.appear.is(`tab-${tab.id}`);
    /** Each block of the page is a child of the scroll area, so it can be scrolled to. @param {Element} el @param {number} i */
    const block = (el, i) => fadeIn(v_flex().id(`settings-${tab.id}-${i}`), shown, 6, SOFT, { spring: SPRING_SNAPPY })
      .w_full().max_w(720).mx_auto().px(this.pad).gap(4).child(el);
    return root
      .child(this.renderHeader(t))
      .child(div().id("settings-body").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll)
        .on_mouse_down("left", (_e, cx) => { this.h.focus(); cx.stop_propagation(); })
        .children(this.blocks(t, tab).map(block))
        .child(div().h(24)))
      .child(this.renderFooter(t));
  }

  /** @param {Theme} t @returns {Element} */
  renderHeader(t) {
    const r = roles(t);
    const tabs = TABS.filter((x) => x.sections.length).map((x) => ({ key: x.id, label: x.label }));
    const head = v_flex().id("settings-header").relative().flex_none().bg(r.chrome).border_b_1().border_color(r.line);
    // Inside a review its own header is above: no second title or ✕.
    if (!this.onClose) {
      head.child(h_flex().h(52).pl(this.pad).pr(10).gap(10).items_center()
        .child(v_flex().flex_1().min_w(0).gap(1)
          .child(div().text_size(TYPE.title).font_semibold().child("Review settings"))
          .child(div().id("st-path").text_size(TYPE.xs).text_color(r.ink3).truncate().tooltip(configPath())
            .child(configPath().replace(home(), "~"))))
        .child(h_flex().flex_none().on_mouse_down("left", stopPress)
          .child(btn("st-close", t, { ic: "x", tooltip: "Close (esc)", onClick: () => this.close() }))));
    }
    return head.child(h_flex().flex_wrap().px(this.pad).py(8).gap(8).items_center().on_mouse_down("left", stopPress)
      .when(!!this.onClose, (el) => el.child(btn("st-back", t, { label: "‹ Back to review", tooltip: "Back to the review (esc)", onClick: () => this.close() })))
      .child(segmented("st-tabs", t, tabs, this.tab, (id, cx) => { this.showTab(id); cx.notify(); }, { width: Math.min(110 * tabs.length, this.room) })));
  }

  /** @param {Theme} t @returns {Element} */
  renderFooter(t) {
    const r = roles(t);
    const invalid = Object.keys(this.errors).length;
    const failed = Object.values(this.failed)[0];
    const [status, color] = this.broken ? [this.broken, r.remove]
      : failed ? [`Could not save: ${failed}`, r.remove]
      : invalid ? [`${invalid} field${invalid === 1 ? "" : "s"} to fix`, r.remove]
      : this.savedShown ? ["Saved", r.ok]
      : ["Changes save as you go", r.ink3];
    const bar = h_flex().id("st-footer").flex_none().flex_wrap().min_h(48).px(this.pad).py(8).gap(8).items_center()
      .bg(r.chrome).border_t_1().border_color(r.line).on_mouse_down("left", stopPress);
    if (this.confirming) {
      return bar.child(div().flex_1().min_w(180).whitespace_normal().text_size(TYPE.sm).child("Put every setting back to its default?"))
        .child(btn("st-reset-no", t, { label: "Cancel", onClick: (cx) => { this.confirming = false; cx.notify(); } }))
        .child(btn("st-reset-yes", t, { label: "Reset all", variant: "tinted", color: r.remove, onClick: (cx) => { this.resetAll(); cx.notify(); } }));
    }
    return bar.child(div().id("st-status").flex_1().min_w(180).whitespace_normal().text_size(TYPE.sm).text_color(color).child(status))
      .child(btn("st-defaults", t, { label: "Reset all", tooltip: "Put every setting back to its default", onClick: (cx) => { this.confirming = true; cx.notify(); } }));
  }

  /** The tab's page: its note, then each section's heading, card and preview.
   *  @param {Theme} t @param {Tab} tab @returns {Element[]} */
  blocks(t, tab) {
    const r = roles(t);
    /** @param {string} s @returns {Element} */
    const note = (s) => div().pt(12).text_size(TYPE.sm).text_color(r.ink3).whitespace_normal().child(s);
    if (tab.id === "prompts" && !this.defaults?.prompts) {
      return [note("config.defaults.json is missing from the review mod; reinstall it (node install.mjs sync herdr).")];
    }
    if (tab.id === "code") this.code.frame();
    return [
      ...(tab.note ? [note(tab.note)] : []),
      ...tab.sections.map((s) => v_flex().w_full()
        .child(section(`st-section-${s.id}`, t, { title: s.title, note: s.note }))
        .child(card(`st-card-${s.id}`, t, { rows: s.fields.map((f) => (tab.collapsed && typed(f) ? this.textRow(t, f) : this.row(t, f))) }))
        .when(!!s.preview, (el) => el.child(s.preview === "code" ? this.codePreview(t) : this.preview(t)))),
    ];
  }

  /** Why the row's value isn't saved, if it isn't. @param {string} path @returns {string | undefined} */
  problemAt(path) {
    const invalid = this.errors[path];
    if (invalid) return `Must be ${invalid.replace(/^must be /, "")}`;
    return this.failed[path] && `Could not save: ${this.failed[path]}`;
  }

  /** @param {Theme} t @param {Field} f @returns {Element} */
  row(t, f) {
    const picked = f.control === "segmented" ? f.options?.find((o) => o.value === core.get(this.draft, f.path)) : undefined;
    const control = this.control(t, f);
    // What takes the row's width, or would squeeze the words beside it, goes under them.
    const stacked = f.control === "options" || (f.control === "segmented" && (this.narrow || Math.max(this.natural(f), this.described(f)) > 260))
      || (f.control === "font" && (this.fontOpen === f.path || this.narrow)) || ((f.control === "number" || f.control === "stepper") && this.narrow);
    return settingRow(`st-row-${f.path}`, t, {
      label: f.label, hint: f.hint, stacked,
      control: picked ? v_flex().gap(6).min_w(0).when(stacked, (el) => el.w_full()).child(control)
        .child(div().text_size(TYPE.xs).text_color(roles(t).ink2).whitespace_normal().child(picked.description)) : control,
      changed: !this.isDefault(f.path) || !!this.errors[f.path],
      onReset: (cx) => { this.resetField(f.path); cx.notify(); },
      error: this.problemAt(f.path),
    });
  }

  /** The width a segmented control wants for its labels on one line. @param {Field} f */
  natural(f) {
    const options = f.options ?? [];
    return options.length * Math.ceil(Math.max(...options.map((o) => o.label.length)) * TYPE.sm * 0.62 + 16) + 6;
  }

  /** The width of the longest description under a segmented control: the row is laid out for that one, so picking
   *  another doesn't move the control. @param {Field} f */
  described(f) {
    return Math.max(0, ...(f.options ?? []).map((o) => o.description.length)) * TYPE.xs * 0.62;
  }

  /** @param {Theme} t @param {Field} f @returns {Element} */
  control(t, f) {
    const { path } = f, id = `st-${path}`, value = core.get(this.draft, path);
    /** @param {unknown} v @param {Context} cx */
    const pick = (v, cx) => { this.change(path, v); cx.notify(); };
    const items = () => (f.options ?? []).map((o) => ({ key: o.value, label: o.label, description: o.description }));
    if (f.control === "toggle") return toggle(id, t, { on: !!value, onToggle: pick });
    if (f.control === "segmented") return segmented(id, t, items(), value, pick, { width: Math.min(this.natural(f), this.room), wrap: true });
    if (f.control === "options") return optionList(id, t, { items: items(), value, onPick: pick });
    if (f.control === "stepper") {
      const [min, max] = /** @type {[number, number]} */ (f.range);
      // "+" from the default starts at the size in effect, which for code follows the text's.
      return stepper(id, t, { value, min, max, unit: f.unit, onChange: pick, from: path === "ui.codeSize" ? codeSize(this.draft) : TYPE.read });
    }
    if (f.control === "font") return this.fontPicker(t, path);
    return field(id, t, { state: this.inputs[path], width: 120, unit: f.unit, invalid: !!this.errors[path] });
  }

  /** @param {Theme} t @param {string} path @returns {Element} */
  fontPicker(t, path) {
    const forCode = path === "ui.codeFont";
    // Herdr can't say which fonts are monospace, so their names have to.
    const names = forCode ? [...this.allFonts].sort((a, b) => Number(MONO.test(b)) - Number(MONO.test(a))) : this.allFonts;
    return select(`st-${path}`, t, {
      items: [{ key: "", label: forCode ? "Herdr's code font" : "Theme default" }, ...names.map((name) => ({ key: name, label: name, font: name }))],
      value: core.get(this.draft, path) || "", open: this.fontOpen === path, search: this.fontQuery, appear: this.appear,
      onToggle: (open, cx) => {
        // One search field serves both lists.
        if (open && this.fontOpen !== path) this.fontQuery.set_value("");
        this.fontOpen = open ? path : null;
        // A field can take the keyboard only once it has been drawn.
        if (open) cx.timer.after(30, () => { if (this.fontOpen === path && !this.released) this.fontQuery.focus(); });
        cx.notify();
      },
      onPick: (name, cx) => { this.fontOpen = null; this.change(path, name); cx.notify(); },
    });
  }

  /** An agent text: its label and first line, and once opened what it is for and the whole text.
   *  @param {Theme} t @param {Field} f @returns {Element} */
  textRow(t, f) {
    const r = roles(t), { path } = f, open = this.open.has(path), error = this.problemAt(path);
    const state = this.inputs[path];
    const first = (this.edited.has(path) ? state.value() : core.text(core.get(this.draft, path) ?? "")).split("\n").find((l) => l.trim());
    const changed = !this.isDefault(path) || this.edited.has(path);
    const head = pressable(v_flex().id(`st-text-${path}`).w_full().min_w(0).px(4).py(2).gap(2).rounded(RADIUS.control).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click((_e, cx) => { this.toggleText(path); cx.notify(); }))
      .child(h_flex().w_full().gap(8).items_center()
        .child(div().flex_none().w(10).text_size(9).text_color(r.ink2).child(open ? "▾" : "▸"))
        .child(div().min_w(0).truncate().text_size(TYPE.md).font_medium().text_color(r.ink).child(f.label))
        .when(changed, (el) => el.child(div().flex_none().w(6).h(6).rounded_full().bg(t.accent))
          .child(div().id(`st-row-${path}-reset`).flex_none().px(4).rounded(RADIUS.control).text_size(TYPE.xs).text_color(r.ink3)
            .tooltip("Back to the default").hover((s) => s.bg(r.sunken).text_color(r.ink))
            .on_click((_e, cx) => { cx.stop_propagation(); this.resetField(path); cx.notify(); }).child("reset"))))
      .when(!open, (el) => el.child(div().w_full().min_w(0).pl(18).truncate().text_size(TYPE.xs).text_color(r.ink3).child(first ?? "(empty)")))
      .when(!!error, (el) => el.child(div().pl(18).text_size(TYPE.xs).text_color(r.remove).whitespace_normal().child(error)));
    const row = v_flex().id(`st-row-${path}`).w_full().min_w(0).py(6).gap(6).child(head);
    if (!open) return row;
    return row.child(fadeIn(v_flex().id(`st-body-${path}`).w_full().min_w(0).gap(6).pb(4), this.appear.is(`text-${path}`), -4)
      .when(!!f.hint, (el) => el.child(div().text_size(TYPE.xs).text_color(r.ink3).whitespace_normal().child(f.hint)))
      .child(field(`st-${path}`, t, { state, multiline: f.control === "text" || state === this.long[path], invalid: !!error })));
  }

  /** Code in two languages, drawn as a review draws it. @param {Theme} t @returns {Element} */
  codePreview(t) {
    const r = roles(t);
    return v_flex().id("st-code-preview").mt(8).p(14).gap(8).rounded(RADIUS.card).bg(r.surface).border_1().border_color(r.line)
      .child(div().text_size(TYPE.xs).font_medium().text_color(r.ink3).child("Preview"))
      .children(SAMPLES.map((src, i) => this.code.draw(`st-code-${i}`, src, t, this.draft)));
  }

  /** @param {Theme} t @returns {Element} */
  preview(t) {
    const r = roles(t), sz = scaler(this.draft);
    return withFont(v_flex().id("st-preview").mt(8).p(14).gap(6).rounded(RADIUS.card).bg(r.surface).border_1().border_color(r.line), this.draft)
      .child(div().text_size(TYPE.xs).font_medium().text_color(r.ink3).child("Preview"))
      .child(div().text_size(sz(17)).font_semibold().child("Implementation plan"))
      .child(div().text_size(sz(13)).whitespace_normal().text_color(r.ink)
        .child("Each block can be commented on, deleted or replaced. Your notes go back to the agent as markdown."))
      .child(div().text_size(sz(12)).italic().text_color(r.ink2).child("“…the quoted text of an annotation”"));
  }
}

/** The settings as their own floating window (one at a time); mod-settings/main.js opens the same. */
/** @type {import("herdr").OverlaySpec} */
export const SETTINGS_WINDOW = { kind: "window", mod: "peruse", props: { settings: true, float: true }, key: "peruse-settings", width: 680, height: 0.8 };
