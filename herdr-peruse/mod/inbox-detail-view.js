// How the inbox's right side is drawn. `d` is the Detail (inbox-detail.js), whose handlers these call; how a block, a note
// and an outcome look is in doc.js, shared with the review.
/** @import { Annotation, Block, Theme } from "./types"
 *  @import { QueueItem } from "./inbox-core.js"
 *  @import { Act, Ask, Detail, Page } from "./inbox-detail.js"
 *  @import { Color, Context, Element } from "gpui-kit" */
import { div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { settings } from "herdr";
import { plain } from "./blocks.js";
import { KIND_LABEL, NOTE_KINDS, blockText, choiceBlock, noteCard, outcomeCard, outcomeOf, quoteLine } from "./doc.js";
import { fileLabel } from "./feedback.js";
import { iconOf, isDoc } from "./inbox-core.js";
import { btn, icon, rail, stopPress, tint } from "./kit.js";
import { guess, holdRow, isShort, reveal } from "./near.js";
import { FILL, RADIUS, TYPE, kindColor, roles } from "./tokens.js";
import { ago, agentNameOf, clip, plural } from "./util.js";

/** How it ended, with what was sent: `rows` the answers, `md` the notes.
 *  @typedef {{ rows: { label: string, text: string, note?: string }[], md: string, when: string } & import("./doc.js").Outcome} Ending */

const DONE = { answer: "Answered", clarify: "Sent back", read: "Read", dismissed: "Dismissed", discard: "Discarded" };

/** @param {number} ms @returns {string} */
export const since = (ms) => { const a = ago(ms); return a === "just now" ? a : `${a} ago`; };
/** @param {QueueItem} item @returns {string} */
export const whoOf = (item) => item.who ?? agentNameOf(item.req) ?? "Agent";
/** @param {QueueItem} item @returns {string} */
const whereOf = (item) => item.where ?? [item.req.parent?.space_name, item.req.parent?.tab_name].filter(Boolean).join(" › ");
/** Whether it still takes an answer (or a "read"). @param {QueueItem} item @returns {boolean} */
export const isOpen = (item) => item.needsYou && !item.removed;

/** Two questions with the same text: decision.json names its answers by it, so it can hold only one of the two.
 *  @param {QueueItem} item @returns {boolean} */
export const twins = ({ req: { questions: qs = [] } }) => new Set(qs.map((q) => q.question)).size < qs.length;

/** Fills its container. `narrow`: it is under its own row, which already names it. `focused`: it has the keys.
 *  @param {Detail} d @param {Theme} t @param {{ narrow?: boolean, focused?: boolean }} [o] @returns {Element} */
export function renderDetail(d, t, { narrow = false, focused = false } = {}) {
  // Under a row there is no title of its own: never the last page under the next one's.
  const r = roles(t), page = narrow && d.item && d.page?.item.id !== d.item.id ? d.blank(d.item, "quiet") : d.page;
  const root = v_flex().id("detail").size_full().min_w(0).min_h(0).overflow_hidden().bg(r.surface).text_color(r.ink)
    .on_size_change((s, cx) => {
      const was = d.width >= 640;
      d.width = s.width / (Number(settings().zoom) || 1);
      if (was !== d.width >= 640) cx.notify();
    });
  // Also with nothing to show: that releases what the last document had.
  d.code.frame(page?.blocks);
  if (!page) return root;
  const px = narrow ? 16 : 20;
  const banners = [renderBanner(d, page, t, px), renderUnsaved(d, page, t, px)].filter(Boolean), footer = renderFooter(d, page, t, px);
  const rows = renderBody(d, page, t, narrow);
  const { near } = page, list = pickRows(d, page, rows);
  return root
    .child(renderHeader(d, page, t, px, narrow, focused))
    .children(banners)
    .child(div().id("dt-body").flex_1().min_h(0).w_full().overflow_y_scrollbar().track_scroll(d.scroll)
      // scroll_to_item(0) goes here: revealing a taller first child could stop at its end.
      .when(!near.whole, (el) => el.on_scroll_wheel((_e, cx) => d.scrolled(cx)))
      .children(list((row, i) => div().id(`dt-row-${page.serial}-${i}`).w_full().min_w(0).px(px)
        .on_size_change((s) => { near.sized(near.keys[i], s.height / (Number(settings().zoom) || 1)); }).child(typeof row === "function" ? row() : row)))
      .child(div().h(24)))
    .when(!!footer, (el) => el.child(footer));
}

/** @param {Detail} d @param {Page} page @param {Theme} t @param {number} px @param {boolean} narrow @param {boolean} focused @returns {Element} */
function renderHeader(d, page, t, px, narrow, focused) {
  const { item } = page, r = roles(t), req = item.req, who = whoOf(item);
  const version = item.versions > 1 || (req.version ?? 1) > 1 ? `v${req.version ?? item.versions}` : null;
  const age = isOpen(item) && item.state === "pending" ? `waiting ${ago(req.created)}` : since(isOpen(item) ? req.created : item.at);
  return h_flex().id("dt-header").flex_none().w_full().h(narrow ? 40 : 56).pl(px).pr(px - 10).gap(10).items_center()
    .border_b_1().border_color(focused ? r.lineStrong : r.line)
    .child(div().flex_none().text_color(r.ink2).child(icon(iconOf(req), 16)))
    .child(v_flex().flex_1().min_w(0).gap(1)
      .child(h_flex().w_full().min_w(0).gap(6).items_baseline()
        .child(div().min_w(0).truncate().text_size(d.sz(TYPE.md)).font_semibold().child(KIND_LABEL[req.kind ?? "plan"] ?? "Review"))
        .when(!!version, (el) => el.child(div().flex_none().text_size(d.sz(TYPE.xs)).text_color(r.ink3).child(version))))
      .when(!narrow, (el) => el.child(div().w_full().min_w(0).truncate().text_size(d.sz(TYPE.xs)).text_color(r.ink3)
        .child([who, whereOf(item), age].filter(Boolean).join(" · ")))))
    .when(!!item.live && !item.silent && !item.removed, (el) => el.child(div().flex_none().on_mouse_down("left", (_e, cx) => d.pressed(cx))
      .child(btn("dt-go", t, { label: "Go to agent", ic: "send", tooltip: `Go to ${who}`, onClick: () => d.opts.goToAgent(item) }))));
}

/** One line above the text. @param {Detail} d @param {string} id @param {string} says @param {Color} ink @param {Theme} t @param {number} px @returns {Element} */
function bar(d, id, says, ink, t, px) {
  const r = roles(t);
  return h_flex().id(id).flex_none().w_full().min_h(36).py(4).pl(px).pr(px - 10).gap(8).items_center().bg(r.sunken).border_b_1().border_color(r.line)
    .child(div().flex_1().min_w(0).truncate().text_size(d.sz(TYPE.sm)).font_medium().text_color(ink).child(says));
}

/** The picks on screen that couldn't be written. @param {Detail} d @param {Page} page @param {Theme} t @param {number} px @returns {Element | null} */
function renderUnsaved(d, { item, form }, t, px) {
  if (!form || !isOpen(item) || !d.drafts.get(item.id)?.failed || d.settledHere(item.id)) return null;
  return bar(d, "dt-unsaved", "Your picks could not be saved. They are only here.", roles(t).remove, t, px)
    .child(div().flex_none().on_mouse_down("left", (_e, cx) => d.pressed(cx))
      .child(btn("dt-save", t, { label: "Retry", ic: "refresh", onClick: () => d.writeDraft(item) })));
}

/** What happened to the item since it was selected. @param {Detail} d @param {Page} page @param {Theme} t @param {number} px @returns {Element | null} */
function renderBanner(d, page, t, px) {
  const { item } = page, r = roles(t), newer = item.newer;
  const says = item.removed ? `${d.mine.get(item.id)?.removed ? "Discarded" : "No longer available"}${newer ? ". A newer version is there" : ""}`
    : newer ? (newer.needsYou ? "A newer version is waiting" : "There is a newer version")
    : item.fate !== "answered" || d.mine.has(item.id) ? null
    : item.state === "dismissed" ? "Dismissed elsewhere" : item.state === "read" ? "Marked as read elsewhere" : "Answered elsewhere";
  if (!says) return null;
  return bar(d, "dt-banner", says, r.ink2, t, px)
    .when(!!newer, (el) => el.child(div().flex_none().on_mouse_down("left", (_e, cx) => d.pressed(cx))
      .child(btn("dt-newer", t, { label: "Show it", onClick: (cx) => {
        if (page !== d.page || !d.settled) return;
        d.show(newer, cx);
        d.opts.onShowNewer?.(item.key, cx);
      } }))));
}

/** Which of the scroll area's rows are drawn (near.js), and where it scrolls. @param {Detail} d @param {Page} page
 *  @param {(Element | (() => Element))[]} rows @returns {(draw: (row: Element | (() => Element), i: number) => Element) => Element[]} its children, without the space at the end */
function pickRows(d, page, rows) {
  const { near, blocks } = page, y = d.scroll.offset().y, view = d.scroll.viewport_size().height;
  const heads = rows.filter((row) => typeof row !== "function").length, from = blocks.length - (rows.length - heads);
  if (page.laid !== blocks) {
    page.short = isShort(blocks);
    if (!page.short) near.replace(blocks.map((b) => b.src), page.laid.map((b) => b.src),
      blocks.map((b) => guess(b, (d.width || 600) - 40 - b.level * 20, d.cfg?.ui?.textSize || TYPE.read)));
    page.laid = blocks;
    page.pressed = -1;
  }
  // What is above the blocks (a title, an outcome, notes) is always drawn; a block's key is its number.
  const keys = rows.map((_row, i) => (i < heads ? `h${i}` : i - heads + from));
  // As step() asks: child 0 is a 1px line, and row i is child i + 1 of a text that is drawn whole.
  const goal = page.goal;
  page.goal = null;
  const { pieces, hold } = near.pick({ keys, y: y - 1, view, whole: page.short, stamp: `${d.width} ${JSON.stringify(d.cfg?.ui)}`,
    at: goal === null ? null : keys[Math.min(rows.length - 1, Math.max(0, goal - 1))], keep: [...keys.slice(0, heads), page.pressed] });
  const drawnAt = (/** @type {number} */ row) => 1 + pieces.findIndex((p) => "row" in p && p.row === row);
  return (draw) => {
    // scroll_to_item(0) goes to the line: revealing a taller first child could stop at its end.
    const list = [div().h(1), ...pieces.map((p) => ("gap" in p ? div().flex_none().h(p.gap) : draw(rows[p.row], p.row)))];
    if (goal !== null) reveal(d.scroll, goal === 0 ? 0 : goal > rows.length ? list.length : drawnAt(goal - 1));
    else if (hold) holdRow(d.scroll, near, list, drawnAt(keys.indexOf(hold.row)), hold, view, 24);
    return list;
  };
}

/** The scroll area's rows; a block's is a function, called when it is drawn. @param {Detail} d @param {Page} page @param {Theme} t @param {boolean} narrow @returns {(Element | (() => Element))[]} */
function renderBody(d, page, t, narrow) {
  const r = roles(t), { item, form, blocks } = page;
  /** @param {string} s */
  const caption = (s) => div().pt(8).pb(4).text_size(d.sz(TYPE.xs)).font_semibold().text_color(r.ink2).child(s);
  /** @param {string} s */
  const quiet = (s) => div().py(8).text_size(d.sz(TYPE.md)).text_color(r.ink3).whitespace_normal().child(s);
  const title = item.req.title ?? "Review";
  const rows = [narrow ? div().h(8) : div().id("dt-title").pt(16).pb(10).text_size(d.sz(TYPE.title)).font_semibold().whitespace_normal().child(title)];
  if (page.loading) return page.loading === "slow" ? [...rows, quiet("Loading…")] : rows;

  const outcome = endingOf(item, t);
  if (outcome) rows.push(div().pb(8).child(renderOutcome(d, outcome, page, t)));
  // Notes that went with a send or an approval are in the outcome.
  if (page.notes.length && (!item.decision || item.decision.decision === "read")) {
    rows.push(caption(plural(page.notes.length, "unsent note")),
      ...page.notes.map((a, i) => div().pb(i === page.notes.length - 1 ? 8 : 6).child(renderNote(d, a, item, t))));
  }
  if (form) {
    if (page.kept) rows.push(caption("What you had here, not sent"));
    else if (outcome) rows.push(caption(form.qs.length > 1 ? "The questions" : "The question"));
    return [...rows, form.qs.length
      ? form.render(t, { open: isOpen(item), sz: d.sz, narrow: d.width < 640 })
      : quiet("No questions to answer.")];
  }
  if (page.error) rows.push(div().pb(8).child(renderError(d, page.error, t)));
  if (outcome || page.notes.length) rows.push(caption(isDoc(item.req) ? "The document" : item.req.kind === "ask" ? "The request" : "The plan"));
  if (!blocks.length) return page.error ? rows : [...rows, quiet("Nothing to read.")];
  const size = d.cfg?.ui?.textSize > 0 ? d.cfg.ui.textSize : TYPE.read;
  // A document that opens with its own title has just been given one, here or by its row.
  const from = blocks[0].kind === "heading" && plain(blocks[0].src).trim() === title.trim() ? 1 : 0;
  return [...rows, ...blocks.slice(from).map((b, i) => () => renderBlock(d, b, i + from, i === 0, page, t).text_size(size))];
}

/** @param {Detail} d @param {string} error @param {Theme} t @returns {Element} */
function renderError(d, error, t) {
  const r = roles(t);
  return div().id("dt-error").relative().pl(16).pr(12).py(10).rounded(RADIUS.card).bg(tint(r.remove, FILL)).overflow_hidden()
    .child(rail(r.remove))
    .child(div().text_size(d.sz(TYPE.sm)).text_color(r.ink).whitespace_normal().child(error));
}

/** Text keeps its own presses (selection, ⌘C), but the keys come to this side. @param {Detail} d @param {Context} cx */
function pressText(d, cx) { d.opts.onPress?.(cx); cx.stop_propagation(); }

/** @param {Detail} d @param {Block} b @param {number} i @param {boolean} first @param {Page} page @param {Theme} t @returns {Element} */
function renderBlock(d, b, i, first, page, t) {
  const heading = b.kind === "heading";
  return div().w_full().min_w(0).pl(b.level * 20).pt(!heading ? 3 : first ? 6 : 22).pb(heading ? 6 : 3)
    // A ```choice block is answered in the full review.
    .child(b.kind === "choice" ? choiceBlock(`dt-chip-${i}`, b, t, { sz: d.sz,
      picked: page.notes.find((a) => a.type === "choice" && a.block === i && !a.file)?.picked ?? [] })
      : blockText(`dt-${page.serial}-${i}`, b, t, { file: page.item.req.file, code: d.code, cfg: d.cfg, onPress: (cx) => { page.pressed = i; pressText(d, cx); } }));
}

/** @param {Detail} d @param {Annotation} a @param {QueueItem} item @param {Theme} t @returns {Element} */
function renderNote(d, a, item, t) {
  const type = NOTE_KINDS[a.type] ? a.type : "comment", quote = a.type === "choice" ? a.question : a.quote;
  const text = ((a.type === "choice" && (a.picked ?? []).join(", ")) || a.text)?.trim();
  return noteCard(`dt-note-${a.id}`, type, t, { sz: d.sz, readOnly: true, label: a.type === "general" ? "On the whole document" : undefined,
    meta: [a.file && fileLabel(a.file, item.req.file, undefined), since(a.created ?? Date.now())].filter(Boolean).join(" · "),
    quote: quote ? quoteLine(clip(plain(quote), 200), t, d.sz(TYPE.sm)).when(a.type === "delete", (q) => q.line_through()) : null,
    body: text ? [div().text_size(d.sz(TYPE.md)).whitespace_normal()
      .when(a.type === "replace", (e) => e.px(8).py(4).rounded(RADIUS.control - 1).bg(tint(kindColor(a.type, t), FILL))).child(text)] : [] });
}

/** How it ended; null while it hasn't, or when nobody knows (removed first). @param {QueueItem} item @param {Theme} t @returns {Ending | null} */
function endingOf(item, t) {
  if (item.needsYou) return null;
  const { state, decision, sent } = item;
  const notes = (decision?.decision === "approve" && decision.notes) || "", feedback = (decision?.decision === "deny" && decision.feedback) || "";
  const o = outcomeOf(state, t, { who: whoOf(item), kind: item.req.kind ?? "plan", notes: !!notes, sent });
  if (!o) return null;
  /** @type {Ending} */
  const end = { ...o, when: since(item.at), rows: [], md: state === "approved" ? notes : state === "changes" ? feedback : state === "sent" ? feedback || (sent?.md ?? "") : "" };
  if (state === "answered" && decision?.decision === "answer") end.rows = Object.entries(decision.answers ?? {}).map(([label, text]) => ({ label, text, note: decision.notes?.[label] }));
  if (state === "clarify" && decision?.decision === "clarify") {
    const { asks = {}, picks = {} } = decision;
    end.rows = [...new Set([...Object.keys(asks), ...Object.keys(picks)])].map((q) => ({ label: q, text: asks[q] ?? "", note: picks[q] && `Leaning towards: ${picks[q]}` }));
  }
  // These leave no time of their own: `at` is when it was asked.
  if (state === "replaced" || state === "interrupted" || state === "orphaned") end.when = `Asked ${since(item.req.created)}`;
  if ((state === "replaced" || state === "interrupted") && decision && decision.decision !== "dismissed") end.body += " Your answer came after that, and didn't reach it.";
  return end;
}

/** @param {Detail} d @param {Ending} o @param {Page} page @param {Theme} t @returns {Element} */
function renderOutcome(d, o, page, t) {
  const r = roles(t);
  const part = () => v_flex().w_full().gap(3).pt(10).border_t_1().border_color(r.line);
  const more = o.rows.map((row) => part()
    .child(div().text_size(d.sz(TYPE.sm)).text_color(r.ink2).whitespace_normal().child(row.label))
    .when(!!row.text, (el) => el.child(div().text_size(d.sz(TYPE.md)).font_medium().whitespace_normal().child(row.text)))
    .when(!!row.note, (el) => el.child(div().text_size(d.sz(TYPE.sm)).text_color(r.ink2).whitespace_normal().child(row.note))));
  if (o.md.trim()) more.push(part().text_size(d.sz(TYPE.sm)).on_mouse_down("left", (_e, cx) => pressText(d, cx))
    .child(TextView.markdown(`dt-${page.serial}-out`, o.md).selectable(true)));
  return outcomeCard(o, t, { sz: d.sz, when: o.when, more, readOnly: true }).id("dt-outcome");
}

/** What can be done about it: the ways out on the left, the one main action last on the right. None once it's removed.
 *  @param {Detail} d @param {Page} page @param {Theme} t @param {number} px @returns {Element | null} */
function renderFooter(d, page, t, px) {
  const r = roles(t), { item, form, act, ask } = page;
  if (item.removed && !act) return null;
  const bar = () => h_flex().id("dt-footer").flex_none().w_full().h(52).pl(px - 10).pr(px).gap(8).items_center().border_t_1().border_color(r.line)
    .on_mouse_down("left", stopPress);
  if (act?.state === "done") return bar().child(div().flex_1()).child(btn("dt-outcome-btn", t, { label: DONE[act.kind], ic: "check", variant: "tinted", color: r.ok, disabled: true }));
  if (ask && !form?.typing) return renderAsk(d, bar(), page, ask, t);
  const open = isOpen(item), busy = act?.state === "sending" || act?.state === "gone";
  /** @type {Element[]} */
  let right;
  let says = act?.state === "failed" ? `Not sent.${form ? " Your picks are kept." : ""}` : act?.state === "gone" ? act.says ?? "Not sent: it was settled elsewhere" : page.why;
  /** The button that did it says how it goes. @param {Act["kind"]} kind @param {string} label */
  const label = (kind, label) => (act?.kind !== kind ? label : act.state === "sending" ? "Sending…" : act.state === "failed" ? "Retry" : label);
  const full = (/** @type {string} */ label, /** @type {"solid" | "tinted" | "ghost"} */ variant) =>
    btn("dt-open", t, { label, variant, kbd: d.entersFull(page) ? "↵" : null, onClick: () => d.openFull(page) });
  if (page.loading) right = [];
  else if (open && form && twins(item)) {
    says ||= "Two questions here read the same: answer them there";
    right = [full("Open full review", "solid")];
  } else if (open && form) {
    if (!says && !form.complete && form.qs.length) says = `${form.answered} of ${form.qs.length} answered`;
    right = [
      btn("dt-explain", t, { label: label("clarify", "Explain first"), ic: "help", disabled: busy, tooltip: "Ask for an explanation before you pick", onClick: (cx) => d.explain(cx, page) }),
      btn("dt-submit", t, { label: label("answer", "Submit"), variant: "solid", kbd: "⌘↵", disabled: busy || !form.complete,
        tooltip: form.complete ? null : "Answer every question first", onClick: (cx) => d.submit(cx, page) }),
    ];
  } else if (open && page.notes.length) right = [full("Continue notes", "solid")];
  else if (open && item.req.mode === "send") right = [full("Open full review", "ghost"), btn("dt-done", t, { label: label("read", "Done reading"), ic: "check", variant: "solid", disabled: busy, onClick: (cx) => d.done(cx, page) })];
  else right = [full("Open full review", open ? "solid" : "tinted")]; // tinted: nothing is waiting for it
  const dismiss = open && item.state === "pending", discard = !open && !item.newer;
  return bar()
    .when(dismiss, (el) => el.child(btn("dt-dismiss", t, { label: label("dismissed", "Dismiss…"), disabled: busy, tooltip: `${whoOf(item)} falls back to its own prompt`, onClick: (cx) => d.askDismiss(cx, page) })))
    .when(discard, (el) => el.child(btn("dt-discard", t, { label: act?.kind === "discard" && busy ? "Discarding…" : item.versions > 1 ? `Discard ${item.versions} versions…` : "Discard…", disabled: busy, onClick: (cx) => d.askDiscard(cx, page) })))
    .child(div().flex_1().min_w(0).truncate().text_right().text_size(d.sz(TYPE.xs)).text_color(act?.state === "failed" || page.why ? r.remove : r.ink3).child(says))
    .children(right);
}

/** The question, what follows from it, and the two answers; the one Enter would take has the ring.
 *  @param {Detail} d @param {Element} bar @param {Page} page @param {Ask} ask @param {Theme} t @returns {Element} */
function renderAsk(d, bar, page, ask, t) {
  const { item } = page, r = roles(t), busy = d.acts.has(item.id), n = ask.members.length, dismiss = ask.kind === "dismissed";
  const what = item.req.kind === "choice" ? "question" : (item.req.kind ?? "plan") === "plan" ? "plan" : "request";
  const title = ask.refused ? "Not discarded" : dismiss ? `Dismiss this ${what}?` : n > 1 ? `Discard ${n} versions?` : "Discard this review?";
  const says = ask.error || (dismiss ? `${whoOf(item)} falls back to its own prompt` : "Deleted for good, with any notes on it");
  /** @param {Element} el @param {boolean} on */
  const ring = (el, on) => el.border_1().border_color(on ? r.ink : r.line);
  return bar
    .child(v_flex().flex_1().min_w(0).pl(10).gap(1)
      .child(div().truncate().text_size(d.sz(TYPE.sm)).font_medium().child(title))
      .child(div().id("dt-ask-says").truncate().text_size(d.sz(TYPE.xs)).text_color(ask.error ? r.remove : r.ink2).child(says)))
    .child(ring(btn("dt-cancel", t, { label: ask.refused ? "Close" : "Cancel", disabled: busy, onClick: (cx) => d.cancelAsk(cx) }), !ask.onConfirm))
    .when(!ask.refused, (el) => el.child(ring(btn("dt-confirm", t, { variant: "solid", color: r.remove, disabled: busy,
      label: busy ? (dismiss ? "Sending…" : "Discarding…") : ask.error ? "Retry" : dismiss ? "Dismiss" : "Discard", onClick: (cx) => d.confirm(cx, page) }), ask.onConfirm)));
}
