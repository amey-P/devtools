// One ordered list feeds both the overview and keyboard traversal.
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, Scrollbar } from "gpui-base";
import { run, spaces, panes } from "herdr";
import { ICON, ago, plural } from "./ui.js";
import { base, samePath, repoName } from "./paths.js";
import { baseLabel } from "./load.js";
import { agentsByWorktree, reviewList, density, conflictSummary, stateLabel } from "./worktrees.js";

/** @import { Theme, Worktree } from "./types" */
/** @import { Color, Element } from "gpui-kit" */
/** @import { PaneInfo } from "herdr" */
/** @typedef {import("./main.js").default} Git */

/**
 * Opens a worktree: the space already showing it, else a new space there.
 * @param {string | null} on the machine
 * @param {Pick<Worktree, "path" | "branch">} w
 */
export function openWorktree(on, w) {
  const hit = spaces().find((s) => s.folder && samePath(s.folder, w.path) && (s.machine ?? null) === (on ?? null));
  if (hit) run("space.select", { id: hit.id });
  else run("space.new", { name: w.branch ?? base(w.path), folder: w.path, ...(on ? { machine: on } : {}) });
}

/**
 * Agents by worktree path, from the live panes.
 * @param {Git} g
 * @param {string[]} paths
 * @returns {Map<string, PaneInfo[]>}
 */
export function agentsFor(g, paths) {
  return agentsByWorktree(paths, panes(), spaces(), g.on ?? null);
}

/**
 * An agent status's color.
 * @param {string | null} status
 * @param {Theme} t
 * @returns {Color}
 */
export function agentColor(status, t) {
  if (status === "blocked") return t.blocked;
  if (status === "error") return t.ansi1;
  return t.dim;
}

/**
 * The agent's program glyph with its status dot.
 * @param {PaneInfo} a
 * @param {Theme} t
 * @param {number} [size]
 * @returns {Element}
 */
export function agentGlyph(a, t, size = 16) {
  const color = agentColor(a.status, t), icon = a.program?.icon;
  const glyph = icon ? (a.program.tint ? svg(icon).size(size - 4).text_color(t.muted) : image(icon).size(size - 4))
    : div().text_size(size * 0.55).font_bold().text_color(t.muted).child((a.program?.name ?? "?").slice(0, 1).toUpperCase());
  return div().relative().size(size).flex_none().rounded(4).flex().items_center().justify_center().bg(t.raised)
    .child(glyph)
    .child(div().absolute().right(-2).bottom(-2).size(7).rounded_full().bg(color).border(1.5).border_color(t.surface));
}

/**
 * One agent: glyph, program, title, status. A click focuses it.
 * @param {PaneInfo} a
 * @param {Theme} t
 * @param {string} id
 * @returns {Element}
 */
export function agentRow(a, t, id) {
  const color = agentColor(a.status, t);
  return h_flex().id(id).h(24).flex_none().px(6).gap(7).items_center().rounded(5).text_size(13).cursor_pointer()
    .hover((st) => st.bg(t.hover)).tooltip("Focus this agent")
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => { cx.stop_propagation(); run("agent.focus", { terminal: a.terminal }); })
    .child(agentGlyph(a, t, 15))
    .child(div().flex_none().font_medium().text_color(t.foreground).child(a.program?.name ?? a.app ?? "agent"))
    .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(a.title ?? ""))
    .child(div().flex_none().text_size(12).text_color(color).child(a.status ?? ""));
}

/** @typedef {import("./worktrees.js").DisplayRow} Row */
/** @typedef {import("gpui-kit").Context} Context */

/** @param {string} id @param {string} label @param {Theme} t @param {(cx: Context) => void} act */
function action(id, label, t, act) {
  return h_flex().id(id).h(24).min_w(24).items_center().justify_center().rounded(4)
    .role("button").accessibility_label(label).tooltip(label).tab_stop(true).cursor_pointer()
    .hover(st => st.bg(t.hover)).focus(st => st.border_1().border_color(t.accent))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_key_down((e, cx) => {
      if (e.key === "enter" || e.key === "space" || e.key === " ") { cx.stop_propagation(); act(cx); }
    })
    .on_click((_e, cx) => { cx.stop_propagation(); act(cx); });
}

/** @param {Git} g @param {Row} w @param {PaneInfo[]} agents @param {Theme} t */
function expanded(g, w, agents, t) {
  const box = v_flex().pl(32).pr(32).pb(10).gap(4).text_size(12).text_color(t.muted)
    .child(div().truncate().tooltip(w.path).child(w.path))
    .when(Boolean(w.error), e => e.child(div().text_color(t.ansi1).child(w.error)))
    .when(Boolean(w.base?.behind), e => e.child(`${w.base.behind} behind ${w.base.ref}`))
    .children(agents.map(a => agentRow(a, t, `agent-${w.path}-${a.terminal}`)));
  if (!w.base?.ahead) return box;
  const { ahead, range, ref } = w.base;
  const preview = g.previews.get(g.previewKey(range));
  box.child(h_flex().items_center().gap(8).text_size(13)
    .child(div().flex_1().truncate().child(`${ahead} ahead of ${ref}`))
    .child(action("all-" + w.path, "Open range", t, cx => g.drill(w, cx, { range })).px(6).child(`All ${ahead}`)));
  if (!preview || preview.kind === "pending") return box.child("Reading commits…");
  if (preview.kind === "failed") return box.child(action("retry-" + w.path, preview.error, t, cx => g.loadPreview(w, cx))
    .justify_start().text_color(t.ansi1).child(div().truncate().child("Retry · " + preview.error)));
  return box.children(preview.value.map(c => action("subject-" + c.hash, c.subject, t,
    cx => g.drill(w, cx, { range, hash: c.hash })).gap(8).px(4)
    .child(div().font_family("Geist Mono").child(c.hash.slice(0, 7)))
    .child(div().flex_1().min_w(0).truncate().text_size(13).text_color(t.foreground).child(c.subject))
    .child(div().font_family("Geist Mono").child(ago(c.at)))));

}

/** @param {Git} g @param {Row} w @param {PaneInfo[]} agents @param {boolean} compact @param {Theme} t */
function row(g, w, agents, compact, t) {
  const selected = g.review.selected === w.path, open = g.review.expanded === w.path;
  const here = samePath(w.path, g.repo.root);
  const branch = w.branch ?? (w.head ? "@ " + w.head.slice(0, 7) : base(w.path));
  const color = w.error || w.attention === "conflict" ? t.ansi1 :
    w.attention === "operation" || w.attention === "blocked" ? t.blocked : t.muted;
  const conflict = w.status ? conflictSummary(w.status) : "";
  const state = stateLabel(w);
  const agent = agents.find(a => a.status === "blocked") ?? agents[0];
  const who = agent ? [agent.program?.name ?? agent.app ?? "Agent", agent.status,
    agents.length > 1 ? "+" + (agents.length - 1) : ""].filter(Boolean).join(" ") : "";
  const info = [branch, who, conflict || state, w.error, w.path].filter(Boolean).join("\n");
  const identity = h_flex().when(compact, e => e.w(Math.min(g.size.width * 0.23, 300)).flex_none()).when(!compact, e => e.flex_1()).min_w(0).gap(5).items_center()
    .child(div().truncate().text_ellipsis_middle().font_medium().tooltip(branch).child(branch))
    .when(here, e => e.child(div().flex_none().text_size(12).text_color(t.muted).child("Here")))
    .when(w.locked, e => e.child(div().flex_none().text_size(12).text_color(t.muted).child("Locked")));
  const owner = agent ? action("focus-" + w.path, "Focus " + who, t, () => run("agent.focus", { terminal: agent.terminal }))
    .text_color(agentColor(agent.status, t)).child(div().truncate().child(who)) : div().text_color(t.dim).child("—");
  const label = conflict ? action("count-" + w.path, conflict, t, cx => g.drill(w, cx, "conflicts")).text_color(color).child(state)
    : div().truncate().text_color(w.error || w.op ? color : t.foreground).tooltip(state).child(state);
  const count = w.base?.ahead;
  const ahead = count ? action("ahead-" + w.path, `${count} ahead of ${w.base.ref}`, t, cx => g.toggleRow(w, cx))
    .child(div().text_right().child(`${count} ahead`)) : div().text_color(t.dim).child(count === 0 ? "0" : "—");
  const tip = w.error ?? w.tip?.subject ?? (w.head ? "Tip unavailable" : "No commits yet");
  const paths = compact && conflict ? conflictSummary(w.status, false) : conflict;
  const latest = conflict ? action("conflicts-" + w.path, conflict, t, cx => g.drill(w, cx, "conflicts"))
    .flex_1().min_w(0).text_color(t.ansi1).child(div().flex_1().min_w(0).truncate().child(paths))
    : h_flex().flex_1().min_w(0).gap(6).items_center().text_color(w.error ? t.ansi1 : t.muted)
      .when(Boolean(w.head) && g.size.width >= 820 && !w.error, e => e.child(div().text_size(12).font_family("Geist Mono").child(w.head.slice(0, 7))))
      .child(div().flex_1().truncate().tooltip(tip).child(tip))
      .when(Boolean(w.tip?.at) && g.size.width >= 760, e => e.child(div().text_size(12).text_color(t.dim).child(ago(w.tip.at))));
  const first = h_flex().items_center().min_w(0).gap(8).h(24)
    .child(action("expand-" + w.path, open ? "Collapse" : "Expand", t, cx => g.toggleRow(w, cx))
      .child(svg(ICON(open ? "chevron" : "chevron-right")).size(12).text_color(t.muted)))
    .child(identity)
    .child(h_flex().w(compact ? 110 : Math.min(150, g.size.width * 0.27)).min_w(0).text_size(13).child(owner));
  if (compact) {
    first.child(h_flex().w(120).flex_none().text_size(13).child(label))
      .child(h_flex().w(72).flex_none().justify_end().font_family("Geist Mono").text_size(12).child(ahead))
      .child(latest.text_size(13));
  } else if (count) first.child(ahead.flex_none().font_family("Geist Mono").text_size(12));
  if (w.kind === "read") first.child(action("space-" + w.path, "Open in a space", t, () => openWorktree(g.on, w))
    .child(svg(ICON("worktree")).size(13).text_color(t.muted)));
  const body = v_flex().id("row-" + w.path).relative().h(compact ? 35 : 62).justify_center().px(8).gap(2).text_size(14)
    .tooltip(info).accessibility_label(info).hover(st => st.bg(t.hover))
    .when(w.kind === "read", e => e.cursor_pointer().on_click((_e, cx) => g.drill(w, cx)))
    .when(selected, e => e.bg(t.selected).border_1().border_color(t.accent))
    .child(div().absolute().left(0).top(4).bottom(4).w(2).bg(color)).child(first);
  if (!compact) body.child(h_flex().items_center().h(24).pl(32).gap(8).text_size(13)
    .when(!conflict && !w.error, e => e.child(label.flex_none())).child(latest));
  return v_flex().flex_none().border_b(1).border_color(t.border).child(body)
    .when(open, e => e.child(expanded(g, w, agents, t)));
}

/** @param {Git} g @param {Theme} t @returns {Element} */
export function overview(g, t) {
  const review = g.review;
  const agents = agentsFor(g, g.overview.map(w => w.path));
  const previous = review.selected;
  const { rows, total, needs } = reviewList(g.overview, agents, review, g.displayed);
  g.displayed = rows;
  if (review.selected && (previous !== review.selected || g.revealSelection)) {
    g.overviewScroll.scroll_to_item(rows.findIndex(w => w.path === review.selected));
    g.revealSelection = false;
  }
  const compact = density(total.count, g.size.width, review.density) === "compact";
  const stashes = g.refs.stashes.length;
  const facts = [plural(total.count, "worktree"), plural(total.conflicted, "conflict"), `${total.blocked} blocked`,
    ...(stashes ? [stashes === 1 ? "1 stash" : stashes + " stashes"] : [])].join(" · ");
  const baseText = baseLabel(g.base);
  const filter = (/** @type {boolean} */ only, /** @type {string} */ text) =>
    action("filter-" + only, text, t, cx => {
      review.needsOnly = only;
      g.revealSelection = true;
      g.handle.focus();
      cx.notify();
    }).px(6).when(only === review.needsOnly, e => e.bg(t.raised).font_medium()).child(text);
  const header = v_flex().flex_none().h(72).px(12).justify_center().gap(4).text_size(13)
    .child(h_flex().h(28).items_center().gap(8)
      .child(div().text_size(15).font_semibold().truncate().child(repoName(g.repo.commonDir)))
      .child(div().flex_1().min_w(0).truncate().tooltip(facts).text_color(t.muted).child(facts))
      .child(action("base-picker", baseText, t, cx => { g.picking = !g.picking; cx.notify(); })
        .max_w(Math.max(112, g.size.width * 0.3)).px(6).child(div().truncate().text_ellipsis_middle().child(baseText + " ▾")))
      .child(action("ov-refresh", "Refresh (r)", t, cx => g.refreshOrder(cx)).child(svg(ICON("refresh")).size(14))))
    .child(h_flex().gap(4).items_center().h(24)
      .child(filter(false, `All ${total.count}`)).child(filter(true, `Needs attention ${needs}`))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).text_size(12).text_right()
        .child(g.loading ? "Refreshing…" : "j/k move · Space expand · Enter open · o space"))
      .when(g.size.width >= 680, e => e.child(action("density", "Change row density", t, cx => {
        review.density = review.density === "auto" ? (compact ? "relaxed" : "compact") : "auto";
        g.moveCard(0);
        cx.notify();
      }).px(6).child(review.density === "auto" ? (compact ? "Relax rows" : "Compact rows") : "Auto density"))));
  const root = v_flex().flex_1().min_h(0).child(header);
  if (g.picking) {
    const choices = [null, ...g.refs.branches.map(b => b.name)];
    return root.child(v_flex().id("base-options").flex_1().min_h(0).overflow_y_scrollbar().px(12)
      .children(choices.map((name, i) => action(`base-${i}`, name ?? "Automatic", t, cx => g.chooseBase(name, cx))
        .h(30).flex_none().justify_start().px(8).child((name === g.choice ? "✓ " : "") + (name ?? "Automatic")))));
  }
  const body = div().flex_1().min_h(0).relative().mx(12);
  if (!rows.length) return root.child(body.child(g.empty(t, review.needsOnly ? "Nothing needs attention" : "No worktrees", "")));
  return root.child(body
    .child(v_flex().id("ov-list").absolute().inset_0().overflow_y_scroll().track_scroll(g.overviewScroll)
      .children(rows.map(w => row(g, w, agents.get(w.path) ?? [], compact, t))))
    .child(Scrollbar.vertical("ov-list").absolute().inset_0()));
}
