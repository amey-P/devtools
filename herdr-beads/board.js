// The board window: header, four columns (one list when narrow), detail, footer.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { card, slotHeight } from "./card.js";
import { writing } from "./actions.js";
import { detail } from "./detail.js";
import { filterRow, gitRows, menuBox } from "./header.js";
import { hints, KEYS, pending } from "./keys.js";
import { slots } from "./list.js";
import { CLOSED } from "./main.js";
import { COLUMNS } from "./model.js";
import { NARROW, PAD, sizes } from "./rows.js";
import { age, button, clicks, cut, fill, glyph, icon, mono, NAME, press, txt } from "./ui.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "./git/types" */
/** @import { Column, View } from "./types" */
/** @typedef {import("./main.js").default} Beads */
/** @typedef {ReturnType<typeof sizes>} Sizes */

const NOTHING = { run: "No bead is claimed", ready: "Nothing is ready", blocked: "Nothing is blocked", closed: "Nothing is closed" };
const HEAD = 36, NOTE = 26, MORE = 34, GROUP_GAP = 10;
/** The header, footer and count buttons around the stacked list. */
const AROUND = 168;

/** @param {Beads} v @param {Column} column */
const listed = (v, column) => (column === "closed" ? v.view.columns.closed.slice(0, v.limit) : v.view.columns[column]);

/** @param {Beads} v @param {Column} column @param {Theme} t */
function heading(v, column, t) {
  const list = v.view.columns[column], n = list.length, total = v.model.counts[column];
  const part = v.view.filtered && n !== total;
  const p0 = column === "closed" ? 0 : list.filter((b) => !b.priority).length;
  return h_flex().flex_none().h(30).mb(6).px(4).gap(7).items_center().border_b(1).border_color(t.border)
    .child(glyph(column, t, 14, !total))
    .child(txt(NAME[column], column === "blocked" && total ? t.blocked : t.foreground, 14).font_medium())
    .child(mono(part ? `${n} of ${total}` : n, part ? t.foreground : t.dim))
    .child(div().flex_1())
    .when(p0 > 0, (e) => e.child(mono(p0 + " P0", t.error).font_medium()));
}

/** A column's rows and their height together. @param {Beads} v @param {Column} column @param {number} width @param {Theme} t */
function column(v, column, width, t) {
  const items = listed(v, column), total = v.view.columns[column].length, left = total - items.length;
  // Geist Mono's advance at 12px.
  const idWidth = column === "closed" ? Math.ceil(Math.max(0, ...items.map((b) => v.model.short(b.id).length)) * 7.25) : 0;
  const rows = slots(v, column, items, (b) => slotHeight(v, b, column, width), (b) => card(v, b, column, width, idWidth, t));
  if (!items.length) {
    const all = v.model.counts[column];
    rows.push(h_flex().h(NOTE).px(4).flex_none().child(txt(v.view.filtered && all ? `0 of ${all} match` : NOTHING[column], t.dim)));
  }
  if (left > 0) {
    const next = Math.ceil((v.limit + 1) / CLOSED.step) * CLOSED.step;
    rows.push(v_flex().h(MORE).pt(4).flex_none().child(press(h_flex().h(28).items_center().justify_center().rounded(5).border_1().border_color(t.border),
      "more", "Show more closed beads", () => { v.limit = next; })
      .hover((s) => s.bg(t.hover)).child(txt(`Show ${Math.min(next - v.limit, left)} more · ${total} total`, t.dim))));
  }
  const tall = HEAD + (items.reduce((n, b) => n + slotHeight(v, b, column, width), 0) || NOTE) + (left > 0 ? MORE : 0) + GROUP_GAP;
  return { name: column, rows, tall };
}

/** @param {Beads} v @param {Sizes} size @param {Theme} t */
function columns(v, size, t) {
  return h_flex().flex_none().w(size.list).min_h(0).gap(PAD).items_stretch().children(COLUMNS.map((name) => {
    const width = size.column(name), { rows } = column(v, name, width, t);
    if (v.reveal && v.spot?.column === name) { v.scroll[name].scroll_to_item(v.spot.index); v.reveal = false; }
    return v_flex().w(width).flex_none().min_h(0).child(heading(v, name, t))
      .child(v_flex().id("list-" + name).flex_1().min_h(0).overflow_y_scroll().track_scroll(v.scroll[name]).children(rows));
  }));
}

/** One list under four count buttons. @param {Beads} v @param {Sizes} size @param {Theme} t */
function stacked(v, size, t) {
  const groups = COLUMNS.map((name) => column(v, name, size.list, t));
  // An unseen child per group, one viewport tall: scrolling to it puts the group's heading at the top.
  const viewport = v.size.height - AROUND, end = groups.reduce((n, g) => n + g.tall, 0);
  let y = 0;
  const marks = groups.map((g) => {
    const mark = div().absolute().left(0).top(y).w(1).h(Math.max(1, Math.min(viewport, end - y)));
    y += g.tall;
    return mark;
  });
  const list = v_flex().id("stack").absolute().inset_0().overflow_y_scroll().track_scroll(v.scroll.stack).children(marks);
  let index = marks.length;
  for (const g of groups) {
    list.child(heading(v, g.name, t)).children(g.rows).child(div().h(GROUP_GAP).flex_none());
    if (v.reveal && v.spot?.column === g.name) { v.scroll.stack.scroll_to_item(index + 1 + v.spot.index); v.reveal = false; }
    index += g.rows.length + 2;
  }
  const tabs = h_flex().flex_none().h(36).w(size.list).gap(6).items_center().children(COLUMNS.map((name, i) => {
    const n = v.view.columns[name].length;
    return press(h_flex().flex_1().h(28).gap(6).items_center().justify_center().rounded(5).border_1().border_color(t.border), "tab-" + name, NAME[name],
      () => v.scroll.stack.scroll_to_item(i))
      .tooltip(NAME[name]).hover((s) => s.bg(t.hover))
      .child(glyph(name, t, 14, !n)).child(mono(n, name === "blocked" && n ? t.blocked : t.foreground));
  }));
  return v_flex().flex_none().w(size.list + PAD).min_h(0).child(tabs).child(v_flex().relative().w(size.list).flex_1().min_h(0).child(list));
}

/** A state instead of the columns. @param {Theme} t @param {string} title @param {string} [body] @param {Element} [button] */
function notice(t, title, body, button) {
  const box = v_flex().flex_1().items_center().justify_center().gap(10).p(24).child(txt(title, t.foreground, 15).font_semibold());
  if (body) box.child(div().max_w(560).text_center().text_color(t.dim).child(body));
  if (button) box.child(button);
  return box;
}

/** @param {Beads} v @param {Theme} t */
function empty(v, t) {
  const s = v.state;
  if (s.kind === "no-repo") return notice(t, "No repository here");
  if (s.kind === "no-beads") return notice(t, "No beads here");
  if (s.kind === "error") return notice(t, s.why === "no-bd" ? "bd not found" : "bd failed", s.error, button("retry", "Retry", t, (cx) => v.refresh(cx)));
  return notice(t, "Reading beads…");
}

/** @param {Beads} v @param {Context} cx @param {Theme} t */
function main(v, cx, t) {
  if (!v.model || !v.view) return { body: empty(v, t), filters: false };
  if (!v.model.snap.beads.length && !v.closing) return { body: notice(t, "No beads yet"), filters: false };
  const box = h_flex().flex_1().min_h(0).items_stretch().pl(PAD).pt(4);
  const panel = v.panel && Boolean(v.shown), none = v.view.filtered && !v.view.counts.total;
  if (none && !panel) {
    return { filters: true, body: notice(t, "No matches", "", button("clear", "Clear filters", t, (cx) => v.setFilter({ epic: null, readyOnly: false, query: "" }, cx))) };
  }
  const size = sizes(v.size.width, v.view, panel);
  if (size.stack) box.child(stacked(v, size, t));
  else box.child(columns(v, size, t)).child(div().w(PAD).flex_none());
  if (panel) box.child(detail(v, cx, t, size.detail));
  return { body: box, filters: true };
}

/** @param {Beads} v @param {Theme} t */
function footer(v, t) {
  const line = h_flex().flex_none().h(28).pl(PAD).pr(8).gap(7).items_center().border_t(1).border_color(t.border);
  const s = v.state, asks = pending(v), busy = writing(), said = v.result;
  // A stale board writes nothing, but the last write may be what found it stale.
  if (asks) line.child(txt(`Priority of ${v.model.short(asks)}: press 0 to 4, or Esc`, t.foreground));
  else if (busy) {
    line.child(txt(`Writing ${v.model?.short(busy.id) ?? busy.id}…${v.leaving ? " The board closes after it." : ""}`, t.foreground));
    if (said) line.child(cut(said.text, said.bad ? t.error : t.foreground).id("result").tooltip(said.text));
  }
  else if (said) {
    const text = cut(said.text, said.bad ? t.error : t.foreground).tooltip(said.text), { id } = said;
    if (!said.bad) line.child(icon("done", t.added));
    if (id && v.model?.byId.has(id) && id !== v.shown && !v.model.isParent(id)) line.child(press(text, "result", "Show this bead", (cx) => v.open(id, cx)));
    else line.child(text.id("result"));
  }
  if (s.kind === "stale") {
    line.child(icon("bang", t.error)).child(fill(`Stale · ${age(s.snap.at / 1000)} ago · ${s.error}`, t.error).id("stale").tooltip(s.error))
      .child(press(h_flex().flex_none().h(22).px(8).items_center().rounded(4).border_1().border_color(t.border), "retry", "Retry", (cx) => v.refresh(cx))
        .hover((h) => h.bg(t.hover)).child(txt("Retry", t.foreground, 12)));
  } else {
    line.child(div().flex_1());
  }
  return line.child(txt(hints(v), t.dim));
}

/** @param {Theme} t */
const keysHelp = (t) => div().absolute().right(8).bottom(32).child(menuBox("keys-menu", 380, t).children(KEYS.map(([key, what]) =>
  h_flex().h(24).flex_none().px(7).gap(10).items_center().child(mono(key, t.dim).w(112)).child(txt(what, t.foreground)))));

/** @param {Beads} v @param {Context} cx @param {Theme} t @returns {Element} */
export function board(v, cx, t) {
  // First: nothing may be drawn about a `p` that no longer waits.
  pending(v);
  const narrow = v.size.width < NARROW;
  const { body, filters } = main(v, cx, t);
  const box = v_flex().id("board").relative().size_full().min_h(0)
    .on_mouse_down("left", (_e, cx) => { clicks.n++; if (v.prefix) cx.notify(); })
    .on_click((_e, cx) => { if (v.menu) { v.menu = null; cx.notify(); } })
    .children(gitRows(v, narrow, t));
  if (filters) box.child(filterRow(v, narrow, t));
  box.child(body).child(footer(v, t));
  if (v.menu === "keys") box.child(keysHelp(t));
  return box;
}
