// How a review is drawn: header, document, open editor, sidebar. `v` is the review (reader.js): its state is read here, and
// changed by the handlers. How a block, a note and an outcome look is in doc.js, shared with the inbox.
//
// Hover a block: a toolbar at its top-right offers Comment · Delete · Replace. Select part of a block, ⌘C, then "Use
// copied text" in the note narrows the quote to that span. A ```choice block shows its options as chips to click.
// Motion: the toolbar, the editor and new notes appear almost at once (INSTANT); the result card fades in; the sidebar
// slides; a floating window fades out as it closes; going wide eases the text's width.
/** @import { Annotation, Block, ReviewState, Theme } from "./types"
 *  @import { Color, Context, Element } from "gpui-kit"
 *  @import { Reader } from "./reader.js" */
import { div, svg, image } from "gpui-kit";
import { v_flex, h_flex, TextView, Textarea, Popover } from "gpui-base";
import { theme, settings, home, run } from "herdr";
import { plain } from "./blocks.js";
import { withFont } from "./config.js";
import { HTML } from "./content.js";
import { KIND_LABEL, NOTE_KINDS, blockText, choiceBlock, noteCard, noteLabel, outcomeCard, outcomeOf, quoteLine } from "./doc.js";
import { ordered, fileGroups, fileLabel } from "./feedback.js";
import { approve, clarify, copy, copyFeedback, deny, dismiss, done, send, submitChoice } from "./finish.js";
import { tint, stopPress, icon, dot, kindIcon, btn, fadeIn, floatIn, motionNow, chevron, pressable, segmented, menuRow, trashBtn } from "./kit.js";
import { SOFT, QUICK, SPRING_SNAPPY, INSTANT } from "./motion.js";
import { isPartial } from "./notes.js";
import { iconOf } from "./inbox-core.js";
import { guess, holdRow, isShort, reveal } from "./near.js";
import { quoteRanges, notesForPage } from "./quotes.js";
import { DOC_END, WIDE } from "./reader.js";
import { docRows } from "./rows.js";
import { STATE_OF } from "./spool.js";
import { roles, kindColor, TYPE, RADIUS, FILL, FILL_HOVER } from "./tokens.js";
import { WIDEN, arriving, docSized, rowSized } from "./wide.js";
import { ago, base, clip, plural } from "./util.js";

/** The header's word for an ending, where it isn't the result card's title. @type {Partial<Record<ReviewState, string>>} */
const ENDED = { approved: "Approved", replaced: "Closed", interrupted: "Closed" };

/** The header title; it drags the shown page's file into a terminal (nothing when there is no file). @param {Reader} v */
function titleEl(v) {
  const file = v.hopped ? v.hopFile : v.file;
  const r = roles(theme());
  const el = div().id("pr-title").text_size(TYPE.title).font_semibold().text_color(r.ink).truncate().child(v.hopped ? base(v.hopFile) : v.title);
  if (file && /^(?:\/|[A-Za-z]:[\\/])/.test(file)) el.drag_paths([file], { on: v.launch?.on ?? null });
  return el;
}

/** @param {Reader} v @returns {Element} */
export function renderReader(v) {
  const t = theme();
  // A floating (or quietly arrived) window drops in on a spring; leaving, it lifts away fast (ease-in).
  const enters = v.gentle || v.floating;
  const shown = !v.leaving && (!enters || v.appear.is("root"));
  const root = withFont(v_flex(), v.cfg).id("review").relative().track_focus(v.h).size_full().bg(t.canvas).text_color(t.foreground)
    .on_size_change((size, cx) => { if (Math.abs(size.width - v.width) > 1) { v.width = size.width; cx.notify(); } })
    .on_key_down((e, cx) => v.onKey(e, cx))
    .when(enters, (el) => floatIn(el, shown, v.leaving))
    // Clicks that land outside text and the editor give the keyboard back to the review.
    .on_mouse_down("left", () => v.h.focus());
  // The frame (header, ✕) draws straight away; only the body waits for load().
  if (v.status === "loading") return root.child(renderHeader(v, t))
    .child(div().flex_1().min_h(0).flex().items_center().justify_center()
      .when(v.floating, (el) => el.on_mouse_down("left", (_e, cx) => { v.h.focus(); cx.stop_propagation(); }))
      .child(div().text_size(13).text_color(t.dim).child(v.from ? "" : "Loading…")));
  if (!v.req && !v.launch) return root.items_center().justify_center().child(div().text_size(13).text_color(t.muted).child(v.error ?? "Nothing to review."));
  const wide = v.width >= WIDE;
  const side = v.showSide;
  if (v.settings) return root.child(renderHeader(v, t))
    .child(fadeIn(div().flex_1().min_h(0), v.appear.is("settings"), 6, SOFT, { spring: SPRING_SNAPPY }).child(v.settings.render(t)));
  // The sidebar stays drawn and slides: its width eases between 0 and its own.
  const sw = sideWidth(v);
  const drawer = motionNow().to(div().id("pr-side-drawer").flex_none().h_full().overflow_hidden().w(side ? sw : 0), "width", SOFT)
    .child(renderSide(v, t));
  return root
    .child(renderHeader(v, t))
    .child(fadeIn(h_flex().flex_1().min_h(0), !arriving(v) && v.appear.is("body"), 8, SOFT, { spring: SPRING_SNAPPY, delay: 40 })
      // A floating window drags by its header only: presses in the body stay here.
      .when(v.floating, (el) => el.on_mouse_down("left", (_e, cx) => { v.h.focus(); cx.stop_propagation(); }))
      .child(renderDoc(v, t))
      .when(wide && !v.choice, (el) => el.child(drawer))
      .when(!wide && !v.choice, (el) => el.child(div().absolute().top(0).right(0).bottom(0).when(side, (e) => e.shadow_lg()).child(drawer))));
}

/** @param {Reader} v @param {Theme} t @returns {Element} */
function renderHeader(v, t) {
  const r = roles(t);
  const p = v.agent?.program;
  // With no agent to show, what kind of review it is; that isn't known while it loads.
  const ic = p?.icon
    ? (p.tint ? svg(p.icon).size(18).flex_none().text_color(/** @type {Color} */ (p.color ?? r.ink)) : image(p.icon).w(18).h(18).flex_none())
    : v.status === "loading" ? div().size(18).flex_none() : kindIcon(iconOf({ kind: v.kind, mode: v.mode }), r.ink2, 18);
  const open = v.status === "open";
  const loading = v.status === "loading";
  const n = v.anns.length;
  const compact = v.width > 0 && v.width < 720;
  const sendMode = v.mode === "send";
  const ended = open || loading ? null : outcomeOf(endState(v), t, { who: v.agentName, kind: v.kind, here: true });
  // Status colour: primary while it waits on you, ok once settled, amber when changes went back, grey when closed.
  const [stColor, stLabel] = /** @type {[Color, string]} */ (loading ? [r.ink3, "Loading…"] : open
    ? (sendMode
      ? (v.sending ? [r.working, "Sending…"]
        : n ? [r.primary, "Ready to send"]
        : v.lastSent ? [r.ok, `${v.lastSent.savedTo ? "Saved" : "Sent"} ${ago(v.lastSent.at)}${ago(v.lastSent.at) === "just now" ? "" : " ago"}`]
        : [r.ink3, v.target ? "Annotate, then send" : v.file ? "Annotate, then save" : "Annotate, then copy"])
      : [r.primary, v.req?.created && ago(v.req.created) !== "just now" ? `Waiting ${ago(v.req.created)}` : v.choice ? "Waiting for your answer" : "Awaiting your review"])
    : [ended.color, ENDED[endState(v)] ?? ended.title]);
  const tabAgents = sendMode && (!v.id || v.openToTab) ? v.tabAgents : [];
  const counts = ["comment", "delete", "replace", "general"].map((k) => [k, v.anns.filter((a) => a.type === k).length]).filter(([, c]) => c);
  const sep = () => div().flex_none().text_color(r.ink3).child("·");

  // The primary group: what finishes this review.
  /** @type {Element[]} */
  const primary = [];
  if (open && v.choice) primary.push(btn("pr-clarify", t, { ic: "help", label: compact ? null : "Explain first",
    kbd: compact ? null : "?", tooltip: `Not sure? Send it back: ${v.agentName} explains the options and trade-offs in a document, then you pick there`,
    onClick: (cx) => clarify(v, cx) }));
  if (open && v.choice) primary.push(btn("pr-submit", t, { ic: "send", label: compact ? "Submit" : "Submit answer",
    variant: "solid", kbd: compact ? null : "⌘↵", disabled: !v.choice.complete,
    tooltip: v.choice.complete ? `Send your answer to ${v.agentName}` : "Answer every question first",
    onClick: (cx) => submitChoice(v, cx) }));
  if (open && !v.choice) {
    if (sendMode && !!v.id && !n && !v.editing) primary.push(btn("pr-done", t, { ic: "check", label: compact ? null : "Done reading",
      tooltip: "Nothing to send: mark it read (it moves to Resolved in the inbox)", onClick: (cx) => done(v, cx) }));
    if (sendMode && v.target) primary.push(btn("pr-send", t, { ic: "send", label: v.sending ? "Sending…" : compact ? "Send" : `Send to ${v.agentName}`,
      variant: "solid", kbd: compact ? null : "⌘↵", disabled: !n || v.sending, onClick: (cx) => send(v, cx) }));
    if (sendMode && !v.target) primary.push(btn("pr-send", t, { ic: v.file ? "check" : "copy",
      label: v.sending ? "Saving…" : v.file ? (compact ? "Save" : "Save notes") : (compact ? "Copy" : "Copy notes"),
      variant: "solid", kbd: compact ? null : "⌘↵", disabled: !n || v.sending,
      tooltip: v.file ? `No agent in this tab: add your notes to ${base(v.file)}.notes.md` : "No agent in this tab: copy your notes as markdown",
      onClick: (cx) => send(v, cx) }));
    if (!sendMode) primary.push(...renderDecision(v, t, compact));
  }

  return h_flex().id("pr-head").relative().h(52).flex_none().pl(16).pr(10).gap(12).items_center().bg(r.chrome)
    .border_b_1().border_color(r.line)
    .child(ic)
    .child(v_flex().flex_1().min_w(0).gap(1)
      .child(h_flex().gap(8).items_center().min_w(0)
        .when(v.hopped, (el) => el.child(div().flex_none().on_mouse_down("left", stopPress)
          .child(btn("pr-back", t, { label: "← Back", tooltip: "Back to the previous page", onClick: (cx) => v.hopBack(cx) }))))
        .child(titleEl(v))
        .when(!!v.req?.version && v.kind !== "file", (el) => el.child(div().flex_none().text_size(TYPE.xs).text_color(r.ink3).child(`v${v.req.version}`)))
        .when(v.newer, (el) => el.child(div().flex_none().on_mouse_down("left", stopPress).child(pressable(fadeIn(h_flex().id("pr-newer"), v.appear.is(`newer-${v.text?.length ?? 0}`), 0, QUICK)
          .flex_none().h(20).px(7).gap(4).rounded(RADIUS.control).items_center().text_size(TYPE.xs).font_medium()
          .bg(tint(r.primary, FILL)).text_color(r.primary).cursor_pointer().hover((s) => s.bg(tint(r.primary, FILL_HOVER)))
          .tooltip("A newer reply arrived. Load it (your annotations stay where their quote still fits)")
          .on_click((_e, cx) => { cx.spawn(async (cx) => v.reloadContent(cx, true)); }))
          .child(icon("refresh", 10)).child("Newer reply")))))
      .child(h_flex().gap(6).items_center().text_size(TYPE.xs).text_color(r.ink3).min_w(0)
        .child(dot(stColor, false, 6))
        .child(div().flex_none().text_color(open ? r.ink2 : stColor).child(stLabel))
        .when(!loading, (el) => el.child(sep()).child(renderParent(v, t, sendMode, tabAgents, compact)))
        .when(!loading && !compact && counts.length > 0, (el) => el.child(sep())
          .children(counts.map(([k, c]) => h_flex().flex_none().gap(3).items_center().text_color(kindColor(/** @type {"comment" | "delete" | "replace" | "general"} */ (k), t))
            .child(icon(NOTE_KINDS[/** @type {"comment" | "delete" | "replace" | "general"} */ (k)].icon, 11)).child(String(c)))))
        .when(!!v.choice && open && !compact, (el) => el.child(sep())
          .child(div().flex_none().child(`${v.choice.answered} of ${plural(v.choice.qs.length, "question")} answered`)))))
    // Controls keep their presses (a floating window drags by the rest of the header).
    .child(h_flex().relative().flex_none().gap(2).items_center().on_mouse_down("left", stopPress)
      // Quiet tools: icon only, named by their tooltips.
      .when(open && !v.choice, (el) => el
        .when(!v.settings, (el) => el.child(btn("pr-general", t, { ic: "globe", tooltip: "Global comment", onClick: (cx) => v.startEdit(null, "general", cx) })))
        .child(btn("pr-copy", t, { ic: "copy", tooltip: "Copy feedback as markdown", disabled: !n, onClick: (cx) => copyFeedback(v, cx) }))
        .when(sendMode && (v.kind === "reply" || !!v.file), (el) => el.child(btn("pr-refresh", t, { ic: "refresh",
          tooltip: v.kind === "reply" ? "Load the latest reply" : "Reload the file", onClick: (cx) => { cx.spawn(async (cx) => v.reloadContent(cx, true)); } })))
        // HTML: the styled page (CSS, scripts) in the system browser; this pane draws only its structure.
        .when(HTML.test(v.file ?? "") && !v.launch?.on && !!v.file?.startsWith("/"), (el) => el.child(btn("pr-browser", t, { ic: "globe",
          tooltip: "Open in browser (with its styles)", onClick: (cx) => v.openOutside(v.file, cx) }))))
      .when(v.canWiden, (el) => el.child(btn("pr-wide", t, { ic: "wide", active: v.wide, disabled: !!v.wideWaits || v.moving,
        tooltip: v.wideWaits ?? (v.wide ? "Normal width" : "Wide: the text fills the window"), onClick: (cx) => v.toggleWide(cx) })))
      .when(!loading && !v.settings && !v.choice, (el) => el.child(btn("pr-side-toggle", t, { ic: "sidebar", active: v.showSide, tooltip: "Annotations", onClick: (cx) => v.toggleSide(cx) })))
      .when(!loading, (el) => el.child(btn("pr-settings", t, { ic: "settings", active: !!v.settings, tooltip: v.settings ? "Back to the review" : "Settings", onClick: (cx) => v.toggleSettings(cx) })))
      // Over the settings, a Save or Send button would read as theirs.
      .when(primary.length > 0 && !v.settings, (el) => el.child(div().w(1).h(18).mx(8).bg(r.line).flex_none())
        .child(h_flex().flex_none().gap(8).items_center().children(primary)))
      .when(v.floating, (el) => el.child(div().w(4)).child(btn("pr-close", t, { ic: "x",
        tooltip: open && v.id ? "Later: keep it in the review inbox (esc)" : "Close (esc)", onClick: (cx) => v.later(cx) }))));
}

/** Request changes · Approve, by state:
 *    writing a note   both wait (dimmed) until it's saved or cancelled
 *    no notes         Approve leads (solid green); Request changes is quiet (it starts a global comment)
 *    notes            Request changes leads (solid primary, ⌘↵); Approve is "Approve with notes" (tinted green)
 *  Approve always carries a ▾: approve with notes / discard them, and Dismiss (stop waiting here).
 *  @param {Reader} v @param {Theme} t @param {boolean} compact @returns {Element[]} */
function renderDecision(v, t, compact) {
  const r = roles(t);
  const plan = v.kind === "plan";
  const n = v.anns.length;
  const writing = !!v.editing;
  const wait = writing ? "Save or cancel the note first" : null;
  const changes = btn("pr-deny", t, { label: plan ? (compact ? "Changes" : "Request changes") : (compact ? "Feedback" : "Send feedback"),
    variant: n ? "solid" : "ghost", kbd: compact || !n ? null : "⌘↵", disabled: writing,
    tooltip: wait ?? (n ? null : `Add a global comment, then send it${plan ? " to revise the plan" : ""}`),
    onClick: (cx) => deny(v, cx) });
  const okLabel = plan ? "Approve" : "Looks good";
  const variant = n ? "tinted" : "solid";
  const main = btn("pr-approve", t, { ic: "check", label: n && !compact ? `${okLabel} with notes` : okLabel, variant, color: r.ok, split: true,
    kbd: compact || n ? null : "⌘⇧↵", disabled: writing,
    tooltip: wait ?? (n ? `${okLabel}, and send your ${plural(n, "note")} for ${v.agentName} to follow` : null),
    onClick: (cx) => approve(v, cx, n ? "notes" : null) });
  const arrow = (/** @type {boolean} */ open) => chevron("pr-approve-more", t, { variant, color: r.ok, disabled: writing, open, tooltip: writing ? wait : "More" });
  if (writing) return [changes, h_flex().flex_none().items_center().child(main).child(arrow(false))];
  const menu = Popover.new("pr-approve-menu").anchor("top_right")
    .open(v.approveMenu)
    .on_open_change((/** @type {boolean} */ open, cx) => { v.approveMenu = open; if (!open) v.appear.forget("approve-menu"); cx.notify(); })
    .trigger(arrow(v.approveMenu))
    .content(renderApproveMenu(v, t, okLabel));
  return [changes, h_flex().flex_none().items_center().child(main).child(menu)];
}

/** @param {Reader} v @param {Theme} t @param {string} okLabel @returns {Element} */
function renderApproveMenu(v, t, okLabel) {
  const r = roles(t);
  const n = v.anns.length;
  const shown = v.approveMenu && v.appear.is("approve-menu");
  /** `k`: its keystroke, when it has one. @param {string} id @param {string} ic @param {Color} color @param {string} label
   *  @param {string} description @param {string | null} k @param {(cx: Context) => void} act */
  const item = (id, ic, color, label, description, k, act) => menuRow(id, t, { ic, color, label, description, kbd: k,
    onClick: (cx) => { v.approveMenu = false; act(cx); } }).py(8);
  const rule = () => div().mx(8).my(2).h(1).bg(r.line);
  const list = v_flex().id("pr-approve-list").w_full().p(4).gap(1).rounded(RADIUS.card).bg(r.popover).border_1().border_color(r.line).shadow_sm()
    // The menu has the keyboard while it's open: ⌘⇧↵ again approves with the notes.
    .on_key_down((e, cx) => {
      const k = e.keystroke.replace(/^ctrl-/, "cmd-");
      if (k === "cmd-shift-enter" && v.dedupe()) { approve(v, cx, n ? "notes" : null); cx.stop_propagation(); }
    })
    .when(n > 0, (el) => el
      .child(item("pr-am-notes", "check", r.ok, `${okLabel} with notes`,
        `${v.agentName} gets your ${plural(n, "note")} to follow${v.kind === "plan" ? " while implementing" : ""}.`, "⌘⇧↵", (cx) => approve(v, cx, "notes")))
      .child(item("pr-am-discard", "trash", r.ink2, `${okLabel}, discard ${plural(n, "note")}`,
        "Your notes are dropped and not sent.", null, (cx) => approve(v, cx, "discard")))
      .child(rule()))
    .child(item("pr-am-dismiss", "x", r.ink2, "Dismiss",
      `Stop waiting here: ${v.agentName} falls back to its own prompt.`, null, (cx) => dismiss(v, cx)));
  return fadeIn(v_flex().mt(4).w(280), shown, -4, QUICK).child(list);
}

/** Who asked for this review (or who feedback goes to), and where that agent is. Click: go to it.
 *  @param {Reader} v @param {Theme} t @param {boolean} sendMode @param {import("herdr").AgentInfo[]} tabAgents
 *  @param {boolean} compact @returns {Element} */
function renderParent(v, t, sendMode, tabAgents, compact) {
  const r = roles(t);
  const par = v.parent;
  const others = tabAgents.some((a) => a.address !== par.terminal);
  if (sendMode && !par.terminal && !others) return div().flex_none().child("No agent in this tab");
  const where = [par.space, par.tab].filter(Boolean).join(" › ");
  const tip = [par.title, par.ended ? "This agent is no longer running." : "Go to this agent"].filter(Boolean).join("\n");
  const label = sendMode && !par.terminal ? div().child("Its agent has gone: pick another") : h_flex().gap(5).items_center().min_w(0)
    .child(div().flex_none().text_color(par.ended ? r.ink3 : r.ink2).child(`${(v.id && !v.openToTab) || !sendMode ? "from" : "to"} ${v.agentName}`))
    .when(!!where && !compact, (el) => el.child(div().flex_none().child("·"))
      .child(div().min_w(0).truncate().child(where)))
    .when(par.ended, (el) => el.child(div().flex_none().italic().child("(ended)")));
  const go = h_flex().id("pr-parent").min_w(0).gap(4).items_center().px(4).rounded(4).tooltip(tip).child(label)
    .when(par.live, (el) => pressable(el.cursor_pointer().hover((s) => s.bg(r.sunken))
      .on_click(() => run("agent.focus", { terminal: par.terminal }))));
  return h_flex().min_w(0).gap(2).items_center().on_mouse_down("left", stopPress)
    .child(go)
    .when(others, (el) => el.child(pressable(div().id("pr-target").flex_none().h(18).px(4).rounded(4).flex().items_center()
      .cursor_pointer().text_size(9).text_color(r.ink2).hover((s) => s.bg(r.sunken).text_color(r.ink))
      .tooltip("Send to another agent in this tab").on_click((_e, cx) => v.cycleTarget(cx))).child("▾")));
}

/** The reading column, and the only place that sets the text's width. Every child of the scroll area sits in one, so
 *  blocks and the open editor are direct children that scroll_to_item reaches (their indices: rows.js). `key`: which row it is.
 *  @param {Reader} v @param {"head" | "editor" | number} key @param {Element} el @returns {Element} */
function column(v, key, el) {
  const narrow = v.width > 0 && v.width < 640, e = v.easing;
  el = el.id(`row-${key}`).on_size_change((s, cx) => rowSized(v, key, s.height / (Number(settings().zoom) || 1), cx))
    .mx_auto().pl(narrow ? 4 : 12).pr(narrow ? 12 : 36);
  if (e) return motionNow().to(el.w(e.on ? e.to : e.from), "width", WIDEN);
  return v.wide ? el.w_full() : el.w_full().max_w(v.cfg?.ui?.contentWidth ?? 720);
}

/** Runs the pending scroll request once, if it still names something on the page: the row to reveal. It wins over a held
 *  place. @param {Reader} v @returns {"head" | "editor" | number | null} */
function takeTarget(v) {
  const t = v.docTarget;
  v.docTarget = null;
  if (!t) return null;
  const row = "top" in t ? "head" : "block" in t ? (t.block < v.blocks.length && !v.choice ? t.block : null)
    : v.editing?.seq === t.editor ? "editor" : null;
  if (row !== null) v.held = null;
  return row;
}

/** What only changes with the document. @type {WeakMap<Block[], { words: number, steps: number, sections: number, short: boolean }>} */
const FACTS = new WeakMap();
/** Counting every word of a long document would take longer than a draw may: SAMPLE of its blocks stand for the rest. */
const SAMPLE = 60;
/** @param {Block[]} blocks */
function factsOf(blocks) {
  let f = FACTS.get(blocks);
  if (f) return f;
  const short = isShort(blocks), every = short ? 1 : Math.ceil(blocks.length / SAMPLE);
  let words = 0, counted = 0, all = 0;
  blocks.forEach((b, i) => {
    all += b.src.length;
    if (i % every) return;
    const src = short ? b.src : b.src.slice(0, 1000);
    counted += src.length;
    words += plain(src).split(/\s+/).filter(Boolean).length;
  });
  f = { words: counted ? words * all / counted : 0, steps: blocks.filter((b) => b.kind === "item").length, sections: blocks.filter((b) => b.kind === "heading").length, short };
  FACTS.set(blocks, f);
  return f;
}

/** @param {Reader} v @param {Theme} t @returns {Element} */
function renderDoc(v, t) {
  const r = roles(t);
  const open = v.status === "open";
  v.code.frame(v.blocks);
  const general = notesForPage(v.anns, v.hopFile).filter((a) => a.type === "general");
  const editingGeneral = v.editing?.type === "general";
  const narrow = v.width > 0 && v.width < 640;
  const { words, steps, sections, short } = factsOf(v.blocks);
  const readSize = v.cfg?.ui?.textSize > 0 ? v.cfg.ui.textSize : TYPE.read;
  const facts = [
    v.kind === "doc" ? "For you to read" : KIND_LABEL[v.kind] ?? "Document",
    ...(v.choice ? [plural(v.choice?.qs.length ?? 0, "question"), "1–9 pick · tab next · ⌘↵ submit"] : [
      sections > 0 ? plural(sections, "section") : null,
      steps > 0 ? plural(steps, "step") : null,
      v.cfg?.ui?.readingTime !== false ? `${Math.max(1, Math.round(words / 230))} min read` : null,
    ]),
  ].filter(Boolean);
  if (!general.length && !editingGeneral) v.appear.forget("general-card");
  const g = kindColor("general", t);
  const shownFile = v.hopFile ?? v.file;
  const head = column(v, "head", v_flex()).pt(narrow ? 14 : 28).pb(12).gap(14)
    .when(!open, (el) => el.child(renderResult(v, t)))
    .when(open && v.mode === "send" && !!v.lastSent && !v.anns.length, (el) => el.child(renderSent(v, t)))
    .child(v_flex().pl(32).gap(3)
      .child(div().text_size(v.sz(TYPE.xs)).text_color(r.ink3).child(facts.join("  ·  ")))
      .when(!!shownFile, (el) => el.child(div().min_w(0).truncate().text_size(v.sz(TYPE.xs)).text_color(r.ink3).child(
        shownFile.startsWith(home()) ? "~" + shownFile.slice(home().length) : shownFile)))
      .when(v.kind === "reply" && v.replySource === "screen", (el) => el.child(div().text_size(v.sz(TYPE.xs)).text_color(r.ink3)
        .tooltip("This agent doesn't report its replies, so this is its screen and recent history").child("Read from the screen"))))
    .when(general.length > 0 || editingGeneral, (el) => el.child(div().pl(32).child(fadeIn(v_flex(), v.appear.is("general-card"), 0, INSTANT).gap(8)
      .child(h_flex().gap(6).items_center().text_size(v.sz(TYPE.xs)).font_medium().text_color(r.ink2)
        .child(kindIcon("globe", g, 12)).child(v.kind === "plan" ? "On the whole plan" : "On the whole document"))
      .children(general.map((a) => renderNote(v, a, t))))))
    .when(!!v.choice, (el) => el.child(motionNow().to(div().w_full().opacity(open ? 1 : 0.6), "opacity", SOFT)
      .when(v.choice?.qs.length === 0, (e) => e.child(div().py(30).text_center().text_size(v.sz(TYPE.md)).text_color(r.ink3).child("No questions to answer.")))
      .child(v.choice ? v.choice.render(t, { open, sz: v.sz, narrow }) : div())))
    .when(!v.choice && !v.blocks.length, (el) => el.child(div().py(30).text_center().text_size(v.sz(TYPE.md)).text_color(r.ink3).whitespace_normal()
      .child(v.error ?? (v.kind === "reply" ? `No reply from ${v.agentName} yet. It appears here after its next turn.` : "Nothing to review."))));
  // The page is the canvas itself: no card, no ribbon. Dims (gently) once the review is decided.
  const rows = docRows(v.editing, v.choice ? 0 : v.blocks.length), near = v.near;
  /** @type {("head" | "editor" | number)[]} */
  const keys = ["head", ...(v.choice ? [] : v.blocks.keys())];
  if (rows.editor !== null) keys.splice(rows.editor, 0, "editor");
  const target = takeTarget(v), y = v.docScroll.offset().y, view = v.docScroll.viewport_size().height;
  const width = v.wide ? v.docWidth || v.width : v.textWidth(v.docWidth || v.width || Infinity);
  if (v.laid !== v.blocks) {
    if (!short) near.replace(v.blocks.map((b) => b.src), v.laid.map((b) => b.src), v.blocks.map((b) => guess(b, width - 90 - b.level * 20, readSize)));
    v.laid = v.blocks;
    v.pressed = -1;
  }
  const { pieces, hold } = near.pick({ keys, y, view, at: target ?? v.held?.row ?? null, held: target === null, whole: short,
    keep: ["head", "editor", v.editing?.block, v.pressed] });
  const rowList = pieces.map((p) => {
    if ("gap" in p) return div().flex_none().h(p.gap);
    const k = keys[p.row];
    return k === "head" ? head : k === "editor" ? renderEditorRow(v, t, readSize)
      : motionNow().to(column(v, k, div()).text_size(readSize).opacity(open ? 1 : 0.6), "opacity", SOFT).child(renderBlock(v, v.blocks[k], k, t));
  });
  /** Where a row is among what is drawn. @param {"head" | "editor" | number} key */
  const drawnAt = (key) => pieces.findIndex((p) => "row" in p && keys[p.row] === key);
  if (target !== null) reveal(v.docScroll, drawnAt(target));
  // Whatever height the rows above it take.
  else if (v.held) holdRow(v.docScroll, near, rowList, drawnAt(v.held.row), { row: v.held.row, into: Math.round(v.held.part * (near.heights[v.held.row] ?? 0)) }, v.viewHeight, DOC_END);
  else if (hold) holdRow(v.docScroll, near, rowList, drawnAt(/** @type {number} */ (hold.row)), hold, view, DOC_END);
  return v_flex().id("pr-doc").relative().flex_1().min_w(0).h_full().overflow_y_scrollbar().track_scroll(v.docScroll).bg(r.paper)
    .on_size_change((s, cx) => { docSized(v, s.width / (Number(settings().zoom) || 1), cx); v.scrolled(cx); })
    // While the width eases, the rows have it in px and leave this space themselves.
    .when(v.wide && !v.easing && v.edge > 0, (el) => el.px(v.edge))
    // The person's own scrolling wins.
    .when(!!v.held || !near.whole, (el) => el.on_scroll_wheel((_e, cx) => { v.held = null; v.scrolled(cx); }))
    .children(rowList)
    .child(div().flex_none().h(DOC_END));
}

/** How a decided review ended, as doc.js names it. @param {Reader} v @returns {ReviewState} */
const endState = (v) => STATE_OF[/** @type {keyof typeof STATE_OF} */ (v.sent?.decision)] ?? (v.sent?.reason === "replaced" ? "replaced" : "interrupted");

/** The last send, over a document that is open for another round. @param {Reader} v @param {Theme} t @returns {Element} */
function renderSent(v, t) {
  const s = v.lastSent, o = outcomeOf("sent", t, { who: v.agentName, kind: v.kind, sent: s, here: true });
  o.body = v.kind === "reply" ? "Annotate its next reply the same way (it loads here when it arrives)."
    : v.liveFile ? "This file reloads when it changes: annotate it again for another round." : "Add more notes for another round.";
  return fadeIn(outcomeCard(o, t, { sz: v.sz }), v.appear.is(`sent-${s.at}`), 6, SOFT)
    .child(btn("pr-sent-copy", t, { ic: "copy", tooltip: s.savedTo ? "Copy what was saved" : "Copy what was sent",
      onClick: (cx) => copy(s.md ?? "", "Copied what was sent.", cx) }));
}

/** @param {Reader} v @param {Theme} t @returns {Element} */
function renderResult(v, t) {
  const state = endState(v);
  const o = outcomeOf(state, t, { who: v.agentName, kind: v.kind, notes: !!v.sent?.notes, summary: clip(v.choice?.summary() ?? "", 120), here: true });
  if (state === "interrupted" && v.error) o.body = v.error;
  return fadeIn(outcomeCard(o, t, { sz: v.sz }), v.appear.is("result"), 6, SOFT);
}

/** One document block: its text (struck through when deleted / replaced), the hover toolbar, and its notes.
 *  @param {Reader} v @param {Block} b @param {number} i @param {Theme} t @returns {Element} */
function renderBlock(v, b, i, t) {
  const r = roles(t);
  const page = v.hopped ? v.pageSerial : 0;
  const notes = notesForPage(v.anns, v.hopFile).filter((a) => a.block === i && a.type !== "choice");
  const del = notes.find((a) => a.type === "delete");
  const rep = notes.find((a) => a.type === "replace");
  const com = notes.some((a) => a.type === "comment");
  const editingHere = v.editing?.block === i;
  const open = v.status === "open";
  const hover = open && v.hovered === i;
  const ring = v.selected && notes.some((a) => a.id === v.selected);
  // One colour per block, by what will happen to it: removed, rewritten, or talked about.
  const accent = del ? r.remove : rep ? r.replace : com ? r.comment : null;
  const struck = !!(del || rep);
  const heading = b.kind === "heading";

  // The toolbar sits at the block's top-right, inside the block's own box: GPUI hover is geometric (a child that
  // overflows its parent is not part of the parent's hover) and an element that stops rendering never reports its
  // exit, so a toolbar outside the block would need hover state of its own, which goes stale. Inside, the block's
  // on_hover is the only hover fact. It fades in at once (opacity only, under 100 ms).
  const tbKey = `tb-${i}`;
  const tbShown = hover && !editingHere ? v.appear.is(tbKey) : (v.appear.forget(tbKey), false);
  const tool = (/** @type {"comment" | "delete" | "replace"} */ k) => {
    const c = kindColor(k, t);
    return pressable(h_flex().id(`tb-${k}-${i}`).h(24).w(26).justify_center().items_center().rounded(RADIUS.control - 1)
      .cursor_pointer().text_color(r.ink2).tooltip(NOTE_KINDS[k].label)
      .hover((s) => s.bg(tint(c, FILL_HOVER)).text_color(c))
      .on_click((_e, cx) => v.startEdit(i, k, cx)))
      .child(icon(NOTE_KINDS[k].icon, 13));
  };
  const toolbar = () => motionNow().to(h_flex().id(`tb-${i}`).absolute().top(2).right(2).h(30).px(2).gap(1).items_center().rounded(RADIUS.control + 2)
    .opacity(tbShown ? 1 : 0), "opacity", INSTANT)
    .bg(r.popover).border_1().border_color(r.line).shadow_sm()
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(tool("comment")).child(tool("delete")).child(tool("replace"));

  const answer = b.kind === "choice" && !v.hopped;
  const text = blockText(`b-${page}-${i}`, b, t, { file: v.hopFile ?? v.file, struck, code: v.code, cfg: v.cfg, onPress: (cx) => { v.pressed = i; cx.stop_propagation(); },
    onLink: (url, cx) => v.followLink(url, cx), ranges: answer ? [] : quoteTints(v, b, i, notes, t),
    choice: answer ? choiceBlock(`cb-${i}`, b, t, { sz: v.sz, open, picked: v.anns.find((a) => a.type === "choice" && a.block === i)?.picked ?? [],
      onPick: (label, cx) => v.pickOption(i, label, cx) }) : null });
  const body = div().id(`bw-${i}`).relative().flex_1().min_w(0).px(10).py(heading ? 6 : 3).rounded(RADIUS.control)
    .when(!!accent, (el) => el.bg(tint(accent, FILL)))
    .when(!!ring, (el) => el.border_1().border_color(r.primary))
    .child(text)
    .when(open && !editingHere && hover, (el) => el.child(toolbar()));

  // Left gutter: the annotation's rail and count, or a quiet rail while you point at the block.
  const railColor = accent ?? (notes.length ? kindColor(notes[0].type, t) : hover ? r.lineStrong : null);
  const gutter = h_flex().w(32).flex_none().self_stretch().gap(5).justify_end().pr(6).py(heading ? 8 : 5)
    .child(div().text_size(v.sz(TYPE.xs)).font_medium().text_color(railColor ?? r.ink3).opacity(notes.length ? 1 : 0)
      .child(notes.length > 1 ? String(notes.length) : ""))
    .child(motionNow().to(div().w(2).h_full().rounded(1).bg(railColor ?? r.line).opacity(railColor ? 1 : 0), "opacity", INSTANT));

  const replacement = rep && rep.text.trim() && div().ml(10).mt(4).px(10).py(4).rounded(RADIUS.control)
    .bg(tint(r.replace, FILL)).border_l_2().border_color(r.replace)
    .on_mouse_down("left", () => { v.pressed = i; })
    .child((!v.hopped && HTML.test(v.file ?? "") ? TextView.html(`r-${page}-${i}`, rep.text) : TextView.markdown(`r-${page}-${i}`, rep.text)).selectable(true));

  return v_flex().id(`blk-${i}`).w_full()
    .when(heading && i > 0, (el) => el.mt(16))
    .on_hover((h, cx) => hoverBlock(v, i, h, cx))
    .child(h_flex().w_full().items_start().child(gutter).child(div().w(b.level * 20).flex_none()).child(body))
    .child(v_flex().w_full().pl(32 + b.level * 20)
      .when(!!replacement, (el) => el.child(replacement))
      .when(notes.length > 0, (el) => el.child(v_flex().gap(6).pl(10).py(6).children(notes.map((a) => renderNote(v, a, t))))));
}

/** The pointer entered (`h`) or left block `i`. A leave only clears its own block: the next block's enter may
 *  arrive first. @param {Reader} v @param {number} i @param {boolean} h @param {Context} cx */
function hoverBlock(v, i, h, cx) {
  const now = h ? i : v.hovered === i ? -1 : v.hovered;
  if (now !== v.hovered) { v.hovered = now; cx.notify(); }
}

/** One annotation, under its block or among the global ones. @param {Reader} v @param {Annotation} a @param {Theme} t @returns {Element} */
function renderNote(v, a, t) {
  if (v.editing?.ann === a.id) return div();
  const r = roles(t), open = v.status === "open", partial = isPartial(a, v.pageBlocks(a.file)), replace = a.type === "replace";
  const text = replace ? (partial ? "" : "Replacement shown above.") : a.text.trim();
  const words = (/** @type {string} */ s) => div().text_size(v.sz(TYPE.md)).whitespace_normal().text_color(r.ink).child(s);
  const card = noteCard(`note-${a.id}`, a.type, t, { sz: v.sz, meta: ago(a.created ?? Date.now()), selected: v.selected === a.id,
    tools: open ? [trashBtn(`rm-${a.id}`, t, "Remove annotation", (cx) => v.remove(a.id, cx))] : [],
    quote: partial ? quoteLine(clip(a.quote, 200), t, v.sz(TYPE.sm)) : null,
    body: [...(replace && partial ? [words(a.text).px(8).py(4).rounded(RADIUS.control - 1).bg(tint(r.replace, FILL))] : []),
      ...(text ? [words(text).text_color(replace ? r.ink3 : r.ink)] : [])] });
  return pressable(fadeIn(card, v.appear.is(`note-${a.id}`), 0, INSTANT)
    .when(open, (el) => el.cursor_pointer().hover((s) => s.border_color(r.lineStrong)).on_click((_e, cx) => v.openNote(a, cx))));
}

/** The tints over a block's text: every note's quote (the note being written included); the focused note (editing, else
 *  selected) is stronger.
 *  @param {Reader} v @param {Block} b @param {number} i @param {Annotation[]} notes @param {Theme} t */
function quoteTints(v, b, i, notes, t) {
  const e = v.editing;
  const list = /** @type {import("./quotes.js").QuoteNote[]} */ (notes.filter((a) => a.quote));
  if (e && e.block === i && e.ann == null && e.quote) list.push({ id: "\0editing", type: e.type, quote: e.quote });
  const focus = e ? (e.ann ?? "\0editing") : v.selected;
  return quoteRanges(b.markdown ?? b.src, b.src, list, focus)
    .map(({ start, end, strong }) => ({ start, end, color: tint(roles(t).comment, strong ? "66" : "30") }));
}

/** The open editor as a row of the document (rows.js), indented like the notes it joins: under the global notes,
 *  or under its block's notes. @param {Reader} v @param {Theme} t @param {number} readSize
 *  @returns {Element} */
function renderEditorRow(v, t, readSize) {
  const b = v.editing.block === null ? null : v.blocks[v.editing.block];
  const indent = b ? 32 + b.level * 20 + 10 : 32;
  return column(v, "editor", div()).text_size(readSize).child(div().pl(indent).pt(b ? 6 : 0).pb(b ? 6 : 12).child(renderEditor(v, t)));
}

/** The open note editor (v.editing). @param {Reader} v @param {Theme} t @returns {Element} */
function renderEditor(v, t) {
  const r = roles(t);
  const e = v.editing;
  const color = kindColor(e.type, t);
  const partial = isPartial(e, v.blocks);
  // Shows almost at once (opacity only, under 100 ms): notes are written many times per review.
  const ek = `editor-${e.seq}`;
  const editor = v_flex().id("pr-editor").gap(10).p(12).pt(10).rounded(RADIUS.card).bg(r.popover).border_1().border_color(r.line).shadow_sm()
    .overflow_hidden()
    // The editor keeps its presses: the textarea holds the keyboard while it's open.
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .child(div().absolute().top(0).left(0).right(0).h(2).bg(color))
    .child(h_flex().gap(8).items_center()
      .child(noteLabel(e.type, t).text_size(v.sz(TYPE.xs)))
      .child(div().text_size(v.sz(TYPE.xs)).text_color(r.ink3).child(e.ann ? "Editing" : e.type === "delete" ? "Mark this block for deletion" : "New note")))
    .when(partial, (el) => el.child(quoteLine(clip(e.quote, 200), t, v.sz(TYPE.sm))))
    .child(Textarea.new(e.state).p(10).rounded(RADIUS.control).border_1().border_color(r.line).bg(r.sunken).text_size(v.sz(TYPE.md)))
    .child(h_flex().gap(6).items_center()
      .when(e.block !== null, (el) => el.child(btn("pr-e-copied", t, { ic: "copy", label: "Use copied text",
        tooltip: "Select part of the block, ⌘C, then narrow the quote to it", onClick: (cx) => v.useCopied(cx) })))
      .child(div().flex_1())
      .child(btn("pr-e-cancel", t, { label: "Cancel", kbd: "esc", onClick: (cx) => v.cancelEdit(cx) }))
      .child(btn("pr-e-save", t, { label: e.type === "delete" ? "Mark for deletion" : "Save", variant: "solid",
        color: e.type === "delete" ? r.remove : r.primary, kbd: "⌘↵", onClick: (cx) => v.saveEdit(cx) })));
  return fadeIn(v_flex(), v.appear.is(ek), 0, INSTANT).child(editor);
}

/** @param {Reader} v @returns {number} */
const sideWidth = (v) => v.cfg?.ui?.sidebarWidth ?? 320;

/** The annotations sidebar: tabs, then the notes list or the markdown preview.
 *  @param {Reader} v @param {Theme} t @returns {Element} */
function renderSide(v, t) {
  const r = roles(t);
  const list = ordered(v.anns);
  const sw = sideWidth(v);
  const narrowSide = v.width < WIDE;
  return v_flex().id("pr-side").w(sw).flex_none().h_full().bg(r.chrome).border_l_1().border_color(r.line)
    .child(h_flex().h(48).flex_none().px(10).gap(6).items_center().border_b_1().border_color(r.line)
      .child(segmented("pr-tabs", t, [{ key: "notes", label: "Annotations", count: list.length }, { key: "preview", label: "Preview" }],
        v.sideTab, (/** @type {string} */ k, cx) => { v.sideTab = k; cx.notify(); }, { width: sw - 20 - (narrowSide ? 34 : 0), sz: v.sz }))
      .when(narrowSide, (el) => el.child(btn("pr-side-close", t, { ic: "x", tooltip: "Hide", onClick: (cx) => v.toggleSide(cx) }))))
    .child(div().id("pr-side-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(v.sideScroll)
      .child(v.sideTab === "preview" ? renderPreview(v, t) : renderList(v, list, t)));
}

/** The notes list (the sidebar's "Annotations" tab). @param {Reader} v @param {Annotation[]} list
 *  @param {Theme} t @returns {Element} */
function renderList(v, list, t) {
  const r = roles(t);
  const open = v.status === "open";
  if (!list.length) {
    return v_flex().px(20).py(32).gap(8).items_center().text_size(v.sz(TYPE.sm)).text_color(r.ink3)
      .child(div().text_color(r.ink3).child(icon("comment", 18)))
      .child(div().text_size(v.sz(TYPE.md)).font_medium().text_color(r.ink2).child("No annotations yet"))
      .child(div().text_center().whitespace_normal().child(v.mode === "send"
        ? "Point at a block and pick Comment, Delete or Replace, then send."
        : `Point at a block and pick Comment, Delete or Replace. Approve when ${v.kind === "plan" ? "the plan" : "it"} looks right.`));
  }
  const groups = fileGroups(list);
  const hopGroups = groups.some((g) => g.file);
  /** @param {string | null} f @returns {Element} */
  const groupHead = (f) => div().id(`side-grp-${f ?? "main"}`).px(4).pt(4).text_size(v.sz(TYPE.xs)).font_semibold().text_color(r.ink3).truncate()
    .child(f ? `From ${fileLabel(f, v.file, home())}` : "Main page");
  return v_flex().p(10).gap(6).children(groups.flatMap((g) => [...(hopGroups ? [groupHead(g.file)] : []), ...g.notes.map((a) => {
    const where = a.type === "general" ? (v.kind === "plan" ? "Whole plan" : "Whole document")
      : clip(a.type === "choice" ? a.question ?? "" : plain(a.quote ?? v.pageBlocks(a.file)[a.block]?.src ?? ""), 90);
    const card = noteCard(`side-${a.id}`, a.type, t, { sz: v.sz, meta: ago(a.created ?? Date.now()), selected: v.selected === a.id,
      tags: a.stale ? [div().flex_none().text_size(v.sz(TYPE.xs)).italic().text_color(r.ink3)
        .tooltip("Its text is no longer in the document. It is still sent, with the quote.").child("stale")] : [],
      tools: open ? [trashBtn(`srm-${a.id}`, t, "Remove annotation", (cx) => v.remove(a.id, cx))] : [],
      quote: quoteLine(where, t, v.sz(TYPE.xs)),
      body: a.text.trim() ? [div().text_size(v.sz(TYPE.sm)).text_color(r.ink).whitespace_normal()
        .when(a.type === "replace", (e) => e.font_family(settings().font_family).text_color(r.replace)).child(clip(a.text, 260))] : [] });
    return pressable(fadeIn(card, v.appear.is(`side-${a.id}`), 0, INSTANT).cursor_pointer().hover((s) => s.border_color(r.lineStrong))
      .on_click((_e, cx) => {
        if (open) v.openNote(a, cx); else { v.reveal(a.block); v.selected = a.id; cx.notify(); }
      }));
  })]));
}

/** The sidebar's "Preview" tab: the markdown the agent receives.
 *  @param {Reader} v @param {Theme} t @returns {Element} */
function renderPreview(v, t) {
  const r = roles(t);
  const md = v.feedback;
  if (!md) {
    return v_flex().px(20).py(32).gap(8).items_center().text_size(v.sz(TYPE.sm)).text_color(r.ink3)
      .child(div().text_center().whitespace_normal().child(`The feedback the agent receives appears here once you annotate ${v.kind === "plan" ? "the plan" : "it"}.`));
  }
  return v_flex().p(12).gap(10)
    .child(h_flex().gap(6).items_center()
      .child(div().flex_1().text_size(v.sz(TYPE.xs)).text_color(r.ink3).child(v.mode === "send" ? `Typed into ${v.agentName} on Send`
        : v.kind === "plan" ? "Sent to the agent on Request changes" : "Sent to the agent on Send feedback"))
      .child(btn("pr-prev-copy", t, { ic: "copy", label: "Copy", onClick: (cx) => copyFeedback(v, cx) })))
    .child(div().p(12).rounded(RADIUS.card).bg(r.sunken).text_size(v.sz(TYPE.sm))
      .child(TextView.markdown("pr-preview", md).selectable(true)));
}
