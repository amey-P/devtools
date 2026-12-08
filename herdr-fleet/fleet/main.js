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
import { terminals, agents, spaces, machines, run, hc, home, theme, props, closeOverlay, nextCommand } from "herdr";
import { buildTree, census, taskOf, flagsOf, nameOf, agentsIn, matches } from "./tree.js";
import { FS, alpha, mono, track, label, tag, pad2, duration, clock, clean, icon, ink, glyph, meter, button, tilde, spark } from "./ui.js";
import { parseHc, merge, edges as messageEdges, involving } from "./messages.js";
import { layoutCanvas, layoutSpace, parentCurve, messageCurve, arrowhead, elbow, heat, nearest } from "./graph.js";
import { record } from "./activity.js";

/** @typedef {import("./types").Theme} Theme */
/** @typedef {import("./types").Node} Node */
/** @typedef {import("./types").Term} Term */
/** @typedef {import("./types").Message} Message */
/** @typedef {import("./types").CanvasNode} CanvasNode */
/** @typedef {import("gpui-kit").Element} Element */
/** @typedef {import("gpui-kit").Context} Context */
/** @typedef {import("gpui-kit").Color} Color */

const HEADER = 38;
const FOOTER = 26;
const OPEN_W = 460;

/** @param {string} key @param {any} fallback */
function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) ?? "null"); return v ?? fallback; } catch { return fallback; }
}

export default class Fleet extends View {
  /** @param {any} _props @param {Context} cx */
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    /** Agents whose sub-agents are folded away. @type {Set<string>} */
    this.folded = new Set(load("folded", []));
    this.showShells = Boolean(load("shells", false));
    this.showFinished = Boolean(load("finished", false));
    /** @type {string | null} the open card; Fleet opens on the overview, with none */
    this.sel = null;
    this.filter = "";
    this.filtering = false;
    /** Finished terminals from `hc ls --all` (terminals() lists live ones only). @type {Record<string, any>[]} */
    this.extra = [];
    /** When a live terminal was last seen ending, by address. @type {Record<string, number>} */
    this.ended = load("ended", {});
    /** @type {Set<string> | null} */
    this.lastLive = null;
    this.home = home();
    this.width = 1000;
    this.height = 700;
    /** Messages seen so far, oldest first. @type {Message[]} */
    this.log = load("log", []);
    /** The turn each terminal was last read at. @type {Record<string, number>} */
    this.turns = {};
    /** @type {string[]} terminals waiting to be read */
    this.queue = [];
    this.reading = 0;
    /** State changes per agent. @type {import("./types").History} */
    this.history = load("history", {});
    /** Where the canvas is panned to. @type {{ x: number, y: number }} */
    this.pan = load("pan", { x: 0, y: 0 });
    /** Cards someone dragged: offsets from their automatic spot. @type {Record<string, { dx: number, dy: number }>} */
    this.moved = load("moved", {});
    /** A press in progress: panning, or a card being pressed or dragged. @type {any} */
    this.drag = null;
    /** The last layout, for keys and revealing. @type {CanvasNode[]} */
    this.cards = [];
    /** Agents in tree order, for Tab. @type {string[]} */
    this.order = [];
    /** @type {Map<string, Node> | null} */
    this.byAddress = null;
    this.pollFinished(cx);
    cx.timer.every(1000, (cx) => cx.notify());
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
      if (r.code !== 0) return;
      const j = JSON.parse(r.stdout);
      this.extra = (j.terminals ?? []).filter((/** @type {any} */ t) => t.state === "finished");
      cx.notify();
    } catch { /* the core is restarting: try again next time */ }
  }

  /**
   * Queues a screen read for each agent whose turn counter moved (every agent, the first time).
   * @param {Map<string, Term>} terms @param {Context} cx
   */
  watchTurns(terms, cx) {
    for (const t of terms.values()) {
      if (!t.live || !(t.agent || t.parent) || this.turns[t.address] === t.turn) continue;
      this.turns[t.address] = t.turn;
      if (!this.queue.includes(t.address)) this.queue.push(t.address);
    }
    this.pump(cx);
  }

  /** Reads queued screens, three at a time, and keeps the <hc> blocks found. @param {Context} cx */
  pump(cx) {
    while (this.reading < 3 && this.queue.length) {
      const addr = this.queue.shift();
      this.reading++;
      hc(["read", addr, "--lines", "600"])
        .then((r) => {
          if (r.code !== 0) return;
          const next = merge(this.log, parseHc(r.stdout, addr, Date.now()));
          if (next === this.log) return;
          this.log = next;
          localStorage.setItem("log", JSON.stringify(next));
          cx.notify();
        })
        .catch(() => { /* gone, or the core is busy: the next turn reads it again */ })
        .finally(() => { this.reading--; this.pump(cx); });
    }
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

  /** @param {string} id */
  toggleFold(id) {
    this.folded.has(id) ? this.folded.delete(id) : this.folded.add(id);
    localStorage.setItem("folded", JSON.stringify([...this.folded]));
  }

  /** @param {"shells" | "finished"} which */
  toggleShow(which) {
    if (which === "shells") this.showShells = !this.showShells;
    else this.showFinished = !this.showFinished;
    localStorage.setItem(which, JSON.stringify(which === "shells" ? this.showShells : this.showFinished));
  }

  /** @param {{ x: number, y: number }} p */
  setPan(p) {
    this.pan = { x: Math.round(p.x), y: Math.round(p.y) };
    localStorage.setItem("pan", JSON.stringify(this.pan));
  }

  /** Pans so a card (opened, so as wide as an open card) is in view. @param {string | null} id */
  reveal(id) {
    const c = this.cards.find((n) => n.id === id);
    if (!c) return;
    const vw = this.width, vh = this.height - HEADER - FOOTER;
    let { x, y } = this.pan;
    const w = Math.max(c.w, OPEN_W), h = Math.max(c.h, 360);
    if (c.x + x < 12) x = 12 - c.x;
    else if (c.x + w + x > vw - 12) x = vw - 12 - w - c.x;
    if (c.y + y < 12) y = 12 - c.y;
    else if (c.y + h + y > vh - 12) y = Math.max(12 - c.y, vh - 12 - h - c.y);
    if (x !== this.pan.x || y !== this.pan.y) this.setPan({ x, y });
  }

  /** @param {string | null} id */
  select(id) {
    this.sel = id;
    if (id) this.reveal(id);
  }

  /** @param {any} e @param {Context} cx */
  onKey(e, cx) {
    const k = e.key;
    if (this.filtering) {
      if (k === "escape") { this.filtering = false; this.filter = ""; }
      else if (k === "enter") this.filtering = false;
      else if (k === "backspace") this.filter = this.filter.slice(0, -1);
      else if (e.key_char && !e.modifiers?.control && !e.modifiers?.platform) this.filter += e.key_char;
      else return;
      cx.stop_propagation(); cx.notify(); return;
    }
    const cur = this.sel ? this.byAddress?.get(this.sel) : undefined;
    const shift = Boolean(e.modifiers?.shift);
    /** @type {Record<string, "left" | "right" | "up" | "down">} */
    const dirs = { left: "left", h: "left", right: "right", l: "right", up: "up", k: "up", down: "down", j: "down" };
    if (k === "k" && shift) this.keep(cur);
    else if (dirs[k]) {
      const next = this.sel ? nearest(this.cards, this.sel, dirs[k]) : this.cards[0]?.id ?? null;
      if (next) this.select(next);
    } else if (k === "tab") {
      const o = this.order;
      if (o.length) this.select(o[((this.sel ? o.indexOf(this.sel) : -1) + (shift ? -1 : 1) + o.length) % o.length]);
    } else if (k === "enter") this.focusAgent(cur);
    else if (k === "space" && cur) this.toggleFold(cur.id);
    else if (k === "p") this.peek(cur);
    else if (k === "n") this.nextUrgent();
    else if (k === "/") { this.filtering = true; this.filter = ""; }
    else if (k === "s") this.toggleShow("shells");
    else if (k === "f") this.toggleShow("finished");
    else if (k === "r") { this.moved = {}; localStorage.setItem("moved", "{}"); }
    else if (k === "0") this.setPan({ x: 0, y: 0 });
    else if (k === "escape") {
      if (this.filter) this.filter = "";
      else if (this.sel) this.sel = null;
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
      if (n && (n.status === "blocked" || n.status === "error")) { this.select(n.id); return; }
    }
  }

  // ------------------------------------------------------------------ pointer

  /** A press on empty canvas: pan, or (no movement) close the open card. @param {any} e @param {Context} cx */
  pressCanvas(e, cx) {
    cx.stop_propagation();
    this.handle.focus();
    this.drag = { kind: "pan", sx: e.position.x, sy: e.position.y, x0: this.pan.x, y0: this.pan.y, moved: false };
  }

  /** A press on a card: drag it, or (no movement) open it; a double press focuses it. @param {string} id @param {any} e @param {Context} cx */
  pressCard(id, e, cx) {
    cx.stop_propagation();
    this.handle.focus();
    const m = this.moved[id] ?? { dx: 0, dy: 0 };
    this.drag = { kind: "card", id, sx: e.position.x, sy: e.position.y, dx0: m.dx, dy0: m.dy, moved: false, double: e.click_count === 2 };
  }

  /** @param {any} e @param {Context} cx */
  movePointer(e, cx) {
    const d = this.drag;
    if (!d) return;
    const dx = e.position.x - d.sx, dy = e.position.y - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    if (d.kind === "pan") this.pan = { x: d.x0 + dx, y: d.y0 + dy };
    else this.moved[d.id] = { dx: d.dx0 + dx, dy: d.dy0 + dy };
    cx.notify();
  }

  /** @param {Context} cx */
  release(cx) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    if (d.kind === "pan") {
      if (d.moved) this.setPan(this.pan);
      else this.sel = null;
    } else if (d.moved) localStorage.setItem("moved", JSON.stringify(this.moved));
    else if (d.double) this.focusAgent(this.byAddress?.get(d.id));
    else this.sel = this.sel === d.id ? null : d.id;
    cx.notify();
  }

  /** @param {any} e @param {Context} cx */
  wheel(e, cx) {
    const px = e.delta?.x || (e.delta_lines?.x ?? 0) * 24;
    const py = e.delta?.y || (e.delta_lines?.y ?? 0) * 24;
    if (!px && !py) return;
    this.setPan({ x: this.pan.x + px, y: this.pan.y + py });
    cx.stop_propagation();
    cx.notify();
  }

  // ------------------------------------------------------------------ cards

  /** A key/value line, as a list (empty when there's no value). @param {Theme} t @param {string} k @param {Element | string | null | undefined} v @returns {Element[]} */
  kv(t, k, v) {
    if (v == null || v === "") return [];
    return [h_flex().items_start().gap(10).min_h(19)
      .child(div().w(72).flex_none().pt(2).child(label(t, k)))
      .child(typeof v === "string" ? div().flex_1().min_w(0).text_size(FS.body).text_color(t.foreground).whitespace_normal().child(v) : v)];
  }

  /** The tags a card carries. @param {Theme} t @param {Node} n @param {CanvasNode} c */
  tags(t, n, c) {
    const term = n.term;
    const f = flagsOf(term);
    const hot = n.status === "blocked" || n.status === "error";
    return [
      hot && term.report?.kind ? tag(t, term.report.kind, true) : null,
      n.headless ? tag(t, "headless") : null,
      term.template ? tag(t, term.template) : null,
      f.model ? tag(t, f.model) : null,
      c.tab ? tag(t, /^\d+$/.test(c.tab) ? `tab ${c.tab}` : c.tab) : null,
      term.machine ? tag(t, term.machine) : null,
      !term.live ? tag(t, term.reason ?? "ended") : null,
    ].filter(Boolean);
  }

  /**
   * A closed card: glyph, name, address; what it says it's doing; tags; its last hour.
   * @param {Theme} t @param {Node} n @param {CanvasNode} c @param {number} now @param {boolean} dim
   */
  card(t, n, c, now, dim) {
    const term = n.term;
    const live = term.live;
    const hot = n.status === "blocked" || n.status === "error";
    const pic = icon(term.program, 13, live ? t.foreground : t.dim);
    const line = term.report?.msg || clean(term.title) || taskOf(term) || "";
    const since = term.statusAt ?? term.created;
    // Two layers: the canvas color underneath so arrows and washes don't show through, then a
    // faint lift so the card reads as an object on its space.
    return div().id(`card-${n.id}`).absolute().left(c.x).top(c.y).w(c.w).h(c.h).rounded(5).bg(t.background)
      .when(dim, (e) => e.opacity(0.25))
      .child(v_flex().size_full().px(10).py(9).gap(5).rounded(5).bg(alpha(t.foreground, 0.035)).border(1)
      .border_color(hot ? t.blocked : n.focused ? t.foreground : alpha(t.muted, 0.55))
      .cursor_pointer()
      .hover((s) => s.border_color(hot ? t.blocked : t.foreground))
      .on_mouse_down("left", (e, cx) => this.pressCard(n.id, e, cx))
      .child(h_flex().gap(6).items_center()
        .child(glyph(t, n.status, live))
        .when(Boolean(pic), (e) => e.child(pic))
        .child(div().flex_1().min_w(0).truncate().text_size(FS.title).font_weight(live && n.status !== "idle" ? 700 : 600)
          .text_color(live ? t.foreground : t.muted).child(n.label))
        .child(div().flex_none().text_size(FS.small).text_color(t.muted).child(n.id)))
      .child(div().truncate().text_size(FS.body).text_color(live ? t.foreground : t.muted).opacity(live ? 0.82 : 1).child(line || "—"))
      .child(h_flex().gap(4).items_center().min_w(0).overflow_hidden().children(this.tags(t, n, c)))
      .child(h_flex().gap(6).items_center()
        .child(spark(t, this.history[n.id], now, 18))
        .child(div().flex_1())
        .when(c.folded, (e) => e.child(div().flex_none().px(5).h(16).flex().items_center().border(1).rounded(2).border_color(ink(t, n.rollup))
          .text_size(FS.micro).text_color(ink(t, n.rollup)).child(`+${c.hidden}`)))
        .child(div().flex_none().text_size(FS.small).text_color(hot ? t.blocked : t.muted).child(live && since ? `${n.status ?? ""} ${duration(now - since)}`.trim() : ""))));
  }

  /**
   * The open card: the agent's whole dossier, in place and on top. Clicking its header closes it;
   * its links select other agents.
   * @param {Theme} t @param {Node} n @param {CanvasNode} c @param {Map<string, Term>} terms @param {number} now @param {number} maxX
   */
  openCard(t, n, c, terms, now, maxX) {
    const term = n.term;
    const f = flagsOf(term);
    const parent = term.parent ? terms.get(term.parent) : null;
    const kids = n.children.filter((k) => k.kind === "agent");
    const task = taskOf(term);
    const state = term.live ? (n.status ?? "unknown") : "ended";
    const hot = n.status === "blocked" || n.status === "error";
    const stop = (/** @type {any} */ el) => el.on_mouse_down("left", (/** @type {any} */ _e, /** @type {Context} */ cx) => cx.stop_propagation());
    const link = (/** @type {string} */ addr, /** @type {string} */ text) => stop(div().id(`go-${n.id}-${addr}`).text_size(FS.body).text_color(t.foreground).cursor_pointer()
      .hover((s) => s.text_color(t.muted))
      .on_click((_e, cx) => { cx.stop_propagation(); if (this.byAddress?.has(addr)) this.select(addr); cx.notify(); }))
      .child(text);
    const flags = [
      n.headless ? "headless" : n.pane ? "pane" : null,
      term.keep ? "keep" : null,
      term.notify ? "notifies parent" : null,
      n.pinned ? "pinned" : null,
      term.firstMessage ? (term.firstMessage.sent ? "task sent" : `task not sent${term.firstMessage.reason ? `: ${term.firstMessage.reason}` : ""}`) : null,
    ].filter(Boolean).join(" · ");
    const progress = term.report?.progress;
    const x = Math.max(8, Math.min(c.x, maxX - OPEN_W - 8));
    return stop(v_flex().id(`open-${n.id}`).absolute().left(x).top(c.y).w(OPEN_W).p(14).gap(5)
      .bg(t.background).border(1).rounded(5).border_color(hot ? t.blocked : t.foreground).shadow_lg()
      .child(h_flex().id(`open-head-${n.id}`).items_center().gap(8).pb(9).mb(4).border_b(1).border_color(alpha(t.muted, 0.4)).cursor_pointer()
        .on_click((_e, cx) => { this.sel = null; cx.notify(); })
        .child(glyph(t, n.status, term.live, 14))
        .when(Boolean(icon(term.program, 13, t.foreground)), (e) => e.child(icon(term.program, 13, t.foreground)))
        .child(div().min_w(0).truncate().text_size(FS.big).font_weight(700).text_color(t.foreground).child(n.label))
        .child(div().flex_none().text_size(FS.small).text_color(t.muted).child(n.id))
        .child(div().flex_1())
        .child(div().flex_none().text_size(FS.small).font_weight(700).text_color(hot ? t.blocked : ink(t, n.status)).child(track(state))))
      .child(h_flex().gap(4).flex_wrap().pb(4).children(this.tags(t, n, c)))
      .children(this.kv(t, "now", term.report?.msg ?? null))
      .when(progress != null, (e) => e.children(this.kv(t, "progress", h_flex().gap(8).text_size(FS.body)
        .child(div().text_color(t.foreground).child(meter(progress))).child(div().text_color(t.muted).child(`${progress}%`)))))
      .children(this.kv(t, "title", clean(term.title) || null))
      .children(this.kv(t, "task", task ? (task.length > 300 ? `${task.slice(0, 300)}…` : task) : null))
      .children(this.kv(t, "agent", [term.program?.name ?? term.app, f.model && `model ${f.model}`, f.effort && `effort ${f.effort}`, f["permission-mode"] && `perm ${f["permission-mode"]}`].filter(Boolean).join(" · ") || null))
      .children(this.kv(t, "parent", parent ? h_flex().gap(6).child(link(parent.address, `${parent.address} ${nameOf(parent)}`)).child(div().text_size(FS.small).text_color(t.muted).child(parent.live ? (parent.status ?? "") : "ended")) : term.parent))
      .children(this.kv(t, "children", kids.length ? h_flex().flex_wrap().gap_x(10).children(kids.map((k) => h_flex().gap(3).items_center().child(glyph(t, k.status, k.term.live, 9)).child(link(k.id, k.label)))) : null))
      .children(this.kv(t, "cwd", tilde(term.cwd, this.home)))
      .children(this.kv(t, "running", term.foreground ? term.foreground.join(" ").slice(0, 110) : null))
      .children(this.kv(t, "time", [
        term.created && `up ${duration(now - term.created)}`,
        term.live && term.statusAt && `${n.status ?? "state"} for ${duration(now - term.statusAt)}`,
        `turn ${term.turn}`,
      ].filter(Boolean).join(" · ")))
      .when(!term.live, (e) => e.children(this.kv(t, "ended", [term.reason, term.exit != null && `exit ${term.exit}`].filter(Boolean).join(" · ") || "finished")))
      .children(this.kv(t, "flags", flags))
      .child(h_flex().gap(8).items_center().pt(6).child(label(t, "last hour")).child(spark(t, this.history[n.id], now, 48)))
      .children(this.messageLog(t, n, terms))
      .child(h_flex().gap(6).pt(10)
        .child(button(t, `act-focus-${n.id}`, "focus ↵", () => this.focusAgent(n), term.live))
        .child(button(t, `act-peek-${n.id}`, "peek p", () => this.peek(n), term.live))
        .when(Boolean(n.headless), (e) => e.child(button(t, `act-keep-${n.id}`, "give pane ⇧k", () => this.keep(n), term.live)))
        .when(Boolean(n.pane), (e) => e.child(button(t, `act-pin-${n.id}`, n.pinned ? "unpin" : "pin", () => this.pin(n))))
        .when(kids.length > 0, (e) => e.child(button(t, `act-fold-${n.id}`, this.folded.has(n.id) ? "unfold ␣" : "fold ␣", () => this.toggleFold(n.id))))));
  }

  /**
   * What the agent sent and received, newest first: ← from, → to, • a note from hc about it.
   * @param {Theme} t @param {Node} n @param {Map<string, Term>} terms @returns {Element[]}
   */
  messageLog(t, n, terms) {
    const all = involving(this.log, n.id);
    const msgs = all.slice(0, 8);
    if (!msgs.length) return [];
    const who = (/** @type {string | null} */ a) => (a ? `${a}${terms.get(a) ? ` ${nameOf(terms.get(a))}` : ""}` : "hc");
    return [v_flex().gap(5).pt(10)
      .child(h_flex().gap(8).items_center().child(label(t, `messages · ${all.length}`)).child(div().flex_1().h(1).bg(alpha(t.muted, 0.4))))
      .children(msgs.map((m) => {
        const out = m.from === n.id || (m.kind === "note" && m.about === n.id);
        const other = out ? m.to : m.from ?? m.about;
        const arrow = m.kind === "note" ? (out ? "•→" : "•") : out ? "→" : "←";
        return h_flex().id(`msg-${n.id}-${m.id}`).items_start().gap(8)
          .child(div().w(40).flex_none().text_size(FS.small).text_color(t.muted).child(clock(m.at).slice(0, 5)))
          .child(div().id(`msgto-${n.id}-${m.id}`).w(110).flex_none().truncate().text_size(FS.small).text_color(t.muted).cursor_pointer()
            .hover((s) => s.text_color(t.foreground))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); if (other && this.byAddress?.has(other)) this.select(other); cx.notify(); })
            .child(`${arrow} ${who(other)}`))
          .child(div().flex_1().min_w(0).whitespace_normal().text_size(FS.small).text_color(m.kind === "note" ? t.muted : t.foreground)
            .child(m.text.length > 220 ? `${m.text.slice(0, 220)}…` : m.text));
      }))];
  }

  // ------------------------------------------------------------------ canvas

  /**
   * Faint space areas, then the arrows, then the cards, the edge counts, and the open card on top.
   * @param {Theme} t @param {Node[]} roots @param {Map<string, Node>} byAddress @param {Map<string, Term>} terms @param {number} now
   */
  canvas(t, roots, byAddress, terms, now) {
    const g = layoutCanvas(roots, messageEdges(this.log), Math.max(480, this.width), { moved: this.moved, folded: this.folded, height: this.height - HEADER - FOOTER });
    this.cards = g.nodes;
    const at = new Map(g.nodes.map((n) => [n.id, n]));
    const sel = this.sel && at.has(this.sel) ? this.sel : null;
    const q = this.filter;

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
    for (const e of g.edges) {
      const a = at.get(e.from), b = at.get(e.to);
      const lit = sel != null && (e.from === sel || e.to === sel);
      const dim = sel != null && !lit;
      if (e.kind === "parent") {
        const color = lit ? t.foreground : dim ? alpha(t.muted, 0.25) : alpha(t.muted, 0.8);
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
      const color = dim ? alpha(t.muted, 0.25) : lit || hh === 2 ? t.foreground : hh === 1 ? t.muted : alpha(t.muted, 0.6);
      const p = pen("msg", color, "stroke", [4, 3]);
      p.b = p.b.move_to(c.x0, c.y0).cubic_bezier_to(c.x1, c.y1, c.c1x, c.c1y, c.c2x, c.c2y);
      const h = pen("msg", color, "fill");
      h.b = h.b.add_polygon(arrowhead(c), true);
      counts.push(div().id(`edge-${e.from}-${e.to}`).absolute().left(c.mx - 14).top(c.my - 8).px(4).h(16).flex().items_center().rounded(2)
        .bg(t.background).border(1).border_color(color).text_size(FS.micro).text_color(dim ? t.muted : color)
        .tooltip(`${e.from} → ${e.to} · ${e.count} message${e.count === 1 ? "" : "s"} · last: ${(e.text ?? "").slice(0, 200)}`)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.select(e.from === sel ? e.to : e.from); cx.notify(); })
        .child(`×${e.count}`));
    }
    const paths = [...pens.values()].map((s) => window.paint_path(s.b.build(), s.color).absolute().top(0).left(0).size_full());

    // Spaces: a faint wash with a hairline edge and a small label; subtle, but the boundary reads.
    const areas = g.areas.map((a) => div().absolute().left(a.x).top(a.y).w(a.w).h(a.h).rounded(12)
      .bg(alpha(t.foreground, 0.045)).border(1).border_color(alpha(t.foreground, 0.11))
      .child(this.areaLabel(t, a).absolute().left(14).top(10).max_w(a.w - 28)));
    const cards = g.nodes.filter((c) => c.id !== sel).map((c) => {
      const n = byAddress.get(c.id);
      return this.card(t, n, c, now, Boolean(q) && !matches(n, q));
    });
    const open = sel ? this.openCard(t, byAddress.get(sel), at.get(sel), terms, now, g.bounds.w) : null;

    const plane = div().absolute().left(this.pan.x).top(this.pan.y).w(g.bounds.w).h(g.bounds.h)
      .children(areas).children(paths).children(cards).children(counts)
      .when(Boolean(open), (e) => e.child(open));

    return div().id("fleet-canvas").relative().flex_1().min_h(0).overflow_hidden()
      .on_mouse_down("left", (e, cx) => this.pressCanvas(e, cx))
      .on_mouse_move((e, cx) => this.movePointer(e, cx))
      .on_window_mouse_up("left", (_e, cx) => this.release(cx))
      .on_scroll_wheel((e, cx) => this.wheel(e, cx))
      .child(plane)
      .when(g.nodes.length === 0, (e) => e.child(div().absolute().left(24).top(24).text_size(FS.body).text_color(t.muted)
        .child(q ? `Nothing matches "${q}".` : "No agents yet. They show up here when they report their status.")))
      // Fixed corners: empty spaces bottom left, the legend bottom right.
      .when(g.empty.length > 0, (e) => e.child(h_flex().absolute().left(14).bottom(8).gap(8).items_center()
        .child(label(t, "empty"))
        .children(g.empty.map((s) => div().px(7).h(18).flex().items_center().rounded(9).bg(alpha(t.foreground, 0.05)).border(1).border_color(alpha(t.foreground, 0.1)).text_size(FS.small).text_color(t.muted).child(s)))))
      .child(this.legend(t).absolute().right(14).bottom(8));
  }

  /** A space's label: tracked name, agent count, blocked count in color, branch. @param {Theme} t @param {import("./types").CanvasArea} a */
  areaLabel(t, a) {
    return h_flex().gap(8).items_center().overflow_hidden().whitespace_nowrap()
      .child(div().flex_none().text_size(FS.micro).font_weight(700).text_color(t.foreground).opacity(0.85).child(track(a.label)))
      .child(div().flex_none().text_size(FS.micro).text_color(t.muted).child(String(a.count)))
      .when(a.blocked > 0, (e) => e.child(div().flex_none().text_size(FS.micro).text_color(t.blocked).child(`▲ ${a.blocked}`)))
      .when(Boolean(a.branch), (e) => e.child(div().min_w(0).truncate().text_size(FS.micro).text_color(t.muted).child(`⎇ ${a.branch}`)));
  }

  /** @param {Theme} t */
  legend(t) {
    return h_flex().gap(14).items_center().px(8).h(20).rounded(3).bg(t.background)
      .child(div().text_size(FS.micro).text_color(t.muted).child("─▸ parent"))
      .child(div().text_size(FS.micro).text_color(t.muted).child("┄▸ message"))
      .when(this.log.length === 0, (e) => e.child(div().text_size(FS.micro).text_color(t.muted).child("· no messages seen yet")));
  }

  // ------------------------------------------------------------------ frame

  /** The window's title bar: drag it to move the window. @param {Theme} t @param {ReturnType<typeof census>} c @param {number} now */
  header(t, c, now) {
    const recent = this.log.filter((m) => m.kind === "message" && now - m.at < 30 * 60000).length;
    const bit = (/** @type {string} */ s, /** @type {Color} */ color) => div().flex_none().text_size(FS.small).text_color(color).child(s);
    return h_flex().h(HEADER).flex_none().px(14).gap(16).items_center().border_b(1).border_color(alpha(t.muted, 0.35))
      .child(div().flex_none().text_size(FS.title).font_weight(700).text_color(t.foreground).child(track("fleet")))
      .child(div().flex_none().w(1).h(14).bg(alpha(t.muted, 0.4)))
      .child(bit(`${pad2(c.live)} ${track("live")}`, t.foreground))
      .child(bit(`${pad2(c.blocked)} ${track("blocked")}`, c.blocked ? t.blocked : t.dim))
      .child(bit(`${pad2(c.working)} ${track("working")}`, c.working ? t.foreground : t.muted))
      .child(bit(`${pad2(c.headless)} ${track("headless")}`, t.muted))
      .child(bit(`${pad2(recent)} ${track("msgs 30m")}`, recent ? t.foreground : t.muted))
      .when(c.finished > 0, (e) => e.child(bit(`${pad2(c.finished)} ${track("ended")}`, t.muted)))
      .child(div().flex_1())
      .children(machines().map((m) => bit(`${m.layout === "ready" ? "●" : m.layout === "loading" ? "◌" : "○"} ${m.name ?? "local"}`, m.layout === "ready" ? t.muted : t.dim)))
      .child(div().flex_none().w(1).h(14).bg(alpha(t.muted, 0.4)))
      .child(bit(clock(now), t.muted))
      .child(div().id("fleet-close").flex_none().px(4).text_size(FS.title).text_color(t.muted).cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.close(); })
        .child("✕"));
  }

  /** @param {Theme} t */
  footer(t) {
    const hint = this.filtering
      ? `filter: ${this.filter}▏  ↵ keep · esc clear`
      : `drag to pan · drag a card to move it · click opens · ←↑↓→ move · ⇥ next · ↵ focus · p peek · ⇧k pane · ␣ fold · n blocked · / filter · s shells ${this.showShells ? "on" : "off"} · f finished ${this.showFinished ? "on" : "off"} · r relayout · 0 home · esc`;
    return h_flex().h(FOOTER).flex_none().px(14).items_center().gap(10).border_t(1).border_color(alpha(t.muted, 0.35))
      .child(div().flex_1().min_w(0).truncate().text_size(FS.micro).text_color(this.filtering ? t.foreground : t.muted).child(hint))
      .when(Boolean(this.filter) && !this.filtering, (e) => e.child(div().flex_none().text_size(FS.micro).text_color(t.foreground).child(`/ ${this.filter}`)));
  }

  /** @param {Context} cx */
  render(cx) {
    const t = theme();
    const now = Date.now();
    const live = terminals();
    const paneAgents = agents();
    this.trackEnded(live, now);
    const { roots, byAddress, terms } = buildTree({
      terminals: live, extra: this.extra, agents: paneAgents, spaces: spaces(),
      showShells: this.showShells, showFinished: this.showFinished, ended: this.ended, now,
    });
    this.byAddress = byAddress;
    const agentList = agentsIn(roots);
    this.order = agentList.map((n) => n.id);
    if (this.sel && !byAddress.has(this.sel)) this.sel = null;
    this.watchTurns(terms, cx);
    // When an agent's state began: its status_ms, else what Herdr saw (agents().since, panes only).
    const since = new Map(paneAgents.map((a) => [a.address, a.since]));
    const nextHistory = record(this.history, agentList.map((n) => ({ address: n.id, status: n.status, statusAt: n.term.statusAt ?? since.get(n.id) ?? null, live: n.term.live })), now);
    if (nextHistory !== this.history) { this.history = nextHistory; localStorage.setItem("history", JSON.stringify(nextHistory)); }

    return v_flex().id("fleet").size_full().min_h(0).bg(t.background).border(1).border_color(alpha(t.muted, 0.5)).rounded(8)
      .font_family(mono()).text_color(t.foreground).text_size(FS.body)
      .track_focus(this.handle)
      .on_size_change((size, cx) => {
        if (Math.abs(size.width - this.width) < 4 && Math.abs(size.height - this.height) < 4) return;
        this.width = size.width; this.height = size.height; cx.notify();
      })
      .on_key_down((e, cx) => this.onKey(e, cx))
      .child(this.header(t, census(roots), now))
      .child(this.canvas(t, roots, byAddress, terms, now))
      .child(this.footer(t));
  }
}
