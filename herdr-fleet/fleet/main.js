// Fleet: every Herdr agent and sub-agent in one floating window, from one level higher.
// The hierarchy (machine → space → tab → agent → sub-agents, headless ones included) on the left;
// the selected agent's dossier on the right. ctrl-shift-a (mod.open {name: "fleet"}) toggles it:
// mod.json opens it as a window, and opening it again closes it.

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { terminals, agents, spaces, machines, run, hc, home, theme, props, closeOverlay, nextCommand } from "herdr";
import { buildTree, flatten, census, taskOf, flagsOf, nameOf, agentsIn } from "./tree.js";
import { mono, track, label, tag, pad2, duration, clock, clean, icon, ink, glyph, meter, button, tilde } from "./ui.js";

/** @typedef {import("./types").Theme} Theme */
/** @typedef {import("./types").Node} Node */
/** @typedef {import("./types").Row} Row */
/** @typedef {import("./types").Term} Term */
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
    /** @type {string | null} the selected row's node id */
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
    /** The rows last drawn, for the keyboard. @type {Row[]} */
    this.rows = [];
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
      .child(h_flex().gap(6).pt(10)
        .child(button(t, "act-focus", "focus ↵", () => this.focusAgent(n), term.live))
        .child(button(t, "act-peek", "peek p", () => this.peek(n), term.live))
        .when(Boolean(n.headless), (e) => e.child(button(t, "act-keep", "give pane ⇧k", () => this.keep(n), term.live)))
        .when(Boolean(n.pane), (e) => e.child(button(t, "act-pin", n.pinned ? "unpin" : "pin", () => this.pin(n)))));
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

  // ------------------------------------------------------------------ frame

  /** @param {Theme} t @param {ReturnType<typeof census>} c @param {number} now */
  header(t, c, now) {
    const ms = machines();
    const bit = (/** @type {string} */ s, /** @type {import("gpui-kit").Color} */ color) => div().flex_none().text_size(10).text_color(color).child(s);
    return h_flex().h(34).flex_none().px(12).gap(14).items_center().border_b(1).border_color(t.border)
      .child(div().flex_none().text_size(11).font_weight(700).text_color(t.foreground).child(track("fleet")))
      .child(div().flex_none().w(1).h(12).bg(t.border))
      .child(bit(`${pad2(c.live)} ${track("live")}`, t.foreground))
      .child(bit(`${pad2(c.blocked)} ${track("blocked")}`, c.blocked ? t.blocked : t.dim))
      .child(bit(`${pad2(c.working)} ${track("working")}`, c.working ? t.muted : t.dim))
      .child(bit(`${pad2(c.headless)} ${track("headless")}`, t.dim))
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
    this.trackEnded(live, now);
    const { roots, byAddress, terms } = buildTree({
      terminals: live, extra: this.extra, agents: agents(), spaces: spaces(),
      showShells: this.showShells, showFinished: this.showFinished, ended: this.ended, now,
    });
    const rows = flatten(roots, this.folded, this.filter);
    this.rows = rows;
    if (!this.sel || !rows.some((r) => r.node.id === this.sel)) {
      // Keep a selection the tree still has (folded away); else the first agent that needs you, else the first agent.
      if (!(this.sel && byAddress.has(this.sel))) {
        const all = agentsIn(roots);
        this.sel = (all.find((n) => n.status === "blocked") ?? all.find((n) => n.focused) ?? all[0])?.id ?? rows[0]?.node.id ?? null;
      }
    }
    const c = census(roots);
    const selNode = byAddress.get(this.sel) ?? rows.find((r) => r.node.id === this.sel)?.node ?? null;
    const leftW = Math.max(340, Math.min(560, this.width * 0.44));

    return v_flex().id("fleet").size_full().min_h(0).bg(t.background).border(1).border_color(t.border).rounded(6)
      .font_family(mono()).text_color(t.foreground).text_size(11)
      .track_focus(this.handle)
      .on_size_change((size, cx) => { if (Math.abs(size.width - this.width) > 4) { this.width = size.width; cx.notify(); } })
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
          .child(h_flex().h(26).flex_none().px(14).items_center().child(label(t, "dossier")))
          .child(v_flex().id("fleet-dossier").flex_1().min_h(0).px(14).pb(12).overflow_y_scrollbar()
            .child(selNode?.kind === "agent" ? this.dossier(t, selNode, byAddress, terms, now)
              : selNode ? this.groupSummary(t, selNode, now)
              : this.readouts(t, c)))))
      .child(this.footer(t));
  }
}
