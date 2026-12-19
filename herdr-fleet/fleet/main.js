// Fleet: every Herdr agent and sub-agent on one canvas, from one level higher.
// Agents are free cards; arrows run from parent to child and, dashed, between agents that message
// each other. Each space is a faint area behind its cards. The selected card opens in place into
// the agent's full dossier. ctrl-shift-a (mod.open {name: "fleet"}) toggles the window: mod.json
// opens it as one, and opening it again closes it. Drag empty canvas (or scroll) to pan, drag a
// card to move it (it stays moved), drag the header to move the window.
//
// Messages: herdr-core types each `hc send` into the receiver as <hc from="…">…</hc>, so when an
// agent's turn counter moves Fleet reads its screen (`hc read`) and keeps what it finds (messages.js).
// Activity: each agent's state changes, recorded while the window is open (and dated by status_ms
// when first seen), drawn as a braille sparkline on its card (activity.js).

import { View, div, PathBuilder } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { terminals, agents, spaces, panes, machines, run, hc, home, theme, props, closeOverlay, nextCommand, settings, checking } from "herdr";
import { buildTree, displayedState, census, taskOf, flagsOf, nameOf, agentsIn, matches } from "./tree.js";
import { dossier as dossierModel } from "./dossier.js";
import { FS, FONT, term, FAST, SOFT, SETTLE, alpha, track, label, tag, pad2, duration, clock, clean, icon, ink, glyph, meter, button, spark, ic, palette } from "./ui.js";
import { parseHc, merge, edges as messageEdges } from "./messages.js";
import { layoutCanvas, layoutSpace, spacesOf, parentCurve, messageCurve, arrowhead, elbow, heat, nearest, MARGIN, OPEN_W, CARD_W, CARD_H, STUB_CHIP_GAP, STUB_CHIP_H, STUB_MAX_W } from "./graph.js";
import { record } from "./activity.js";

/** @typedef {import("./types").Theme} Theme */
/** @typedef {import("./types").Node} Node */
/** @typedef {import("./types").Term} Term */
/** @typedef {import("./types").Message} Message */
/** @typedef {import("./types").CanvasNode} CanvasNode */
/** @typedef {import("./types").OpenRect} OpenRect */
/** @typedef {import("gpui-kit").Element} Element */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").Color} Color */
/** @typedef {import("gpui-shell").TransitionPolicy} TransitionPolicy */
/** @typedef {import("gpui-shell").SpringPolicy} SpringPolicy */
/** @typedef {{ scoped: boolean, space?: string, hadSpacePan?: boolean, spacePan?: { x: number, y: number } | null, pan?: { x: number, y: number }, panned?: boolean }} RevealPan */
/** @typedef {{ label: string, value: string, tip?: string }} DossierField */
/** @typedef {ReturnType<typeof dossierModel>} Dossier */

const HEADER = 38;
const FOOTER = 26;
const RAIL_W = 184;
/** Below this logical width the footer swaps to a compact key hint so z and esc stay visible. */
const COMPACT_HINT_W = 1080;
/** Legend flow row metrics: one text/icon row is 16px high with 4px row gaps and 4px vertical padding. */
const LEGEND_ROW_H = 16;
const LEGEND_GAP_Y = 4;
const LEGEND_PAD_Y = 4;
const LEGEND_PAD_X = 14;
/** Below this logical width the legend edge items collapse to icon-only items with tooltips. */
const COMPACT_LEGEND_W = 720;
/** Bottom inset reserved inside the unscoped canvas for the empty-spaces tray. */
const EMPTY_TRAY_LANE = 26;
/** Below this logical width header/footer chrome switches to its tightest compact copy. */
const TINY_CHROME_W = 440;
/** Border width on card tiles so keyboard focus has a drawable ring around the inset summary. */
const TILE_BORDER = 2;
/** Below this logical width secondary counters only render when they fit the estimated header budget. */
const HEADER_FULL_W = 760;
/** Safety margin (px) reserved in dynamic header/footer fit estimates. */
const CHROME_SAFETY = 6;
/** Narrow scoped dossiers compact their header/actions/padding below this width (covers 520 scoped). */
const COMPACT_DOSSIER_W = 320;
/** Help overlays use the compact single-text rows at this width (or overlay width <=260). */
const COMPACT_HELP_W = 260;
/** Narrow scoped dossier message rows stack vertically below this dossier width. */
const STACK_MESSAGES_W = 240;
/** Card tag row width budget for collapsing excess tags into +N. */
const CARD_TAG_ROW_W = 224;
/** Bounded width for a card's qualified address so the display name keeps usable width. */
const CARD_ADDR_MAX_W = 128;
/** Below this footer width controls switch to single key labels to keep the committed pill readable. */
const SHORT_CONTROLS_W = 520;

/** Conservative mono text width for the legend row height estimate. @param {string} s @param {number} [size] */
function monoTextW(s, size = FS.micro) {
  let w = 0;
  for (const ch of String(s)) w += (ch === "\u200a" ? 0.17 : ch === " " ? 0.34 : 0.62) * size;
  return w;
}

/** Clip text to a conservative mono width, keeping the full value for a tooltip. @param {string} text @param {number} maxW @param {number} [size] */
function fitMono(text, maxW, size = FS.micro) {
  const s = String(text ?? "");
  if (monoTextW(s, size) <= maxW) return s;
  const ell = "…";
  const ellW = monoTextW(ell, size);
  if (maxW <= ellW) return ell;
  let out = "";
  let w = 0;
  for (const ch of s) {
    const cw = monoTextW(ch, size);
    if (w + cw + ellW > maxW) break;
    out += ch;
    w += cw;
  }
  return `${out}${ell}`;
}

/** Herdr's app zoom: event positions and window sizes are window px, layout is script px. */
const zoom = () => Number(settings().zoom) || 1;

/** The space nodes of the tree, in order (machines flattened). @param {Node[]} roots @returns {Node[]} */
function spaceNodes(roots) {
  /** @type {Node[]} */
  const out = [];
  /** @param {Node} n */
  const walk = (n) => { if (n.kind === "space") out.push(n); else if (n.kind === "machine") n.children.forEach(walk); };
  roots.forEach(walk);
  return out;
}

/** @param {number} blocked @param {number} error */
const urgencyLabel = (blocked, error) => `${blocked} needs input · ${error} error${error === 1 ? "" : "s"}`;

/** Read one stored JSON value; malformed JSON returns undefined. @param {string} key */
function readStored(key) {
  try { return JSON.parse(localStorage.getItem(key) ?? "null"); } catch { return undefined; }
}
/** @param {any} v @returns {v is Record<string, any>} */
const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
/** @param {any} v @returns {v is { x: number, y: number }} */
const isPoint = (v) => isPlainObject(v) && Number.isFinite(v.x) && Number.isFinite(v.y);
/** @param {any} raw @returns {Set<string>} */
function loadFolded(raw) {
  return new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : []);
}
/** @param {any} raw @returns {boolean} */
const loadFlag = (raw) => (typeof raw === "boolean" ? raw : false);
/** @param {any} raw @returns {Record<string, number>} */
function loadEnded(raw) {
  /** @type {Record<string, number>} */
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [k, v] of Object.entries(raw)) if (Number.isFinite(v)) out[k] = v;
  return out;
}
/** @param {any} raw @returns {Message[]} */
function loadLog(raw) {
  if (!Array.isArray(raw)) return [];
  /** @type {Message[]} */
  const out = [];
  for (const m of raw) {
    if (!isPlainObject(m) || typeof m.id !== "string" || typeof m.to !== "string" || typeof m.text !== "string") continue;
    out.push({
      id: m.id,
      from: typeof m.from === "string" ? m.from : null,
      fromName: typeof m.fromName === "string" ? m.fromName : null,
      to: m.to,
      text: m.text,
      kind: m.kind === "note" ? "note" : "message",
      reach: typeof m.reach === "string" ? m.reach : null,
      about: typeof m.about === "string" ? m.about : null,
      at: Number.isFinite(m.at) ? m.at : 0,
    });
  }
  return out;
}
/** @param {any} raw @returns {import("./types").History} */
function loadHistory(raw) {
  if (!isPlainObject(raw)) return {};
  /** @type {import("./types").History} */
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!Array.isArray(v)) continue;
    const list = v.filter((e) => Array.isArray(e) && e.length >= 2 && Number.isFinite(e[0]) && typeof e[1] === "string")
      .map((e) => /** @type {[number, string]} */ ([e[0], e[1]]));
    if (list.length) out[k] = list;
  }
  return out;
}
/** @param {any} raw @returns {"auto" | "overview" | "space"} */
const loadMode = (raw) => (raw === "overview" || raw === "space" ? raw : "auto");
/** @param {any} raw @returns {string | null} */
const loadSpace = (raw) => (typeof raw === "string" ? raw : null);
/** @param {any} raw @returns {Record<string, { x: number, y: number }>} */
function loadSpacePans(raw) {
  /** @type {Record<string, { x: number, y: number }>} */
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [k, v] of Object.entries(raw)) if (isPoint(v)) out[k] = { x: v.x, y: v.y };
  return out;
}
/** @param {any} raw @returns {Record<string, { dx: number, dy: number }>} */
function loadMoved(raw) {
  /** @type {Record<string, { dx: number, dy: number }>} */
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (isPlainObject(v) && Number.isFinite(v.dx) && Number.isFinite(v.dy)) out[k] = { dx: v.dx, dy: v.dy };
  }
  return out;
}

export default class Fleet extends View {
  /** @param {any} _props @param {Context} cx */
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    /** Agents whose sub-agents are folded away. @type {Set<string>} */
    this.folded = loadFolded(readStored("folded"));
    this.showShells = loadFlag(readStored("shells"));
    this.showFinished = loadFlag(readStored("finished"));
    /** @type {string | null} the open card; Fleet opens on the overview, with none */
    this.sel = null;
    /** The previously selected card, kept mounted for one dossier fade-out transition. @type {string | null} */
    this.prevSel = null;
    /** @type {string} */
    this.filter = "";
    /** The filter committed before the current edit, restored by Esc. @type {string} */
    this.filterPrev = "";
    this.filtering = false;
    /** Prior scoped space before a transient filter auto-switch, restored when the filter clears. @type {string | null} */
    this.filterAutoFrom = null;
    /** Whether the shortcut help overlay is open. @type {boolean} */
    this.helpOpen = false;
    /** Finished terminals from `hc ls --all` (terminals() lists live ones only). @type {Record<string, any>[]} */
    this.extra = [];
    /** When a live terminal was last seen ending, by address. @type {Record<string, number>} */
    this.ended = loadEnded(readStored("ended"));
    /** @type {Set<string> | null} */
    this.lastLive = null;
    this.home = home();
    /** @type {number} */
    this.width = 1000;
    this.height = 700;
    /** Window px from on_size_change; logical layout sizes are these over the current zoom. */
    this.winWidth = null;
    this.winHeight = null;
    /** Messages seen so far, oldest first. @type {Message[]} */
    this.log = loadLog(readStored("log"));
    /** The turn each terminal was last read at. @type {Record<string, number>} */
    this.turns = {};
    /** @type {string[]} terminals waiting to be read */
    this.queue = [];
    this.reading = 0;
    /** @type {Set<string>} terminals currently being read */
    this.readingAddrs = new Set();
    /** Failed screen reads waiting for a bounded-backoff retry. @type {Map<string, { attempts: number, nextAt: number, dueTick: number }>} */
    this.readFailures = new Map();
    /** Whether the last finished-terminal poll failed. */
    this.pollFailed = false;
    /** Count of 1s timer ticks, an alternative backoff clock when fake timers fire without wall time. */
    this.timerTicks = 0;
    /** State changes per agent. @type {import("./types").History} */
    this.history = loadHistory(readStored("history"));
    /** Where the overview is panned to. @type {{ x: number, y: number }} */
    const storedPan = readStored("pan");
    this.pan = isPoint(storedPan) ? { x: storedPan.x, y: storedPan.y } : { x: 0, y: 0 };
    /** Panned since opening? Until then an overview that fits sits centred. */
    this.panned = isPoint(storedPan);
    /** The centring offset for an overview that fits. */
    this.autoPan = { x: 0, y: 0 };
    /** True when the current pan change is automatic (eased); false for user/drag pan (1:1). */
    this.panAuto = false;
    /** Overview or one space at a time: auto picks by whether the overview fits; z pins one. @type {"auto" | "overview" | "space"} */
    this.mode = loadMode(readStored("mode"));
    /** The space shown when scoped. @type {string | null} */
    this.space = loadSpace(readStored("space"));
    this.preferredSpace = this.space;
    this.lastQuery = "";
    this.suspended = false;
    this.inspecting = false;
    this.systemOpen = readStored("inspectorSystem") === true;
    this.panelWidth = 0;
    /** @type {ReturnType<Fleet["snapshotOrigin"]> | null} */
    this.origin = null;
    /** Each space's pan, while scoped. @type {Record<string, { x: number, y: number }>} */
    this.spacePans = loadSpacePans(readStored("spacePans"));
    /** Showing one space (decided each render). */
    this.scoped = false;
    this.pickerOpen = false;
    this.picker = false;
    this.canvasWidth = this.width;
    /** Which space each agent is in. @type {Map<string, string>} */
    this.homeOf = new Map();
    /** Spaces with agents, in tree order. @type {string[]} */
    this.spaceOrder = [];
    /** A card to bring into view once the next layout exists. @type {string | null} */
    this.pendingReveal = null;
    /** Measured dossier height (logical px) for the open card. @type {{ id: string | null, h: number }} */
    this.openH = { id: null, h: 0 };
    /** Natural dossier heights measured on every tile, so the open card sizes from its measured height at once. @type {Map<string, number>} */
    this.dossierH = new Map();
    /** Dossiers that have had their first layout, so a newly opened one fades in natively. @type {Set<string>} */
    this.dossierShown = new Set();
    /** The latest layout's shared open rect for the selected card. @type {OpenRect | null} */
    this.openRect = null;
    /** Pan snapshot taken before an automatic reveal pan, restored on close/switch unless the user pans. @type {RevealPan | null} */
    this.revealPan = null;
    /** Cards someone dragged: offsets from their automatic spot. @type {Record<string, { dx: number, dy: number }>} */
    this.moved = loadMoved(readStored("moved"));
    /** A press in progress: panning, or a card being pressed or dragged. @type {any} */
    this.drag = null;
    /** The last layout, for keys and revealing. @type {CanvasNode[]} */
    this.cards = [];
    /** Stub chips in the last scoped layout, for home bounds. @type {import("./types").Stub[]} */
    this.stubs = [];
    /** Closed-layout cards for the shown space, so homePan ignores an open dossier footprint. @type {CanvasNode[]} */
    this.homeCards = [];
    /** Closed-layout stub chips for the shown space. @type {import("./types").Stub[]} */
    this.homeStubs = [];
    /** Palette tokens for the current frame, used by shared focus/a11y helpers. @type {Theme} */
    this.tokens = palette(theme());
    /** Agents in tree order, for Tab. @type {string[]} */
    this.order = [];
    /** Agent ids present in the last rendered layout. @type {Set<string>} */
    this.renderedIds = new Set();
    /** Which space each agent belongs to, from the current tree. @type {Map<string, string>} */
    this.spaceOf = new Map();
    /** Direct agent parent of each nested agent, for unfolding on navigation. @type {Map<string, string>} */
    this.parentAgentOf = new Map();
    /** @type {Node[]} */
    this.roots = [];
    /** The active repeated-jump peer group, so pressing m again cycles the original agent's peers. @type {{ origin: string, peers: string[], index: number, target: string } | null} */
    this.msgJump = null;
    /** True while jumpMessage is selecting, so its own select does not clear the peer cycle. */
    this.inJump = false;
    /** Tab-order cursor reset each render. @type {number} */
    this.tabCursor = 0;
    /** @type {Map<string, Node> | null} */
    this.byAddress = null;
    // herdr-app check renders the initial view and runs init(); guard side effects so a check
    // does not make real hc calls, start timers, or leave a pending nextCommand task.
    if (checking()) return;
    this.pollFinished(cx);
    cx.timer.every(1000, (cx) => { this.timerTicks++; this.retryReads(cx); cx.notify(); });
    cx.timer.every(10000, (cx) => this.pollFinished(cx));
    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "focus") this.handle.focus();
        cx.notify();
      }
    });
  }

  // ------------------------------------------------------------------ data

  /** @param {Context} cx */
  async pollFinished(cx) {
    try {
      const r = await hc(["ls", "--all", "--json"]);
      if (r.code !== 0) {
        if (!this.pollFailed) { this.pollFailed = true; cx.notify(); }
        return;
      }
      const j = JSON.parse(r.stdout);
      this.pollFailed = false;
      this.extra = (j.terminals ?? []).filter((/** @type {any} */ t) => t.state === "finished");
      cx.notify();
    } catch {
      if (!this.pollFailed) { this.pollFailed = true; cx.notify(); }
    }
  }

  /**
   * Queues a screen read for each agent whose turn counter moved (every agent, the first time).
   * @param {Map<string, Term>} terms @param {Context} cx
   */
  watchTurns(terms, cx) {
    for (const a of [...this.readFailures.keys()]) if (!terms.has(a)) this.readFailures.delete(a);
    for (const t of terms.values()) {
      if (!t.live || !(t.agent || t.parent) || this.turns[t.address] === t.turn) continue;
      this.turns[t.address] = t.turn;
      if (!this.queue.includes(t.address)) this.queue.push(t.address);
    }
    this.retryReads(cx);
    this.pump(cx);
  }

  /** Schedules failed reads whose bounded-backoff timer is due. @param {Context} cx */
  retryReads(cx) {
    if (!this.readFailures.size) return;
    const now = Date.now();
    for (const [addr, f] of this.readFailures) {
      if (now < f.nextAt && this.timerTicks < f.dueTick) continue;
      if (this.readingAddrs.has(addr) || this.queue.includes(addr)) continue;
      this.queue.push(addr);
    }
    this.pump(cx);
  }

  /** Records a failed read and schedules a bounded-backoff retry. @param {string} addr */
  failRead(addr) {
    const prev = this.readFailures.get(addr);
    const attempts = (prev?.attempts ?? 0) + 1;
    const delay = Math.min(30000, 1000 * 2 ** Math.min(attempts - 1, 5));
    this.readFailures.set(addr, { attempts, nextAt: Date.now() + delay, dueTick: this.timerTicks + Math.max(1, Math.ceil(delay / 1000)) });
  }

  /** Reads queued screens, three at a time, and keeps the <hc> blocks found. @param {Context} cx */
  pump(cx) {
    while (this.reading < 3 && this.queue.length) {
      const addr = this.queue.shift();
      this.reading++;
      this.readingAddrs.add(addr);
      hc(["read", addr, "--lines", "600"])
        .then((r) => {
          if (r.code !== 0) { this.failRead(addr); cx.notify(); return; }
          const hadFailure = this.readFailures.delete(addr);
          const next = merge(this.log, parseHc(r.stdout, addr, Date.now()));
          if (next !== this.log) {
            this.log = next;
            localStorage.setItem("log", JSON.stringify(next));
            cx.notify();
          } else if (hadFailure) cx.notify();
        })
        .catch(() => { this.failRead(addr); cx.notify(); })
        .finally(() => { this.reading--; this.readingAddrs.delete(addr); this.pump(cx); cx.notify(); });
    }
  }

  /** Message-capture status rows for the legend. @returns {{ key: string, text: string }[]} */
  captureStatus() {
    /** @type {{ key: string, text: string }[]} */
    const out = [];
    if (this.pollFailed) out.push({ key: "poll", text: "Finished list unavailable · retrying" });
    if (this.readFailures.size > 0) out.push({ key: "read", text: "message capture failed · retrying" });
    if (this.reading > 0 || this.queue.length > 0) out.push({ key: "scan", text: "scanning messages…" });
    if (!out.length && this.log.length === 0) out.push({ key: "empty", text: "no messages seen yet" });
    return out;
  }

  /** Stamps terminals that stopped being live since the last render. @param {Record<string, any>[]} live @param {number} now */
  trackEnded(live, now) {
    const set = new Set(live.filter((t) => t.state !== "finished").map((t) => t.address));
    let dirty = false;
    if (this.lastLive) for (const a of this.lastLive) if (!set.has(a)) { this.ended[a] = now; dirty = true; }
    for (const [a, at] of Object.entries(this.ended)) if (now - at > 86400000) { delete this.ended[a]; dirty = true; }
    this.lastLive = set;
    if (dirty) localStorage.setItem("ended", JSON.stringify(this.ended));
  }

  // ------------------------------------------------------------------ actions

  close() { closeOverlay(props()?.overlay); }

  /** Commit the filter edit: whitespace-only queries normalize to no filter. */
  commitFilterEdit() {
    if (!this.filtering) return;
    this.filtering = false;
    this.filter = this.filter.trim();
    this.lastQuery = "";
  }

  /** r and the footer relayout control: reset dragged card offsets. */
  resetMoved() {
    this.moved = {};
    localStorage.setItem("moved", "{}");
  }

  /** Focus an agent's terminal (sub-agents too: Herdr shows them as it can), then get out of the way. @param {Node | undefined} n */
  focusAgent(n) {
    if (!n?.term?.live) return;
    run("agent.focus", { terminal: n.id });
    this.close();
  }

  /** @param {Node | undefined} n */
  peek(n) { if (n?.term?.live) run("terminal.peek", { terminal: n.id }); }

  /** A headless one gets a pane. @param {Node | undefined} n */
  keep(n) { if (n?.term?.live && n.headless) run("terminal.keep", { terminal: n.id }); }

  /** @param {Node | undefined} n */
  pin(n) { if (n?.pane) run("terminal.pin", { terminal: n.id, pinned: !n.pinned }); }

  /** Only an agent with children folds; a leaf's Space is a no-op. @param {string} id */
  toggleFold(id) {
    const n = this.byAddress?.get(id);
    if (!n || n.kind !== "agent" || !n.children.some((k) => k.kind === "agent")) return;
    this.folded.has(id) ? this.folded.delete(id) : this.folded.add(id);
    localStorage.setItem("folded", JSON.stringify([...this.folded]));
  }

  /** Unfolds any folded ancestors hiding an agent before it is selected or revealed. @param {string} id */
  unfoldFor(id) {
    let changed = false;
    let p = this.parentAgentOf.get(id);
    while (p) {
      if (this.folded.delete(p)) changed = true;
      p = this.parentAgentOf.get(p);
    }
    if (changed) localStorage.setItem("folded", JSON.stringify([...this.folded]));
    return changed;
  }

  /** 0 and the home control: reset the current view to its home pan; the overview re-centres and clears stored pan. */
  resetHome() {
    if (this.scoped) {
      this.setPan(this.homePan());
      this.panAuto = true;
    } else {
      this.takeUserPan();
      this.panned = false;
      this.pan = { x: 0, y: 0 };
      this.panAuto = true;
      localStorage.removeItem("pan");
    }
  }

  /** @param {"shells" | "finished"} which */
  toggleShow(which) {
    if (which === "shells") this.showShells = !this.showShells;
    else this.showFinished = !this.showFinished;
    localStorage.setItem(which, JSON.stringify(which === "shells" ? this.showShells : this.showFinished));
  }

  /**
   * Height of the flow legend row below the rail+canvas row, for the current width, scoped
   * stub item and capture status rows. The canvas/layout viewport subtracts this row.
   * @param {boolean} [scoped]
   */
  legendRowH(scoped = this.scoped) {
    const innerW = Math.max(0, this.width - LEGEND_PAD_X * 2);
    const compact = this.width < COMPACT_LEGEND_W;
    const itemW = (/** @type {string} */ text) => (compact ? 14 : 14 + 5 + monoTextW(text));
    const widths = [itemW("parent"), itemW("message")];
    if (scoped) widths.push(itemW("another space"));
    const gapX = compact ? 10 : 14;
    let rows = 0;
    let used = 0;
    for (const w of widths) {
      const add = used > 0 ? gapX + w : w;
      if (used > 0 && used + add > innerW + 0.01) { rows++; used = w; }
      else used += add;
    }
    if (used > 0 || !widths.length) rows++;
    const statuses = this.captureStatus();
    if (statuses.length > 1) {
      // Stacked capture statuses render as one combined truncating summary row.
      rows += 1;
    } else {
      for (const s of statuses) {
        const lines = innerW > 0 ? Math.max(1, Math.ceil(monoTextW(`· ${s.text}`) / innerW)) : 1;
        rows += lines;
      }
    }
    const total = Math.max(1, rows);
    return total * LEGEND_ROW_H + Math.max(0, total - 1) * LEGEND_GAP_Y + LEGEND_PAD_Y * 2;
  }

  /** Canvas viewport height for the scoped layout, excluding the flow legend row. */
  scopeViewH() {
    return Math.max(0, this.height - HEADER - FOOTER - this.legendRowH(true));
  }

  /** Canvas viewport height for the current view, excluding the legend row and unscoped tray inset. */
  viewportH() {
    if (this.scoped) return this.scopeViewH();
    const base = Math.max(0, this.height - HEADER - FOOTER - this.legendRowH(false));
    const tray = spacesOf(this.roots).empty.length > 0 ? EMPTY_TRAY_LANE : 0;
    return Math.max(0, base - tray);
  }

  /** The default pan for a scoped space: origin, shifted to fit cards and chips, top-anchored when taller than the viewport. */
  homePan() {
    if (!this.scoped) return { x: 0, y: 0 };
    const cards = this.homeCards.length ? this.homeCards : this.cards;
    const stubs = this.homeCards.length ? this.homeStubs : this.stubs;
    if (!cards.length) return { x: 0, y: 0 };
    const vw = this.canvasWidth, vh = this.scopeViewH();
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const c of cards) {
      minX = Math.min(minX, c.x); maxX = Math.max(maxX, c.x + c.w);
      minY = Math.min(minY, c.y); maxY = Math.max(maxY, c.y + c.h);
    }
    for (const st of stubs ?? []) {
      const left = st.x1 + STUB_CHIP_GAP, w = st.maxW ?? STUB_MAX_W;
      const top = st.y1 - STUB_CHIP_H / 2;
      minX = Math.min(minX, left); maxX = Math.max(maxX, left + w);
      minY = Math.min(minY, top); maxY = Math.max(maxY, top + STUB_CHIP_H);
    }
    let x = 0, y = 0;
    if (maxX - minX <= vw) {
      if (minX < 0) x = -minX;
      else if (maxX > vw) x = vw - maxX;
    } else if (minX < 0) {
      x = -minX;
    }
    if (maxY - minY <= vh) {
      if (minY < 0) y = -minY;
      else if (maxY > vh) y = vh - maxY;
    } else {
      // Taller than the canvas viewport: anchor at the top so the heading and top/root card show.
      y = minY < 0 ? -minY : 0;
    }
    return { x: Math.round(x), y: Math.round(y) };
  }

  /** The current view's pan. */
  getPan() {
    if (this.scoped) return this.spacePans[this.space ?? ""] ?? this.homePan();
    return this.panned ? this.pan : this.autoPan;
  }

  /** @param {{ x: number, y: number }} p @param {boolean} [save] */
  setPan(p, save = true) {
    this.takeUserPan();
    this.panAuto = false;
    const v = { x: Math.round(p.x), y: Math.round(p.y) };
    this.revealPan = null;
    if (this.scoped) {
      this.spacePans[this.space ?? ""] = v;
      if (save) localStorage.setItem("spacePans", JSON.stringify(this.spacePans));
    } else {
      this.pan = v;
      this.panned = true;
      if (save) localStorage.setItem("pan", JSON.stringify(v));
    }
  }

  /** Restores the pan that was active before automatic reveal panned the view. */
  restoreRevealPan() {
    const s = this.revealPan;
    if (!s) return;
    this.revealPan = null;
    this.panAuto = true;
    if (s.scoped) {
      const space = s.space ?? "";
      if (s.hadSpacePan && s.spacePan) this.spacePans[space] = { ...s.spacePan };
      else delete this.spacePans[space];
    } else {
      if (s.pan) this.pan = { ...s.pan };
      this.panned = Boolean(s.panned);
    }
  }

  /** A user pan takes over from any automatic reveal pan, for the current view or another. */
  takeUserPan() {
    this.panAuto = false;
    const s = this.revealPan;
    if (!s) return;
    if (s.scoped !== this.scoped || (s.scoped && s.space !== (this.space ?? ""))) this.restoreRevealPan();
    else this.revealPan = null;
  }

  /** Applies an automatic reveal pan without marking the overview as user-panned or saving it. @param {{ x: number, y: number }} p */
  applyRevealPan(p) {
    this.panAuto = true;
    const v = { x: Math.round(p.x), y: Math.round(p.y) };
    if (this.scoped) {
      const key = this.space ?? "";
      if (!this.revealPan || !this.revealPan.scoped || this.revealPan.space !== key) {
        this.restoreRevealPan();
        const had = Object.prototype.hasOwnProperty.call(this.spacePans, key);
        this.revealPan = { scoped: true, space: key, hadSpacePan: had, spacePan: had ? { ...this.spacePans[key] } : null };
      }
      this.spacePans[key] = v;
    } else {
      if (!this.revealPan || this.revealPan.scoped) {
        this.restoreRevealPan();
        this.revealPan = { scoped: false, pan: { ...this.pan }, panned: this.panned };
      }
      this.pan = v;
      this.panned = true;
    }
  }

  snapshotOrigin() {
    const { mode, space, preferredSpace, filterAutoFrom, sel, filter, filtering, filterPrev,
      panned, pan, revealPan, spacePans, folded } = this;
    const stored = ["space", "mode", "pan", "spacePans", "folded"].map(key => ({
      key, value: localStorage.getItem(key),
    }));
    return { stored, state: { mode, space, preferredSpace, filterAutoFrom, sel, filter, filtering,
      filterPrev, panned, pan: { ...pan }, revealPan, spacePans: { ...spacePans }, folded: new Set(folded) } };
  }

  restoreOrigin() {
    if (!this.origin) return;
    const { stored, state } = this.origin;
    this.origin = null;
    this.suspended = false;
    this.select(null);
    Object.assign(this, state);
    this.prevSel = null;
    this.lastQuery = this.filter.trim();
    if (this.sel && !this.byAddress?.has(this.sel)) this.sel = null;
    if (this.sel) this.dossierShown.add(this.sel);
    for (const { key, value } of stored) {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    }
  }

  /** Resolve and persist a destination once, before unfolding or changing selection.
   * @param {string | null} id @param {string | null} [area] @param {boolean} [attention] */
  jump(id, area = null, attention = false) {
    const origin = this.origin ?? this.snapshotOrigin();
    if (attention) {
      this.origin = origin;
      this.filtering = false;
    }
    const dest = area ?? (id && this.scoped ? this.spaceOf.get(id) ?? this.homeOf.get(id) : null);
    const q = this.filter.trim();
    const matchesQuery = (/** @type {string} */ addr) => {
      const node = this.byAddress?.get(addr);
      return node && matches(node, q);
    };
    if (q && !(id ? matchesQuery(id) : this.order.some(a => this.spaceOf.get(a) === dest && matchesQuery(a)))) {
      this.origin = origin;
      this.suspended = true;
      this.filter = "";
      this.filtering = false;
    }
    this.filterAutoFrom = null;
    if (dest) {
      this.pickerOpen = false;
      if (this.space !== dest) this.restoreRevealPan();
      this.space = this.preferredSpace = dest;
      localStorage.setItem("space", JSON.stringify(dest));
      if (!id && this.sel && this.spaceOf.get(this.sel) !== dest) this.select(null);
    }
  }

  /** @param {string} id */
  showSpace(id) { this.jump(null, id); }

  /** @param {"auto" | "overview" | "space"} m */
  setMode(m) {
    if (m !== this.mode) this.restoreRevealPan();
    this.mode = m;
    localStorage.setItem("mode", JSON.stringify(m));
  }

  /** z: pin the other view; pressed again, back to auto. An empty fleet has no view to pin. */
  toggleMode() {
    if (!this.spaceOrder.length) return;
    this.setMode(this.mode !== "auto" ? "auto" : this.scoped ? "overview" : "space");
  }

  /** [ and ]: the previous or next space with agents. @param {number} d */
  stepSpace(d) {
    const o = this.spaceOrder;
    if (!this.scoped || !o.length) return;
    this.showSpace(o[((this.space ? o.indexOf(this.space) : -1) + d + o.length) % o.length]);
  }

  /** Choose the navigation surface before reserving header and canvas space.
   * @param {boolean} scoped */
  setViewport(scoped) {
    this.scoped = scoped;
    this.picker = scoped && this.width < RAIL_W + CARD_W + 2 * MARGIN;
    if (!this.picker) this.pickerOpen = false;
    this.canvasWidth = this.width - (scoped && !this.picker ? RAIL_W : 0);
  }

  /** @param {CanvasNode} c */
  intersects(c) {
    const pan = this.getPan();
    const x = c.x + pan.x, y = c.y + pan.y;
    return x < this.canvasWidth && y < this.viewportH() && x + c.w > 0 && y + c.h > 0;
  }

  showAgents() {
    this.resetHome();
    if (!this.cards.some(c => this.intersects(c))) {
      this.reveal(this.sel ?? this.cards[0]?.id);
      this.setPan(this.getPan());
    }
  }

  /** Pans just enough to keep a card, or its shared open rect, in view with 12px padding. @param {string | null} id */
  reveal(id) {
    const c = this.cards.find((n) => n.id === id);
    if (!c) return;
    const r = this.openRect && this.openRect.id === id ? this.openRect : c;
    const vw = this.canvasWidth - this.panelWidth, vh = this.viewportH();
    const p = this.getPan();
    let { x, y } = p;
    if (r.x + x < 12) x = 12 - r.x;
    else if (r.x + r.w + x > vw - 12) x = vw - 12 - r.w - r.x;
    if (r.y + y < 12) y = 12 - r.y;
    else if (r.y + r.h + y > vh - 12) y = Math.max(12 - r.y, vh - 12 - r.h - r.y);
    if (Math.round(x) !== Math.round(p.x) || Math.round(y) !== Math.round(p.y)) this.applyRevealPan({ x, y });
  }

  /** Opens a card (or closes with null); when scoped, on the space it lives in. @param {string | null} id @param {boolean} [attention] */
  select(id, attention = false) {
    if (id !== this.sel && !this.inJump) this.msgJump = null;
    if (id) { this.jump(id, null, attention); this.unfoldFor(id); }
    if (this.inspecting && !attention && !this.suspended) this.origin = null;
    this.inspecting = attention;
    if (id !== this.sel) {
      const reopening = Boolean(id && id === this.prevSel && this.dossierH.has(id));
      if (this.sel) this.dossierShown.delete(this.sel);
      this.prevSel = this.sel;
      this.restoreRevealPan();
      this.openH = { id, h: id ? this.dossierH.get(id) ?? 0 : 0 };
      this.sel = id;
      this.openRect = null;
      if (reopening && id) this.dossierShown.add(id);
    }
    this.pendingReveal = id;
  }

  /** Adds role, name, selection state, focus ring and tab order to an interactive control. @param {any} el @param {string} label @param {{ selected?: boolean, tab?: boolean, index?: number }} [o] */
  a11y(el, label, o = {}) {
    let x = el.role("button").accessibility_label(label);
    if (o.selected !== undefined) x = x.aria_selected(Boolean(o.selected));
    if (o.tab !== false) {
      const fg = this.tokens?.foreground ?? "#ffffff";
      const index = typeof o.index === "number" ? o.index : this.tabCursor++;
      x = x.focus((/** @type {any} */ s) => s.border_color(fg).bg(alpha(fg, 0.12))).tab_index(index).tab_stop(true);
    }
    return x;
  }

  /** Number of tab stops the rail contributes when scoped: overview row plus live space rows. @param {Node[]} roots */
  railTabCount(roots) {
    return 1 + spaceNodes(roots).filter((n) => n.count > 0).length;
  }

  /** The render-level fold set: a filter auto-unfolds ancestors of matching folded descendants. @param {Node[]} roots @param {string} q @returns {Set<string>} */
  effectiveFolded(roots, q) {
    const effective = new Set(this.folded);
    if (!q.trim() || !effective.size) return effective;
    /** @param {Node} n @param {string[]} ancestors */
    const walk = (n, ancestors) => {
      if (n.kind === "agent") {
        if (matches(n, q)) for (const a of ancestors) effective.delete(a);
        const next = this.folded.has(n.id) ? [...ancestors, n.id] : ancestors;
        for (const c of n.children) walk(c, next);
      } else {
        for (const c of n.children) walk(c, ancestors);
      }
    };
    for (const r of roots) walk(r, []);
    return effective;
  }

  /** m: jump to a message peer of the selected agent, cycling peers on repeat. */
  jumpMessage() {
    const id = this.sel;
    if (!id || !this.renderedIds.has(id)) return;
    const active = this.msgJump;
    if (active && id === active.target && active.peers.length > 1) {
      const index = (active.index + 1) % active.peers.length;
      const target = active.peers[index];
      this.msgJump = { origin: active.origin, peers: active.peers, index, target };
      this.inJump = true;
      this.select(target, this.inspecting);
      this.inJump = false;
      return;
    }
    /** @type {string[]} */
    const peers = [];
    for (let i = this.log.length - 1; i >= 0; i--) {
      const m = this.log[i];
      let peer = null;
      if (m.from === id) peer = m.to;
      else if (m.about === id) peer = m.to;
      else if (m.to === id) peer = m.from ?? m.about;
      if (!peer || peer === id) continue;
      if (!this.byAddress?.has(peer)) continue;
      if (!peers.includes(peer)) peers.push(peer);
    }
    if (!peers.length) return;
    const target = peers[0];
    this.msgJump = { origin: id, peers, index: 0, target };
    this.inJump = true;
    this.select(target, this.inspecting);
    this.inJump = false;
  }

  /** @param {any} e @param {Context} cx */
  onKey(e, cx) {
    const k = e.key;
    const shift = Boolean(e.modifiers?.shift);
    const help = k === "?" || (k === "/" && (shift || e.key_char === "?"));
    if (this.pickerOpen && k === "escape") {
      this.pickerOpen = false;
      cx.stop_propagation(); cx.notify(); return;
    }
    if (this.helpOpen) {
      if (k === "escape" || help) this.helpOpen = false;
      cx.stop_propagation(); cx.notify(); return;
    }
    if (this.filtering) {
      if (k === "escape") { this.filtering = false; this.filter = this.filterPrev; }
      else if (k === "enter") this.commitFilterEdit();
      else if (k === "backspace") this.filter = this.filter.slice(0, -1);
      else if (e.key_char && !e.modifiers?.control && !e.modifiers?.platform) this.filter += help ? "?" : e.key_char;
      else return;
      cx.stop_propagation(); cx.notify(); return;
    }
    const cur = this.sel && this.renderedIds.has(this.sel) ? this.byAddress?.get(this.sel) : undefined;
    /** @type {Record<string, "left" | "right" | "up" | "down">} */
    const dirs = { left: "left", h: "left", right: "right", l: "right", up: "up", k: "up", down: "down", j: "down" };
    const card = cur && this.cards.find(c => c.id === cur.id);
    if (!this.inspecting && card && (k === "enter" || (k === "p" && !shift)) && !this.intersects(card)) {
      this.reveal(card.id);
    } else if (k === "k" && shift) this.keep(cur);
    else if (k === "p" && shift) this.pin(cur);
    else if (dirs[k]) {
      const next = this.sel && this.renderedIds.has(this.sel) ? nearest(this.cards, this.sel, dirs[k]) : this.cards[0]?.id ?? null;
      if (next) this.select(next);
    } else if (k === "tab") {
      const o = this.filter.trim() ? this.order.filter(id => this.matchIds.has(id)) : this.order;
      if (o.length) {
        const i = this.sel ? o.indexOf(this.sel) : -1;
        const next = i < 0 ? (shift ? o.length - 1 : 0) : (i + (shift ? -1 : 1) + o.length) % o.length;
        this.select(o[next]);
      }
    } else if (k === "enter") this.focusAgent(cur);
    else if (k === "space" && cur) this.toggleFold(cur.id);
    else if (k === "p") this.peek(cur);
    else if (k === "m") this.jumpMessage();
    else if (k === "n") this.nextUrgent();
    else if (help) this.helpOpen = true;
    else if (k === "/") {
      if (this.suspended) this.restoreOrigin();
      this.filterPrev = this.filter;
      this.filtering = true;
    }
    else if (k === "s") this.toggleShow("shells");
    else if (k === "f") this.toggleShow("finished");
    else if (k === "r") this.resetMoved();
    else if (k === "0") this.resetHome();
    else if (k === "z") this.toggleMode();
    else if (k === "[") this.stepSpace(-1);
    else if (k === "]") this.stepSpace(1);
    else if (k === "escape") {
      if (this.inspecting) this.restoreOrigin();
      else if (this.filter) this.filter = "";
      else if (this.sel) this.select(null);
      else { this.close(); return; }
    } else return;
    cx.stop_propagation();
    cx.notify();
  }

  /** The next agent that needs the person (blocked or error), in tree order, wrapping. */
  nextUrgent() {
    const o = this.order;
    const i = this.sel ? o.indexOf(this.sel) : -1;
    for (let d = 1; d <= o.length; d++) {
      const n = this.byAddress?.get(o[(i + d + o.length) % o.length]);
      if (n && (n.status === "blocked" || n.status === "error")) { this.select(n.id, true); return; }
    }
  }

  // ------------------------------------------------------------------ pointer

  /** A press on empty canvas: pan, or (no movement) close the open card. @param {any} e @param {Context} cx */
  pressCanvas(e, cx) {
    cx.stop_propagation();
    this.handle.focus();
    if (this.filtering) this.commitFilterEdit();
    this.panAuto = false;
    const p = this.getPan();
    const z = zoom();
    this.drag = { kind: "pan", sx: e.position.x / z, sy: e.position.y / z, x0: p.x, y0: p.y, moved: false };
  }

  /** A press on a tile: drag/open a closed card; a double press focuses; the open tile stops the canvas. @param {string} id @param {boolean} open @param {any} e @param {Context} cx */
  pressTile(id, open, e, cx) {
    cx.stop_propagation();
    this.handle.focus();
    if (this.filtering) this.commitFilterEdit();
    if (open) {
      if (e.click_count === 2) {
        this.drag = null;
        this.focusAgent(this.byAddress?.get(id));
      }
      return;
    }
    const m = this.moved[id] ?? { dx: 0, dy: 0 };
    const z = zoom();
    this.drag = { kind: "card", id, sx: e.position.x / z, sy: e.position.y / z, dx0: m.dx, dy0: m.dy, moved: false, double: e.click_count === 2 };
  }

  /** @param {any} e @param {Context} cx */
  movePointer(e, cx) {
    const d = this.drag;
    if (!d) return;
    const z = zoom();
    const dx = e.position.x / z - d.sx, dy = e.position.y / z - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    if (d.kind === "pan") this.setPan({ x: d.x0 + dx, y: d.y0 + dy }, false);
    else if (d.kind === "card") this.moved[d.id] = { dx: d.dx0 + dx, dy: d.dy0 + dy };
    cx.notify();
  }

  /** @param {Context} cx */
  release(cx) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.kind === "pan") {
      if (d.moved) this.setPan(this.getPan());
      else this.select(null);
    } else if (d.moved) localStorage.setItem("moved", JSON.stringify(this.moved));
    else if (d.double) this.focusAgent(this.byAddress?.get(d.id));
    else if (this.sel === d.id) this.select(null);
    else this.select(d.id);
    cx.notify();
  }

  /** @param {any} e @param {Context} cx */
  wheel(e, cx) {
    const z = zoom();
    const px = (e.delta?.x || (e.delta_lines?.x ?? 0) * 24) / z;
    const py = (e.delta?.y || (e.delta_lines?.y ?? 0) * 24) / z;
    if (!px && !py) return;
    const p = this.getPan();
    this.setPan({ x: p.x + px, y: p.y + py });
    cx.stop_propagation();
    cx.notify();
  }

  // ------------------------------------------------------------------ cards

  /** A key/value line, as a list (empty when there's no value). Labels size to their tracked text (PERMISSION fits) and truncate with a tooltip if ever over budget. @param {Theme} t @param {string} k @param {Element | string | null | undefined} v @returns {Element[]} */
  kv(t, k, v) {
    if (v == null || v === "") return [];
    const labelW = Math.max(72, Math.ceil(monoTextW(track(k), FS.micro)));
    return [h_flex().items_start().gap(10).min_h(19).min_w(0)
      .child(div().w(labelW).flex_none().pt(2).min_w(0).overflow_hidden().font_family(term()).text_size(FS.micro).text_color(t.muted).whitespace_nowrap().tooltip(k)
        .child(div().min_w(0).truncate().child(track(k))))
      .child(typeof v === "string" ? div().flex_1().min_w(0).text_size(FS.body).text_color(t.foreground).whitespace_normal().child(v) : v)];
  }

  /** The tags a card carries. @param {Theme} t @param {Node} n @param {CanvasNode} c @param {boolean} [compact] @param {boolean} [interactive] @param {boolean} [dim] */
  tags(t, n, c, compact = false, interactive = true, dim = false) {
    const term = n.term;
    const f = flagsOf(term);
    const hot = n.status === "blocked" || n.status === "error";
    const model = f.model ? (compact && f.model.includes("/") ? f.model.slice(f.model.lastIndexOf("/") + 1) || f.model : f.model) : "";
    /** @type {{ s: string, hot: boolean, priority: number, tip?: string }[]} */
    const specs = [];
    if (hot && term.report?.kind) specs.push({ s: term.report.kind, hot: true, priority: 0, tip: term.report.kind });
    if (n.headless) specs.push({ s: "headless", hot: false, priority: 3 });
    if (term.template) specs.push({ s: term.template, hot: false, priority: 2, tip: term.template });
    if (f.model) specs.push({ s: model, hot: false, priority: 1, tip: f.model });
    if (c.tab) specs.push({ s: c.tab, hot: false, priority: 4 });
    if (term.machine) specs.push({ s: term.machine, hot: false, priority: 5 });
    if (!term.live) specs.push({ s: term.reason ?? "ended", hot: false, priority: 6 });
    /** @param {any} spec @param {{ shrink?: boolean, tip?: string, maxW?: number }} opts */
    const renderTag = (spec, opts) => {
      const tip = opts.tip ?? spec.tip ?? spec.s;
      if (interactive) return tag(t, spec.s, spec.hot, { ...opts, tip, dim });
      const shrink = Boolean(opts.shrink);
      return div().px(5).h(16).flex().items_center().border(1).rounded(2)
        .when(shrink, (e) => e.min_w(0).flex_shrink(1).overflow_hidden())
        .when(!shrink, (e) => e.flex_none())
        .when(Number.isFinite(opts.maxW), (e) => e.max_w(Number(opts.maxW)))
        .border_color(dim ? (t.hairline ?? alpha(t.muted, 0.35)) : spec.hot ? t.blocked : t.border)
        .font_family(FONT.mono).text_size(FS.micro).text_color(dim ? t.muted : spec.hot ? t.blocked : t.muted).whitespace_nowrap()
        .tooltip(tip)
        .child(shrink ? div().min_w(0).truncate().child(spec.s.toUpperCase()) : spec.s.toUpperCase());
    };
    // Five or more tags collapse the excess into a +N badge, keeping hot tags full and non-shrinking.
    // A model tag that cannot fit beside the hot tag and +N truncates with its full tooltip so +N stays visible.
    if (compact && specs.length > 4) {
      const widthOf = (/** @type {{ s: string }} */ spec) => 12 + monoTextW(spec.s.toUpperCase(), FS.micro);
      const ordered = [...specs].sort((a, b) => a.priority - b.priority);
      /** @type {{ spec: any, shrink?: boolean }[]} */
      const kept = [];
      /** @type {typeof specs} */
      const hidden = [];
      const totalRowsW = (/** @type {typeof specs} */ list, /** @type {number} */ hiddenN) => list.reduce((sum, x) => sum + widthOf(x), 0)
        + Math.max(0, list.length - 1) * 4
        + (hiddenN > 0 ? 4 + widthOf({ s: `+${hiddenN}` }) : 0);
      for (let i = 0; i < ordered.length; i++) {
        const spec = ordered[i];
        const hiddenAfter = hidden.length + (ordered.length - i - 1);
        const next = [...kept.map((k) => k.spec), spec];
        if (spec.priority <= 0) { kept.push({ spec }); continue; }
        if (spec.priority === 1) {
          if (totalRowsW(next, hiddenAfter) <= CARD_TAG_ROW_W) kept.push({ spec });
          else {
            kept.push({ spec, shrink: true });
            for (let j = i + 1; j < ordered.length; j++) hidden.push(ordered[j]);
            break;
          }
          continue;
        }
        if (totalRowsW(next, hiddenAfter) <= CARD_TAG_ROW_W) kept.push({ spec });
        else hidden.push(spec);
      }
      const keptSet = new Set(kept.map((k) => k.spec));
      const hiddenSet = new Set(hidden);
      for (const spec of specs) if (!keptSet.has(spec) && !hiddenSet.has(spec)) { hidden.push(spec); hiddenSet.add(spec); }
      const visibleEntries = specs.map((spec) => kept.find((k) => k.spec === spec)).filter(Boolean);
      const hiddenN = hidden.length;
      const badgeW = hiddenN > 0 ? widthOf({ s: `+${hiddenN}` }) : 0;
      const shrinkEntry = visibleEntries.find((e) => e.shrink);
      let shrinkMaxW = null;
      if (shrinkEntry) {
        const nonShrinkW = visibleEntries.filter((e) => !e.shrink).reduce((sum, e) => sum + widthOf(e.spec), 0)
          + 4 * Math.max(0, visibleEntries.length + (hiddenN > 0 ? 1 : 0) - 1)
          + badgeW;
        shrinkMaxW = Math.max(36, Math.floor(CARD_TAG_ROW_W - nonShrinkW));
      }
      const out = visibleEntries.map((entry) => {
        if (!entry.shrink) return renderTag(entry.spec, { shrink: false });
        const maxW = shrinkMaxW ?? CARD_TAG_ROW_W;
        const shown = fitMono(entry.spec.s, Math.max(0, maxW - 12), FS.micro);
        return renderTag({ ...entry.spec, s: shown }, { shrink: true, tip: entry.spec.tip ?? entry.spec.s, maxW });
      });
      if (hiddenN > 0) {
        const hiddenTip = `hidden tags: ${hidden.map((h) => h.s.toUpperCase()).join(" · ")}`;
        const overflowSpec = { s: `+${hiddenN}`, hot: false, priority: 9, tip: hiddenTip };
        out.push(renderTag(overflowSpec, { shrink: false, tip: hiddenTip }));
      }
      return out;
    }
    const o = compact ? { shrink: true } : undefined;
    return specs.map((spec) => renderTag(spec, compact ? { ...o, ...(spec.tip ? { tip: spec.tip } : {}) } : (spec.tip ? { tip: spec.tip } : {})));
  }

  /**
   * The closed-card summary layer of a tile: glyph, name, address; what it says it's doing; tags;
   * its last hour. It stays mounted inside the persistent tile and crossfades with the dossier.
   * @param {Theme} t @param {Node} n @param {CanvasNode} c @param {number} now @param {boolean} active @param {boolean} [dim]
   */
  card(t, n, c, now, active, dim = false) {
    const term = n.term;
    const live = term.live;
    const hot = n.status === "blocked" || n.status === "error";
    const done = live && n.status === "done";
    const pic = icon(term.program, 13, dim ? t.dim : live ? t.foreground : t.dim, dim);
    const line = term.report?.msg || clean(term.title) || taskOf(term) || "";
    const since = term.statusAt ?? term.created;
    const statusText = since && live ? `${displayedState(n)} ${duration(now - since)}`.trim() : displayedState(n);
    const addrShown = fitMono(n.id, CARD_ADDR_MAX_W, FS.small);
    // Two layers: the canvas color underneath so arrows and washes don't show through, then a
    // faint lift so the card reads as an object on its space. Filter non-matches keep readable
    // text and dim non-text surface/border/icon/spark/blocked-mark cues consistently.
    return div().id(`card-summary-${n.id}`).absolute().left(TILE_BORDER).top(TILE_BORDER).w(CARD_W - TILE_BORDER * 2).h(CARD_H - TILE_BORDER * 2).rounded(5).bg(t.background)
      .opacity(active ? 1 : 0).transition("opacity", SOFT)
      .child(v_flex().size_full().px(10).py(9).gap(5).rounded(5).bg(alpha(t.foreground, dim ? 0.018 : 0.035)).border(1)
      .border_color(dim ? t.hairline : hot ? t.blocked : n.focused ? t.foreground : t.border)
      .when(active, (e) => e.cursor_pointer().hover((s) => s.border_color(hot ? t.blocked : t.foreground))
        .active((s) => s.bg(alpha(t.foreground, 0.08)).border_color(hot ? t.blocked : t.foreground).opacity(0.85))
        .transition("opacity", FAST))
      .child(h_flex().gap(6).items_center().min_w(0).overflow_hidden()
        .child(glyph(t, n.status, live, 12, dim))
        .when(Boolean(pic), (e) => e.child(pic))
        .child(div().flex_1().min_w(0).truncate().text_size(FS.title).font_weight(live && (hot || n.status === "working") ? 700 : 600)
          .text_color(live ? t.foreground : t.muted).tooltip(n.label).child(n.label))
        .child(div().flex_none().max_w(CARD_ADDR_MAX_W).min_w(0).truncate().font_family(FONT.mono).text_size(FS.small).text_color(t.muted).tooltip(n.id).child(addrShown)))
      .child(div().truncate().text_size(FS.body).text_color(live && !done ? t.foreground : t.muted).tooltip(line || "—").child(line || "—"))
      .child(h_flex().gap(4).items_center().min_w(0).overflow_hidden().children(this.tags(t, n, c, true, true, dim)))
      .child(h_flex().gap(6).items_center().min_w(0).overflow_hidden()
        .child(spark(t, this.history[n.id], now, c.folded ? 12 : 16, dim))
        .child(div().flex_1())
        .when(c.folded, (e) => e.child(div().flex_none().px(5).h(16).flex().items_center().border(1).rounded(2).border_color(dim ? t.hairline : ink(t, n.rollup))
          .font_family(FONT.mono).text_size(FS.micro).text_color(dim ? t.muted : ink(t, n.rollup)).child(`+${c.hidden}`)))
        .child(div().min_w(0).flex_shrink(1).truncate().font_family(FONT.mono).text_size(FS.small).text_color(hot && !dim ? t.blocked : t.muted)
          .when(Boolean(statusText), (e) => e.tooltip(statusText)).child(statusText))));
  }

  /**
   * A dossier field as a labeled row: the model supplies label, value and optional tip. Omitted
   * fields render nothing; running commands stay one line and recover the rest from their tip.
   * @param {Theme} t @param {DossierField} f @param {{ nowrap?: boolean, icons?: boolean }} [o] @returns {Element[]}
   */
  fieldRow(t, f, o = {}) {
    if (!f || !f.value) return [];
    const wrap = !o.nowrap;
    const value = f.label === "session"
      ? h_flex().flex_1().min_w(0).gap(5).items_center()
        .child(o.icons === false ? div().w(12).h(12).flex_none() : ic(f.value === "headless" ? "headless" : "pane", 12, t.muted))
        .child(div().min_w(0).font_family(FONT.mono).text_size(FS.body).text_color(t.foreground)
          .when(Boolean(f.tip), (e) => e.tooltip(f.tip)).child(f.value))
      : div().flex_1().min_w(0).text_size(FS.body).text_color(t.foreground)
        .when(wrap, (e) => e.whitespace_normal())
        .when(!wrap, (e) => e.truncate())
        .when(Boolean(f.tip), (e) => e.tooltip(f.tip))
        .child(f.value);
    return this.kv(t, f.label, value);
  }

  /**
   * A dossier section heading from model.sections: tracked micro caps and a hairline rule.
   * @param {Theme} t @param {Dossier} model @param {string} id @param {string} owner @returns {Element[]}
   */
  sectionHead(t, model, id, owner) {
    const s = model.sections.find((x) => x.id === id);
    if (!s) return [];
    return [h_flex().id(`open-section-${owner}-${id}`).flex_none().items_center().gap(8).pt(2)
      .child(label(t, s.label))
      .child(div().flex_1().h(1).bg(t.hairline))];
  }

  /**
   * The dossier layer of a tile: the agent's whole dossier, grouped into Task, System and
   * Activity sections from the pure dossier model, capped to the canvas height with a fixed
   * header and actions around a scrolling body. The selected card and at most one previously
   * selected card keep it mounted at zero opacity when closed so opening/closing crossfades
   * without a remount; icons keep rendering while inactive so the fade-out is complete. Clicking
   * its header closes it; its links select other agents.
   * @param {Theme} t @param {Node} n @param {number} now @param {number} cap @param {boolean} active @param {Dossier} model @param {boolean} [icons] @param {number} [w]
   */
  openCard(t, n, now, cap, active, model, icons = active, w = OPEN_W) {
    const tr = n.term;
    const kids = n.children.filter((k) => k.kind === "agent");
    const state = model.state;
    const hot = state.hot;
    const progress = model.task.progress;
    const metrics = model.task.metrics;
    const nowFields = model.task.fields.filter((f) => f.label === "now");
    const restFields = model.task.fields.filter((f) => f.label !== "now");
    const parent = model.system.parent;
    const children = model.system.children;
    const compactDossier = w <= COMPACT_DOSSIER_W || cap < 200;
    const compactHead = compactDossier;
    const headGap = compactHead ? 4 : 8;
    const dossierPad = compactDossier ? 10 : 14;
    const dossierGap = compactDossier ? 4 : 5;
    const contentW = w - dossierPad * 2 - 2;
    const activityGap = compactDossier ? 6 : 8;
    const activityCols = Math.max(6, Math.min(48, Math.floor((contentW - monoTextW(track("last hour"), FS.micro) - activityGap) / (0.62 * FS.small))));
    // Reserve header tab indices first so tab order follows visual order: head, close, body links, actions.
    const headTab = active && !this.inspecting ? this.tabCursor++ : null;
    const closeTab = active && !this.inspecting ? this.tabCursor++ : null;
    const back = this.inspecting ? this.actionControl(t, "fleet-back", "Back", "Back to previous view (esc)", () => this.restoreOrigin(), false, null, false) : null;
    const link = (/** @type {string} */ addr, /** @type {string} */ text) => {
      const known = Boolean(this.byAddress?.has(addr));
      const el = div().id(`go-${n.id}-${addr}`).flex().items_center().min_h(24).font_family(FONT.mono).text_size(FS.body).text_color(known ? t.foreground : t.dim)
        .tooltip(known ? `open ${text}` : `${addr} is not in this fleet`)
        .child(text);
      if (!active) return el.disabled(true);
      if (!known) return el.disabled(true).role("button").accessibility_label(`${text} is not available`);
      return this.a11y(el.cursor_pointer().hover((s) => s.text_color(t.muted))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.select(addr, this.inspecting); cx.notify(); }), `open ${text}`);
    };
    const act = (/** @type {string} */ id, /** @type {string} */ text, /** @type {() => void} */ fn, /** @type {boolean} */ on = true, /** @type {string | null} */ ico = null, /** @type {string | null} */ disabledTip = null, /** @type {string | null} */ shortText = null) => {
      const shown = compactDossier && shortText ? shortText : text;
      if (!active) {
        return div().id(id).flex_none().px(compactDossier ? 6 : 8).h(compactDossier ? 24 : 26).min_h(compactDossier ? 24 : 26).flex().items_center().gap(compactDossier ? 4 : 5).border(1).rounded(2)
          .border_color(on ? t.border : t.hairline).font_family(FONT.mono).text_size(FS.micro).text_color(on ? t.foreground : t.dim).whitespace_nowrap()
          .child(track(shown)).disabled(true);
      }
      if (compactDossier) {
        const color = on ? t.foreground : t.dim;
        const tip = on ? text : disabledTip ?? text;
        const el = div().id(id).flex_none().px(6).h(24).min_h(24).flex().items_center().gap(4).border(1).rounded(2)
          .border_color(on ? (t.border ?? alpha(t.muted, 0.5)) : (t.hairline ?? alpha(t.muted, 0.4)))
          .font_family(FONT.mono).text_size(FS.micro).text_color(color).whitespace_nowrap()
          .role("button").accessibility_label(text).disabled(!on).tooltip(tip)
          .when(Boolean(ico), (e) => e.child(ic(ico, 11, color)))
          .when(Boolean(shown), (e) => e.child(track(shown)))
          .when(on, (e) => e.cursor_pointer().hover((st) => st.bg(t.hover).border_color(t.foreground))
            .active((st) => st.bg(t.hover).border_color(t.foreground).opacity(0.85))
            .focus((st) => st.border_color(t.foreground).bg(t.hover))
            .transition("opacity", FAST)
            .tab_stop(true)
            .on_click((_e, cx) => { cx.stop_propagation(); fn(); }))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation());
        return on ? el.tab_index(this.tabCursor++) : el;
      }
      const el = button(t, id, text, fn, on, ico);
      const deco = el.h(26).min_h(26).role("button").accessibility_label(text).disabled(!on);
      const tipped = !on && disabledTip ? deco.tooltip(disabledTip) : deco;
      return on ? tipped.tab_index(this.tabCursor++) : tipped;
    };
    /** @type {Element[]} */
    const alertRow = (state.hot || model.reason)
      ? [h_flex().id(`open-alert-${n.id}`).items_center().gap(6).flex_wrap()
        .child(icons ? glyph(t, state.word, tr.live, 11) : div().w(14).h(14).flex_none())
        .when(Boolean(model.reason), (e) => e.child(div().min_w(0).text_size(FS.body).text_color(t.blocked).child(model.reason)))
        .when(!model.reason, (e) => e.child(div().flex_none().font_family(FONT.mono).text_size(FS.body).font_weight(700).text_color(t.blocked).child(track(state.word))))]
      : [];
    /** @type {Element[]} */
    const metricParts = [];
    metrics.forEach((m, i) => {
      if (i > 0) metricParts.push(div().flex_none().font_family(FONT.mono).text_size(FS.small).text_color(t.dim).child("·"));
      metricParts.push(h_flex().gap(4).items_center()
        .child(div().font_family(FONT.mono).text_size(FS.small).text_color(t.muted).child(m.label))
        .child(div().font_family(FONT.mono).text_size(FS.small).text_color(m.hot ? t.blocked : t.foreground)
          .when(Boolean(m.hot), (e) => e.font_weight(700))
          .when(Boolean(m.tip), (e) => e.tooltip(m.tip))
          .child(m.value)));
    });
    const progressLabelW = Math.max(68, Math.ceil(monoTextW(track("progress"), FS.micro)));
    const progressGap = compactDossier ? 6 : 10;
    const progressInnerGap = compactDossier ? 6 : 8;
    const progressCells = progress
      ? Math.max(4, Math.min(12, Math.floor((contentW - progressLabelW - progressGap - progressInnerGap - monoTextW(progress.value, FS.body)) / (0.62 * FS.body))))
      : 12;
    /** @type {Element[]} */
    const progressRow = progress
      ? [h_flex().id(`open-progress-${n.id}`).items_center().gap(progressGap).min_h(19).min_w(0)
        .child(div().w(progressLabelW).flex_none().font_family(term()).text_size(FS.micro).text_color(t.muted).whitespace_nowrap().child(track("progress")))
        .child(h_flex().gap(progressInnerGap).items_center().tooltip(progress.tip)
          .child(div().font_family(term()).text_size(FS.body).text_color(t.foreground).child(meter(progress.pct, progressCells)))
          .child(div().font_family(FONT.mono).text_size(FS.body).text_color(t.muted).child(progress.value)))]
      : [];
    const actions = this.inspecting ? h_flex().gap(6).flex_wrap()
      .child(act(`act-peek-${n.id}`, "Peek", () => this.peek(n), tr.live, "peek"))
      .child(act(`act-focus-${n.id}`, "Focus", () => this.focusAgent(n), tr.live, "focus")) : null;
    const exchange = this.inspecting ? this.messageLog(t, n, model, true, true, w) : [];
    const parentStatus = parent ? (parent.live ? (parent.status ?? "") : "ended") : "";
    const parentText = parent ? (parent.label && parent.label !== parent.address ? `${parent.address} ${parent.label}` : parent.address) : "";
    /** @type {Element[]} */
    const parentRow = parent
      ? this.kv(t, "parent", h_flex().gap(6).items_center().flex_wrap()
        .child(link(parent.address, parentText))
        .when(Boolean(parentStatus), (e) => e.child(div().font_family(FONT.mono).text_size(FS.small).text_color(t.muted).child(parentStatus))))
      : [];
    /** @type {Element[]} */
    const childRow = children.length
      ? this.kv(t, "children", h_flex().flex_wrap().gap_x(10).gap_y(2)
        .children(children.map((k) => h_flex().gap(3).items_center()
          .child(icons ? glyph(t, k.status, k.live, 9) : div().w(12).h(12).flex_none()).child(link(k.address, k.label)))))
      : [];
    /** @type {Element[]} */
    const flagsRow = model.system.flags.length
      ? this.kv(t, "flags", h_flex().flex_wrap().gap(4).min_w(0).children(model.system.flags.map((f) => {
        const shown = fitMono(f, Math.max(0, contentW - 12), FS.micro);
        return tag(t, shown, false, { shrink: true, tip: f, maxW: contentW });
      })))
      : [];
    if (this.inspecting) {
      const reason = tr.report?.msg?.trim() || model.reason || state.word;
      const elapsed = metrics.find(m => m.label === "state")?.value;
      return v_flex().id(`card-dossier-${n.id}`).w(w).h(cap).p(12).gap(8).opacity(1)
        .bg(t.background).border_l(1).border_color(t.border)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .child(h_flex().gap(8).items_center().child(back)
          .child(div().flex_1().truncate().font_weight(700).child(`${n.id} · ${n.label}`))
          .child(label(t, state.word)))
        .child(v_flex().id(`open-body-${n.id}`).flex_1().min_h(0).gap(8)
          .overflow_y_scrollbar().on_scroll_wheel((_e, cx) => cx.stop_propagation())
          .child(div().id("attention-lead").text_size(FS.big).font_weight(700).whitespace_normal()
            .child(elapsed ? `${reason} · ${elapsed}` : reason))
          .child(actions)
          .children(exchange)
          .children(parentRow).children(childRow)
          .child(v_flex().id(`open-activity-${n.id}`).gap(4)
            .child(label(t, "last hour")).child(spark(t, model.activity.history, now, activityCols)))
          .children(progressRow)
          .children(restFields.flatMap(f => this.fieldRow(t, f, { icons })))
          .child(this.actionControl(t, "fleet-system", this.systemOpen ? "System ▴" : "System ▾", "Toggle System", () => {
            this.systemOpen = !this.systemOpen;
            localStorage.setItem("inspectorSystem", JSON.stringify(this.systemOpen));
          }, this.systemOpen))
          .when(this.systemOpen, el => el.child(v_flex().id(`open-system-${n.id}`).gap(3)
            .children(model.system.fields.flatMap(f => this.fieldRow(t, f, { icons }))).children(flagsRow))));
    }
    const closeBtn = (() => {
      const close = div().id(`open-close-${n.id}`).flex_none().w(24).h(24).min_w(24).min_h(24).flex().items_center().justify_center().rounded(2).border(1)
        .border_color(t.border).text_color(t.muted).tooltip("close dossier (esc)")
        .child(ic("close", 14, active ? t.muted : t.dim));
      if (!active) return close.disabled(true);
      return this.a11y(close.cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground).border_color(t.foreground))
        .active((s) => s.bg(alpha(t.foreground, 0.14)).opacity(0.85))
        .transition("opacity", FAST)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.select(null); cx.notify(); }), `close dossier ${n.id}`, { index: Number(closeTab) });
    })();
    return v_flex().id(`card-dossier-${n.id}`).absolute().left(0).top(0).w(w).max_h(cap).p(dossierPad).gap(dossierGap)
      .bg(t.background).border(1).rounded(5).border_color(hot ? t.blocked : t.foreground).shadow_lg()
      .opacity(active && this.dossierShown.has(n.id) ? 1 : 0).transition("opacity", SOFT)
      .on_size_change((size, cx) => {
        const h = Math.min(cap, Math.round(size.height / zoom()));
        if (!(h > 0)) return;
        this.dossierH.set(n.id, h);
        if (this.sel !== n.id) return;
        if (!this.dossierShown.has(n.id)) { this.dossierShown.add(n.id); cx.notify(); }
        if (this.openH.id === n.id && Math.abs(this.openH.h - h) < 1) return;
        this.openH = { id: n.id, h };
        this.pendingReveal = n.id;
        cx.notify();
      })
      .child(h_flex().flex_none().items_center().gap(headGap).pb(compactDossier ? 6 : 9).mb(compactDossier ? 2 : 4).border_b(1).border_color(t.hairline)
        .child(h_flex().id(`open-head-${n.id}`).flex_1().min_w(0).min_h(24).items_center().gap(headGap)
          .tooltip("close dossier (esc)")
          .when(active, (e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).active((s) => s.bg(t.hover).opacity(0.85))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); this.select(null); cx.notify(); }))
          .when(active, (e) => this.a11y(e, `close dossier ${n.label}`, { index: Number(headTab) }))
          .when(!active, (e) => e.disabled(true))
          .child(icons ? glyph(t, n.status, tr.live, 14) : div().w(17).h(17).flex_none())
          .when(icons && !compactHead && Boolean(icon(tr.program, 13, t.foreground)), (e) => e.child(icon(tr.program, 13, t.foreground)))
          .child(div().flex_1().min_w(0).truncate().text_size(FS.big).font_weight(700).text_color(t.foreground).tooltip(n.label).child(n.label))
          .when(!compactHead, (e) => e.child(div().flex_none().font_family(FONT.mono).text_size(FS.small).text_color(t.muted).child(n.id)))
          .child(div().flex_none().font_family(FONT.mono).text_size(FS.small).font_weight(700).text_color(hot ? t.blocked : ink(t, n.status)).child(track(state.word))))
        .child(closeBtn))
      .child(v_flex().id(`open-body-${n.id}`).flex_1().flex_basis("auto").min_h(0).gap(5)
        .when(active, (e) => e.overflow_y_scrollbar().on_scroll_wheel((_e, cx) => cx.stop_propagation()))
        .children(this.sectionHead(t, model, "task", n.id))
        .children(alertRow)
        .children(nowFields.flatMap((f) => this.fieldRow(t, f, { icons })))
        .when(metrics.length > 0, (e) => e.child(h_flex().id(`open-metrics-${n.id}`).flex_wrap().items_center().gap(6).children(metricParts)))
        .children(progressRow)
        .children(restFields.flatMap((f) => this.fieldRow(t, f, { nowrap: f.label === "running", icons })))
        .children(this.sectionHead(t, model, "system", n.id))
        .child(v_flex().id(`open-system-${n.id}`).gap(3)
          .children(model.system.fields.flatMap((f) => this.fieldRow(t, f, { icons })))
          .children(parentRow)
          .children(childRow)
          .children(flagsRow))
        .children(this.sectionHead(t, model, "activity", n.id))
        .child(h_flex().id(`open-activity-${n.id}`).gap(compactDossier ? 6 : 8).items_center().min_w(0).overflow_hidden()
          .child(label(t, "last hour"))
          .child(spark(t, model.activity.history, now, activityCols)))
        .children(this.messageLog(t, n, model, active, icons, w)))
      .child(h_flex().flex_none().flex_wrap().min_w(0).gap(compactDossier ? 4 : 6).pt(compactDossier ? 8 : 10)
        .child(act(`act-focus-${n.id}`, tr.live ? "focus ↵" : "focus", () => this.focusAgent(n), tr.live, "focus", !tr.live ? "agent ended (not live)" : null, "focus"))
        .child(act(`act-peek-${n.id}`, tr.live ? "peek p" : "peek", () => this.peek(n), tr.live, "peek", !tr.live ? "agent ended (not live)" : null, "peek"))
        .when(Boolean(n.headless), (e) => e.child(act(`act-keep-${n.id}`, tr.live ? "give pane ⇧k" : "give pane", () => this.keep(n), tr.live, "pane", !tr.live ? "agent ended (not live)" : null, "pane")))
        .when(Boolean(n.pane), (e) => e.child(act(`act-pin-${n.id}`, n.pinned ? "unpin ⇧p" : "pin ⇧p", () => this.pin(n), true, "pin", null, n.pinned ? "unpin" : "pin")))
        .when(kids.length > 0, (e) => e.child(act(`act-fold-${n.id}`, this.folded.has(n.id) ? "unfold ␣" : "fold ␣", () => this.toggleFold(n.id), true, "fold", null, this.folded.has(n.id) ? "unfold" : "fold"))));
  }

  /**
   * What the agent sent and received, newest first: ← from, → to, • a note from hc about it.
   * Rows and text come from the dossier model; the other party still opens when known.
   * @param {Theme} t @param {Node} n @param {Dossier} model @param {boolean} [active] @param {boolean} [icons] @param {number} [w] @returns {Element[]}
   */
  messageLog(t, n, model, active = true, icons = active, w = OPEN_W) {
    const msgs = model.messages.items;
    if (!msgs.length) return [];
    const { total, messages, notes } = model.messages;
    const heading = `${messages} message${messages === 1 ? "" : "s"} · ${notes} note${notes === 1 ? "" : "s"}`;
    const stack = w <= STACK_MESSAGES_W;
    const narrow = w <= 320;
    const timeW = stack ? 62 : narrow ? 56 : 68;
    const toW = narrow ? 84 : 110;
    const rowGap = narrow ? 6 : 8;
    const msgPad = w <= COMPACT_DOSSIER_W ? 10 : 14;
    const msgContentW = w - msgPad * 2 - 2;
    const fullCount = `latest ${model.messages.shown} of ${total}`;
    const shortCount = `${model.messages.shown}/${total}`;
    const headingGap = 8;
    const compactCount = total > model.messages.shown
      && monoTextW(heading, FS.micro) + headingGap + monoTextW(fullCount, FS.micro) > msgContentW;
    const countText = compactCount ? shortCount : fullCount;
    return [v_flex().id(`open-messages-${n.id}`).gap(5).pt(6)
      .child(h_flex().gap(headingGap).items_center().min_w(0)
        .child(div().min_w(0).truncate().font_family(FONT.mono).text_size(FS.micro).text_color(t.muted)
          .tooltip(heading).child(heading))
        .when(total > model.messages.shown, (e) => e.child(div().flex_none().font_family(FONT.mono).text_size(FS.micro).text_color(t.muted)
          .when(compactCount, (st) => st.tooltip(fullCount)).child(countText)))
        .child(div().flex_1().min_w(0).h(1).bg(t.hairline)))
      .children(msgs.map((m) => {
        const other = m.other;
        const who = other ? (m.otherName ? `${other} ${m.otherName}` : other) : "hc";
        const known = Boolean(other) && Boolean(this.byAddress?.has(other));
        const arrowIcon = m.note ? "note" : m.arrow === "→" ? "arrow-right" : "arrow-left";
        const toBase = h_flex().id(`msgto-${n.id}-${m.id}`)
          .when(stack, (e) => e.flex_1().min_w(0))
          .when(!stack, (e) => e.w(toW).flex_none())
          .gap(4).items_center().min_w(0).min_h(24).font_family(term()).text_size(FS.small)
          .text_color(known ? t.muted : t.dim).tooltip(known ? who : `${who} is not in this fleet`)
          .child(icons ? ic(arrowIcon, 11, t.muted) : div().w(11).h(11).flex_none())
          .child(div().min_w(0).truncate().tooltip(who).child(who));
        const toEl = active && known
          ? this.a11y(toBase.cursor_pointer().hover((s) => s.text_color(t.foreground))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); this.select(other, this.inspecting); cx.notify(); }), `open ${who}`)
          : active ? toBase.disabled(true).role("button").accessibility_label(`${who} is not available`) : toBase.disabled(true);
        const time = div().w(timeW).flex_none().min_w(0).truncate().font_family(term()).text_size(FS.small).text_color(t.muted).tooltip(`first seen ${m.time}`).child(m.time);
        const body = div().flex_1().min_w(0).whitespace_normal().text_size(FS.small).text_color(m.note ? t.muted : t.foreground)
          .tooltip(m.full || m.tip || m.text)
          .child(m.text);
        if (stack) {
          return v_flex().id(`msg-${n.id}-${m.id}`).gap(2).min_w(0)
            .child(h_flex().gap(rowGap).items_center().min_w(0).child(time).child(toEl))
            .child(div().min_w(0).whitespace_normal().text_size(FS.small).text_color(m.note ? t.muted : t.foreground)
              .tooltip(m.full || m.tip || m.text)
              .child(m.text));
        }
        return h_flex().id(`msg-${n.id}-${m.id}`).items_start().gap(rowGap)
          .child(time)
          .child(toEl)
          .child(body);
      }))];
  }

  // ------------------------------------------------------------------ canvas

  /**
   * Lays out the overview, or (when it doesn't fit, or z pinned it) one space, and draws it: space
   * areas, then the arrows, the cards, the edge counts and stubs, and the open card on top.
   * @param {Theme} t @param {Node[]} roots @param {Map<string, Node>} byAddress @param {Map<string, Term>} terms @param {number} now @param {boolean} wasScoped @param {ReturnType<typeof layoutCanvas>} probe
   */
  canvas(t, roots, byAddress, terms, now, wasScoped, probe) {
    const msgs = messageEdges(this.log);
    const q = this.filter;
    const qq = q.trim();
    const activeQ = qq.length > 0;
    const effective = this.effectiveFolded(roots, qq);
    const opts = { moved: this.moved, folded: effective };
    const fullW = Math.max(0, this.width);
    const hasEmptyTray = spacesOf(roots).empty.length > 0;
    const overVh = Math.max(0, this.height - HEADER - FOOTER - this.legendRowH(false) - (hasEmptyTray ? EMPTY_TRAY_LANE : 0));
    this.homeOf = new Map(probe.nodes.map((n) => [n.id, n.area]));
    this.spaceOrder = probe.areas.map((a) => a.id);
    const entering = this.scoped && !wasScoped;
    const selectedSpace = this.sel && this.spaceOf.get(this.sel);
    if (entering) {
      this.space = selectedSpace || this.preferredSpace;
      this.filterAutoFrom = null;
    }
    if (this.scoped && (!this.space || !this.spaceOrder.includes(this.space))) this.space = this.firstSpace(roots, probe.areas);
    const changedQuery = this.lastQuery !== qq;
    this.lastQuery = qq;
    const vh = this.scoped ? this.scopeViewH() : overVh;
    const cap = Math.max(0, vh - 16);
    const matchedIds = activeQ ? this.matchIds : null;
    if (!activeQ && this.filterAutoFrom != null) {
      this.restoreRevealPan();
      this.space = this.filterAutoFrom;
      this.filterAutoFrom = null;
    }
    if ((changedQuery || (entering && !selectedSpace)) && this.scoped && activeQ && matchedIds && matchedIds.size > 0) {
      const hasInSpace = probe.nodes.some((n) => n.area === this.space && matchedIds.has(n.id));
      if (!hasInSpace) {
        const targetArea = probe.areas.find((a) => probe.nodes.some((n) => n.area === a.id && matchedIds.has(n.id)));
        if (targetArea && targetArea.id !== this.space) {
          if (this.filterAutoFrom == null) this.filterAutoFrom = this.space;
          this.restoreRevealPan();
          this.space = targetArea.id;
        }
      }
    }
    const revealView = this.revealPan ? (this.revealPan.scoped ? this.revealPan.space : null) : null;
    if (this.revealPan && revealView !== (this.scoped ? this.space ?? "" : null)) this.restoreRevealPan();
    const canvasW = this.canvasWidth;
    const dossierW = Math.min(OPEN_W, Math.max(0, canvasW - 24));
    if (this.openH.id !== this.sel) this.openH = { id: this.sel, h: this.sel ? this.dossierH.get(this.sel) ?? 0 : 0 };
    const openOpt = this.sel && !this.inspecting ? { id: this.sel, w: dossierW, h: this.openH.id === this.sel ? this.openH.h : 0, maxH: cap } : undefined;
    const over = layoutCanvas(roots, msgs, fullW, { ...opts, height: vh, open: openOpt });
    this.homeOf = new Map(over.nodes.map((n) => [n.id, n.area]));
    this.spaceOrder = over.areas.map((a) => a.id);
    if (this.scoped && (!this.space || !this.spaceOrder.includes(this.space))) this.space = this.firstSpace(roots, over.areas);

    const scopeW = this.canvasWidth;
    const scopeH = this.scopeViewH();
    const scopeClosed = this.scoped ? layoutSpace(roots, this.space ?? "", msgs, scopeW, { ...opts, height: scopeH, open: undefined }) : null;
    const scope = this.scoped ? layoutSpace(roots, this.space ?? "", msgs, scopeW, { ...opts, height: scopeH, open: openOpt }) : null;
    const g = scope
      ? { nodes: scope.nodes, edges: scope.edges, areas: /** @type {import("./types").CanvasArea[]} */ ([]), stubs: scope.stubs, bounds: scope.bounds, open: scope.open }
      : { nodes: over.nodes, edges: over.edges, areas: over.areas, stubs: /** @type {import("./types").Stub[]} */ ([]), bounds: over.bounds, open: over.open };
    this.homeCards = scopeClosed ? scopeClosed.nodes : [];
    this.homeStubs = scopeClosed ? scopeClosed.stubs : [];
    if (!this.scoped) {
      const cw = Math.max(0, ...over.areas.map((a) => a.x + a.w)) + 20;
      const ch = Math.max(0, ...over.areas.map((a) => a.y + a.h)) + 20;
      const nextAutoPan = {
        x: over.fits ? Math.max(0, Math.round((this.width - cw) / 2)) : 0,
        y: over.fits ? Math.max(0, Math.round((vh - ch) / 2)) : 0,
      };
      if (nextAutoPan.x !== this.autoPan.x || nextAutoPan.y !== this.autoPan.y) {
        this.autoPan = nextAutoPan;
        if (!this.panned) this.panAuto = true;
      }
    }
    this.openRect = g.open ?? null;
    this.cards = g.nodes;
    this.stubs = g.stubs;
    const at = new Map(g.nodes.map((n) => [n.id, n]));
    const matched = activeQ ? g.nodes.filter((c) => { const n = byAddress.get(c.id); return n && matches(n, qq); }).length : g.nodes.length;
    const noMatch = activeQ && (matchedIds ? matchedIds.size === 0 : matched === 0);
    if (noMatch && this.sel) this.select(null);
    if (this.sel && !noMatch && !at.has(this.sel)) this.select(null);
    // Reserve a side panel only when the closed map fits alongside it. Keep
    // the map at its current pan if the right margin already has enough room.
    const right = Math.max(0, ...g.nodes.map(c => c.x + c.w), ...g.areas.map(a => a.x + a.w),
      ...g.stubs.map(s => s.x1 + STUB_CHIP_GAP + (s.maxW ?? STUB_MAX_W)));
    const room = canvasW - right - 12;
    this.panelWidth = this.inspecting && room >= 320
      ? Math.min(OPEN_W, Math.max(320, room - Math.max(0, this.getPan().x))) : 0;
    const detail = this.inspecting && !this.panelWidth;
    // Full detail does not mount any closed-map controls.
    const mapTabStart = this.tabCursor;
    if (this.pendingReveal && this.panelWidth && right + this.getPan().x > canvasW - this.panelWidth - 12) {
      this.applyRevealPan({ x: room - this.panelWidth, y: this.getPan().y });
    }
    if (this.pendingReveal && g.nodes.some((n) => n.id === this.pendingReveal)) { this.reveal(this.pendingReveal); this.pendingReveal = null; }
    const sel = this.sel && at.has(this.sel) && !noMatch ? this.sel : null;
    this.renderedIds = noMatch ? new Set() : new Set(g.nodes.map((n) => n.id));
    const hiddenShells = [...terms.values()].filter((t) => t.live && !byAddress.has(t.address) && t.shell).length;
    const hiddenFinished = [...terms.values()].filter((t) => !t.live && !byAddress.has(t.address) && (t.agent || Boolean(t.parent) || Boolean(t.template) || Boolean(t.name))).length;

    /** @type {Map<string, { b: any, color: Color }>} */
    const pens = new Map();
    /** @param {string} key @param {Color} color @param {"stroke" | "fill"} kind @param {number[] | null} [dash] */
    const pen = (key, color, kind, dash = null) => {
      const k = `${kind}:${key}:${color}`;
      if (!pens.has(k)) {
        let b = kind === "fill" ? PathBuilder.fill() : PathBuilder.stroke(key === "parent" ? 1.25 : 1);
        if (dash) b = b.dash_array(dash);
        pens.set(k, { b, color });
      }
      return pens.get(k);
    };
    /** @type {Element[]} */
    const counts = [];
    /** @type {Map<string, number>} */
    const lanes = new Map();
    /** @type {{x: number, y: number}[]} */
    const badges = [];
    for (const e of g.edges) {
      const a = at.get(e.from), b = at.get(e.to);
      const lit = sel != null && (e.from === sel || e.to === sel);
      const dim = sel != null && !lit;
      if (e.kind === "parent") {
        const color = lit ? t.foreground : dim ? t.lineDim : t.lineMuted;
        const p = pen("parent", color, "stroke");
        const h = pen("parent", color, "fill");
        if (e.trunk != null) {
          // A wrapped fan: down, along to the column's trunk, down it, into the card's left side.
          const pts = elbow(a, b, e.trunk);
          p.b = pts.slice(1).reduce((acc, [x, y]) => acc.line_to(x, y), p.b.move_to(pts[0][0], pts[0][1]));
          const [x1, y1] = pts[pts.length - 1];
          h.b = h.b.add_polygon([[x1, y1], [x1 - 6, y1 - 3], [x1 - 6, y1 + 3]], true);
          continue;
        }
        const c = parentCurve(a, b);
        p.b = p.b.move_to(c.x0, c.y0).cubic_bezier_to(c.x1, c.y1, c.c1x, c.c1y, c.c2x, c.c2y);
        h.b = h.b.add_polygon(arrowhead(c), true);
        continue;
      }
      const pair = [e.from, e.to].sort().join("|");
      const lane = lanes.get(pair) ?? 0;
      lanes.set(pair, lane + 1);
      const c = messageCurve(a, b, lane);
      const hh = heat(e.last, now);
      const color = dim ? t.lineDim : lit || hh === 2 ? t.foreground : hh === 1 ? t.muted : t.lineMuted;
      const p = pen("msg", color, "stroke", [4, 3]);
      p.b = p.b.move_to(c.x0, c.y0).cubic_bezier_to(c.x1, c.y1, c.c1x, c.c1y, c.c2x, c.c2y);
      const h = pen("msg", color, "fill");
      h.b = h.b.add_polygon(arrowhead(c), true);
      // Keep each directed target in its lane, advancing past *all* earlier pairs.
      const badge = { x: c.mx - 12, y: c.my - 12 };
      while (badges.some(b => Math.abs(b.x - badge.x) < 28 && Math.abs(b.y - badge.y) < 28)) badge.y += 28;
      badges.push(badge);
      const edgeEl = div().id(`edge-${e.from}-${e.to}`).absolute().left(badge.x).top(badge.y)
        .spring("left", SETTLE).spring("top", SETTLE).transition("opacity", SOFT).opacity(1)
        .w(24).h(24).min_w(24).min_h(24).flex().items_center().justify_center().rounded(3).cursor_pointer()
        .bg(t.background).border(1).border_color(color).font_family(FONT.mono).text_size(FS.micro).text_color(dim ? t.muted : lit || hh === 2 ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover))
        .active((s) => s.bg(t.hover).border_color(t.foreground))
        .tooltip(`${e.from} → ${e.to} · ${e.count} message${e.count === 1 ? "" : "s"} · last: ${(e.text ?? "").slice(0, 200)}`)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.select(e.from === sel ? e.to : e.from, this.inspecting); cx.notify(); })
        .child(`×${e.count}`);
      counts.push(this.a11y(edgeEl, `messages ${e.from} to ${e.to}, ${e.count}`, { selected: lit }));
    }
    // Messages that leave the space: a dashed run out to a chip naming the agent on the other side.
    for (const st of g.stubs) {
      const lit = sel === st.local, dim = sel != null && !lit;
      const color = dim ? t.lineDim : lit || heat(st.last, now) === 2 ? t.foreground : t.muted;
      const k = Math.max(24, (st.x1 - st.x0) / 2);
      const c = { x0: st.x0, y0: st.y0, c1x: st.x0 + k, c1y: st.y0, c2x: st.x1 - k, c2y: st.y1, x1: st.x1, y1: st.y1, mx: 0, my: 0 };
      const p = pen("stub", color, "stroke", [4, 3]);
      p.b = p.b.move_to(c.x0, c.y0).cubic_bezier_to(c.x1, c.y1, c.c1x, c.c1y, c.c2x, c.c2y);
      const h = pen("stub", color, "fill");
      h.b = h.b.add_polygon(st.out ? arrowhead(c) : arrowhead({ ...c, x1: c.x0, y1: c.y0, c2x: c.c1x, c2y: c.c1y }), true);
      const far = terms.get(st.far);
      const farFull = `${st.far}${far ? ` ${nameOf(far)}` : ""}`;
      const sender = st.latest.kind === "note" ? `hc about ${st.latest.about}` : st.latest.from;
      const peer = st.out ? st.far : st.latest.to;
      const detail = st.grouped
        ? `${st.local} group ↔ ${st.far} · ${st.count}, last from ${sender}: ${st.text.slice(0, 200)}`
        : `${sender} → ${st.latest.to} · ${st.count} · last: ${st.text.slice(0, 200)}`;
      const chip = h_flex().id(`stub-${st.local}-${st.far}`).absolute().left(st.x1 + 4).top(st.y1 - 12)
        .spring("left", SETTLE).spring("top", SETTLE).transition("opacity", SOFT).opacity(1)
        .h(24).min_h(24).max_w(st.maxW ?? 190).min_w(0).px(6).gap(5).items_center().rounded(12)
        .bg(t.background).border(1).border_color(color).cursor_pointer()
        .hover((s) => s.bg(t.hover).border_color(t.foreground))
        .active((s) => s.bg(t.hover).border_color(t.foreground))
        .tooltip(detail)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.select(st.far, this.inspecting); cx.notify(); })
        .child(div().flex_shrink(1).min_w(0).truncate().font_family(FONT.mono).text_size(FS.micro).text_color(t.muted).tooltip(detail).child(st.grouped ? `${sender} →` : track(st.spaceLabel)))
        .child(div().flex_1().min_w(0).truncate().font_family(FONT.mono).text_size(FS.small).text_color(dim ? t.muted : lit || heat(st.last, now) === 2 ? t.foreground : t.muted).tooltip(`${st.spaceLabel} · ${farFull}`).child(st.grouped ? peer : farFull))
        .child(div().flex_none().font_family(FONT.mono).text_size(FS.micro).text_color(t.muted).child(`×${st.count}`));
      counts.push(this.a11y(chip, detail, { selected: lit }));
    }
    const paths = [...pens.values()].map((s) => window.paint_path(s.b.build(), s.color).absolute().top(0).left(0).size_full());

    // Spaces: a faint wash with a hairline edge and a small label; subtle, but the boundary reads.
    // Click or double-click opens the space on its own (the double press stays as an accelerator).
    const openArea = (/** @type {string} */ id) => { this.showSpace(id); this.setMode("space"); };
    const areas = g.areas.map((a) => div().id(`area-box-${a.id}`).absolute().left(a.x).top(a.y).w(a.w).h(a.h)
      .spring("left", SETTLE).spring("top", SETTLE).spring("width", SETTLE).spring("height", SETTLE)
      .transition("opacity", SOFT).opacity(1).rounded(12)
      .bg(alpha(t.foreground, 0.045)).border(1).border_color(t.washBorder)
      .child(this.a11y(this.areaLabel(t, a).id(`area-${a.id}`).absolute().left(7).top(6).max_w(a.w - 21)
        .px(6).py(3).min_h(24).rounded(4).border(1).border_color(alpha(t.foreground, 0)).cursor_pointer()
        .hover((s) => s.bg(alpha(t.foreground, 0.08)).border_color(t.foreground))
        .active((s) => s.bg(alpha(t.foreground, 0.12)).border_color(t.foreground).opacity(0.85))
        .transition("opacity", FAST)
        .tooltip(`Click or double-click to open this space · ${a.label}`)
        .on_mouse_down("left", (e, cx) => {
          cx.stop_propagation();
          if (e.click_count !== 2) return;
          this.drag = null;
          openArea(a.id);
          cx.notify();
        })
        .on_click((_e, cx) => { cx.stop_propagation(); openArea(a.id); cx.notify(); }), `open space ${a.label}`)));
    const heading = scope?.group ? this.areaLabel(t, {
      id: scope.group.id, label: scope.group.label, branch: scope.group.branch, x: 0, y: 0, w: 0, h: 0,
      count: over.areas.find((a) => a.id === scope.group.id)?.count ?? g.nodes.length, blocked: over.areas.find((a) => a.id === scope.group.id)?.blocked ?? 0,
      error: over.areas.find((a) => a.id === scope.group.id)?.error ?? 0,
    }).id("space-heading").absolute().left(20).top(12).max_w(Math.max(0, canvasW - 40)).tooltip(scope.group.label) : null;
    /** The card's own space context: overview area by id, else the scoped space's group. @param {CanvasNode} c @returns {{ label: string, branch: string | null } | null} */
    const areaOf = (c) => {
      if (this.scoped && scope?.group && c.area === scope.group.id) return { label: scope.group.label, branch: scope.group.branch ?? null };
      const a = g.areas.find((x) => x.id === c.area);
      return a ? { label: a.label, branch: a.branch ?? null } : null;
    };
    const tiles = noMatch || detail ? [] : g.nodes.map((c) => {
      const n = byAddress.get(c.id);
      const isSel = !this.inspecting && sel === c.id;
      const isPrev = !this.inspecting && this.prevSel === c.id && !isSel;
      const isOpen = isSel || isPrev;
      const target = isSel && g.open ? g.open : c;
      const dim = activeQ && !matches(n, qq) && !isSel;
      const dragging = this.drag?.kind === "card" && this.drag.id === c.id;
      const model = isOpen ? dossierModel(n, {
        terms, messages: this.log, history: this.history, now, area: areaOf(c), tab: c.tab ?? null, home: this.home,
      }) : null;
      const tileTab = this.tabCursor++;
      const tile = div().id(`card-${n.id}`).absolute().left(target.x).top(target.y).w(target.w).h(target.h)
        .when(!dragging, (e) => e.spring("left", SETTLE).spring("top", SETTLE))
        .spring("width", SETTLE).spring("height", SETTLE)
        .transition("opacity", SOFT)
        .opacity(1).border(TILE_BORDER).rounded(5).border_color(alpha(t.foreground, 0))
        .on_mouse_down("left", (e, cx) => this.pressTile(c.id, isSel, e, cx))
        .when(!isSel, (e) => e.on_click((_e, cx) => { cx.stop_propagation(); if (this.sel !== c.id) this.select(c.id); cx.notify(); }))
        .when(isSel, (e) => e.on_scroll_wheel((_e, cx) => cx.stop_propagation()))
        .child(this.card(t, n, c, now, !isSel, dim))
        .when(isOpen, (e) => e.child(this.openCard(t, n, now, cap, isSel, model, isOpen, dossierW)));
      return tile.role(isSel ? "group" : "button").accessibility_label(`agent ${n.label} ${n.id} ${displayedState(n)}`)
        .aria_selected(isSel)
        .focus((s) => s.border_color(t.foreground).bg(alpha(t.foreground, 0.06)))
        .tab_index(tileTab).tab_stop(true);
    });

    const pan = this.getPan();
    const panning = this.drag?.kind === "pan";
    const plane = div().id("fleet-plane").absolute().left(pan.x).top(pan.y).w(g.bounds.w).h(g.bounds.h)
      .when(this.panAuto && !panning, (e) => e.transition("left", SOFT).transition("top", SOFT))
      .children(noMatch ? [] : areas).when(!noMatch && Boolean(heading), (e) => e.child(heading))
      .children(noMatch ? [] : paths).children(noMatch ? [] : counts).children(tiles);

    if (detail) this.tabCursor = mapTabStart;
    const inspected = this.inspecting && sel ? at.get(sel) : null;
    const inspector = inspected ? (() => {
      const n = byAddress.get(inspected.id);
      const model = dossierModel(n, {
        terms, messages: this.log, history: this.history, now, area: areaOf(inspected), tab: inspected.tab ?? null, home: this.home,
      });
      const w = this.panelWidth || this.width;
      return div().id(detail ? "fleet-detail" : "fleet-panel").absolute().right(0).top(0).w(w).h(vh)
        .child(this.openCard(t, n, now, vh, true, model, true, w));
    })() : null;

    return div().id("fleet-canvas").relative().flex_1().min_w(0).min_h(0).overflow_hidden()
      .on_mouse_down("left", (e, cx) => this.pressCanvas(e, cx))
      .on_mouse_move((e, cx) => this.movePointer(e, cx))
      .on_window_mouse_up("left", (_e, cx) => this.release(cx))
      .on_scroll_wheel((e, cx) => this.wheel(e, cx))
      .when(!detail, e => e.child(plane))
      .when(!detail && !noMatch && this.cards.length > 0 && !this.cards.some(c => this.intersects(c)), e =>
        e.child(this.actionControl(t, "fleet-show-agents", "Show agents", "Return to agents", () => this.showAgents()).absolute().left(16).top(16)))
      .when(noMatch || g.nodes.length === 0, (e) => e.child(this.emptyState(t, q, noMatch, g.nodes.length, hiddenShells, hiddenFinished, canvasW)))
      // Fixed corner: empty spaces bottom left (the rail lists them when scoped); the legend lives in its own flow row below the canvas.
      .when(!detail && !this.scoped && over.empty.length > 0, (e) => e.child(h_flex().id("empty-spaces").absolute().left(14).bottom(8).gap(8).items_center()
        .transition("opacity", SOFT).opacity(1)
        .child(label(t, "empty"))
        .children(over.empty.map((s) => div().id(`empty-space:${s.id}`).px(7).h(18).flex().items_center().rounded(9).bg(alpha(t.foreground, 0.05)).border(1).border_color(t.border).text_size(FS.small).text_color(t.muted).child(s.label)))))
      .when(Boolean(inspector), e => e.child(inspector))
      .when(this.pickerOpen, e => e.child(this.rail(t, roots)))
      .when(this.helpOpen, (e) => e.child(this.helpOverlay(t)));
  }

  /** A compact clickable HUD control with a stable id, tooltip and full accessibility semantics. @param {Theme} t @param {string} id @param {string} text @param {string} tip @param {() => void} fn @param {boolean} [on] @param {string | null} [ico] @param {boolean} [commitEdit] @param {boolean} [disabled] */
  actionControl(t, id, text, tip, fn, on = false, ico = null, commitEdit = true, disabled = false) {
    const compact = this.width < 700;
    if (disabled) {
      const off = h_flex().id(id).flex_none().h(24).min_h(24).min_w(24).px(compact ? 2 : 5).gap(compact ? 3 : 4).items_center().justify_center().rounded(2).border(1)
        .border_color(t.hairline ?? alpha(t.muted, 0.4))
        .font_family(FONT.mono).text_size(FS.micro).text_color(t.dim).whitespace_nowrap()
        .tooltip(tip)
        .when(Boolean(ico), (e) => e.child(ic(ico, 11, t.dim)))
        .when(Boolean(text), (e) => e.child(text));
      return off.role("button").accessibility_label(tip).disabled(true);
    }
    const el = h_flex().id(id).flex_none().h(24).min_h(24).min_w(24).px(compact ? 2 : 5).gap(compact ? 3 : 4).items_center().justify_center().rounded(2).border(1)
      .border_color(on ? t.foreground : t.border)
      .when(on, (e) => e.bg(alpha(t.foreground, 0.08)))
      .font_family(FONT.mono).text_size(FS.micro).text_color(on ? t.foreground : t.muted).whitespace_nowrap()
      .cursor_pointer().hover((s) => s.bg(t.hover).border_color(t.foreground))
      .active((s) => s.bg(t.hover).opacity(0.85)).transition("opacity", FAST)
      .tooltip(tip)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); if (commitEdit && this.filtering) this.commitFilterEdit(); fn(); cx.notify(); })
      .when(Boolean(ico), (e) => e.child(ic(ico, 11, on ? t.foreground : t.muted)))
      .when(Boolean(text), (e) => e.child(text));
    return this.a11y(el, tip);
  }

  /** Empty canvas copy, including hidden shell/finished counts and show controls when relevant. @param {Theme} t @param {string} q @param {boolean} noMatch @param {number} nodeCount @param {number} hiddenShells @param {number} hiddenFinished @param {number} [canvasW] */
  emptyState(t, q, noMatch, nodeCount, hiddenShells, hiddenFinished, canvasW = this.width) {
    let text = "No agents yet. With Claude Code installed, run hc run --bg claude in a terminal.";
    /** @type {Element[]} */
    const controls = [];
    if (noMatch) {
      text = `Nothing matches "${q}".`;
    } else if (nodeCount === 0 && (hiddenShells > 0 || hiddenFinished > 0)) {
      const parts = [];
      if (hiddenShells > 0) parts.push(`${hiddenShells} shell${hiddenShells === 1 ? "" : "s"} hidden`);
      if (hiddenFinished > 0) parts.push(`${hiddenFinished} finished hidden`);
      text = `No agents shown · ${parts.join(" · ")}`;
      if (hiddenShells > 0) controls.push(this.actionControl(t, "empty-show-shells", "show shells (s)", `show ${hiddenShells} hidden shell${hiddenShells === 1 ? "" : "s"} (s)`, () => this.toggleShow("shells")));
      if (hiddenFinished > 0) controls.push(this.actionControl(t, "empty-show-finished", "show finished (f)", `show ${hiddenFinished} hidden finished (f)`, () => this.toggleShow("finished")));
    }
    const avail = Math.max(0, canvasW - 48);
    return v_flex().id("fleet-empty").absolute().left(24).top(24).max_w(avail).min_w(0).gap(8).text_size(FS.body).text_color(t.muted)
      .transition("opacity", SOFT).opacity(1)
      .child(div().min_w(0).max_w(avail).whitespace_normal().tooltip(text).child(text))
      .when(controls.length > 0, (e) => e.child(h_flex().gap(6).items_center().children(controls)));
  }

  /** The shortcut help overlay surface. @param {Theme} t */
  helpOverlay(t) {
    const canvasW = this.canvasWidth;
    const w = Math.max(0, Math.min(420, canvasW - 32));
    const compactHelp = this.width < 520 || w <= COMPACT_HELP_W;
    const helpPad = compactHelp ? 6 : 12;
    const helpGap = compactHelp ? 1 : 5;
    const keyW = Math.max(56, Math.min(128, Math.floor(Math.max(0, w - 24) * 0.46)));
    /** @type {[string, string, string?][]} */
    const rows = [
      ["←↑↓→ / h j k l", "move selection", "move"],
      ["Tab / Shift-Tab", "next / previous agent", "next / prev"],
      ["Enter", "focus agent (closes Fleet)"],
      ["p", "peek terminal"],
      ["Shift+K (⇧k)", "give a headless agent a pane"],
      ["Shift+P (⇧p)", "pin / unpin the selected agent"],
      ["m", "jump to a message peer (cycles peers)"],
      ["Space", "fold / unfold selected parent"],
      ["n", "next blocked or errored agent"],
      ["/", "filter fleet (Enter keeps, Esc restores)"],
      ["s / f", "toggle shells / finished"],
      ["[ / ]", "previous / next space"],
      ["z", "toggle overview / one space", "toggle view"],
      ["r", "reset moved cards"],
      ["0", "reset view home"],
      ["?", "toggle this shortcut help"],
      ["Esc", "clear filter / close dossier / close Fleet"],
      ["Mouse", "click opens, drag pans or moves cards, double-click a card focuses its agent, double-click a space label opens that space", "click opens, drag pans or moves cards, double-click a card focuses, double-click a space label opens it"],
    ];
    const close = div().id("fleet-help-close").flex_none().w(24).h(24).min_w(24).min_h(24).flex().items_center().justify_center().rounded(2).border(1)
      .border_color(t.border).text_color(t.muted).tooltip("close help (esc)")
      .child(ic("close", 14, t.muted))
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground).border_color(t.foreground))
      .active((s) => s.bg(alpha(t.foreground, 0.14)).opacity(0.85))
      .transition("opacity", FAST)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.helpOpen = false; cx.notify(); });
    const canvasH = Math.max(0, this.height - HEADER - FOOTER - this.legendRowH(this.scoped));
    return v_flex().id("fleet-help-overlay").absolute().left(16).top(12).w(w).max_h(Math.max(0, canvasH - 20)).p(helpPad).gap(helpGap).rounded(5)
      .bg(t.background).border(1).border_color(t.foreground).shadow_lg()
      .role("dialog").accessibility_label("keyboard shortcuts")
      .overflow_y_scrollbar()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_scroll_wheel((_e, cx) => cx.stop_propagation())
      .child(h_flex().gap(8).items_center()
        .child(h_flex().flex_1().min_w(0).flex_wrap().gap(6).items_center()
          .child(label(t, "shortcuts"))
          .child(div().font_family(FONT.mono).text_size(FS.micro).text_color(t.muted).child("? or esc closes")))
        .child(this.a11y(close, "close help (esc)")))
      .children(rows.map(([k, d, short]) => compactHelp
        ? div().font_family(FONT.mono).text_size(FS.micro).text_color(t.muted).whitespace_normal().child(`${k} · ${short ?? d}`)
        : h_flex().gap(8).items_start()
          .child(div().w(keyW).flex_none().font_family(FONT.mono).text_size(FS.small).text_color(t.foreground).whitespace_normal().child(k))
          .child(div().flex_1().min_w(0).whitespace_normal().text_size(FS.small).text_color(t.muted).child(d))));
  }

  /**
   * The space to scope to when none is chosen: the open card's, else the first with a blocked
   * agent, else the active one, else the first.
   * @param {Node[]} roots @param {import("./types").CanvasArea[]} areas
   */
  firstSpace(roots, areas) {
    if (this.sel && this.homeOf.has(this.sel)) return this.homeOf.get(this.sel);
    const blocked = areas.find((a) => a.blocked + a.error > 0);
    if (blocked) return blocked.id;
    const active = spaceNodes(roots).find((n) => n.active && areas.some((a) => a.id === n.id));
    return active?.id ?? areas[0]?.id ?? null;
  }

  /**
   * The rail of spaces, while scoped: each with its state, agent count and branch; the shown one
   * marked. Click one, or [ and ], to switch. Empty spaces sit quietly at the bottom.
   * @param {Theme} t @param {Node[]} roots
   */
  rail(t, roots) {
    const nodes = spaceNodes(roots);
    const live = nodes.filter((n) => n.count > 0), idle = nodes.filter((n) => !n.count);
    const { groups, empty } = spacesOf(roots);
    /** @type {Map<string, string>} */
    const names = new Map();
    for (const g of groups) names.set(g.id, g.label);
    for (const s of empty) names.set(s.id, s.label);
    const name = (/** @type {Node} */ n) => names.get(n.id) ?? (n.unplaced ? "unplaced" : n.label);
    return v_flex().id(this.picker ? "fleet-picker-menu" : "fleet-rail").w(RAIL_W)
      .when(this.picker, e => e.absolute().right(4).top(0).max_h(this.viewportH()).bg(t.background).shadow_lg()).flex_none().min_h(0).overflow_y_scroll().py(10).gap(2)
      .border_r(1).border_color(t.hairline).transition("opacity", SOFT).opacity(1)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(div().px(14).pb(6).child(label(t, `spaces · ${live.length}`)))
      .child(this.a11y(h_flex().id("rail-overview").mx(6).px(8).min_h(24).py(5).gap(6).items_center().rounded(4).cursor_pointer()
        .hover((s) => s.bg(alpha(t.foreground, 0.05)))
        .active((s) => s.bg(alpha(t.foreground, 0.1)).opacity(0.85))
        .transition("opacity", FAST)
        .tooltip("Show all spaces (z)")
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.setMode("overview"); cx.notify(); })
        .child(div().w(8).h(12).flex_none().font_family(term()).flex().items_center().justify_center().child(ic("chevron-left", 10, t.foreground)))
        .child(div().flex_1().min_w(0).truncate().font_family(FONT.mono).text_size(FS.body).text_color(t.foreground).child("overview")), "show all spaces", { selected: false }))
      .child(div().mx(14).mb(4).h(1).bg(t.hairline))
      .children(live.map((n) => {
        const on = n.id === this.space;
        const { blocked, error } = census([n]);
        const row = v_flex().id(`rail-${n.id}`).mx(6).px(8).min_h(24).py(5).gap(1).rounded(4).cursor_pointer()
          .tooltip(n.branch ? `${name(n)} / ${n.branch}` : name(n))
          .when(on, (e) => e.bg(alpha(t.foreground, 0.07)))
          .hover((s) => s.bg(alpha(t.foreground, 0.05)))
          .active((s) => s.bg(alpha(t.foreground, 0.1)).opacity(0.85))
          .transition("opacity", FAST)
          .on_click((_e, cx) => { cx.stop_propagation(); this.showSpace(n.id); cx.notify(); })
          .child(h_flex().gap(6).items_center()
            .child(div().w(8).h(12).flex_none().font_family(term()).flex().items_center().justify_center()
              .when(on, (e) => e.child(ic("chevron-right", 10, t.foreground))))
            .child(glyph(t, n.rollup, true, 11))
            .child(div().flex_1().min_w(0).truncate().text_size(FS.body).font_weight(on ? 700 : 400).text_color(on ? t.foreground : t.muted).child(name(n)))
            .child(div().flex_none().font_family(FONT.mono).text_size(FS.small).text_color(t.muted).child(String(n.count)))
            .when(blocked > 0, (e) => e.child(h_flex().flex_none().gap(3).items_center()
              .child(ic("status-blocked", 10, t.blocked))
              .child(div().font_family(FONT.mono).text_size(FS.small).text_color(t.blocked).child(String(blocked)))))
            .when(error > 0, (e) => e.child(h_flex().flex_none().gap(3).items_center()
              .child(ic("status-error", 10, t.blocked))
              .child(div().font_family(FONT.mono).text_size(FS.small).text_color(t.blocked).child(String(error))))))
          .when(Boolean(n.branch), (e) => e.child(h_flex().pl(28).gap(4).items_center()
            .child(ic("branch", 10, t.muted))
            .child(div().min_w(0).truncate().font_family(FONT.mono).text_size(FS.micro).text_color(t.muted).tooltip(n.branch).child(n.branch))));
        return this.a11y(row, `space ${name(n)}, ${n.count} agent${n.count === 1 ? "" : "s"}${blocked + error ? ", " + urgencyLabel(blocked, error) : ""}`, { selected: on });
      }))
      .when(idle.length > 0, (e) => e.child(div().px(14).pt(12).pb(4).child(label(t, "empty")))
        .children(idle.map((n) => div().px(28).py(2).truncate().text_size(FS.small).text_color(t.dim).tooltip(name(n)).child(name(n)))));
  }

  /** A space's label: tracked truncating name, agent count, blocked count in color, truncating branch. @param {Theme} t @param {import("./types").CanvasArea} a */
  areaLabel(t, a) {
    return h_flex().gap(8).items_center().overflow_hidden().whitespace_nowrap()
      .accessibility_label(`${a.label}, ${a.count} agents, ${urgencyLabel(a.blocked, a.error)}`)
      .child(div().flex_1().min_w(0).truncate().font_family(FONT.mono).text_size(FS.micro).font_weight(700).text_color(t.foreground).opacity(0.85).tooltip(a.label).child(track(a.label)))
      .child(div().flex_none().font_family(FONT.mono).text_size(FS.micro).text_color(t.muted).child(String(a.count)))
      .when(a.blocked > 0, (e) => e.child(h_flex().flex_none().gap(3).items_center()
        .child(ic("status-blocked", 10, t.blocked))
        .child(div().font_family(FONT.mono).text_size(FS.micro).text_color(t.blocked).child(String(a.blocked)))))
      .when(a.error > 0, (e) => e.child(h_flex().flex_none().gap(3).items_center()
        .child(ic("status-error", 10, t.blocked))
        .child(div().font_family(FONT.mono).text_size(FS.micro).text_color(t.blocked).child(String(a.error)))))
      .when(Boolean(a.branch), (e) => e.child(h_flex().min_w(0).flex_shrink(1).gap(4).items_center()
        .child(ic("branch", 10, t.muted))
        .child(div().min_w(0).truncate().font_family(FONT.mono).text_size(FS.micro).text_color(t.muted).tooltip(a.branch).child(a.branch))));
  }

  /** The flow legend row below the rail+canvas row: edge items wrap, capture status rows carry status semantics. @param {Theme} t */
  legend(t) {
    const compact = this.width < COMPACT_LEGEND_W;
    const innerW = Math.max(0, this.width - LEGEND_PAD_X * 2);
    const item = (/** @type {string} */ name, /** @type {string} */ text) => {
      const base = h_flex().flex_none().items_center().role("image").accessibility_label(text).tooltip(text);
      return compact
        ? base.child(ic(name, 14, t.muted))
        : base.gap(5)
          .child(ic(name, 14, t.muted))
          .child(div().font_family(FONT.mono).text_size(FS.micro).text_color(t.muted).child(text));
    };
    /** @type {Element[]} */
    const items = [item("edge-parent", "parent"), item("edge-message", "message")];
    if (this.scoped) items.push(item("edge-stub", "another space"));
    const statuses = this.captureStatus();
    const statusEls = statuses.length > 1
      ? (() => {
        const label = statuses.map((s) => s.text).join(" · ");
        return [div().min_w(0).truncate().whitespace_nowrap().font_family(FONT.mono).text_size(FS.micro)
          .text_color(statuses.some((s) => s.key === "poll" || s.key === "read") ? t.blocked : t.muted)
          .role("status").accessibility_label(label).tooltip(label).child(`· ${label}`)];
      })()
      : statuses.map((s) => div().min_w(0).whitespace_normal().font_family(FONT.mono).text_size(FS.micro)
        .text_color(s.key === "poll" || s.key === "read" ? t.blocked : t.muted)
        .role("status").accessibility_label(s.text).tooltip(s.text).child(`· ${s.text}`));
    return v_flex().id("fleet-legend").flex_none().w(this.width).max_w(this.width).h(this.legendRowH(this.scoped))
      .px(LEGEND_PAD_X).py(LEGEND_PAD_Y).gap(LEGEND_GAP_Y).items_start().min_w(0)
      .transition("opacity", SOFT).opacity(1)
      .child(h_flex().w(innerW).min_w(0).gap_x(compact ? 10 : 14).gap_y(LEGEND_GAP_Y).items_center().flex_wrap().children(items))
      .children(statusEls);
  }

  // ------------------------------------------------------------------ frame

  /** The window's title bar: drag it to move the window. @param {Theme} t @param {ReturnType<typeof census>} c @param {number} now */
  header(t, c, now) {
    const recent = this.log.filter((m) => m.kind === "message" && now - m.at < 30 * 60000).length;
    const width = this.width;
    const tiny = width < TINY_CHROME_W;
    const tight = width < 600;
    const narrow = width < HEADER_FULL_W;
    const headGap = tiny ? 2 : tight ? 4 : narrow ? 6 : 12;
    const padX = tiny ? 3 : tight ? 6 : narrow ? 8 : 14;
    // Header fit uses the native advance: Herdr draws spaces and track()'s hair spaces at the full
    // monospace width (~0.68em measured in visual captures), which monoTextW's legend estimate undercounts.
    const bitW = (/** @type {string} */ s) => [...String(s)].length * 0.7 * FS.small;
    const makeBit = (/** @type {string} */ s, /** @type {Color} */ color) => div().flex_none().font_family(FONT.mono).text_size(FS.small).text_color(color).child(s);
    /** @type {{ text: string, color: Color, tip?: string }[]} */
    const secondarySpecs = [];
    if (c.done > 0) secondarySpecs.push({ text: `${pad2(c.done)} ${track("done")}`, color: t.muted });
    if (c.idle > 0) secondarySpecs.push({ text: `${pad2(c.idle)} ${track("idle")}`, color: t.muted });
    if (c.unknown > 0) secondarySpecs.push({ text: `${pad2(c.unknown)} ${track("unknown")}`, color: t.muted });
    if (c.headless > 0) secondarySpecs.push({ text: `${pad2(c.headless)} ${track("headless")}`, color: t.muted });
    secondarySpecs.push({ text: `${pad2(recent)} ${track("msgs")} 30m`, color: recent ? t.foreground : t.muted, tip: `${recent} message${recent === 1 ? "" : "s"} first seen in the last 30m` });
    if (c.finished > 0) secondarySpecs.push({ text: `${pad2(c.finished)} ${track("ended")}`, color: t.muted });
    let hideLive = false;
    const overflowTipFor = () => `${hideLive ? `LIVE ${pad2(c.live)} · ` : ""}WORKING ${pad2(c.working)} · DONE ${pad2(c.done)} · IDLE ${pad2(c.idle)} · UNKNOWN ${pad2(c.unknown)} · HEADLESS ${pad2(c.headless)} · MSGS ${pad2(recent)} first seen in 30m · ENDED ${pad2(c.finished)}`;
    const overflowTextFor = (/** @type {number} */ shown) => `+${secondarySpecs.length - shown + Number(width < 520) + Number(hideLive)}`;
    const brandW = monoTextW(track("fleet"), FS.title);
    const attention = urgencyLabel(c.blocked, c.error);
    const attentionText = width < 700 || (narrow && this.filter.trim()) ? `${c.blocked} input · ${c.error} err` : attention;
    const active = Boolean(this.filter.trim());
    const matchesLabel = `${this.matchIds.size} match${this.matchIds.size === 1 ? "" : "es"}`;
    const matchText = width < 900 ? String(this.matchIds.size) : matchesLabel;
    const clear = active && !this.filtering;
    const clearText = width < 900 ? "×" : "Clear";
    const clearW = Math.max(24, monoTextW(clearText, FS.micro) + (width < 700 ? 6 : 12));
    const actionable = c.blocked + c.error > 0;
    const summaryW = Math.max(24, bitW(attentionText) + (width < 700 ? 4 : 12));
    const nextText = width < 900 ? "n" : "Next";
    const filterText = width < 900 ? "" : "Filter";
    const nextW = Math.max(24, monoTextW(nextText, FS.micro) + 12);
    const filterW = filterText ? monoTextW(filterText, FS.micro) + 12 : 24;
    const primaryAll = [
      { text: `${pad2(c.live)} ${track("live")}`, color: t.foreground, live: true },
      { text: attentionText, color: c.blocked + c.error ? t.blocked : t.muted },
      { text: `${pad2(c.working)} ${track("working")}`, color: c.working ? t.foreground : t.muted },
    ].filter((_, i) => (width >= 520 || i !== 2) && (i !== 1 || c.blocked + c.error > 0)).map((b) => ({ ...b, w: actionable && b.text === attentionText ? summaryW : bitW(b.text) }));
    // LIVE is the last thing to fold into +N, after the clock and machine names, when nothing else fits.
    const primaryShown = () => primaryAll.filter((b) => !(hideLive && b.live));
    const itemCountFor = () => 2 + primaryShown().length;
    const baseSumFor = () => brandW + 1 + primaryShown().reduce((sum, b) => sum + b.w, 0);
    /** Left width with the first `shown` secondary counters visible and the rest behind +N. @param {number} shown */
    const leftNeedW = (shown) => {
      const bits = secondarySpecs.slice(0, shown).reduce((sum, b) => sum + bitW(b.text), 0);
      const rest = shown < secondarySpecs.length || width < 520 || hideLive;
      return baseSumFor() + bits + (rest ? bitW(overflowTextFor(shown)) : 0) + (itemCountFor() + shown - (rest ? 0 : 1)) * headGap;
    };
    const allMachines = machines();
    const machineState = (/** @type {any} */ m) => m.layout === "ready" ? "ready" : m.layout === "loading" ? "loading" : "offline";
    const machineName = (/** @type {any} */ m) => m.name ?? "local";
    const allMachineTip = `machines: ${allMachines.map((m) => `${machineName(m)} ${machineState(m)}`).join(" · ")}`;
    const baseMaxMachineW = tiny ? 36 : tight ? 56 : narrow ? 68 : width < 900 ? 80 : 96;
    const clockStr = clock(now);
    const clockW = bitW(clockStr);
    const makePlan = (/** @type {boolean} */ showClock, /** @type {number} */ shownCount, /** @type {number} */ maxMachineW) => {
      const count = Math.max(0, Math.min(shownCount, allMachines.length));
      const machineWidths = allMachines.slice(0, count).map((m) => 11 + 4 + Math.min(monoTextW(machineName(m), FS.small), maxMachineW));
      const moreN = allMachines.length - count;
      const moreW = moreN > 0 ? bitW(`+${moreN}`) : 0;
      /** @type {number[]} */
      const rightWidths = [nextW, filterW, ...machineWidths];
      if (this.picker) rightWidths.push(24);
      if (active) rightWidths.push(bitW(matchText));
      if (clear) rightWidths.push(clearW);
      if (moreN > 0) rightWidths.push(moreW);
      rightWidths.push(1);
      if (showClock) rightWidths.push(clockW);
      rightWidths.push(24);
      const rightW = rightWidths.reduce((sum, x) => sum + x, 0) + Math.max(0, rightWidths.length - 1) * headGap;
      const leftAvail = width - padX * 2 - headGap - rightW - CHROME_SAFETY;
      let secondaryShown = 0;
      if (!narrow) for (let k = secondarySpecs.length; k > 0; k--) if (leftNeedW(k) <= leftAvail) { secondaryShown = k; break; }
      const showSecondary = secondaryShown === secondarySpecs.length;
      return { showClock, shownCount: count, maxMachineW, moreN, rightW, leftAvail, showSecondary, secondaryShown, ok: leftNeedW(secondaryShown) <= leftAvail };
    };
    let showClock = !tiny;
    let shownMachines = Math.min(allMachines.length, narrow ? 1 : 2);
    let maxMachineW = baseMaxMachineW;
    let plan = makePlan(showClock, shownMachines, maxMachineW);
    if (!plan.showSecondary && !narrow && makePlan(false, shownMachines, maxMachineW).secondaryShown > plan.secondaryShown) {
      showClock = false;
      plan = makePlan(false, shownMachines, maxMachineW);
    }
    let guard = 0;
    while (!plan.ok && guard++ < 40) {
      if (showClock) { showClock = false; plan = makePlan(showClock, shownMachines, maxMachineW); continue; }
      if (shownMachines > 0) { shownMachines--; plan = makePlan(showClock, shownMachines, maxMachineW); continue; }
      if (maxMachineW > 0 && allMachines.length > 0) { maxMachineW = Math.max(0, maxMachineW - 12); plan = makePlan(showClock, shownMachines, maxMachineW); continue; }
      if (!hideLive) { hideLive = true; plan = makePlan(showClock, shownMachines, maxMachineW); continue; }
      break;
    }
    const left = h_flex().id("fleet-header-left").flex_1().min_w(0).overflow_hidden().gap(headGap).items_center()
      .child(div().flex_none().font_family(FONT.mono).text_size(FS.title).font_weight(700).text_color(t.foreground).child(track("fleet")))
      .child(div().flex_none().w(1).h(14).bg(t.hairline))
      .children(primaryShown().map(b => {
        const bit = makeBit(b.text, b.color);
        if (b.text !== attentionText) return bit;
        if (!actionable) return bit.tooltip(attention).accessibility_label(attention);
        const tip = `${attention} · next agent (n)`;
        return this.a11y(bit.id("fleet-attention").w(summaryW).min_w(24).min_h(24).flex().items_center().justify_center()
          .border(1).border_color(t.blocked).rounded(3).cursor_pointer().tooltip(tip)
          .hover(s => s.bg(t.hover)).on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { cx.stop_propagation(); this.nextUrgent(); cx.notify(); }), tip);
      }))
      .children(secondarySpecs.slice(0, plan.secondaryShown).map((b) => b.tip ? makeBit(b.text, b.color).id("header-msgs").tooltip(b.tip).accessibility_label(b.tip) : makeBit(b.text, b.color)))
      .when(!plan.showSecondary || hideLive, (e) => e.child(div().id("header-overflow").flex_none().font_family(FONT.mono).text_size(FS.small).text_color(t.muted)
        .role("status").accessibility_label(overflowTipFor()).tooltip(overflowTipFor()).child(overflowTextFor(plan.secondaryShown))));
    const close = div().id("fleet-close").flex_none().w(24).h(24).min_w(24).min_h(24).flex().items_center().justify_center().rounded(3).text_color(t.muted).cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .active((s) => s.bg(alpha(t.foreground, 0.14)).opacity(0.85))
      .transition("opacity", FAST)
      .tooltip("close (esc)")
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); this.close(); })
      .child(ic("close", 14, t.muted));
    const shownList = allMachines.slice(0, plan.shownCount);
    const moreMachines = allMachines.slice(plan.shownCount);
    const machineBit = (/** @type {any} */ m) => {
      const name = machineName(m);
      const state = machineState(m);
      const label = `machine ${name} · ${state}`;
      const iconName = state === "ready" ? "status-done" : state === "loading" ? "status-working" : "status-ended";
      return h_flex().id(`machine-${name}`).flex_none().gap(4).items_center().role("status").accessibility_label(label).tooltip(label)
        .child(ic(iconName, 11, state === "ready" ? t.muted : t.dim))
        .child(div().flex_none().max_w(plan.maxMachineW).min_w(0).truncate().font_family(FONT.mono).text_size(FS.small).text_color(state === "ready" ? t.muted : t.dim).tooltip(label).child(name));
    };
    const moreMachinesTip = `${moreMachines.length} more machine${moreMachines.length === 1 ? "" : "s"}: ${moreMachines.map((m) => `${machineName(m)} ${machineState(m)}`).join(" · ")} · ${allMachineTip}`;
    const right = h_flex().flex_none().gap(headGap).items_center()
      .child(this.actionControl(t, "fleet-next", nextText, actionable ? "next blocked or errored (n)" : "no blocked or errored agents",
        () => this.nextUrgent(), false, null, false, !actionable).w(nextW))
      .child(this.actionControl(t, "fleet-filter", filterText, "filter fleet (/)", () => {
        this.helpOpen = false;
        this.handle.focus();
        if (this.suspended) this.restoreOrigin();
        if (this.filtering) this.commitFilterEdit();
        else { this.filterPrev = this.filter; this.filtering = true; }
      }, this.filtering || active, filterText ? null : "filter", false).w(filterW))
      .when(active, e => e.child(makeBit(matchText, t.foreground).id("fleet-matches").role("status").tooltip(matchesLabel).accessibility_label(matchesLabel)))
      .when(clear, e => e.child(this.actionControl(t, "fleet-filter-clear", clearText, "Clear filter", () => { this.filter = ""; }).w(clearW)))
      .when(this.picker, e => e.child(this.actionControl(t, "fleet-picker", "▾", "Choose space ([ / ])", () => {
        this.pickerOpen = !this.pickerOpen;
      }, this.pickerOpen).w(24)))
      .children(shownList.map(machineBit))
      .when(moreMachines.length > 0, (e) => e.child(h_flex().id("header-machines-more").flex_none().font_family(FONT.mono).text_size(FS.small).text_color(t.muted)
        .role("status").accessibility_label(moreMachinesTip).tooltip(moreMachinesTip).child(`+${moreMachines.length}`)))
      .child(div().flex_none().w(1).h(14).bg(t.hairline))
      .when(plan.showClock, (e) => e.child(makeBit(clockStr, t.muted)))
      .child(this.a11y(close, "close Fleet (esc)"));
    return h_flex().id("fleet-header").h(HEADER).flex_none().px(padX).gap(headGap).items_center().border_b(1).border_color(t.hairline)
      .child(left)
      .child(right);
  }

  /** @param {Theme} t */
  footer(t) {
    const width = this.width;
    const full = "←↑↓→ move·↵ focus·p peek·⇧p pin·m msg·/ filter·s/f·r relayout·0 home·z·? help·esc";
    const compact = "r relayout·0 home·z·? help·esc";
    const tight = width < 600;
    const narrow = width < 700;
    const tiny = width < TINY_CHROME_W;
    const shortControls = width < SHORT_CONTROLS_W;
    const committedQ = this.filter.trim();
    const showPill = Boolean(committedQ);
    const hintText = tiny ? "0·z·?·esc" : tight ? "r·0·z·? help·esc" : width < COMPACT_HINT_W ? compact : full;
    const px = tight ? 2 : narrow ? 5 : 14;
    const gap = tight ? 2 : narrow ? 3 : 10;
    const wrapperGap = narrow ? 2 : 4;
    const controlWidth = (/** @type {string} */ text, /** @type {string | null} */ ico) => {
      const cpx = narrow ? 2 : 5;
      const cg = narrow ? 3 : 4;
      const inner = cpx * 2 + 2 + (ico ? 11 : 0) + (text && ico ? cg : 0) + (text ? monoTextW(text, FS.micro) : 0);
      return Math.max(24, inner);
    };
    const pinned = this.mode !== "auto" && this.spaceOrder.length > 0;
    /** @type {{ id: string, text: string, ico: string | null, tip: string, on: boolean, disabled: boolean, commitEdit: boolean, fn: () => void }[]} */
    const specs = [
      {
        id: "fleet-shells",
        text: shortControls ? "s" : narrow ? "shells" : `shells ${this.showShells ? "on" : "off"}`,
        ico: null,
        tip: `toggle shells (s)${this.showShells ? " · on" : " · off"}`,
        on: this.showShells,
        disabled: false,
        commitEdit: true,
        fn: () => this.toggleShow("shells"),
      },
      {
        id: "fleet-finished",
        text: shortControls ? "f" : narrow ? "finished" : `finished ${this.showFinished ? "on" : "off"}`,
        ico: null,
        tip: `toggle finished terminals (f)${this.showFinished ? " · on" : " · off"}`,
        on: this.showFinished,
        disabled: false,
        commitEdit: true,
        fn: () => this.toggleShow("finished"),
      },
      {
        id: "fleet-home",
        text: shortControls ? "0" : "home",
        ico: null,
        tip: "reset view home (0)",
        on: false,
        disabled: false,
        commitEdit: true,
        fn: () => this.resetHome(),
      },
      {
        id: "fleet-relayout",
        text: shortControls ? "r" : narrow ? "rl" : "relayout",
        ico: null,
        tip: "reset moved cards (r)",
        on: false,
        disabled: false,
        commitEdit: true,
        fn: () => this.resetMoved(),
      },
      {
        id: "fleet-mode",
        text: shortControls ? "z" : "mode",
        ico: null,
        tip: "toggle overview / one space (z)",
        on: pinned,
        disabled: false,
        commitEdit: true,
        fn: () => this.toggleMode(),
      },
      {
        id: "fleet-help",
        text: shortControls ? "?" : "help",
        ico: null,
        tip: "shortcut help (?)",
        on: this.helpOpen,
        disabled: false,
        commitEdit: true,
        fn: () => { this.helpOpen = !this.helpOpen; },
      },
    ];
    const specWidth = (/** @type {any} */ s) => controlWidth(s.text, s.ico);
    const controlsWidthOf = (/** @type {any[]} */ list) => list.reduce((sum, s) => sum + specWidth(s), 0) + Math.max(0, list.length - 1) * wrapperGap;
    const renderControl = (/** @type {any} */ s) => this.actionControl(t, s.id, s.text, s.tip, s.fn, s.on, s.ico, s.commitEdit, s.disabled);
    const view = `${this.scoped ? "space" : "overview"} · ${pinned ? "pinned" : "auto"}`;
    const compactView = tiny || showPill;
    const viewStr = compactView ? view.toUpperCase() : track(view);
    const viewW = monoTextW(viewStr, FS.micro);
    if (this.suspended) {
      return h_flex().id("fleet-footer").h(FOOTER).items_center().gap(6).px(6)
        .child(div().id("fleet-filter-pill").child("Filter suspended ·"))
        .child(this.actionControl(t, "fleet-restore", "Restore", "Restore filter and view", () => this.restoreOrigin()))
        .child(this.actionControl(t, "fleet-filter-clear", "Clear", "Clear suspended filter", () => {
          if (!this.inspecting) this.origin = null;
          this.suspended = false;
        }));
    }
    if (this.filtering) {
      const editHint = narrow ? "esc" : "esc restore";
      const editPadX = narrow ? 3 : 4;
      const editGap = narrow ? 3 : 6;
      const keepW = controlWidth("keep", null);
      const clearW = controlWidth("clear", null);
      const cursorW = monoTextW("▏", FS.micro);
      const editFixed = 11 + cursorW + monoTextW(editHint, FS.micro) + keepW + clearW;
      const editMin = 2 + editPadX * 2 + editFixed + 5 * editGap;
      const queryReserve = narrow ? 32 : 48;
      const availForControls = width - px * 2 - gap * 2 - (editMin + queryReserve) - viewW - CHROME_SAFETY;
      /** @type {any[]} */
      const shownSpecs = [];
      for (const s of specs) {
        const next = [...shownSpecs, s];
        if (!shownSpecs.length || controlsWidthOf(next) <= availForControls) shownSpecs.push(s);
        else break;
      }
      const editTab = this.tabCursor++;
      const edit = h_flex().id("fleet-filter-edit").flex_1().min_w(0).min_h(24).border(1).border_color(t.border).rounded(2).px(editPadX)
        .items_center().gap(editGap).text_size(FS.micro).text_color(t.foreground)
        .cursor_pointer().tooltip("filter fleet")
        .focus((s) => s.border_color(t.foreground).bg(t.hover))
        .tab_index(editTab).tab_stop(true)
        .role("search_input").accessibility_label("filter fleet")
        .on_mouse_down("left", (_e, cx) => { cx.stop_propagation(); this.handle.focus(); })
        .on_click((_e, cx) => { cx.stop_propagation(); this.handle.focus(); cx.notify(); })
        .child(ic("filter", 11, t.foreground))
        .child(div().flex_1().min_w(0).truncate().font_family(FONT.mono).tooltip(`filter: ${this.filter}`).child(`filter: ${this.filter}`))
        .child(div().flex_none().font_family(term()).child("▏"))
        .child(div().flex_none().font_family(FONT.mono).text_color(t.muted).child(editHint))
        .child(this.actionControl(t, "fleet-filter-keep", "keep", "keep filter (enter)", () => { this.commitFilterEdit(); this.handle.focus(); }, true, null, false))
        .child(this.actionControl(t, "fleet-filter-clear", "clear", "clear filter", () => { this.filter = ""; this.filtering = false; this.handle.focus(); }, false, null, false));
      const controls = h_flex().flex_none().gap(wrapperGap).items_center().children(shownSpecs.map(renderControl));
      return h_flex().id("fleet-footer").h(FOOTER).flex_none().px(px).items_center().gap(gap).border_t(1).border_color(t.hairline)
        .child(edit)
        .child(controls)
        .child(div().flex_none().font_family(FONT.mono).text_size(FS.micro).text_color(pinned ? t.foreground : t.muted).child(viewStr));
    }
    const controlsW = controlsWidthOf(specs);
    const pillText = `/ ${committedQ}`;
    const pillNatural = 11 + 5 + monoTextW(pillText, FS.micro);
    const hintW = monoTextW(hintText, FS.micro);
    let pillMaxW = 0;
    let truncHint = false;
    let hintAvail = 0;
    if (showPill) {
      // Hide the hint while a filter is active so the committed pill keeps visible query text.
      pillMaxW = Math.max(0, Math.min(pillNatural, width - px * 2 - 2 * gap - controlsW - viewW - CHROME_SAFETY));
    } else {
      hintAvail = Math.max(0, width - px * 2 - 2 * gap - controlsW - viewW - CHROME_SAFETY);
      truncHint = tiny || hintW > hintAvail + 0.01;
    }
    const hint = showPill ? null : div().id("fleet-hint").flex_1().min_w(0).whitespace_nowrap().font_family(FONT.mono).text_size(FS.micro).text_color(t.muted)
      .when(truncHint, (e) => e.truncate()).tooltip(hintText).child(hintText);
    const pill = showPill
      ? h_flex().id("fleet-filter-pill").flex_none().min_w(0).max_w(pillMaxW).overflow_hidden().gap(5).items_center().text_color(t.foreground)
        .tooltip(pillText)
        .child(ic("filter", 11, t.foreground))
        .child(div().flex_1().min_w(0).truncate().font_family(FONT.mono).text_size(FS.micro).tooltip(pillText).child(pillText))
      : null;
    const controls = h_flex().flex_none().gap(wrapperGap).items_center().children(specs.map(renderControl));
    return h_flex().id("fleet-footer").h(FOOTER).flex_none().px(px).items_center().gap(gap).border_t(1).border_color(t.hairline)
      .when(Boolean(hint), (e) => e.child(hint))
      .when(Boolean(pill), (e) => e.child(pill))
      .child(controls)
      .child(div().flex_none().font_family(FONT.mono).text_size(FS.micro).text_color(pinned ? t.foreground : t.muted).child(viewStr));
  }

  /** @param {Context} cx */
  render(cx) {
    const t = palette(theme());
    const now = Date.now();
    const z = zoom();
    if (this.winWidth != null && this.winHeight != null) {
      this.width = this.winWidth / z;
      this.height = this.winHeight / z;
    }
    const live = terminals();
    const paneAgents = agents();
    const paneList = panes();
    this.trackEnded(live, now);
    const { roots, byAddress, terms } = buildTree({
      terminals: live, extra: this.extra, agents: paneAgents, panes: paneList, spaces: spaces(),
      showShells: this.showShells, showFinished: this.showFinished, ended: this.ended, now,
    });
    this.byAddress = byAddress;
    this.roots = roots;
    this.spaceOf = new Map();
    this.parentAgentOf = new Map();
    /** @param {Node} n @param {string | null} spaceId @param {string | null} parentAgent */
    const walkTree = (n, spaceId, parentAgent) => {
      if (n.kind === "agent") {
        if (spaceId) this.spaceOf.set(n.id, spaceId);
        if (parentAgent) this.parentAgentOf.set(n.id, parentAgent);
        for (const c of n.children) walkTree(c, spaceId, n.id);
      } else if (n.kind === "space") {
        for (const c of n.children) walkTree(c, n.id, parentAgent);
      } else {
        for (const c of n.children) walkTree(c, spaceId, parentAgent);
      }
    };
    for (const r of roots) walkTree(r, null, null);
    const agentList = agentsIn(roots);
    this.order = agentList.map((n) => n.id);
    if (this.sel && !byAddress.has(this.sel)) {
      if (this.inspecting) this.restoreOrigin();
      else this.select(null);
    }
    this.watchTurns(terms, cx);
    // When an agent's state began: its status_ms, else what Herdr saw (agents().since, panes only).
    const since = new Map(paneAgents.map((a) => [a.address, a.since]));
    const nextHistory = record(this.history, agentList.map((n) => ({ address: n.id, status: n.status, statusAt: n.term.statusAt ?? since.get(n.id) ?? null, live: n.term.live })), now);
    if (nextHistory !== this.history) { this.history = nextHistory; localStorage.setItem("history", JSON.stringify(nextHistory)); }

    this.tokens = t;
    const probeVh = Math.max(0, this.height - HEADER - FOOTER - this.legendRowH(false) - (spacesOf(roots).empty.length > 0 ? EMPTY_TRAY_LANE : 0));
    const scopeProbe = layoutCanvas(roots, messageEdges(this.log), Math.max(0, this.width), { moved: this.moved, folded: this.effectiveFolded(roots, this.filter), height: probeVh });
    this.matchIds = new Set(agentList.filter(n => matches(n, this.filter)).map(n => n.id));
    const scopedPre = scopeProbe.areas.length > 0 && (this.mode === "space" || (this.mode === "auto" && !scopeProbe.fits));
    const wasScoped = this.scoped;
    this.setViewport(scopedPre);
    // Tab indices follow visual reading order: header, rail (when scoped), canvas, footer.
    this.tabCursor = 0;
    const header = this.header(t, census(roots), now);
    /** @type {number} */
    const railBase = this.tabCursor;
    const railTabs = scopedPre && !this.picker ? this.railTabCount(roots) : 0;
    this.tabCursor = railBase + railTabs;
    const canvas = this.canvas(t, roots, byAddress, terms, now, wasScoped, scopeProbe);
    /** @type {number} */
    const afterCanvas = this.tabCursor;
    this.tabCursor = railBase;
    const rail = this.scoped && !this.picker && !(this.inspecting && !this.panelWidth) ? this.rail(t, roots) : null;
    this.tabCursor = afterCanvas;
    const legend = this.legend(t);
    const footer = this.footer(t);
    return v_flex().id("fleet").size_full().min_h(0).bg(t.background).border(1).border_color(t.border).rounded(8)
      .font_family(FONT.ui).text_color(t.foreground).text_size(FS.body)
      .track_focus(this.handle)
      .on_size_change((size, cx) => {
        this.winWidth = size.width; this.winHeight = size.height;
        const z = zoom();
        const w = size.width / z, h = size.height / z;
        if (w === this.width && h === this.height) return;
        this.width = w; this.height = h;
        if (this.sel) this.pendingReveal = this.sel;
        cx.notify();
      })
      .on_key_down((e, cx) => this.onKey(e, cx))
      .child(header)
      .child(h_flex().flex_1().min_h(0).items_stretch()
        .when(Boolean(rail), (e) => e.child(rail))
        .child(canvas))
      .child(legend)
      .child(footer);
  }
}
