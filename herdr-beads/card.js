// One bead on the board: a card, or a single row once it is closed.
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { writing } from "./actions.js";
import { cardMeta } from "./rows.js";
import { cardLayout, CARD } from "./text.js";
import { cut, fill, icon, mono, press, pri, txt, waitText } from "./ui.js";

/** @import { Theme } from "./git/types" */
/** @import { Bead, Column } from "./types" */
/** @import { Element } from "gpui-kit" */
/** @typedef {import("./main.js").default} Beads */

export const CLOSED_ROW = 32;
const NONE = "#00000000";

/** The height a bead takes in its list, gap included. @param {Beads} v @param {Bead} bead @param {Column} column @param {number} width */
export const slotHeight = (v, bead, column, width) =>
  column === "closed" ? CLOSED_ROW : cardLayout(v.cards, bead, width).height + CARD.gap;

/** @param {Beads} v @param {Bead} bead @param {Theme} t @param {Element} el @param {Column} column */
function pick(v, bead, t, el, column) {
  const sel = v.shown === bead.id, live = column !== "closed";
  const me = v.shown ? v.model.byId.get(v.shown) : null;
  const related = !sel && live && me && (bead.waitsOn.includes(me.id) || me.waitsOn.includes(bead.id));
  const why = column === "blocked" ? waitText(v.model, bead) : column === "closed" ? bead.closeReason : "";
  return press(el, `card-${bead.id}`, bead.title, (cx) => { v.panel = true; v.focus = "list"; v.menu = null; v.select(bead.id, cx); })
    .tooltip([bead.id, bead.title, why].filter(Boolean).join("\n"))
    .border_1().border_color(sel ? t.accent : related ? t.lane : live ? t.surface : NONE).rounded(6)
    .when(sel, (e) => e.bg(t.selected))
    .when(!sel, (e) => e.hover((s) => s.bg(t.hover)));
}

/** @param {Beads} v @param {Bead} bead @param {Column} column @param {number} width @param {number} idWidth of the closed rows' IDs @param {Theme} t */
export function card(v, bead, column, width, idWidth, t) {
  const meta = cardMeta(v.model, v.links, bead, column, width), busy = writing()?.id === bead.id;
  const time = busy ? mono("Writing…", t.foreground) : mono(meta.time, t.dim);
  if (column === "closed") {
    return pick(v, bead, t, h_flex().h(CLOSED_ROW).flex_none().px(8).gap(8).items_center(), column)
      .child(mono(v.model.short(bead.id), t.dim).w(idWidth))
      .child(fill(bead.title, t.muted))
      .child(time);
  }
  const { lines, height } = cardLayout(v.cards, bead, width);
  const low = h_flex().h(16).gap(8).items_center().child(pri(bead, t)).child(mono(v.model.short(bead.id), t.dim));
  if (meta.wait) low.child(fill(meta.wait, t.blocked, 12));
  else {
    const said = h_flex().flex_1().min_w(0).gap(8).items_center();
    if (meta.text) said.child(cut(meta.text, t.muted, 12));
    if (meta.commits) said.child(h_flex().flex_none().gap(3).items_center().child(icon("commit", t.muted, 12)).child(txt(meta.commits, t.muted, 12)));
    low.child(said);
  }
  return pick(v, bead, t, v_flex().h(height).flex_none().px(10).py(7).justify_between().when(v.shown !== bead.id, (e) => e.bg(t.surface)), column)
    .child(v_flex().children(lines.map((line) => div().w_full().whitespace_nowrap().overflow_hidden().text_size(CARD.size).line_height("20px").child(line))))
    .child(low.child(time));
}
