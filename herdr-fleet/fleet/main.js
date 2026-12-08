// Fleet: every Herdr agent and sub-agent in one floating window, from one level higher.
// The hierarchy (machine → space → tab → agent → sub-agents, headless ones included) on the left;
// on the right the relations graph (parent links, messages between agents) over the selected
// agent's dossier. ctrl-shift-a (mod.open {name: "fleet"}) toggles it: mod.json opens it as a
// window, and opening it again closes it.
//
// Messages: herdr-core types each `hc send` into the receiver as <hc from="…">…</hc>, so when an
// agent's turn counter moves Fleet reads its screen (`hc read`) and keeps what it finds (messages.js).
// Activity: each agent's state changes, recorded while the window is open (and dated by status_ms
// when first seen), drawn as a 60-minute braille strip per agent along the bottom (activity.js).

import { View, div, PathBuilder } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { terminals, agents, spaces, machines, run, hc, home, theme, props, closeOverlay, nextCommand } from "herdr";
import { buildTree, flatten, census, taskOf, flagsOf, nameOf, agentsIn } from "./tree.js";
import { mono, track, label, tag, pad2, duration, clock, clean, icon, ink, glyph, meter, button, tilde } from "./ui.js";
import { parseHc, merge, edges as messageEdges, involving } from "./messages.js";
import { layout, curve, heat, ROW } from "./graph.js";
import { record, buckets, glyph as cell } from "./activity.js";

/** @typedef {import("./types").Theme} Theme */
/** @typedef {import("./types").Node} Node */
/** @typedef {import("./types").Row} Row */
/** @typedef {import("./types").Term} Term */
/** @typedef {import("./types").Message} Message */
/** @typedef {import("./types").GraphNode} GraphNode */
/** @typedef {import("gpui-kit").Element} Element */
/** @typedef {import("gpui-kit").Context} Context */

/** @param {string} key @param {any} fallback */
function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key) ?? "null"); return v ?? fallback; } catch { return fallback; }
}

export default class Fleet extends View {
  /** @param {any} _props @param {Context} cx */
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
    /** @type {Set<string>} */
    this.folded = new Set(load("folded", []));
    this.showShells = Boolean(load("shells", false));
    this.showFinished = Boolean(load("finished", false));
    /** @type {string | null} the selected row's node id (kept across toggles) */
    this.sel = load("sel", null);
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
    /** The rows last drawn, for the keyboard. @type {Row[]} */
    this.rows = [];
    /** @type {Map<string, Node> | null} */
    this.byAddress = null;
    /** @type {string | null} */
    this.savedSel = this.sel;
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

  close() {
    closeOverlay(props()?.overlay);
  }

  /** Focus an agent's terminal (sub-agents too: Herdr shows them as it can), then get out of the way. @param {Node} n */
  focusAgent(n) {
    if (!n?.term?.live) return;
    run("agent.focus", { terminal: n.id });
    this.close();
  }

  /** @param {Node} n */
  peek(n) { if (n?.term?.live) run("terminal.peek", { terminal: n.id }); }

  /** A headless one gets a pane. @param {Node} n */
  keep(n) { if (n?.term?.live && n.headless) run("terminal.keep", { terminal: n.id }); }

  /** @param {Node} n */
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

  /** @param {any} e @param {Context} cx */
  onKey(e, cx) {
    const k = e.key;
    const rows = /** @type {Row[]} */ (this.rows ?? []);
    const i = rows.findIndex((r) => r.node.id === this.sel);
    const cur = rows[i]?.node;
    if (this.filtering) {
      if (k === "escape") { this.filtering = false; this.filter = ""; }
      else if (k === "enter") this.filtering = false;
      else if (k === "backspace") this.filter = this.filter.slice(0, -1);
      else if (e.key_char && !e.modifiers?.control && !e.modifiers?.platform) this.filter += e.key_char;
      else return;
      cx.stop_propagation(); cx.notify(); return;
    }
    const go = (/** @type {number} */ j) => { if (rows.length) this.sel = rows[Math.max(0, Math.min(rows.length - 1, j))].node.id; };
    const shift = Boolean(e.modifiers?.shift);
    if (k === "k" && shift) { if (cur) this.keep(cur); }
    else if (k === "end" || (k === "g" && shift)) go(rows.length - 1);
    else if (k === "down" || k === "j") go(i < 0 ? 0 : i + 1);
    else if (k === "up" || k === "k") go(i < 0 ? 0 : i - 1);
    else if (k === "home" || k === "g") go(0);
    else if ((k === "left" || k === "h") && cur) {
      if (cur.children.length && !this.folded.has(cur.id)) this.toggleFold(cur.id);
      else { const p = this.parentRow(i); if (p) this.sel = p.node.id; }
    } else if ((k === "right" || k === "l") && cur) {
      if (cur.children.length && this.folded.has(cur.id)) this.toggleFold(cur.id);
      else if (cur.children.length) go(i + 1);
    } else if (k === "enter" && cur) cur.kind === "agent" ? this.focusAgent(cur) : this.toggleFold(cur.id);
    else if (k === "p" && cur) this.peek(cur);
    else if (k === "/") { this.filtering = true; this.filter = ""; }
    else if (k === "s") this.toggleShow("shells");
    else if (k === "f") this.toggleShow("finished");
    else if (k === "n") this.nextUrgent(rows, i);
    else if (k === "escape") { if (this.filter) this.filter = ""; else { this.close(); return; } }
    else return;
    cx.stop_propagation();
    cx.notify();
  }

  /** The row a row hangs under. @param {number} i */
  parentRow(i) {
    const rows = /** @type {Row[]} */ (this.rows ?? []);
    const r = rows[i];
    if (!r) return null;
    for (let j = i - 1; j >= 0; j--) if (rows[j].node.children.includes(r.node)) return rows[j];
    return null;
  }

  /** Jumps to the next agent that needs the person (blocked or error), wrapping. @param {Row[]} rows @param {number} i */
  nextUrgent(rows, i) {
    for (let d = 1; d <= rows.length; d++) {
      const r = rows[(i + d + rows.length) % rows.length];
      if (r.node.kind === "agent" && (r.node.status === "blocked" || r.node.status === "error")) { this.sel = r.node.id; return; }
    }
  }

  // ------------------------------------------------------------------ hierarchy

  /** @param {Theme} t @param {Row} r @param {number} now */
  row(t, r, now) {
    const n = r.node;
    const on = n.id === this.sel;
    const open = !this.folded.has(n.id);
    const base = h_flex().id(`row-${n.id}`).h(n.kind === "agent" ? 24 : 22).flex_none().items_center().gap(6).pr(10)
      .pl(10 + r.level * 14)
      .cursor_pointer()
      .when(on, (e) => e.bg(t.selected))
      .hover((s) => s.bg(on ? t.selected : t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation());
    const chevron = (/** @type {boolean} */ has) => div().id(`fold-${n.id}`).w(10).flex_none().text_size(9).text_color(t.dim)
      .when(has, (e) => e.on_click((_e, cx) => { cx.stop_propagation(); this.toggleFold(n.id); cx.notify(); }))
      .child(has ? (open ? "▾" : "▸") : "");
    const count = (/** @type {Node} */ g) => h_flex().flex_none().gap(4).items_center()
      .when(Boolean(g.rollup) && g.rollup !== "idle", (e) => e.child(glyph(t, g.rollup, true, 10)))
      .child(div().text_size(10).text_color(g.count ? t.muted : t.dim).child(pad2(g.count)));

    if (n.kind !== "agent") {
      const head = n.kind === "machine" ? track(n.label) : n.label;
      return base
        .on_click((e, cx) => { this.sel = n.id; if (e.click_count === 2) this.toggleFold(n.id); cx.notify(); })
        .child(chevron(n.children.length > 0))
        .child(div().min_w(0).truncate()
          .text_size(n.kind === "machine" ? 9.5 : n.kind === "space" ? 11.5 : 10.5)
          .text_color(n.kind === "space" ? (n.count ? t.foreground : t.dim) : t.muted)
          .when(n.kind === "space", (e) => e.font_weight(600))
          .child(head))
        .when(n.kind === "space" && Boolean(n.active), (e) => e.child(div().flex_none().text_size(8).text_color(t.muted).child("◆")))
        .when(Boolean(n.tab), (e) => e.child(div().flex_none().text_size(10).text_color(t.dim).child(`/ ${n.tab}`)))
        .when(Boolean(n.branch), (e) => e.child(div().min_w(0).truncate().text_size(10).text_color(t.dim).child(`⎇ ${n.branch}`)))
        .child(div().flex_1())
        .child(count(n));
    }

    const term = n.term;
    const live = term.live;
    const title = clean(term.title);
    const since = term.statusAt ?? term.created;
    const pic = icon(term.program, 12, live ? t.foreground : t.dim);
    return base
      .on_click((e, cx) => { this.sel = n.id; if (e.click_count === 2) this.focusAgent(n); cx.notify(); })
      .children(r.lines.map((l) => div().w(12).flex_none().text_size(11).text_color(t.border).child(l === "├" ? "├─" : l === "└" ? "└─" : l === "│" ? "│ " : "  ")))
      .child(chevron(n.children.length > 0))
      .child(glyph(t, n.status, live))
      .when(Boolean(pic), (e) => e.child(pic))
      .child(div().flex_none().max_w(170).truncate().text_size(11.5)
        .text_color(!live ? t.dim : n.status === "idle" ? t.muted : t.foreground)
        .when(n.focused, (e) => e.font_weight(600))
        .child(n.label))
      .when(Boolean(title) && title !== n.label, (e) => e.child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(title)))
      .when(!title || title === n.label, (e) => e.child(div().flex_1()))
      .when(Boolean(n.headless), (e) => e.child(tag(t, "headless")))
      .when(Boolean(term.template), (e) => e.child(tag(t, term.template)))
      .when((n.status === "blocked" || n.status === "error") && Boolean(term.report?.kind), (e) => e.child(tag(t, term.report.kind, true)))
      .when(!live, (e) => e.child(tag(t, term.reason ?? "ended")))
      .when(Boolean(term.machine), (e) => e.child(div().flex_none().text_size(9.5).text_color(t.dim).child(term.machine)))
      .when(n.children.length > 0 && this.folded.has(n.id), (e) => e.child(div().flex_none().text_size(10).text_color(ink(t, n.rollup)).child(`+${n.count - 1}`)))
      .child(div().flex_none().w(38).text_right().text_size(10).text_color(t.dim).child(live && since ? duration(now - since) : ""));
  }

  // ------------------------------------------------------------------ dossier

  /** A key/value line, as a list (empty when there's no value). @param {Theme} t @param {string} k @param {Element | string | null | undefined} v @returns {Element[]} */
  kv(t, k, v) {
    if (v == null || v === "") return [];
    return [h_flex().items_start().gap(10).min_h(18)
      .child(div().w(72).flex_none().pt(2).child(label(t, k)))
      .child(typeof v === "string" ? div().flex_1().min_w(0).text_size(11).text_color(t.foreground).whitespace_normal().child(v) : v)];
  }

  /** @param {Theme} t @param {Node} n @param {Map<string, Node>} byAddress @param {Map<string, Term>} terms @param {number} now */
  dossier(t, n, byAddress, terms, now) {
    const term = n.term;
    const f = flagsOf(term);
    const parent = term.parent ? terms.get(term.parent) : null;
    const kids = agentsIn(n.children).filter((k) => k.depth === n.depth + 1);
    const task = taskOf(term);
    const state = term.live ? (n.status ?? "unknown") : "ended";
    const hot = n.status === "blocked" || n.status === "error";
    const link = (/** @type {string} */ addr, /** @type {string} */ text) => div().id(`go-${addr}`).text_size(11).text_color(t.foreground).cursor_pointer()
      .hover((s) => s.text_color(t.muted))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => { cx.stop_propagation(); if (byAddress.has(addr)) this.sel = addr; cx.notify(); })
      .child(text);
    const flags = [
      n.headless ? "headless" : n.pane ? "pane" : null,
      term.keep ? "keep" : null,
      term.notify ? "notifies parent" : null,
      n.pinned ? "pinned" : null,
      term.firstMessage ? (term.firstMessage.sent ? "task sent" : `task not sent${term.firstMessage.reason ? `: ${term.firstMessage.reason}` : ""}`) : null,
    ].filter(Boolean).join(" · ");
    const progress = term.report?.progress;
    return v_flex().gap(4)
      .child(h_flex().items_center().gap(8).pb(8).mb(4).border_b(1).border_color(t.border)
        .child(glyph(t, n.status, term.live, 14))
        .child(div().text_size(15).font_weight(600).text_color(t.foreground).child(n.label))
        .child(div().text_size(10.5).text_color(t.dim).child(n.id))
        .child(div().flex_1())
        .child(div().text_size(10.5).font_weight(600).text_color(hot ? t.blocked : ink(t, n.status)).child(track(state)))
        .when(hot && Boolean(term.report?.kind), (e) => e.child(tag(t, term.report.kind, true))))
      .children(this.kv(t, "now", term.report?.msg ?? null))
      .when(progress != null, (e) => e.children(this.kv(t, "progress", h_flex().gap(8).text_size(11)
        .child(div().text_color(t.foreground).child(meter(progress))).child(div().text_color(t.muted).child(`${progress}%`)))))
      .children(this.kv(t, "title", clean(term.title) || null))
      .children(this.kv(t, "task", task ? (task.length > 360 ? `${task.slice(0, 360)}…` : task) : null))
      .children(this.kv(t, "role", term.template))
      .children(this.kv(t, "agent", [term.program?.name ?? term.app, f.model && `model ${f.model}`, f.effort && `effort ${f.effort}`, f["permission-mode"] && `perm ${f["permission-mode"]}`].filter(Boolean).join(" · ") || null))
      .children(this.kv(t, "parent", parent ? h_flex().gap(6).child(link(parent.address, `${parent.address} ${nameOf(parent)}`)).child(div().text_size(10.5).text_color(t.dim).child(parent.live ? (parent.status ?? "") : "ended")) : term.parent))
      .children(this.kv(t, "children", kids.length ? h_flex().flex_wrap().gap_x(10).children(kids.map((k) => h_flex().gap(3).items_center().child(glyph(t, k.status, k.term.live, 9)).child(link(k.id, k.label)))) : null))
      .children(this.kv(t, "cwd", tilde(term.cwd, this.home)))
      .children(this.kv(t, "running", term.foreground ? term.foreground.join(" ").slice(0, 120) : null))
      .children(this.kv(t, "time", [
        term.created && `up ${duration(now - term.created)}`,
        term.live && term.statusAt && `${n.status ?? "state"} for ${duration(now - term.statusAt)}`,
        `turn ${term.turn}`,
      ].filter(Boolean).join(" · ")))
      .when(!term.live, (e) => e.children(this.kv(t, "ended", [term.reason, term.exit != null && `exit ${term.exit}`].filter(Boolean).join(" · ") || "finished")))
      .children(this.kv(t, "flags", flags))
      .children(this.messageLog(t, n, terms))
      .child(h_flex().gap(6).pt(10)
        .child(button(t, "act-focus", "focus ↵", () => this.focusAgent(n), term.live))
        .child(button(t, "act-peek", "peek p", () => this.peek(n), term.live))
        .when(Boolean(n.headless), (e) => e.child(button(t, "act-keep", "give pane ⇧k", () => this.keep(n), term.live)))
        .when(Boolean(n.pane), (e) => e.child(button(t, "act-pin", n.pinned ? "unpin" : "pin", () => this.pin(n)))));
  }

  /**
   * What the agent sent and received, newest first: ← from, → to, • a note from hc about it.
   * @param {Theme} t @param {Node} n @param {Map<string, Term>} terms @returns {Element[]}
   */
  messageLog(t, n, terms) {
    const msgs = involving(this.log, n.id).slice(0, 16);
    if (!msgs.length) return [];
    const who = (/** @type {string | null} */ a) => (a ? `${a}${terms.get(a) ? ` ${nameOf(terms.get(a))}` : ""}` : "hc");
    return [v_flex().gap(5).pt(12)
      .child(h_flex().gap(8).child(label(t, `messages · ${involving(this.log, n.id).length}`)).child(div().flex_1().h(1).bg(t.border)))
      .children(msgs.map((m) => {
        const out = m.from === n.id || (m.kind === "note" && m.about === n.id);
        const other = out ? m.to : m.from ?? m.about;
        const arrow = m.kind === "note" ? (out ? "•→" : "•") : out ? "→" : "←";
        return h_flex().id(`msg-${m.id}`).items_start().gap(8)
          .child(div().w(52).flex_none().text_size(9.5).text_color(t.dim).child(clock(m.at).slice(0, 5)))
          .child(div().id(`msgto-${m.id}`).w(120).flex_none().truncate().text_size(10).text_color(t.muted).cursor_pointer()
            .hover((s) => s.text_color(t.foreground))
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .on_click((_e, cx) => { cx.stop_propagation(); if (other && this.byAddress?.has(other)) this.sel = other; cx.notify(); })
            .child(`${arrow} ${who(other)}`))
          .child(div().flex_1().min_w(0).whitespace_normal().text_size(10.5).text_color(m.kind === "note" ? t.muted : t.foreground)
            .child(m.text.length > 280 ? `${m.text.slice(0, 280)}…` : m.text));
      }))];
  }

  /** A group's summary: its census and the agents in it that need the person. @param {Theme} t @param {Node} g @param {number} now */
  groupSummary(t, g, now) {
    const c = census([g]);
    const urgent = agentsIn([g]).filter((n) => n.status === "blocked" || n.status === "error");
    return v_flex().gap(10)
      .child(h_flex().items_center().gap(8).pb(8).border_b(1).border_color(t.border)
        .child(div().text_size(15).font_weight(600).text_color(t.foreground).child(g.label))
        .child(label(t, g.kind)))
      .child(this.readouts(t, c))
      .when(urgent.length > 0, (e) => e.child(v_flex().gap(4).child(label(t, "needs you"))
        .children(urgent.map((n) => h_flex().id(`urg-${n.id}`).gap(6).items_center().cursor_pointer().hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => { this.sel = n.id; cx.notify(); })
          .child(glyph(t, n.status)).child(div().text_size(11).text_color(t.foreground).child(n.label))
          .child(div().flex_1().min_w(0).truncate().text_size(10.5).text_color(t.dim).child(n.term.report?.msg ?? n.term.report?.kind ?? ""))
          .child(div().text_size(10).text_color(t.dim).child(n.term.statusAt ? duration(now - n.term.statusAt) : ""))))));
  }

  /** Big numerals: live, blocked, working, done, idle, headless. @param {Theme} t @param {ReturnType<typeof census>} c */
  readouts(t, c) {
    const cell = (/** @type {string} */ k, /** @type {number} */ v, /** @type {import("gpui-kit").Color} */ color) => v_flex().gap(2).min_w(58)
      .child(div().text_size(22).font_weight(300).text_color(color).child(pad2(v)))
      .child(label(t, k));
    return h_flex().gap(18).flex_wrap()
      .child(cell("live", c.live, t.foreground))
      .child(cell("blocked", c.blocked, c.blocked ? t.blocked : t.dim))
      .child(cell("working", c.working, c.working ? t.foreground : t.dim))
      .child(cell("done", c.done, c.done ? t.muted : t.dim))
      .child(cell("idle", c.idle, t.dim))
      .child(cell("headless", c.headless, c.headless ? t.muted : t.dim))
      .when(c.finished > 0, (e) => e.child(cell("ended", c.finished, t.dim)));
  }

  // ------------------------------------------------------------------ relations

  /**
   * The graph: dotted frames per space, agents as an indented tree inside, solid elbows from parent
   * to child, dashed curves for messages (brighter when recent, with a count). Selecting an agent
   * lights its edges and dims the rest.
   * @param {Theme} t @param {Node[]} roots @param {number} now @param {number} w
   */
  relations(t, roots, now, w) {
    const g = layout(roots, messageEdges(this.log), w);
    const at = new Map(g.nodes.map((n) => [n.id, n]));
    const sel = this.sel && at.has(this.sel) ? this.sel : null;
    /** @type {Map<string, { b: any, color: import("gpui-kit").Color }>} */
    const strokes = new Map();
    /** @param {string} key @param {import("gpui-kit").Color} color @param {number[] | null} dash */
    const pen = (key, color, dash) => {
      if (!strokes.has(key)) {
        let b = PathBuilder.stroke(1);
        if (dash) b = b.dash_array(dash);
        strokes.set(key, { b, color });
      }
      return strokes.get(key);
    };
    /** @type {Map<string, { b: any, color: import("gpui-kit").Color }>} */
    const fills = new Map();
    /** @param {string} key @param {import("gpui-kit").Color} color */
    const brush = (key, color) => { if (!fills.has(key)) fills.set(key, { b: PathBuilder.fill(), color }); return fills.get(key); };

    // Frames, dotted like the reference's grids.
    for (const f of g.groups) {
      const p = pen("frame", t.border, [1, 3]);
      p.b = p.b.move_to(f.x, f.y).line_to(f.x + f.w, f.y).line_to(f.x + f.w, f.y + f.h).line_to(f.x, f.y + f.h).line_to(f.x, f.y);
    }
    /** @type {Element[]} */
    const counts = [];
    /** @type {Map<string, number>} */
    const lanes = new Map();
    for (const e of g.edges) {
      const a = at.get(e.from), b = at.get(e.to);
      const lit = sel != null && (e.from === sel || e.to === sel);
      const dim = sel != null && !lit;
      if (e.kind === "parent") {
        // Elbow: down from the parent's dot, across into the child's.
        const p = lit ? pen("parent-lit", t.muted, null) : pen("parent", t.border, null);
        const px = b.x + 5, py = b.y + ROW / 2 + 5, cy = a.y + ROW / 2;
        p.b = p.b.move_to(px, py).line_to(px, cy).line_to(a.x, cy);
        continue;
      }
      const k = [e.from, e.to].sort().join("|");
      const lane = lanes.get(k) ?? 0;
      lanes.set(k, lane + 1);
      const c = curve(a, b, lane);
      const h = heat(e.last, now);
      const color = dim ? t.border : lit || h === 2 ? t.foreground : h === 1 ? t.muted : t.dim;
      const key = `msg-${color}`;
      const p = pen(key, color, [3, 3]);
      p.b = p.b.move_to(c.x0, c.y0).cubic_bezier_to(c.x1, c.y1, c.c1x, c.c1y, c.c2x, c.c2y);
      // An arrowhead into the receiver, along the curve's last control leg.
      const dx = c.x1 - c.c2x, dy = c.y1 - c.c2y, len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len, tipX = c.x1 - ux * 6, tipY = c.y1 - uy * 6;
      const head = brush(key, color);
      head.b = head.b.add_polygon([[tipX, tipY], [tipX - ux * 6 - uy * 3, tipY - uy * 6 + ux * 3], [tipX - ux * 6 + uy * 3, tipY - uy * 6 - ux * 3]], true);
      counts.push(div().id(`edge-${e.from}-${e.to}`).absolute().left(c.mx - 12).top(c.my - 7).px(3).h(14).flex().items_center()
        .bg(t.background).border(1).border_color(dim ? t.border : color).text_size(9).text_color(dim ? t.dim : color)
        .tooltip(`${e.from} → ${e.to} · ${e.count} message${e.count === 1 ? "" : "s"} · last: ${(e.text ?? "").slice(0, 200)}`)
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.sel = e.from === sel ? e.to : e.from; cx.notify(); })
        .child(`×${e.count}`));
    }
    const paths = [...strokes.values(), ...fills.values()].map((s) => window.paint_path(s.b.build(), s.color).absolute().top(0).left(0).size_full());

    const frameLabels = g.groups.map((f) => div().absolute().left(f.x + 8).top(f.y + 6).max_w(f.w - 16).truncate().text_size(9).text_color(t.dim).child(track(f.label)));
    const nodes = g.nodes.map((n) => h_flex().id(`gn-${n.id}`).absolute().left(n.x).top(n.y).w(n.w).h(ROW).gap(5).items_center().pr(4)
      .when(n.id === sel, (e) => e.bg(t.selected))
      .cursor_pointer().hover((s) => s.bg(n.id === sel ? t.selected : t.hover))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((ev, cx) => { this.sel = n.id; if (ev.click_count === 2) this.focusAgent(this.byAddress?.get(n.id)); cx.notify(); })
      .child(glyph(t, n.status, n.live, 10))
      .child(div().min_w(0).truncate().text_size(10.5).text_color(!n.live ? t.dim : n.status === "idle" ? t.muted : t.foreground).child(n.label))
      .when(n.headless, (e) => e.child(div().flex_none().text_size(8).text_color(t.dim).child("◌"))));
    return v_flex().id("fleet-graph").size_full().min_h(0).overflow_y_scrollbar()
      .child(div().relative().w(w).h(g.height).flex_none()
        .children(paths).children(frameLabels).children(nodes).children(counts)
        .when(g.edges.every((e) => e.kind !== "message"), (e) => e.child(div().absolute().left(14).bottom(6).text_size(9.5).text_color(t.dim)
          .child("No messages seen yet. Fleet picks up hc's <hc> deliveries from agents' screens as they arrive."))));
  }

  // ------------------------------------------------------------------ activity

  /**
   * One row per agent: a braille strip of the last 60 minutes (a column per minute, taller when it
   * worked more of that minute; blocked minutes in the blocked color), and its busy share.
   * Agents that need you first, then the busiest.
   * @param {Theme} t @param {Node[]} list @param {number} now
   */
  activity(t, list, now) {
    // As many columns as fit (a braille cell is ~6.7 px at 11 px), always covering the hour.
    const cols = Math.max(30, Math.min(180, Math.floor((this.width - 24 - 150 - 46 - 13 - 40) / 6.7)));
    const step = 3600000 / cols;
    const rows = list.map((n) => {
      const b = buckets(this.history[n.id], now, cols, step);
      const busy = b.reduce((s, x) => s + x.busy, 0) / cols;
      return { n, b, busy };
    }).filter((r) => r.b.some((x) => x.known))
      .sort((x, y) => Number(y.n.status === "blocked" || y.n.status === "error") - Number(x.n.status === "blocked" || x.n.status === "error") || y.busy - x.busy);
    const strip = (/** @type {{ busy: number, blocked: boolean, known: boolean }[]} */ b) => {
      // Runs of one color, so a row is a handful of spans, not sixty.
      /** @type {{ color: import("gpui-kit").Color, text: string }[]} */
      const runs = [];
      for (const x of b) {
        const color = x.blocked ? t.blocked : x.busy > 0 ? t.foreground : t.dim;
        const ch = cell(x);
        if (runs.at(-1)?.color === color) runs.at(-1).text += ch;
        else runs.push({ color, text: ch });
      }
      return h_flex().flex_none().text_size(11).children(runs.map((r) => div().text_color(r.color).whitespace_nowrap().child(r.text)));
    };
    return v_flex().size_full().min_h(0)
      .child(h_flex().h(24).flex_none().px(12).gap(10).items_center()
        .child(div().w(13).flex_none())
        .child(div().w(150).flex_none().child(label(t, "activity · 60m")))
        .child(div().w(cols * 6.7).flex_none().h_full().relative()
          .child(div().absolute().left(0).top(8).child(label(t, "-60m")))
          .child(div().absolute().left(cols * 6.7 * 0.5 - 12).top(8).child(label(t, "-30m")))
          .child(div().absolute().right(0).top(8).child(label(t, "now"))))
        .child(div().w(46).flex_none()))
      .child(v_flex().id("fleet-activity").flex_1().min_h(0).px(12).pb(6).overflow_y_scrollbar()
        .children(rows.map(({ n, b, busy }) => h_flex().id(`act-${n.id}`).h(16).flex_none().gap(10).items_center().cursor_pointer()
          .when(n.id === this.sel, (e) => e.bg(t.selected))
          .hover((s) => s.bg(n.id === this.sel ? t.selected : t.hover))
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .on_click((_e, cx) => { this.sel = n.id; cx.notify(); })
          .child(glyph(t, n.status, n.term.live, 9))
          .child(div().w(150).flex_none().truncate().text_size(10).text_color(n.term.live ? t.muted : t.dim).child(`${n.label} ${n.id}`))
          .child(strip(b))
          .child(div().flex_1())
          .child(div().w(46).flex_none().text_right().text_size(10).text_color(busy > 0 ? t.muted : t.dim).child(`${Math.round(busy * 100)}%`))))
        .when(rows.length === 0, (e) => e.child(div().text_size(10).text_color(t.dim).child("Activity fills in while Fleet is open."))));
  }

  // ------------------------------------------------------------------ frame

  /** @param {Theme} t @param {ReturnType<typeof census>} c @param {number} now */
  header(t, c, now) {
    const recent = this.log.filter((m) => m.kind === "message" && now - m.at < 30 * 60000).length;
    const ms = machines();
    const bit = (/** @type {string} */ s, /** @type {import("gpui-kit").Color} */ color) => div().flex_none().text_size(10).text_color(color).child(s);
    return h_flex().h(34).flex_none().px(12).gap(14).items_center().border_b(1).border_color(t.border)
      .child(div().flex_none().text_size(11).font_weight(700).text_color(t.foreground).child(track("fleet")))
      .child(div().flex_none().w(1).h(12).bg(t.border))
      .child(bit(`${pad2(c.live)} ${track("live")}`, t.foreground))
      .child(bit(`${pad2(c.blocked)} ${track("blocked")}`, c.blocked ? t.blocked : t.dim))
      .child(bit(`${pad2(c.working)} ${track("working")}`, c.working ? t.muted : t.dim))
      .child(bit(`${pad2(c.headless)} ${track("headless")}`, t.dim))
      .child(bit(`${pad2(recent)} ${track("msgs 30m")}`, recent ? t.muted : t.dim))
      .child(div().flex_1())
      .children(ms.map((m) => bit(`${m.layout === "ready" ? "●" : m.layout === "loading" ? "◌" : "○"} ${m.name ?? "local"}`, m.layout === "ready" ? t.muted : t.dim)))
      .child(div().flex_none().w(1).h(12).bg(t.border))
      .child(bit(clock(now), t.muted))
      .child(div().id("fleet-close").flex_none().px(4).text_size(12).text_color(t.dim).cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
        .on_click((_e, cx) => { cx.stop_propagation(); this.close(); })
        .child("✕"));
  }

  /** @param {Theme} t */
  footer(t) {
    const hint = this.filtering
      ? `filter: ${this.filter}▏  ↵ keep · esc clear`
      : `j/k move · h/l fold · ↵ focus · p peek · ⇧k pane · n next blocked · / filter · s shells ${this.showShells ? "on" : "off"} · f finished ${this.showFinished ? "on" : "off"} · esc close`;
    return h_flex().h(22).flex_none().px(12).items_center().gap(10).border_t(1).border_color(t.border)
      .child(div().flex_1().min_w(0).truncate().text_size(9.5).text_color(this.filtering ? t.foreground : t.dim).child(hint))
      .when(Boolean(this.filter) && !this.filtering, (e) => e.child(div().flex_none().text_size(9.5).text_color(t.muted).child(`/ ${this.filter}`)));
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
    const rows = flatten(roots, this.folded, this.filter);
    this.rows = rows;
    this.byAddress = byAddress;
    this.watchTurns(terms, cx);
    const agentList = agentsIn(roots);
    // When an agent's state began: its status_ms, else what Herdr saw (agents().since, panes only).
    const since = new Map(paneAgents.map((a) => [a.address, a.since]));
    const nextHistory = record(this.history, agentList.map((n) => ({ address: n.id, status: n.status, statusAt: n.term.statusAt ?? since.get(n.id) ?? null, live: n.term.live })), now);
    if (nextHistory !== this.history) { this.history = nextHistory; localStorage.setItem("history", JSON.stringify(nextHistory)); }
    if (!this.sel || !rows.some((r) => r.node.id === this.sel)) {
      // Keep a selection the tree still has (folded away); else the first agent that needs you, else the first agent.
      if (!(this.sel && byAddress.has(this.sel))) {
        const all = agentsIn(roots);
        this.sel = (all.find((n) => n.status === "blocked") ?? all.find((n) => n.focused) ?? all[0])?.id ?? rows[0]?.node.id ?? null;
      }
    }
    if (this.sel !== this.savedSel) { this.savedSel = this.sel; localStorage.setItem("sel", JSON.stringify(this.sel)); }
    const c = census(roots);
    const selNode = byAddress.get(this.sel) ?? rows.find((r) => r.node.id === this.sel)?.node ?? null;
    const leftW = Math.max(320, Math.min(520, this.width * 0.38));
    const rightW = Math.max(200, this.width - leftW - 3);
    const actRows = agentList.filter((n) => this.history[n.id]).length;
    const actH = Math.max(64, Math.min(Math.floor(this.height * 0.22), 30 + actRows * 16));
    const relH = Math.max(160, Math.floor((this.height - 34 - 22 - 52 - actH) * 0.52));

    return v_flex().id("fleet").size_full().min_h(0).bg(t.background).border(1).border_color(t.border).rounded(6)
      .font_family(mono()).text_color(t.foreground).text_size(11)
      .track_focus(this.handle)
      .on_size_change((size, cx) => {
        if (Math.abs(size.width - this.width) < 4 && Math.abs(size.height - this.height) < 4) return;
        this.width = size.width; this.height = size.height; cx.notify();
      })
      .on_key_down((e, cx) => this.onKey(e, cx))
      .child(this.header(t, c, now))
      .child(h_flex().flex_1().min_h(0).items_start()
        .child(v_flex().w(leftW).flex_none().h_full().min_h(0).border_r(1).border_color(t.border)
          .child(h_flex().h(26).flex_none().px(12).items_center().child(label(t, "hierarchy")).child(div().flex_1())
            .child(label(t, `${pad2(c.live)} agents`)))
          .child(v_flex().id("fleet-rows").flex_1().min_h(0).pb(8).overflow_y_scrollbar()
            .children(rows.map((r) => this.row(t, r, now)))
            .when(rows.length === 0, (e) => e.child(div().px(12).py(8).text_size(11).text_color(t.dim)
              .child(this.filter ? `Nothing matches "${this.filter}".` : "No agents yet. They show up here when they report their status.")))))
        .child(v_flex().flex_1().min_w(0).h_full().min_h(0)
          .child(h_flex().h(26).flex_none().px(14).items_center().child(label(t, "relations")).child(div().flex_1())
            .child(label(t, `${pad2(this.log.filter((m) => m.kind === "message").length)} messages · ━ parent ┄ message`)))
          .child(div().h(relH).flex_none().min_h(0).border_b(1).border_color(t.border).child(this.relations(t, roots, now, rightW)))
          .child(h_flex().h(26).flex_none().px(14).items_center().child(label(t, "dossier")))
          .child(v_flex().id("fleet-dossier").flex_1().min_h(0).px(14).pb(12).overflow_y_scrollbar()
            .child(selNode?.kind === "agent" ? this.dossier(t, selNode, byAddress, terms, now)
              : selNode ? this.groupSummary(t, selNode, now)
              : this.readouts(t, c)))))
      .child(div().h(actH).flex_none().min_h(0).border_t(1).border_color(t.border).child(this.activity(t, agentList, now)))
      .child(this.footer(t));
  }
}
