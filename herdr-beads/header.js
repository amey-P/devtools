// The top of the board: two git rows and the filter row.
import { div } from "gpui-kit";
import { h_flex, v_flex, Popup, Input } from "gpui-base";
import { closeOverlay, props, run } from "herdr";
import { askCloseEpic, locked, writing } from "./actions.js";
import { openGit } from "./open.js";
import { agentName, epicChips, hereLine, repoLine, PAD } from "./rows.js";
import { age, button, cut, ease, fill, icon, mono, press, swallow, txt } from "./ui.js";

/** @import { Theme } from "./git/types" */
/** @import { Epic, Progress } from "./types" */
/** @import { Context, Element } from "gpui-kit" */
/** @typedef {import("./main.js").default} Beads */

const FILL = /** @type {const} */ ({ duration: 160, easing: "ease-out" });

/**
 * Closes the board, after what `first` does. While its own write is going on it
 * waits: the answer would be lost with it. A write that goes wrong keeps it open.
 * @param {Beads} v @param {() => void} [first]
 */
export function closeBoard(v, first) {
  const leave = () => {
    first?.();
    const id = props()?.overlay;
    if (id) closeOverlay(id);
  };
  if (writing()?.owner === v) v.leaving = leave;
  else leave();
}

/** The board covers the terminal, so it gets out of the way. @param {Beads} v @param {string} terminal */
const focusTerminal = (v, terminal) => closeBoard(v, () => run("agent.focus", { terminal }));

/** @param {string} id @param {string} name @param {string} tip @param {Theme} t @param {(cx: Context) => void} act */
const iconButton = (id, name, tip, t, act) =>
  press(h_flex().size(24).flex_none().items_center().justify_center().rounded(4), id, tip, act)
    .tooltip(tip).hover((s) => s.bg(t.hover)).child(icon(name, t.dim));

/** @param {string} id @param {string} label @param {import("gpui-kit").Color} color @param {string} tip @param {Theme} t @param {(cx: Context) => void} act */
const link = (id, label, color, tip, t, act) =>
  press(h_flex().min_w(0).h(24).px(4).mx(-4).items_center().rounded(4), id, tip, act).tooltip(tip)
    .hover((s) => s.bg(t.hover)).child(cut(label, color).when(color === t.foreground, (e) => e.font_medium()));

/** The box of a menu that hangs over the board. @param {string} id @param {number} width @param {Theme} t */
export const menuBox = (id, width, t) =>
  v_flex().id(id).w(width).max_h(420).p(5).rounded(6).bg(t.surface).text_color(t.foreground).border_1().border_color(t.border).shadow_lg()
    .overflow_y_scroll()
    .on_mouse_down("left", swallow)
    .on_click((_e, cx) => cx.stop_propagation());

/** @param {Beads} v @param {string} name */
const toggle = (v, name) => () => { v.menu = v.menu === name ? null : name; };

/** @param {Beads} v @param {boolean} narrow @param {Theme} t @returns {Element[]} */
export function gitRows(v, narrow, t) {
  const { git } = v;
  const dot = () => txt("·", t.dim);
  const open = (/** @type {string} */ folder) => () => openGit(folder, git.on);
  const root = git.here?.path ?? git.repo?.root;
  const at = hereLine(git.here);

  const first = h_flex().flex_none().h(28).mt(4).pl(PAD).pr(8).gap(6).items_center();
  if (git.name) first.child(txt(git.name, t.foreground, 15).font_semibold());
  if (at.branch) first.child(dot()).child(link("here", at.branch, t.foreground, "Open this worktree in Git", t, open(git.here.path)).max_w(narrow ? 230 : 420));
  if (at.changed) first.child(dot()).child(txt(at.changed, t.foreground));
  if (at.base) first.child(dot()).child(txt(at.base, t.muted));
  const rest = h_flex().flex_1().min_w(0).overflow_hidden().pl(10).gap(8).items_center();
  if (git.error) rest.child(fill("Git: " + git.error, t.error).id("git-error").tooltip(git.error));
  else if (at.subject) rest.child(cut(at.subject, t.dim)).child(mono(age(at.at), t.dim));
  first.child(rest);
  if (root) first.child(iconButton("git", "tree", "Open Git", t, open(root)));
  first.child(iconButton("refresh", "re", "Read again", t, (cx) => v.refresh(cx)))
    .child(iconButton("close", "x", "Back to the terminal", t, () => closeBoard(v)));

  const line = repoLine(git.rows, git.agents);
  if (!git.rows.length) return [first];
  const second = h_flex().flex_none().h(28).pl(PAD).pr(8).gap(6).items_center()
    .child(txt(`${line.count} worktree${line.count === 1 ? "" : "s"}`, t.muted));
  if (line.dirty) second.child(dot()).child(txt(`${line.dirty} dirty`, t.muted));
  const most = narrow ? 1 : 3;
  for (const [i, w] of line.trouble.slice(0, most).entries()) {
    second.child(div().flex_none().w(1).h(14).mx(6).bg(t.border))
      .child(link("tree-" + i, w.branch, t.foreground, "Open this worktree in Git", t, open(w.path)).max_w(narrow ? 200 : 320));
    if (w.op) second.child(dot()).child(txt(w.op, t.muted));
    if (w.conflicts) second.child(dot()).child(txt(`${w.conflicts} conflict${w.conflicts === 1 ? "" : "s"}`, t.error));
    const agent = w.blocked;
    if (agent) second.child(dot()).child(link("blocked-" + i, agentName(agent) + " blocked", t.blocked, "Focus this terminal", t, () => focusTerminal(v, agent.terminal)));
  }
  if (line.trouble.length > most) second.child(txt(`+${line.trouble.length - most} more`, t.muted));
  second.child(div().flex_1().min_w(0));
  if (line.label) second.child(agentsMenu(v, line, t));
  return [first, second];
}

/** @param {Beads} v @param {ReturnType<typeof repoLine>} line @param {Theme} t */
function agentsMenu(v, line, t) {
  const open = v.menu === "agents";
  const trigger = press(h_flex().flex_none().h(24).px(6).gap(5).items_center().rounded(4), "agents", "Agents in this repo", toggle(v, "agents"))
    .when(open, (e) => e.bg(t.selected)).hover((s) => s.bg(t.hover))
    .child(txt(line.label, t.muted)).child(icon("down", t.dim, 12));
  const popup = Popup.new("agents-pop", trigger).anchor("top_right");
  if (!open) return popup;
  return popup.content(menuBox("agents-menu", 440, t).children(line.agents.map(({ agent, branch }) => {
    const color = agent.status === "blocked" ? t.blocked : t.dim;
    return press(h_flex().h(28).flex_none().px(7).gap(8).items_center().rounded(4), "agent-" + agent.terminal, "Focus " + agentName(agent),
      () => { v.menu = null; focusTerminal(v, agent.terminal); })
      .hover((s) => s.bg(t.hover))
      .child(txt(agentName(agent), t.foreground)).child(fill(agent.title ?? "", t.muted))
      .child(cut(branch, t.dim, 12).max_w(150)).child(txt(agent.status ?? "", color, 12));
  })));
}

/** @param {string} id @param {Progress} p @param {Theme} t */
const bar = (id, p, t) => div().flex_none().w(36).h(3).rounded(2).bg(t.border).overflow_hidden()
  .child(ease(div().id("fill-" + id).h(3).w(Math.round(36 * p.closed / Math.max(1, p.total))).bg(t.muted), "width", FILL));

/** @param {Beads} v @param {boolean} narrow @param {Theme} t */
export function filterRow(v, narrow, t) {
  const { model, filter } = v;
  const chip = (/** @type {string | null} */ epic, /** @type {string} */ title, /** @type {Progress} */ progress) => {
    const on = filter.epic === epic, id = "chip-" + (epic ?? "all");
    return press(h_flex().h(28).min_w(0).max_w(narrow ? 172 : 262).px(10).gap(6).items_center().rounded(5).border_1().border_color(t.border),
      id, title, (cx) => { v.menu = null; v.setFilter({ epic: on ? null : epic }, cx); })
      .tooltip(title).when(on, (e) => e.bg(t.selected)).when(!on, (e) => e.hover((s) => s.bg(t.hover)))
      .child(cut(title, t.foreground)).when(!narrow, (e) => e.child(bar(id, progress, t)))
      .child(mono(`${progress.closed}/${progress.total}`, t.dim));
  };
  const line = h_flex().flex_none().h(40).px(PAD).gap(6).items_center()
    .child(chip(null, "All work", model.counts));
  const { shown, hidden } = epicChips(model.epics, filter.epic, narrow ? 2 : 5);
  const no = locked(v);
  for (const e of shown) {
    line.child(chip(e.bead.id, e.bead.title, e.progress));
    if (e.finished) {
      line.child(button("close-epic-" + e.bead.id, "Close epic…", t, (cx) => askCloseEpic(v, e.bead.id, cx),
        { off: Boolean(no), tip: no ?? "All its beads are closed. Close it with a reason.", height: 24 }));
    }
  }
  if (hidden) line.child(epicsMenu(v, hidden, narrow, t));

  const ready = press(h_flex().flex_none().h(28).px(10).items_center().rounded(5).border_1().border_color(t.border), "ready-only", "Ready only",
    (cx) => v.setFilter({ readyOnly: !filter.readyOnly }, cx))
    .tooltip("Show only ready beads")
    .when(filter.readyOnly, (e) => e.bg(t.selected)).when(!filter.readyOnly, (e) => e.hover((s) => s.bg(t.hover)))
    .child(txt("Ready only", t.foreground));
  const search = h_flex().id("search").flex_none().w(narrow ? 170 : 240).h(28).px(8).gap(6).items_center().rounded(5)
    .border_1().border_color(v.typing ? t.accent : t.border)
    .on_mouse_down("left", swallow)
    .child(icon("find", t.dim))
    .child(Input.new(v.search).flex_1().min_w(0).h(26).text_size(13).text_color(t.foreground))
    .child(mono("/", t.dim));
  return line.child(div().flex_1().min_w(0)).child(ready).child(search);
}

/** @param {Beads} v @param {number} hidden @param {boolean} narrow @param {Theme} t */
function epicsMenu(v, hidden, narrow, t) {
  const open = v.menu === "epics";
  const trigger = press(h_flex().flex_none().h(28).px(10).gap(6).items_center().rounded(5).border_1().border_color(t.border), "more-epics", "More epics", toggle(v, "epics"))
    .when(open, (e) => e.bg(t.selected)).when(!open, (e) => e.hover((s) => s.bg(t.hover)))
    .child(icon("down", t.foreground)).child(txt(`More epics (${hidden})`, t.foreground));
  const popup = Popup.new("epics-pop", trigger).anchor("top_left");
  if (!open) return popup;
  return popup.content(menuBox("epics-menu", narrow ? 620 : 720, t).children(v.model.epics.map((/** @type {Epic} */ e) => {
    const { id, title } = e.bead;
    return press(h_flex().h(28).flex_none().px(7).gap(9).items_center().rounded(4), "epic-" + id, title,
      (cx) => { v.menu = null; v.setFilter({ epic: id }, cx); })
      .when(v.filter.epic === id, (x) => x.bg(t.selected)).hover((s) => s.bg(t.hover))
      .child(mono(v.model.short(id), t.dim)).child(fill(title, t.foreground))
      .child(bar("menu-" + id, e.progress, t)).child(mono(`${e.progress.closed}/${e.progress.total}`, t.dim));
  })));
}
