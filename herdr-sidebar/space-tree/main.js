// The minimal layout's sidebar, after Herdr's own sheet sidebar, with each open space's tabs directly under it.
// Below WIDE it is a rail: an avatar per space, the shown space's tabs as program icons under it.
// The list is one flat run of rows, because Herdr can only scroll to a direct child.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, machines, agents, panes, run, openOverlay, theme, window, settings, shared, setShared, checking, setAgentOrder, layoutOptions } from "herdr";

/** @import { Theme } from "./types" */
/** @import { SpaceInfo, TabInfo, PaneInfo, Status } from "herdr" */
/** @import { Color, Element, Context, AsyncContext, MouseButtonEvent } from "gpui-kit" */
/** What one draw reads once and every row needs.
 *  @typedef {{ t: Theme, wide: boolean, still: boolean, leads: Map<string, PaneInfo>, colors: Record<string, string> }} Frame */

const WIDE = 160;
const INITIAL_WIDTH = 248;

// ---- colours and names, as in Herdr's sheet-side ----

const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"];
/** One strong color per hue for letters: theme colors can be too pale under one.
 *  @type {Record<string, Color>} */
const STRONG = { ansi6: "#1b8a7e", ansi3: "#c8653a", ansi4: "#3f74d9", ansi5: "#7461e0", ansi2: "#2f8f55", ansi1: "#c24f84" };
// The whole leading emoji. Newer pictographs may be drawn as emoji without VS16; a trailing selector,
// modifier or joiner would mean only part of a glyph was matched.
const EMOJI = /^(?:[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFF}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\uFE0F)|\p{Emoji_Modifier_Base}(?=\p{Emoji_Modifier}))\uFE0F?[\p{Emoji_Modifier}\u{E0020}-\u{E007F}]*(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)(?![\p{Grapheme_Extend}\p{Emoji_Modifier}\u200D])/u;

/** @param {string} hex */
const isHex = (hex) => /^#[0-9a-f]{6}$/i.test(hex);

/** @param {Theme} t @param {string | undefined} color @returns {Color} */
const colorFill = (t, color) => typeof color === "string" && isHex(color)
  ? /** @type {Color} */ (color) : t[color ?? PALETTE[0]] ?? t[PALETTE[0]];

/** @param {string} hex */
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The saved colours plus one for each space that has none: the least used, ties in PALETTE order.
 *  Entries for spaces not here stay (their machine may be away).
 *  @param {SpaceInfo[]} list @returns {Record<string, string>} */
function spaceColors(list) {
  const colors = { .../** @type {Record<string, string> | undefined} */ (shared("space.colors")) };
  const counts = new Map(PALETTE.map((token) => [token, 0]));
  for (const color of Object.values(colors)) if (counts.has(color)) counts.set(color, counts.get(color) + 1);
  let added = false;
  for (const s of list) {
    if (colors[s.id] || s.name === "~") continue;
    let color = PALETTE[0];
    for (const [token, count] of counts) if (count < counts.get(color)) color = token;
    colors[s.id] = color;
    counts.set(color, counts.get(color) + 1);
    added = true;
  }
  if (added && !checking()) setShared("space.colors", colors);
  return colors;
}

// ---- tab labels, as in Herdr's sheet-tabs ----

// Drops a status glyph, keeps a leading bracket or quote.
/** @param {string | undefined} s */
const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "").replace(/^\[ [!.] \] /, "").trim();

/** A tab Herdr named (unnamed, or after its program) follows its agent's live title; a name the person gave stays.
 *  @param {TabInfo} tab @param {PaneInfo | undefined} lead @returns {string} */
function label(tab, lead) {
  const prog = lead?.program?.name;
  const base = tab.named ? tab.name : prog ?? "Terminal";
  if (!lead?.program?.agent) return base;
  const live = clean(lead.title);
  // clean() would strip a path's leading ~ or /: test the title with only its status glyph gone.
  const path = /^[~/]|^[A-Za-z]:\\/.test((lead.title ?? "").replace(/^[^\p{L}\p{N}~/]+/u, ""));
  const telling = live && live !== lead.terminal && live !== prog && !path && !live.includes("@") && live.toLowerCase() !== lead.program.key;
  return (tab.name === prog || !tab.named) && telling ? live : base;
}

/** The pane that stands for each tab: its first agent, else its first pane.
 *  @param {PaneInfo[]} list */
function leadPanes(list) {
  /** @type {Map<string, PaneInfo>} */
  const leads = new Map();
  for (const pane of list) {
    const lead = leads.get(pane.tab);
    if (!lead || (!lead.program?.agent && pane.program?.agent)) leads.set(pane.tab, pane);
  }
  return leads;
}

// ---- small elements ----

/** @param {unknown} _e @param {Context} cx */
const stop = (_e, cx) => cx.stop_propagation();

/** A button inside a row or the heading: its press and click go no further.
 *  @param {Theme} t @param {string} id @param {string} name @param {number} box @param {number} glyph @param {() => void} action */
function plusButton(t, id, name, box, glyph, action) {
  return h_flex().id(id).size(box).flex_none().items_center().justify_center().rounded(7)
    .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
    .tooltip(name).accessibility_label(name)
    .on_mouse_down("left", stop)
    .on_click((_e, cx) => { cx.stop_propagation(); action(); })
    .child(svg("mods/workspace-chrome/plus.svg").size(glyph));
}

/** Nothing to say when idle. @param {Status | null} status */
const speaks = (status) => status === "working" || status === "blocked" || status === "done";

/** @param {Frame} f @param {Status} status @param {number} [spinner] */
function indicator(f, status, spinner = 12) {
  if (status !== "working") return div().size(6).rounded(3).flex_none().bg(f.t[status]);
  return svg("mods/workspace-chrome/spinner.svg").size(spinner).flex_none().text_color(f.t.working)
    .when(!f.still, (el) => el.spin(900));
}

/** @param {PaneInfo | undefined} lead @param {Color} ink */
function programIcon(lead, ink) {
  const program = lead?.program;
  const glyph = !program?.icon ? svg("mods/workspace-chrome/terminal.svg").size(14).text_color(ink)
    : program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14);
  return div().size(14).flex_none().child(glyph);
}

/** A 32 wide rail cell's fill, and its status in the corner.
 *  @param {Frame} f @param {Element} el @param {boolean} selected @param {Status | null} status */
function railCell(f, el, selected, status) {
  return el.relative().w(32).h(26).flex_none().items_center().justify_center().rounded(6).cursor_pointer()
    .when(selected, (e) => e.bg(f.t.selected))
    .when(!selected, (e) => e.hover((s) => s.bg(f.t.hover)))
    .when(speaks(status), (e) => e.child(div().absolute().top(0).right(0).child(indicator(f, status, 8))));
}

/** @param {Element} cell */
const centered = (cell) => h_flex().w_full().flex_none().justify_center().child(cell);

/** Select on press, rename on the second, menu on the right button.
 *  @param {Element} el @param {"space" | "tab"} kind @param {string} id @param {() => void} menu */
function pressable(el, kind, id, menu) {
  return el
    .on_mouse_down("left", (/** @type {MouseButtonEvent} */ e, /** @type {Context} */ cx) => {
      cx.stop_propagation();
      run(e.click_count === 2 ? `${kind}.rename` : `${kind}.select`, { id });
    })
    .on_mouse_down("right", (/** @type {MouseButtonEvent} */ _e, /** @type {Context} */ cx) => {
      cx.stop_propagation();
      menu();
    });
}

/** @param {Frame} f @param {string | null} machine */
function machineHeading(f, machine) {
  const name = machine ?? "This computer";
  const head = h_flex().id(machine === null ? "machine-local" : `machine-remote-${machine}`).h(26).flex_none()
    .items_center().text_size(11).text_color(f.t.dim);
  const icon = svg(`mods/workspace-chrome/${machine === null ? "monitor" : "server"}.svg`).size(13).flex_none();
  if (!f.wide) return centered(head.w(32).justify_center().tooltip(name).child(icon));
  return head.px(8).gap(7).child(icon).child(div().flex_1().min_w(0).truncate().child(name));
}

/** @param {Frame} f */
function emptyRow(f) {
  const text = machines().some((m) => m.layout === "loading") ? "Loading…" : "No spaces yet";
  const row = h_flex().id("tree-empty").h(28).flex_none().items_center().text_size(12).text_color(f.t.dim);
  if (!f.wide) return centered(row.w(32).justify_center().tooltip(text).child("…"));
  return row.px(8).child(div().min_w(0).truncate().child(text));
}

/** Spaces under a heading per machine, but only once one is remote: this computer, then the others by name.
 *  @param {SpaceInfo[]} list @returns {[string | null | undefined, SpaceInfo[]][]} */
function byMachine(list) {
  const remote = [...new Set(list.map((s) => s.machine).filter(Boolean))].sort();
  if (!remote.length) return [[undefined, list]];
  return [null, ...remote]
    .map((m) => /** @type {[string | null, SpaceInfo[]]} */ ([m, list.filter((s) => (s.machine ?? null) === m)]))
    .filter(([, mine]) => mine.length);
}

/** The folded or open choice saved for each space, ignoring anything that isn't one.
 *  @returns {Record<string, boolean>} */
function savedOpen() {
  try {
    const saved = JSON.parse(localStorage.getItem("open") ?? "{}");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter(([, v]) => typeof v === "boolean"));
  } catch {
    return {};
  }
}

export default class SpaceTree extends View {
  /** @param {unknown} _props @param {AsyncContext} _cx */
  init(_props, _cx) {
    this.open = savedOpen();
    this.scroll = ScrollHandle.new();
    /** The root's and the scroll area's last measured sizes, window px. */
    this.size = { width: 0, height: 0 };
    this.viewport = { width: 0, height: 0 };
    /** What was last scrolled into view, and where and at what size. @type {string | null} */
    this.revealed = null;
  }

  /** @param {"size" | "viewport"} which @param {{ width: number, height: number }} next @param {Context} cx */
  measured(which, next, cx) {
    const last = this[which];
    if (next.width === last.width && next.height === last.height) return;
    this[which] = { width: next.width, height: next.height };
    cx.notify();
  }

  /** @param {string} id @param {Context} cx */
  toggle(id, cx) {
    this.open[id] = !this.open[id];
    try { localStorage.setItem("open", JSON.stringify(this.open)); } catch {}
    cx.notify();
  }

  /** @param {Frame} f @param {SpaceInfo} s */
  chevron(f, s) {
    const open = s.active || Boolean(this.open[s.id]);
    return h_flex().id(`chev-${s.id}`).w(16).h_full().flex_none().items_center().justify_center().text_color(f.t.dim)
      .when(!s.active, (el) => el.cursor_pointer().hover((h) => h.text_color(f.t.foreground)))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); if (!s.active) this.toggle(s.id, cx); })
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12));
  }

  /** @param {Frame} f @param {SpaceInfo} s */
  spaceRow(f, s) {
    const menu = () => openOverlay({ mod: "sheet-side", kind: "popup", width: 216, height: 260, props: { menu: "space", space: s.id } });
    const el = pressable(h_flex().id(`space-${s.id}`), "space", s.id, menu);
    const emoji = EMOJI.exec(s.name)?.[0];
    const color = f.colors[s.id];

    if (!f.wide) {
      const fill = STRONG[color ?? PALETTE[0]] || colorFill(f.t, color);
      const ink = isHex(fill) && !Object.values(STRONG).includes(fill) && luminance(fill) > 0.18 ? "#1b1b1b" : "#ffffff";
      const avatar = h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center()
        .text_size(10.5).font_bold().text_color(ink)
        .child(emoji ?? [...s.name.trim()][0]?.toUpperCase() ?? "?");
      return centered(railCell(f, el, s.active, s.active ? null : s.status).tooltip(s.name).child(avatar));
    }

    const folded = !s.active && !this.open[s.id];
    return el.h(30).flex_none().px(8).gap(6).items_center().rounded(7).text_size(13).cursor_pointer()
      .text_color(s.active ? f.t.foreground : f.t.muted)
      .when(s.active, (e) => e.bg(f.t.selected))
      .when(!s.active, (e) => e.hover((h) => h.bg(f.t.hover)))
      .child(this.chevron(f, s))
      .child(h_flex().w(15).flex_none().items_center().justify_center()
        .child(emoji ? div().text_size(13).child(emoji) : div().size(9).rounded(3).bg(colorFill(f.t, color))))
      .child(div().id(`space-name-${s.id}`).flex_1().min_w(0).truncate().tooltip(s.name)
        .child(emoji ? s.name.slice(emoji.length).trimStart() : s.name))
      .when(s.active, (e) => e.child(plusButton(f.t, "tab-new", "New tab", 22, 14,
        () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))))
      .when(folded && speaks(s.status), (e) => e.child(indicator(f, s.status)));
  }

  /** @param {Frame} f @param {SpaceInfo} s @param {TabInfo} tab */
  tabRow(f, s, tab) {
    const menu = () => openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: tab.id, space: s.id } } });
    const el = pressable(h_flex().id(`tab-${tab.id}`), "tab", tab.id, menu);
    const lead = f.leads.get(tab.id);
    const name = label(tab, lead);
    const selected = s.active && tab.active;
    const ink = selected ? f.t.foreground : f.t.muted;

    if (!f.wide) {
      return centered(railCell(f, el, selected, tab.status)
        .tooltip(tab.zoomed ? `${name} · zoomed` : name)
        .child(programIcon(lead, ink)));
    }

    // ml 43 + pl 8 puts the icon under the space's name.
    return el.h(28).flex_none().ml(43).pl(8).pr(6).gap(7).items_center().rounded(7).text_size(12.5).cursor_pointer()
      .text_color(ink)
      .when(selected, (e) => e.bg(f.t.selected).font_medium())
      .when(!selected, (e) => e.hover((h) => h.bg(f.t.hover)))
      .tooltip(name)
      .child(programIcon(lead, ink))
      .child(div().flex_1().min_w(0).truncate().child(name))
      .when(tab.zoomed || speaks(tab.status), (e) => e.child(h_flex().flex_none().gap(4).items_center()
        .when(tab.zoomed, (marks) => marks.child(svg("mods/pane/unzoom.svg").size(12).flex_none().text_color(f.t.accent)))
        .when(speaks(tab.status), (marks) => marks.child(indicator(f, tab.status)))));
  }

  /** The list's direct children, and the place among them of the selected tab (else the active space).
   *  @param {Frame} f @param {SpaceInfo[]} list */
  rows(f, list) {
    /** @type {Element[]} */
    const rows = [];
    let at = -1, target = "";
    if (!list.length) rows.push(emptyRow(f));
    else for (const [machine, mine] of byMachine(list)) {
      if (machine !== undefined) rows.push(machineHeading(f, machine));
      for (const s of mine) {
        if (s.active) { at = rows.length; target = `space ${s.id}`; }
        rows.push(this.spaceRow(f, s));
        // A saved fold waits for the wide list: the rail shows only the active space's tabs.
        if (!s.active && !(f.wide && this.open[s.id])) continue;
        for (const tab of s.tabs) {
          if (s.active && tab.active) { at = rows.length; target = `tab ${tab.id}`; }
          rows.push(this.tabRow(f, s, tab));
        }
      }
    }
    return { rows, at, target };
  }

  /** Scrolls to the selection when it, its place or the room for it changes, and never otherwise.
   *  @param {number} at @param {string} target @param {boolean} wide @param {number} zoom */
  reveal(at, target, wide, zoom) {
    if (at < 0) { this.revealed = null; return; }
    const next = JSON.stringify([target, at, wide, zoom, this.size, this.viewport]);
    if (next === this.revealed) return;
    this.revealed = next;
    this.scroll.scroll_to_item(at);
  }

  render() {
    const t = /** @type {Theme} */ (theme());
    const zoom = Number(settings().zoom) || 1;
    const wide = (this.size.width ? this.size.width / zoom : INITIAL_WIDTH) >= WIDE;
    const w = window();
    const list = spaces();
    setAgentOrder(agents().map((a) => a.address));
    const frame = { t, wide, still: layoutOptions().reduce_motion === true, leads: leadPanes(panes()), colors: spaceColors(list) };
    const { rows, at, target } = this.rows(frame, list);
    this.reveal(at, target, wide, zoom);

    const newSpace = plusButton(t, "space-new", "New space", 26, 15, () => run("space.new"));
    const heading = h_flex().id("space-heading").h(30).flex_none().items_center();
    return v_flex().id("root").size_full().min_h(0).bg(t.chrome)
      // Clear of the window buttons, which don't zoom.
      .pt(w?.platform === "macos" && !w.fullscreen ? 46 / zoom : 8)
      .on_size_change((size, cx) => this.measured("size", size, cx))
      .child(wide
        ? heading.mx(8).px(8).justify_between().text_size(11.5).font_medium().text_color(t.dim).child("Spaces").child(newSpace)
        : heading.justify_center().child(newSpace))
      .child(v_flex().id("tree").flex_1().min_h(0).px(wide ? 8 : 0)
        .overflow_y_scrollbar().mode("hover").track_scroll(this.scroll)
        .on_size_change((size, cx) => this.measured("viewport", size, cx))
        .children(rows));
  }
}
