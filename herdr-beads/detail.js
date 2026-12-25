// The board's detail panel: what the selected bead waits on, frees and says.
// Its controls are in edit.js.
import { div } from "gpui-kit";
import { v_flex, h_flex, TextView } from "gpui-base";
import { plural } from "./git/ui.js";
import { writing } from "./actions.js";
import { LOG_LIMIT } from "./commits.js";
import { editing, lostField } from "./edit.js";
import { openGit } from "./open.js";
import { shownOf } from "./select.js";
import { age, button, cut, fill, glyph, icon, mono, press, txt } from "./ui.js";

/** @import { Color, Context, Element, KeyEvent } from "gpui-kit" */
/** @import { Theme } from "./git/types" */
/** @import { Bead, Column, CommitLink, Epic, Model } from "./types" */
/** @typedef {import("./main.js").default} Beads */
/** @typedef {"blocked" | "dim" | "foreground"} Tone */
/** A row about another bead. `id` null: a blocker bd did not list, so there is nowhere to go.
 * @typedef {{ id: string, bead: Bead | null, note: string, tone: Tone }} Related */
/** @typedef {{ waits: Related[], held: { parent: string } | { why: string } | null, resolved: Related[], dependents: Related[], unblocks: number, epic: Epic | null }} Relations */

const COMMITS = 20;
const SLOT_FILL = /** @type {const} */ ({ duration: 160, easing: "ease-out" });

// ── Pure ──────────────────────────────────────────────────────────────────

/** @param {number} sec */
const past = (sec) => `${age(sec)} ago`;

/** @param {Model} model @param {Bead} bead @returns {Relations} */
export function relations(model, bead) {
  const { id } = bead, closed = bead.status === "closed", waiting = model.waiting(id);
  const blockers = [...new Set(bead.waitsOn)].filter((o) => o !== id);
  const state = (/** @type {Bead} */ b) => {
    const column = model.columnOf(b.id);
    return column === "run" ? "in progress" : column === "ready" ? "ready, not started" : column === "blocked" ? "blocked too" : "open";
  };
  /** @type {Related[]} */
  const waits = [];
  /** @type {Related[]} */
  const resolved = [];
  for (const other of blockers) {
    const b = model.byId.get(other);
    if (!b) {
      if (!closed && !model.snap.ready.has(id)) waits.push({ id: other, bead: null, note: "not listed", tone: "dim" });
    } else if (b.status === "closed") {
      resolved.push({ id: other, bead: b, note: b.closed ? `closed ${past(b.closed)}` : "closed", tone: "dim" });
    } else if (!closed) {
      waits.push({ id: other, bead: b, note: state(b), tone: model.columnOf(other) === "blocked" ? "blocked" : "dim" });
    }
  }

  /** @type {Relations["held"]} */
  let held = null;
  if (waiting?.kind === "parent") held = { parent: waiting.parent.id };
  else if (waiting?.kind === "status") {
    const why = waiting.status === "deferred" ? "Deferred" : waiting.status === "blocked" ? "Marked blocked"
      : waits.length ? null : "bd does not list it as ready";
    if (why) held = { why };
  }

  const freed = new Set(model.unblocks(id).map((b) => b.id));
  /** @type {Related[]} */
  const dependents = closed ? [] : model.dependents(id)
    .map(({ bead: b, others }) => /** @type {Related} */ (freed.has(b.id) ? { id: b.id, bead: b, note: "Ready after close", tone: "foreground" }
      : { id: b.id, bead: b, note: others ? plural(others, "other blocker") : state(b), tone: "dim" }))
    .sort((a, b) => Number(freed.has(b.id)) - Number(freed.has(a.id)));

  return { waits, held, resolved, dependents, unblocks: freed.size,
    epic: model.epics.find((e) => e.bead.id === bead.parent) ?? null };
}

/** The rows that go to another bead, top to bottom: what j and k walk.
 * @param {Relations} r @returns {{ key: string, id: string }[]} */
export function linkRows(r) {
  /** @param {string} group @param {Related[]} rows */
  const of = (group, rows) => rows.filter((x) => x.bead).map((x) => ({ key: `${group}:${x.id}`, id: x.id }));
  return [
    ...(r.held && "parent" in r.held ? [{ key: `parent:${r.held.parent}`, id: r.held.parent }] : []),
    ...of("wait", r.waits), ...of("old", r.resolved), ...of("dep", r.dependents),
    ...(r.epic ? [{ key: `epic:${r.epic.bead.id}`, id: r.epic.bead.id }] : []),
  ];
}

/** @param {Model} model @param {Bead} bead @returns {{ column: Column, text: string, facts: string }} */
export function stateLine(model, bead) {
  // A parent has no column of its own.
  const column = model.columnOf(bead.id) ?? (bead.status === "closed" ? "closed" : bead.status === "in_progress" ? "run" : "ready");
  let text = column === "run" ? "In progress" + (bead.started ? ` for ${age(bead.started)}` : "")
    : column === "closed" ? "Closed" + (bead.closed ? ` ${past(bead.closed)}` : "")
    : column === "ready" ? "Ready" : bead.status === "deferred" ? "Deferred" : "Blocked";
  const below = model.epics.find((e) => e.bead.id === bead.id)?.progress;
  if (below) text = `${bead.status === "closed" ? "Closed" : "Open"}, ${below.closed} of ${below.total} beads closed`;
  const facts = [bead.type && bead.type[0].toUpperCase() + bead.type.slice(1), `created ${past(bead.created)}`,
    bead.comments && plural(bead.comments, "comment")].filter(Boolean).join(" · ");
  return { column, text, facts };
}

/** Markdown from a repo must not load pictures from wherever it says: they become links.
 * @param {string} text */
export function noImages(text) {
  // With reference definitions about, `![name]` alone is a picture too.
  const image = /^\s{0,3}\[[^\]\n]+\]:/m.test(text) ? /!(?=\[)/g : /!(?=\[(?:[^[\]\n]|\[[^\]\n]*\])*\][([])/g;
  return text.replace(image, "");
}

// ── Drawing ───────────────────────────────────────────────────────────────

/** What only this panel remembers, per view: the link under the keys, and the bead it belongs to.
 * @type {WeakMap<Beads, { sel: string | null, key: string | null, copied: boolean }>} */
const memory = new WeakMap();
/** @param {Beads} v */
function remembered(v) {
  let m = memory.get(v);
  if (!m || m.sel !== shownOf(v)) {
    // A new bead starts at its top.
    if (m) v.scroll.detail.scroll_to_item(0);
    memory.set(v, m = { sel: shownOf(v), key: null, copied: false });
  }
  return m;
}

const wrapped = (/** @type {string} */ s, /** @type {Color} */ color, size = 14) =>
  div().w_full().whitespace_normal().text_size(size).line_height("20px").text_color(color).child(s);

/** @param {string} title @param {number | string | null} count @param {Theme} t */
const heading = (title, count, t) => h_flex().flex_none().pt(12).pb(2).px(7).gap(6).items_center()
  .child(txt(title, t.muted).font_medium()).when(count !== null, (e) => e.child(mono(String(count), t.dim)));
/** @param {string} s @param {Theme} t */
const note = (s, t) => h_flex().flex_none().h(24).px(7).items_center().child(txt(s, t.dim));

/**
 * The scrolled part, as one flat list so a link's place in it is its index.
 * @param {Beads} v @param {Bead} bead @param {Relations} r @param {string | null} at @param {Theme} t
 */
function body(v, bead, r, at, t) {
  const model = /** @type {Model} */ (v.model), closed = bead.status === "closed";
  /** @type {any[]} */
  const out = [];
  /** @type {Map<string, number>} */
  const index = new Map();
  /** @param {string} key @param {string} id @param {string} tip */
  const link = (key, id, tip) => {
    index.set(key, out.length);
    return press(h_flex().flex_none().h(28).w_full().px(7).gap(8).items_center().rounded(4).border_1(), "go-" + key, tip,
      (cx) => v.open(id, cx))
      .tooltip(tip).border_color(at === key ? t.accent : "#00000000").when(at === key, (e) => e.bg(t.selected))
      .hover((s) => s.bg(t.hover));
  };
  /** @param {string} group @param {Related} x */
  const related = (group, x) => {
    const column = model.columnOf(x.id) ?? (x.bead?.status === "closed" ? "closed" : "ready");
    const row = x.bead ? link(`${group}:${x.id}`, x.id, `${x.id}\n${x.bead.title}`)
      : h_flex().flex_none().h(28).w_full().px(8).gap(8).items_center();
    return row.child(glyph(column, t)).child(mono(model.short(x.id), t.dim))
      .child(fill(x.bead?.title ?? "", t.foreground)).child(txt(x.note, t[x.tone], 12));
  };

  const reason = v.detail?.closeReason ?? bead.closeReason;
  if (closed && reason) out.push(heading("Closed because", null, t), div().flex_none().px(7).child(wrapped(reason, t.foreground)));

  if (!closed || r.waits.length) {
    out.push(heading("Waits on", r.waits.length || null, t));
    if (r.held && "parent" in r.held) {
      const id = r.held.parent, label = `Parent ${model.short(id)} is blocked`;
      out.push(link(`parent:${id}`, id, `${id}\n${model.byId.get(id)?.title ?? ""}`).child(glyph("blocked", t)).child(fill(label, t.blocked)));
    } else if (r.held && "why" in r.held) out.push(note(r.held.why, t));
    for (const x of r.waits) out.push(related("wait", x));
    if (!r.waits.length && !r.held) out.push(note("Nothing", t));
  }
  if (r.resolved.length) {
    out.push(heading("Resolved", r.resolved.length, t));
    for (const x of r.resolved) out.push(related("old", x));
  }
  if (!closed) {
    const n = r.dependents.length;
    out.push(heading("Dependents", n ? `${n} · Unblocks ${r.unblocks}` : null, t));
    for (const x of r.dependents) out.push(related("dep", x));
    if (!n) out.push(note("Nothing waits on this", t));
  }

  // Before the first git read, "no commit" would be a guess.
  const commits = /** @type {readonly CommitLink[]} */ (v.links.get(bead.id) ?? []);
  if (commits.length || v.linksKey) {
    out.push(heading("Commits", commits.length || null, t));
    for (const c of commits.slice(0, COMMITS)) {
      const row = h_flex().flex_none().h(28).w_full().px(8).gap(8).items_center().rounded(4), root = v.git.here?.path ?? v.git.repo?.root;
      if (root) press(row, "commit-" + c.hash, `Open ${c.hash.slice(0, 7)} in Git`, () => openGit(root, v.git.on, c.hash)).hover((s) => s.bg(t.hover));
      else row.id("commit-" + c.hash);
      out.push(row.tooltip(`${c.hash.slice(0, 7)}\n${c.subject}`)
        .child(mono(c.hash.slice(0, 7), t.muted)).child(fill(c.subject, t.foreground)).child(mono(age(c.at), t.dim)));
    }
    if (commits.length > COMMITS) out.push(note(`${commits.length - COMMITS} more`, t));
    if (!commits.length) out.push(note(`None of the last ${LOG_LIMIT} on local branches names it`, t));
  }

  if (r.epic) {
    const { bead: epic, progress } = r.epic;
    out.push(heading("Epic", null, t), link(`epic:${epic.id}`, epic.id, `${epic.id}\n${epic.title}`)
      .child(fill(epic.title, t.foreground))
      .child(div().flex_none().w(36).h(3).rounded(2).bg(t.border).overflow_hidden()
        .child(div().id("epic-fill-" + epic.id).h(3).bg(t.muted).w(Math.round(36 * progress.closed / Math.max(1, progress.total)))
          .transition("width", SLOT_FILL)))
      .child(mono(`${progress.closed}/${progress.total}`, t.dim)));
  }

  if (v.detailError) {
    out.push(heading(v.detail ? "Text below may be old: it could not be read again" : "Description not read", null, t),
      div().flex_none().px(7).child(wrapped(v.detailError, t.error, 13)),
      h_flex().flex_none().px(7).pt(6).child(button("detail-retry", "Retry", t, (cx) => v.retryDetail(cx))));
  }
  if (v.detail) {
    for (const [field, title] of /** @type {const} */ ([["description", "Description"], ["design", "Design"],
      ["acceptance", "Acceptance"], ["notes", "Notes"]])) {
      const text = v.detail[field]?.trim();
      if (!text) continue;
      out.push(heading(title, null, t), div().flex_none().w_full().max_w(660).px(7).text_size(14).line_height("20px").text_color(t.foreground)
        .child(TextView.markdown(`bead-${field}-${bead.id}`, noImages(text)).raw_html(false).selectable(true)
          // open_url takes http and https only, and throws for the rest.
          .on_link_click((url, cx) => { try { cx.open_url(url); } catch { /* not a web link */ } })));
    }
  } else if (!v.detailError) out.push(h_flex().flex_none().pt(12).px(7).child(txt("Reading…", t.dim)));

  return { rows: out, index };
}

/** @param {Beads} v @param {Context} _cx @param {Theme} t @param {number} width @returns {Element} */
export function detail(v, _cx, t, width) {
  const panel = v_flex().id("detail").w(width).h_full().flex_none().min_h(0).border_l(1).border_color(t.border);
  const bead = v.model?.byId.get(shownOf(v) ?? "");
  if (!v.model) return panel;
  if (!bead) return v.closing ? panel.child(lostField(v, v.closing, t)) : panel;
  const m = remembered(v), r = relations(v.model, bead), line = stateLine(v.model, bead);
  const links = linkRows(r);
  const at = v.focus === "detail" ? (links.find((l) => l.key === m.key) ?? links[0])?.key ?? null : null;

  const close = press(h_flex().size(24).flex_none().items_center().justify_center().rounded(4), "detail-close", "Close detail",
    (cx) => v.hidePanel(cx)).tooltip("Close detail").hover((s) => s.bg(t.hover)).child(icon("x", t.dim));
  const copy = button("detail-copy", m.copied ? "Copied" : "Copy ID", t, (cx) => {
    cx.write_to_clipboard(bead.id);
    m.copied = true;
    cx.timer.after(1500, (cx) => { m.copied = false; cx.notify(); });
  }, { icon: "copy", tip: "y" });
  const blockers = () => {
    v.leaveReason();
    v.focus = "detail";
    m.key = links.find((l) => /^(parent|wait):/.test(l.key))?.key ?? null;
    v.scroll.detail.scroll_to_item(0);
  };

  return panel
    .child(h_flex().flex_none().h(36).pl(14).pr(6).gap(4).items_center().child(fill(bead.id, t.dim, 12).font_family("Geist Mono"))
      .when(writing()?.id === bead.id, (e) => e.child(txt("Writing…", t.foreground).pr(6))).child(close))
    .child(v_flex().flex_none().px(14).pb(12).gap(9).border_b(1).border_color(t.border)
      .child(wrapped(bead.title, t.foreground, 15).font_semibold().max_h(80).overflow_hidden())
      .child(h_flex().gap(7).items_center().child(glyph(line.column, t))
        .child(txt(line.text, line.column === "blocked" ? t.blocked : t.foreground).font_medium())
        .child(fill(line.facts, t.dim)))
      .children(editing(v, bead, copy, blockers, t)))
    .child(v_flex().id("detail-body").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(v.scroll.detail).px(7).pb(20)
      .children(body(v, bead, r, at, t).rows));
}

/** The detail panel's keys, for boardKey to call while `v.focus` is "detail".
 * @param {Beads} v @param {KeyEvent} e @param {Context} cx @returns {boolean} handled */
export function detailKey(v, e, cx) {
  const step = e.key === "j" || e.key === "down" ? 1 : e.key === "k" || e.key === "up" ? -1 : 0;
  if ((!step && e.key !== "enter") || e.keystroke !== e.key) return false;
  const bead = v.model?.byId.get(shownOf(v) ?? "");
  if (!v.model || !bead) return true;
  const m = remembered(v), r = relations(v.model, bead), links = linkRows(r);
  if (!links.length) return true;
  const i = Math.max(0, links.findIndex((l) => l.key === m.key));
  if (!step) { v.open(links[i].id, cx); return true; }
  const next = links[Math.min(links.length - 1, Math.max(0, i + step))];
  m.key = next.key;
  // Colours don't change where a row is, so any theme gives the index.
  const place = body(v, bead, r, next.key, /** @type {Theme} */ ({})).index.get(next.key);
  if (place !== undefined) v.scroll.detail.scroll_to_item(place);
  cx.notify();
  return true;
}
