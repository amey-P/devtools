// The minimal layout's sidebar, after Herdr's own sheet sidebar, with each open space's tabs directly under it.
// Below WIDE it is a rail: an avatar per space, the shown space's tabs as program icons under it.
// A line branches from a space to its tabs, and a split tab has a bar per pane under its icon.
// Once Herdr knows another machine, spaces sit under a heading per machine, which says how it is.
// The list is one flat run of rows, because Herdr can only scroll to a direct child.

import { View, div, svg, image } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { spaces, machines, agents, panes, run, hc, openOverlay, theme, window, settings, shared, setShared, checking, setAgentOrder, layoutOptions } from "herdr";

/** @import { Theme } from "./types" */
/** @import { SpaceInfo, TabInfo, PaneInfo, Status } from "herdr" */
/** @import { Color, Element, Context, AsyncContext, MouseButtonEvent, Task } from "gpui-kit" */
/** What one draw reads once and every row needs.
 *  @typedef {{ all: PaneInfo[], lead: PaneInfo }} TabPanes
 *  @typedef {{ name: string, state: string, why: string, temporary: boolean }} Machine one from `hc machine ls`, "" where it says nothing
 *  @typedef {"loading" | "ready" | "unavailable" | undefined} Layout a machine's layout document, if it has one yet
 *  @typedef {{ word: string, sign: string, act?: boolean }} Condition how a machine is: in words, as a compact sign, and whether the person must act
 *  @typedef {{ t: Theme, width: number, wide: boolean, still: boolean, panes: Map<string, TabPanes>, colors: Record<string, string> }} Frame */

const WIDE = 160;
// Wide, but too narrow to spell a machine's state.
const WORDS = 220;
const INITIAL_WIDTH = 248;
const MACHINES_EVERY = 15000;
const MACHINE_ROW = 26;
const NOTE_ROW = 28;

// The branch from a space to its tabs, px from a row's left edge: `x` the stem, `end` where an arm stops,
// `height` a tab's row, `space` the space's, `top` where the space's own stem starts.
const RAIL_BRANCH = { x: 1, height: 26, space: 26, top: 13, end: { space: 7, tab: 6 } };
const WIDE_BRANCH = { x: 37, height: 28, space: 30, top: 23, end: { space: 37, tab: 43 } };
// A split tab's pane bars under its icon; past SHOWN panes, a plus stands for the rest.
const ICON = 14;
const BAR = 3;
const PLUS = 5;
const SHOWN = 4;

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

/** Each tab's panes in order, and the one that stands for it: its first agent, else its first pane.
 *  @param {PaneInfo[]} list */
function tabPanes(list) {
  /** @type {Map<string, TabPanes>} */
  const tabs = new Map();
  for (const pane of list) {
    const tab = tabs.get(pane.tab);
    if (!tab) { tabs.set(pane.tab, { all: [pane], lead: pane }); continue; }
    tab.all.push(pane);
    if (!tab.lead.program?.agent && pane.program?.agent) tab.lead = pane;
  }
  return tabs;
}

// ---- small elements ----

/** @param {unknown} _e @param {Context} cx */
const stop = (_e, cx) => cx.stop_propagation();

/** A button inside a row or the heading: its press and click go no further.
 *  @param {Theme} t @param {string} id @param {string} name @param {() => void} action */
function plusButton(t, id, name, action) {
  return h_flex().id(id).size(26).flex_none().items_center().justify_center().rounded(7)
    .text_color(t.dim).hover((s) => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
    .tooltip(name).accessibility_label(name)
    .on_mouse_down("left", stop)
    .on_click((_e, cx) => { cx.stop_propagation(); action(); })
    .child(svg("mods/workspace-chrome/plus.svg").size(15));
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
  return div().size(ICON).flex_none().child(glyph);
}

/** One bar per pane, centred under the icon; the focused one (-1: none) is taller.
 *  @param {Theme} t @param {number} count @param {number} focus */
function paneBars(t, count, focus) {
  const bars = Math.min(count, SHOWN), more = count > SHOWN;
  const gap = more ? 1 : 2;
  const width = bars * BAR + (bars - 1) * gap + (more ? gap + PLUS : 0);
  const strip = h_flex().absolute().top(16).left(more ? -3 : (ICON - width) / 2).w(width).h(4).gap(gap).items_center();
  for (let i = 0; i < bars; i++) {
    strip.child(div().w(BAR).h(i === focus ? 4 : 2).flex_none().rounded(1).bg(i === focus ? t.foreground : t.muted));
  }
  if (more) {
    strip.child(div().relative().size(PLUS).flex_none()
      .child(div().absolute().left(0).top(2).w(PLUS).h(1).bg(t.muted))
      .child(div().absolute().left(2).top(0).w(1).h(PLUS).bg(t.muted)));
  }
  return strip;
}

/** What each pane is, in order, for a tab's tooltip and accessibility label. Focus is only said of the shown tab.
 *  @param {PaneInfo[]} list @param {boolean} shown */
const describePanes = (list, shown) => list.map((pane, i) => {
  const program = pane.program?.name ?? pane.mod ?? "Terminal";
  const words = [`${i + 1} ${pane.name && pane.name !== program ? `${pane.name} (${program})` : program}`];
  if (shown && pane.focused) words.push("focused");
  if (speaks(pane.status)) words.push(pane.status);
  return words.join(", ");
});

/** @param {number} n @param {string} noun */
const counted = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** A row's piece of the branch. The space's row starts it; each tab's takes it in and, but for the last, on.
 *  @param {Theme} t @param {Element} row @param {typeof RAIL_BRANCH} g @param {"space" | "tab"} kind @param {boolean} [last] */
function branch(t, row, g, kind, last) {
  const mid = g.height / 2;
  const [top, height] = kind === "tab" ? [0, last ? mid + 1 : g.height] : [g.top, g.space - g.top];
  /** @param {number} x @param {number} y @param {number} w @param {number} h */
  const line = (x, y, w, h) => div().absolute().left(x).top(y).w(w).h(h).bg(t.dim);
  row.child(line(g.x, top, 1, height));
  // The wide space's stem drops from under its mark: it needs no arm.
  if (g.end[kind] > g.x + 1) row.child(line(g.x + 1, mid, g.end[kind] - g.x - 1, 1));
}

/** @param {Theme} t @param {Element} el @param {boolean} selected */
const surface = (t, el, selected) => el
  .when(selected, (e) => e.bg(t.selected))
  .when(!selected, (e) => e.hover((s) => s.bg(t.hover)));

/** A 32 wide rail cell, with its status in the corner.
 *  @param {Frame} f @param {Element} el @param {Status | null} status */
function railCell(f, el, status) {
  return el.relative().w(32).h(RAIL_BRANCH.height).flex_none().items_center().cursor_pointer()
    .when(speaks(status), (e) => e.child(h_flex().absolute().top(1).right(0).size(8).items_center().justify_center()
      .child(indicator(f, status, 8))));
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

/** @param {Frame} f @param {Layout[]} layouts */
function emptyRow(f, layouts) {
  const text = layouts.includes("loading") ? "Loading…" : "No spaces yet";
  const row = h_flex().id("tree-empty").h(NOTE_ROW).flex_none().items_center().text_size(12).text_color(f.t.dim);
  if (!f.wide) return centered(row.w(32).justify_center().tooltip(text).child("…"));
  return row.px(8).child(div().min_w(0).truncate().child(text));
}

// ---- machines ----

/** The machines added to Herdr, or null if it couldn't say. @returns {Promise<Machine[] | null>} */
async function knownMachines() {
  try {
    const { code, stdout } = await hc(["machine", "ls", "--json"]);
    const list = code === 0 ? JSON.parse(stdout).machines : null;
    if (!Array.isArray(list) || !list.every((m) => typeof m?.name === "string" && m.name)) return null;
    return list.map(({ name, state, why, temporary }) => ({
      name, state: typeof state === "string" ? state : "", why: typeof why === "string" ? why : "", temporary: Boolean(temporary),
    }));
  } catch {
    return null;
  }
}

/** What of a lookup can change a draw. Temporary machines only by name: it keeps them out of the headings.
 *  @param {Machine[]} list */
const summary = (list) => JSON.stringify([
  list.filter((m) => !m.temporary).map((m) => [m.name, m.state, m.why]).sort(),
  list.filter((m) => m.temporary).map((m) => m.name).sort(),
]);

// As in Herdr's sheet-side.
/** @param {Machine} machine */
const rebuilt = (machine) => machine.state === "unreachable" && /^a different core answers there \("[^"]+"\)$/.test(machine.why);

/** What `hc` says of a machine that isn't connected, or null. @param {Machine | undefined} machine
 *  @returns {Condition | null} */
function trouble(machine) {
  if (!machine?.state || machine.state === "connected") return null;
  if (rebuilt(machine)) return { word: "rebuilt", sign: "!", act: true };
  if (machine.state === "needs_login") return { word: "needs login", sign: "!", act: true };
  if (machine.state === "unreachable") return { word: "unreachable", sign: "minus" };
  return { word: machine.state.replace(/_/g, " "), sign: "?" };
}

/** The first that applies of what `hc` says and how the layout is. Only a connected machine can be ready.
 *  @param {string | null} name @param {Machine | undefined} machine @param {Layout} layout @param {boolean} failed
 *  @returns {Condition} */
function condition(name, machine, layout, failed) {
  if (name !== null) {
    if (failed) return { word: "status unavailable", sign: "?" };
    const wrong = trouble(machine);
    if (wrong) return wrong;
  }
  const connected = name === null || machine?.state === "connected";
  if (layout === "loading" || (name !== null && connected && !layout)) return { word: "loading", sign: "clock" };
  if (layout === "unavailable") return { word: "layout unavailable", sign: "minus" };
  return connected && layout === "ready" ? { word: "connected", sign: "check" } : { word: "unknown", sign: "?" };
}

/** The 12 px compact sign: an icon, or ! or ?. @param {string} sign @param {Color} color */
function stateSign(sign, color) {
  const box = h_flex().size(12).flex_none().items_center().justify_center().text_color(color);
  return sign === "!" || sign === "?"
    ? box.child(div().text_size(12).font_semibold().child(sign))
    : box.child(svg(`mods/workspace-chrome/${sign}.svg`).size(12).text_color(color));
}

/** A part of a heading, explained on hover and aloud. With an action it is a button, and keeps its press and click.
 *  @param {Theme} t @param {Element} el @param {string[]} about
 *  @param {{ says: string, run: (cx: Context) => void }} [action] */
function explained(t, el, about, action) {
  const parts = action ? [...about, action.says] : about;
  const part = el.tooltip(parts.join(" · ")).accessibility_label(parts.join(", ")).role(action ? "button" : "label");
  if (!action) return part;
  return part.cursor_pointer().hover((s) => s.bg(t.hover))
    .on_mouse_down("left", stop)
    .on_click((_e, cx) => { cx.stop_propagation(); action.run(cx); });
}

const URGENCY = ["working", "done", "blocked"];
/** The most urgent status among spaces, or null. @param {SpaceInfo[]} list */
const mostUrgent = (list) => list.reduce((/** @type {Status | null} */ top, s) =>
  URGENCY.indexOf(s.status ?? "") > URGENCY.indexOf(top ?? "") ? s.status : top, null);

/** Spaces under a heading per machine, once there is another: this computer, then the others by name, with or
 *  without spaces. A temporary machine is there only for a space on it, as in Herdr.
 *  @param {SpaceInfo[]} list @param {Machine[]} known @param {{ name: string | null }[]} layouts
 *  @returns {[string | null | undefined, SpaceInfo[]][]} */
function byMachine(list, known, layouts) {
  const temporary = new Set(known.filter((m) => m.temporary).map((m) => m.name));
  const added = [...known, ...layouts].map((m) => m.name).filter((name) => !temporary.has(name));
  const remote = [...new Set([...added, ...list.map((s) => s.machine)].filter((name) => typeof name === "string"))].sort();
  if (!remote.length) return [[undefined, list]];
  return [null, ...remote].map((m) => [m, list.filter((s) => (s.machine ?? null) === m)]);
}

/** The choices saved under a key (`open`: spaces, `machines.folded`: machines), ignoring anything that isn't one.
 *  @param {string} key @returns {Record<string, boolean>} */
function savedChoices(key) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).filter(([, v]) => typeof v === "boolean"));
  } catch {
    return {};
  }
}

export default class SpaceTree extends View {
  /** @param {unknown} _props @param {AsyncContext} cx */
  init(_props, cx) {
    this.open = savedChoices("open");
    this.foldedMachines = savedChoices("machines.folded");
    /** The last successful lookup, and whether the latest one failed. @type {Machine[]} */
    this.known = [];
    this.failed = false;
    /** The repeating lookup, while the window shows. @type {Task | null} */
    this.timer = null;
    this.scroll = ScrollHandle.new();
    /** The root's and the scroll area's last measured sizes, window px. */
    this.size = { width: 0, height: 0 };
    this.viewport = { width: 0, height: 0 };
    /** What was last scrolled into view, and where and at what size. @type {string | null} */
    this.revealed = null;
    this.watchMachines(cx);
  }

  /** Looks now and then every while, only as long as the window shows. @param {Context} cx */
  watchMachines(cx) {
    if (checking()) return;
    if (window()?.visible !== true) { this.unwatchMachines(); return; }
    if (this.timer) return;
    this.timer = cx.timer.every(MACHINES_EVERY, (/** @type {AsyncContext} */ own) => {
      if (window()?.visible === true) this.refreshMachines(own);
      else this.unwatchMachines();
    });
    this.refreshMachines(cx);
  }

  unwatchMachines() {
    this.timer?.cancel();
    this.timer = null;
  }

  /** Asks how the machines are, unless still asking. A failure keeps the last answer. @param {Context} cx */
  refreshMachines(cx) {
    if (this.asking) return;
    this.asking = true;
    cx.spawn(async (/** @type {AsyncContext} */ own) => {
      try {
        const found = await knownMachines();
        const known = found ?? this.known;
        const changed = !found !== this.failed || summary(known) !== summary(this.known);
        this.known = known;
        this.failed = !found;
        // Hidden, the next draw finds it here.
        if (changed && window()?.visible === true) own.notify();
      } finally {
        this.asking = false;
      }
    });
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

  /** @param {string} key a machine's name, "" for this computer */
  isFolded(key) {
    return Object.hasOwn(this.foldedMachines, key) && this.foldedMachines[key];
  }

  /** @param {string} key @param {Context} cx */
  toggleMachine(key, cx) {
    // A computed key in a literal is always an own one, whatever the machine is called.
    this.foldedMachines = { ...this.foldedMachines, [key]: !this.isFolded(key) };
    try { localStorage.setItem("machines.folded", JSON.stringify(this.foldedMachines)); } catch {}
    cx.notify();
  }

  /** @param {Frame} f @param {string | null} name null: this computer @param {SpaceInfo[]} mine
   *  @param {Layout} layout @param {boolean} folded */
  machineHeading(f, name, mine, layout, folded) {
    const { t } = f;
    const suffix = name === null ? "local" : `remote-${name}`;
    const title = name ?? "This computer";
    const machine = this.known.find((m) => m.name === name);
    const { word, sign, act } = condition(name, machine, layout, this.failed);
    const ready = sign === "check";
    const hidden = folded ? mine.filter((s) => !s.active) : [];
    const status = mostUrgent(hidden);
    const last = this.failed && machine?.state ? trouble(machine)?.word ?? machine.state : "";
    const about = [
      title,
      !this.failed && !ready && machine?.state === "connected" ? "connected" : "",
      word,
      ...(last ? ["last known", last] : []),
      name === null ? "" : machine?.why ?? "",
      counted(mine.length, "space"),
      folded ? `${hidden.length} hidden` : "",
      speaks(status) ? `hidden agent ${status}` : "",
    ].filter(Boolean);
    const device = svg(`mods/workspace-chrome/${name === null ? "monitor" : "server"}.svg`).size(13).flex_none().text_color(t.muted);
    const color = ready ? t.ansi2 : act ? t.accent : t.muted;
    const settingsPage = act ? { says: "Open Settings > Machines", run: () => run("app.settings", { section: "machines" }) } : undefined;

    if (!f.wide) {
      const cell = h_flex().id(`machine-${suffix}`).w(32).h(MACHINE_ROW).flex_none().items_center().justify_center()
        .gap(3).rounded(6).child(device).child(stateSign(sign, color));
      return centered(explained(t, cell, about, settingsPage));
    }

    const foldable = mine.some((s) => !s.active);
    const target = h_flex().id(`machine-fold-${suffix}`).flex_1().min_w(0).h_full().items_center().gap(6).rounded(7)
      .child(h_flex().w(16).flex_none().items_center().justify_center().text_color(t.dim)
        .when(foldable, (el) => el.child(svg(`mods/workspace-chrome/chevron-${folded ? "right" : "down"}.svg`).size(12))))
      .child(h_flex().w(15).flex_none().items_center().justify_center().child(device))
      .child(h_flex().flex_1().min_w(0).gap(4).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11.5).font_medium().text_color(t.muted).child(title))
        .when(speaks(status), (el) => el.child(h_flex().w(12).flex_none().justify_center()
          .child(indicator(f, /** @type {Status} */ (status))))));
    const fold = foldable ? {
      says: folded ? "Expand hidden spaces" : "Collapse inactive spaces",
      run: (/** @type {Context} */ cx) => this.toggleMachine(name ?? "", cx),
    } : undefined;

    const area = h_flex().id(`machine-state-${suffix}`).ml(6).h(MACHINE_ROW).flex_none().items_center().rounded(7);
    let state;
    if (ready) state = area.w(12).justify_center().child(stateSign(sign, color));
    else if (f.width < WORDS) state = area.w(26).justify_center().child(stateSign(sign, color));
    else {
      state = area.min_w(26).max_w(80).justify_end().text_size(11).text_color(color)
        .child(div().min_w(0).truncate().child(word));
    }

    return h_flex().id(`machine-${suffix}`).h(MACHINE_ROW).flex_none().px(8).items_center()
      .child(explained(t, target, about, fold))
      .child(explained(t, state, about, settingsPage))
      .when(ready, (el) => el.child(plusButton(t, `machine-new-${suffix}`, `New space on ${name ?? "this computer"}`,
        () => run("space.new", { machine: name ?? "" })).role("button")));
  }

  /** @param {Frame} f @param {SpaceInfo} s @param {boolean} open */
  chevron(f, s, open) {
    return h_flex().id(`chev-${s.id}`).w(16).h_full().flex_none().items_center().justify_center().text_color(f.t.dim)
      .when(!s.active, (el) => el.cursor_pointer().hover((h) => h.text_color(f.t.foreground))
        .role("button").accessibility_label(`${open ? "Collapse" : "Expand"} ${s.name}`))
      .on_mouse_down("left", stop)
      .on_click((_e, cx) => { cx.stop_propagation(); if (!s.active) this.toggle(s.id, cx); })
      .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(12));
  }

  /** @param {Frame} f @param {SpaceInfo} s @param {boolean} open whether its tabs are listed */
  spaceRow(f, s, open) {
    const menu = () => openOverlay({ mod: "sheet-side", kind: "popup", width: 216, height: 260, props: { menu: "space", space: s.id } });
    const el = pressable(h_flex().id(`space-${s.id}`), "space", s.id, menu).role("button").accessibility_label([
      `Space ${s.name}`, s.machine ?? "this computer", s.active && "active", open ? "expanded" : "collapsed",
      counted(s.tabs.length, "tab"), !open && speaks(s.status) && s.status,
    ].filter(Boolean).join(", "));
    const emoji = EMOJI.exec(s.name)?.[0];
    const color = f.colors[s.id];
    // The shown tab takes the highlight; the shown space only when it has none.
    const selected = s.active && !s.tabs.some((tab) => tab.active);
    const branches = open && s.tabs.length > 0;

    if (!f.wide) {
      const fill = STRONG[color ?? PALETTE[0]] || colorFill(f.t, color);
      const ink = isHex(fill) && !Object.values(STRONG).includes(fill) && luminance(fill) > 0.18 ? "#1b1b1b" : "#ffffff";
      const avatar = h_flex().size(18).flex_none().rounded(5).bg(fill).items_center().justify_center()
        .text_size(10.5).font_bold().text_color(ink)
        .child(emoji ?? [...s.name.trim()][0]?.toUpperCase() ?? "?");
      const cell = surface(f.t, railCell(f, el, s.active ? null : s.status), selected)
        .justify_center().rounded(6).tooltip(s.name).child(avatar);
      if (branches) branch(f.t, cell, RAIL_BRANCH, "space");
      return centered(cell);
    }

    const row = surface(f.t, el, selected)
      .relative().h(WIDE_BRANCH.space).flex_none().px(8).gap(6).items_center().rounded(7).text_size(13).cursor_pointer()
      .text_color(s.active ? f.t.foreground : f.t.muted)
      .when(s.active, (e) => e.font_medium())
      .child(this.chevron(f, s, open))
      .child(h_flex().w(15).flex_none().items_center().justify_center()
        .child(emoji ? div().text_size(13).child(emoji) : div().size(9).rounded(3).bg(colorFill(f.t, color))))
      .child(div().id(`space-name-${s.id}`).flex_1().min_w(0).truncate().tooltip(s.name)
        .child(emoji ? s.name.slice(emoji.length).trimStart() : s.name))
      .when(s.active, (e) => e.child(plusButton(f.t, "tab-new", "New tab",
        () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))))
      .when(!open && speaks(s.status), (e) => e.child(indicator(f, s.status)));
    if (branches) branch(f.t, row, WIDE_BRANCH, "space");
    return row;
  }

  /** @param {Frame} f @param {SpaceInfo} s @param {TabInfo} tab @param {boolean} last */
  tabRow(f, s, tab, last) {
    const menu = () => openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: tab.id, space: s.id } } });
    const { all = [], lead } = f.panes.get(tab.id) ?? {};
    const name = label(tab, lead);
    const selected = s.active && tab.active;
    const ink = selected ? f.t.foreground : f.t.muted;

    const count = Number.isInteger(tab.panes) && tab.panes >= 0 ? tab.panes : all.length;
    const split = count > 1;
    // While the tab and the pane list disagree, neither focus nor the panes themselves can be told.
    const known = count === all.length;
    const focused = selected && known ? all.filter((pane) => pane.focused) : [];
    const details = known ? describePanes(all, selected) : [];
    const state = speaks(tab.status) && tab.status;
    const tooltip = split
      ? [name, state, tab.zoomed && "zoomed", `${count} panes`, ...details.slice(0, SHOWN),
        details.length > SHOWN && `+${details.length - SHOWN} more`].filter(Boolean).join(" · ")
      : tab.zoomed && !f.wide ? `${name} · zoomed` : name;
    const spoken = [[`Space ${s.name}`, `tab ${name}`, selected && "selected", tab.zoomed && "zoomed", state,
      counted(count, "pane")].filter(Boolean).join(", "), ...details].join("; ");

    const el = pressable(h_flex().id(`tab-${tab.id}`), "tab", tab.id, menu)
      .role("button").accessibility_label(spoken).tooltip(tooltip);
    const icon = programIcon(lead, ink).when(split, (i) => i.relative().mb(4)
      .child(paneBars(f.t, count, focused.length === 1 ? all.indexOf(focused[0]) : -1)));

    if (!f.wide) {
      const cell = railCell(f, el, tab.status)
        .child(surface(f.t, h_flex(), selected).ml(6).w(26).h(24).pl(4).items_center().rounded(6).child(icon));
      branch(f.t, cell, RAIL_BRANCH, "tab", last);
      return centered(cell);
    }

    // ml 43 + pl 8 puts the icon under the space's name.
    const panel = surface(f.t, h_flex(), selected)
      .ml(43).flex_1().min_w(0).h(WIDE_BRANCH.height).px(8).gap(6).items_center().rounded(7)
      .when(selected, (e) => e.font_medium())
      .child(icon)
      .child(div().flex_1().min_w(0).truncate().child(name))
      .when(tab.zoomed || speaks(tab.status), (e) => e.child(h_flex().flex_none().gap(4).items_center()
        .when(tab.zoomed, (marks) => marks.child(svg("mods/pane/unzoom.svg").size(12).flex_none().text_color(f.t.accent)))
        .when(speaks(tab.status), (marks) => marks.child(indicator(f, tab.status)))));
    const row = el.relative().h(WIDE_BRANCH.height).flex_none().items_center().text_size(12.5).cursor_pointer()
      .text_color(ink).child(panel);
    branch(f.t, row, WIDE_BRANCH, "tab", last);
    return row;
  }

  /** The list's direct children, the place among them of the selected tab (else the active space), and the height
   *  of the rows above it.
   *  @param {Frame} f @param {SpaceInfo[]} list */
  rows(f, list) {
    /** @type {Element[]} */
    const rows = [];
    let at = -1, above = 0, height = 0, target = "";
    /** @param {Element} row @param {number} h */
    const push = (row, h) => { rows.push(row); height += h; };
    /** @param {string} what the next row */
    const select = (what) => { at = rows.length; above = height; target = what; };
    const g = f.wide ? WIDE_BRANCH : RAIL_BRANCH;
    const layouts = machines();
    const groups = byMachine(list, this.known, layouts);
    if (groups[0][0] === undefined && !list.length) push(emptyRow(f, layouts.map((m) => m.layout)), NOTE_ROW);
    for (const [machine, mine] of groups) {
      // As with a space's tabs, a saved fold waits for the wide list, and never hides the shown space.
      const folded = f.wide && machine !== undefined && this.isFolded(machine ?? "") && mine.some((s) => !s.active);
      if (machine !== undefined) {
        const layout = layouts.find((m) => m.name === machine)?.layout;
        push(this.machineHeading(f, machine, mine, layout, folded), MACHINE_ROW);
      }
      for (const s of folded ? mine.filter((s) => s.active) : mine) {
        if (s.active) select(`space ${s.id}`);
        // A saved fold waits for the wide list: the rail shows only the active space's tabs.
        const open = s.active || (f.wide && Boolean(this.open[s.id]));
        push(this.spaceRow(f, s, open), g.space);
        if (!open) continue;
        for (const [i, tab] of s.tabs.entries()) {
          if (s.active && tab.active) select(`tab ${tab.id}`);
          push(this.tabRow(f, s, tab, i === s.tabs.length - 1), g.height);
        }
      }
    }
    return { rows, at, above, target };
  }

  /** Scrolls to the selection when it, its place or the room for it changes, and never otherwise.
   *  @param {number} at @param {number} above @param {string} target @param {boolean} wide @param {number} zoom */
  reveal(at, above, target, wide, zoom) {
    if (at < 0) { this.revealed = null; return; }
    const next = JSON.stringify([target, at, above, wide, zoom, this.size, this.viewport]);
    if (next === this.revealed) return;
    this.revealed = next;
    this.scroll.scroll_to_item(at);
  }

  /** @param {Context} cx */
  render(cx) {
    this.watchMachines(cx);
    const t = /** @type {Theme} */ (theme());
    const zoom = Number(settings().zoom) || 1;
    const width = this.size.width ? this.size.width / zoom : INITIAL_WIDTH;
    const wide = width >= WIDE;
    const w = window();
    const list = spaces();
    setAgentOrder(agents().map((a) => a.address));
    const frame = { t, width, wide, still: layoutOptions().reduce_motion === true, panes: tabPanes(panes()), colors: spaceColors(list) };
    const { rows, at, above, target } = this.rows(frame, list);
    this.reveal(at, above, target, wide, zoom);

    const newSpace = plusButton(t, "space-new", "New space", () => run("space.new"));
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
