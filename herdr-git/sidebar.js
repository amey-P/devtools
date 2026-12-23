// The sidebar reads one exact checkout plus lightweight sibling presence.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, HoverCard, Popup } from "gpui-base";
import { run } from "herdr";
import { ICON, ago, plural } from "./ui.js";
import { repoName, samePath } from "./paths.js";
import { action, agentsFor, agentRow } from "./overview.js";
import { RAIL, STRIP } from "./block.js";
import { checkoutLabel, operationLabel, railMark, totals } from "./worktrees.js";

/** @import { Theme, RecentCommit } from "./types" */
/** @typedef {import("./main.js").default} Git */

const openFull = () => run("mod.open", { name: "git" });

/** @param {Git} g @param {Theme} t */
function summary(g, t) {
  const s = g.status;
  if (!g.page) {
    const branch = g.error || "Reading repository…";
    return { branch, state: "", line: "", color: g.error ? t.error : t.dim };
  }
  const branch = s ? g.branchName : "Bare repository";
  const state = g.error ? "Stale" : s ? checkoutLabel(s) : "";
  const color = g.error || s?.conflicts.length ? t.error : g.op ? t.blocked : t.muted;
  const extra = g.op ? operationLabel(g.op) : g.loading ? "Refreshing…" :
    g.tip ? g.tip.subject + " · " + ago(g.tip.at) : s ? "No commits yet" : "";
  const line = [repoName(g.repo.commonDir), g.comparison, extra].filter(Boolean).join(" · ");
  return { branch, state, line, color };
}

/** @param {Git} g @param {Theme} t @param {ReturnType<typeof summary>} info @param {boolean} toggle */
function strip(g, t, info, toggle) {
  const { branch, state, line, color } = info;
  const box = v_flex().h(STRIP).flex_none().justify_center().gap(2).relative().px(10)
    .child(div().absolute().left(0).top(8).bottom(8).w(2).bg(color))
    .child(h_flex().items_center().gap(6)
      .child(div().flex_1().min_w(0).truncate().text_ellipsis_middle().font_medium().child(branch))
      .when(Boolean(state), e => e.child(div().flex_none().text_color(color).text_size(12).child(state)))
      .when(toggle, e => e.child(svg(ICON(g.open ? "chevron" : "chevron-right")).size(12).text_color(t.dim))))
    .when(Boolean(line), e => e.child(div().truncate().text_size(12).text_color(t.muted).child(line)));
  if (!toggle) return box;
  return action("git-strip", [branch, state, line].join(" "), t, cx => g.toggleOpen(cx))
    .h(STRIP).flex_none().child(box.flex_1().min_w(0));
}

/** @param {Git} g @param {Theme} t */
function checkoutLinks(g, t) {
  const trees = (g.refs?.worktrees ?? []).filter(w => !w.bare);
  const agents = agentsFor(g, trees.map(w => w.path));
  const { count, dirty, blocked } = totals(trees, agents);
  const unknown = trees.filter(w => w.dirty == null).length;
  const here = trees.find(w => samePath(w.path, g.repo?.root));
  const label = g.refs ? [plural(count, "worktree"), blocked && blocked + " blocked",
    dirty && dirty + " dirty", unknown && unknown + " unknown"].filter(Boolean).join(" · ") : "Open Git";
  const shortcut = action("worktrees", label, t, openFull).h(30).px(10).flex_none().gap(6)
    .child(svg(ICON("worktree")).size(14).text_color(t.dim))
    .child(div().flex_1().truncate().text_color(blocked ? t.blocked : t.foreground).child(label))
    .child(div().text_color(t.muted).child("›"));
  return { shortcut, here: agents.get(here?.path) ?? [], label };
}

/** @param {Git} g @param {Theme} t @param {ReturnType<typeof summary>} info */
function rail(g, t, info) {
  const { shortcut, label } = checkoutLinks(g, t);
  const trigger = v_flex().id("git-rail").w(40).items_center().gap(4).py(6).cursor_pointer()
    .role("button").accessibility_label([info.branch, info.state, info.line, label].join(" "))
    .track_focus(g.railFocus).tab_stop(true)
    .hover(st => st.bg(t.hover)).focus(st => st.border_1().border_color(t.accent))
    .on_click((_e, cx) => { cx.stop_propagation(); openFull(); })
    .on_key_down((e, cx) => {
      if (e.key === "enter" || e.key === "space" || e.key === " ") { cx.stop_propagation(); openFull(); }
      if (e.key === "escape") { cx.stop_propagation(); g.handle.focus(); cx.notify(); }
    })
    .child(svg(ICON("branch")).size(18).text_color(t.muted))
    .child(div().text_size(12).font_family("Geist Mono").text_color(info.color)
      .child(g.error ? "?" : g.repo?.kind === "bare" ? "—" : railMark(g.status, g.op)));
  const card = v_flex().w(320).rounded(6).bg(t.surface).text_color(t.foreground).text_size(13)
    .border_1().border_color(t.border).child(strip(g, t, info, false)).child(shortcut);
  // HoverCard owns pointer timing. Popup anchors the same content for Tab.
  const focused = g.railFocus.is_focused();
  const popup = Popup.new("rail-focus", trigger).anchor("left_center");
  if (focused) popup.content(card);
  return h_flex().justify_center().child(focused ? popup :
    HoverCard.new("rail-hover").anchor("left_center").open_delay(250).trigger(popup).content(card));
}

/** @param {RecentCommit} c @param {Theme} t @param {string} group */
function subject(c, t, group) {
  return h_flex().id(group + "-" + c.hash).h(24).px(10).gap(6).flex_none().items_center()
    .tooltip([c.hash, c.author, c.subject].join(" · "))
    .child(div().flex_1().min_w(0).truncate().child(c.subject || "(no subject)"))
    .child(div().text_size(12).text_color(t.dim).font_family("Geist Mono").child(ago(c.at)));
}

/** @param {Git} g @param {Theme} t */
function body(g, t) {
  const { shortcut, here } = checkoutLinks(g, t);
  const box = v_flex().id("git-scroll").flex_1().min_h(0).overflow_y_scrollbar().gap(4).pb(8)
    .child(shortcut);
  const banner = g.opBanner(t), files = g.statusCard(t, { maxList: 192 });
  if (banner) box.child(banner);
  if (files) box.child(files);
  box.children(here.map(a => agentRow(a, t, "agent-" + a.terminal)));
  const recent = g.insight?.recent ?? [];
  if (recent.length) {
    box.child(div().px(10).text_color(t.muted).font_medium().child("Recent"))
      .children(recent.slice(0, g.moreRecent ? 6 : 3).map(c => subject(c, t, "recent")));
    if (recent.length > 3) {
      const label = g.moreRecent ? "Show less" : "Show more";
      box.child(action("more-recent", label, t, cx => { g.moreRecent = !g.moreRecent; cx.notify(); })
        .justify_start().px(10).flex_none().text_color(t.muted).child(label));
    }
  }
  if (g.upstream) {
    box.child(action("remote-details", "Remote details", t, cx => {
      g.remoteOpen = !g.remoteOpen;
      if (g.remoteOpen && g.status.behind) g.refresh(cx);
      cx.notify();
    }).justify_start().px(10).flex_none().child(g.remoteOpen ? "Remote details ▾" : "Remote details ›"));
    if (g.remoteOpen) box.child(div().px(10).text_color(t.muted).child(g.upstream))
      .children((g.insight?.incoming ?? []).map(c => subject(c, t, "incoming")));
  }
  return box;
}

/** @param {Git} g @param {Theme} t */
export function sidebar(g, t) {
  const info = summary(g, t);
  if (g.size.width < RAIL) return rail(g, t, info);
  return v_flex().size_full().min_h(0).child(strip(g, t, info, true))
    .when(g.open && g.loaded, e => e.child(body(g, t)));
}
