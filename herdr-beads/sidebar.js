// The Beads section of the sidebar, and its rail. It only shows beads and opens
// the board; everything it needs is in the instance's state (main.js).
import { div } from "gpui-kit";
import { v_flex, h_flex, HoverCard } from "gpui-base";
import { ago } from "./git/ui.js";
import { slots } from "./list.js";
import { openBoard } from "./open.js";
import { EMPTY, END, GROUPS, HEAD, LINE, MOST, RAIL, ROW, sideLayout } from "./sizes.js";
import { NAME, age, cut, fill, glyph, icon, mono, press, pri, txt, waitText } from "./ui.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "./git/types" */
/** @import { Bead } from "./types" */
/** @import { Group } from "./sizes.js" */
/** @typedef {import("./main.js").default} Beads */

const FOLD = /** @type {const} */ ({ duration: 150, easing: "ease-out" });
const NOTHING = { run: "No bead is claimed", ready: "Nothing is ready", blocked: "Nothing is blocked" };
/** Rows in a hover card. */
const HOVER = 8;

/** How old a stale snapshot is. @param {Beads} v @returns {string | null} */
function staleText(v) {
  if (v.state.kind !== "stale") return null;
  const old = ago(v.state.snap.at / 1000);
  return "Stale · read " + (old === "now" ? "just now" : old + " ago");
}
/** What went wrong, in one line. @param {Beads} v @returns {string | null} */
const errorText = ({ state }) => state.kind !== "error" && state.kind !== "stale" ? null : state.why === "no-bd" ? "bd not found" : state.error;

/** @param {Beads} v @param {Theme} t @param {string} id */
const retry = (v, t, id) => press(h_flex().flex_none().h(24).px(10).items_center().rounded(5).border_1().border_color(t.border), id, "Read the beads again", (cx) => v.refresh(cx))
  .hover((s) => s.bg(t.hover)).child(txt("Retry", t.foreground));

/** Short IDs are mono, 7.25 px a letter. @param {Beads} v @param {Bead[]} beads */
const idWidth = (v, beads) => Math.ceil(Math.max(0, ...beads.map((b) => v.model.short(b.id).length)) * 7.25);

/**
 * One bead. A click opens it on the board.
 * @param {Beads} v @param {Bead} bead @param {Group} group @param {Theme} t @param {string} where which list, for the element's id
 * @param {number} ids width of the ID column of a Ready row
 * @returns {Element}
 */
function row(v, bead, group, t, where, ids) {
  const { model } = v, waits = group === "blocked" ? waitText(model, bead) : "", id = model.short(bead.id);
  const tip = [`${bead.id} · ${NAME[group]} · P${bead.priority}`, bead.title, waits].filter(Boolean).join("\n");
  /** @param {Element} el */
  const hit = (el) => press(el, `${where}-${bead.id}`, bead.title, () => openBoard(v, { sel: bead.id })).tooltip(tip).hover((s) => s.bg(t.hover));
  if (group === "ready") {
    return hit(h_flex().h(ROW.ready).flex_none().px(10).gap(8).items_center())
      .child(mono(id, t.dim).w(ids)).child(fill(bead.title, t.foreground, 14)).child(pri(bead, t));
  }
  const low = h_flex().gap(8).pl(21).items_center();
  if (group === "blocked") low.child(fill(waits, t.blocked, 12));
  else low.child(mono(id, t.dim)).child(div().flex_1())
    .when(bead.started !== null, (e) => e.child(mono("for " + age(bead.started), t.dim)));
  return hit(v_flex().h(ROW[group]).flex_none().px(10).pt(4))
    .child(h_flex().gap(7).items_center().child(glyph(group, t)).child(fill(bead.title, t.foreground, 14)))
    .child(low.child(pri(bead, t)));
}

/** @param {Beads} v @param {Group} group @param {Theme} t @returns {Element[]} */
function rows(v, group, t) {
  const all = v.view.columns[group], shown = all.slice(0, MOST), ids = idWidth(v, shown);
  const out = slots(v, group, shown, () => ROW[group], (b) => row(v, b, group, t, "side-" + group, ids));
  if (all.length > MOST) {
    out.push(press(h_flex().h(LINE).flex_none().px(10).items_center(), "more-" + group, `Show ${NAME[group]} on the board`, () => openBoard(v, { column: group }))
      .hover((s) => s.bg(t.hover)).child(txt(`${all.length - MOST} more on the board`, t.dim)));
  }
  return out;
}

/** One line, for every state with nothing to list. @param {Theme} t @param {string} text @param {import("gpui-kit").Color} color @param {Element} [button] */
const line = (t, text, color, button) => h_flex().h(LINE).flex_none().pl(10).pr(4).items_center().border_t(1).border_color(t.border)
  .child(fill(text, color)).when(Boolean(button), (e) => e.child(button));

/** The section without beads. @param {Beads} v @param {Theme} t @returns {Element} */
function without(v, t) {
  const { state } = v;
  if (state.kind === "no-repo" || state.kind === "no-beads") return line(t, "No beads here", t.dim);
  if (state.kind === "ready") return line(t, "No beads yet", t.dim);
  const stale = staleText(v);
  if (stale) return line(t, stale, t.error, retry(v, t, "retry")).id("side-stale").tooltip(errorText(v));
  if (state.kind !== "error") return line(t, "Reading beads…", t.dim);
  if (state.why === "no-bd") return line(t, "bd not found", t.error, retry(v, t, "retry"));
  return v_flex().h(84).flex_none().pt(6).pl(10).pr(4).overflow_hidden().border_t(1).border_color(t.border)
    .child(h_flex().h(24).flex_none().items_center().child(fill("Can't read beads", t.error, 14)).child(retry(v, t, "retry")))
    .child(div().id("side-error").h(48).pr(6).overflow_hidden().whitespace_normal().text_size(12).line_height("16px").text_color(t.muted)
      .tooltip(state.error).child(state.error));
}

/** @param {Beads} v @param {Theme} t @param {ReturnType<typeof sideLayout>["form"]} form @returns {Element[]} */
function header(v, t, form) {
  const { counts, columns } = v.view, stale = staleText(v);
  const open = press(h_flex().size(24).flex_none().items_center().justify_center().rounded(4), "side-open", "Open the board", () => openBoard(v))
    .tooltip("Open the board").hover((s) => s.bg(t.hover)).child(icon("open", t.dim));
  /** @param {Element} e */
  const old = (e) => e.child(cut(stale, t.error, 12).id("side-stale").tooltip(errorText(v))).child(retry(v, t, "retry"));
  const top = h_flex().flex_none().h(HEAD).pl(10).pr(6).gap(8).items_center().child(txt("Beads", t.foreground, 15).font_semibold()).child(div().flex_1());
  if (form === "tight") {
    top.child(h_flex().gap(9).children(GROUPS.map((k) => h_flex().gap(4).items_center()
      .child(glyph(k, t, 12, !columns[k].length)).child(mono(columns[k].length, !columns[k].length ? t.lane : k === "blocked" ? t.blocked : t.foreground)))));
  } else if (stale) old(top);
  else top.child(mono(`${counts.closed}/${counts.total}`, t.dim).id("side-count").tooltip(`${counts.closed} of ${counts.total} beads closed. Beads with children are not counted.`));
  top.child(open);
  return form === "tight" && stale ? [top, old(h_flex().h(LINE).flex_none().pl(10).pr(6).gap(8).items_center().justify_between())] : [top];
}

/** @param {Beads} v @param {Theme} t @returns {Element} */
function section(v, t) {
  const { columns } = v.view;
  const { form, blocked } = sideLayout(columns, { height: v.size.height, folded: v.folded, stale: v.state.kind === "stale" });
  const tight = form === "tight", n = columns.blocked.length;
  const box = v_flex().size_full().min_h(0).overflow_hidden().border_t(1).border_color(t.border).children(header(v, t, form));
  if (form === "short") {
    return box.children(GROUPS.map((k) => press(h_flex().h(LINE).flex_none().px(10).gap(7).items_center(), "link-" + k, `Show ${NAME[k]} on the board`, () => openBoard(v, { column: k }))
      .hover((s) => s.bg(t.hover)).child(glyph(k, t, 14, !columns[k].length))
      .child(fill(NAME[k], k === "blocked" && columns[k].length ? t.blocked : t.foreground))
      .child(mono(columns[k].length, columns[k].length ? t.foreground : t.lane)).child(icon("chev", t.dim, 12))));
  }
  const group = (/** @type {Group} */ k) => v_flex().flex_none().pb(END)
    .child(h_flex().h(LINE).flex_none().px(10).gap(7).items_center().child(txt(NAME[k], t.muted).font_medium()).child(mono(columns[k].length, t.dim)))
    .children(rows(v, k, t)).when(!columns[k].length, (e) => e.child(h_flex().h(EMPTY).flex_none().px(10).child(txt(NOTHING[k], t.dim))));
  const top = h_flex().h(tight ? LINE - 1 : LINE).flex_none().px(10).gap(7).items_center()
    .child(txt(NAME.blocked, n ? t.blocked : t.muted).font_medium()).child(mono(n, t.dim)).child(div().flex_1());
  const label = (v.folded ? "Show" : "Hide") + " blocked beads";
  const heading = n ? press(top, "fold", label, (cx) => v.fold(cx)).tooltip(label).hover((s) => s.bg(t.hover)).child(icon(v.folded ? "chev" : "down", t.dim, 12)) : top;
  // A height that changes right after the first draw keeps its old value, so the
  // guessed first layout and the measured one are two elements.
  const body = v_flex().id(v.measured ? "fold-body" : "fold-first").flex_none().h(blocked).when(tight, (e) => e.overflow_y_scroll()).when(!tight, (e) => e.overflow_hidden())
    .transition("height", FOLD).children(rows(v, "blocked", t));
  const last = v_flex().flex_none().when(tight, (e) => e.border_t(1).border_color(t.border)).when(!tight, (e) => e.pb(END)).child(heading).child(body)
    .when(!n && !v.folded && !tight, (e) => e.child(h_flex().h(EMPTY).flex_none().px(10).child(txt(NOTHING.blocked, t.dim))));
  if (!tight) return box.child(group("run")).child(group("ready")).child(last);
  return box.child(v_flex().id("side-scroll").flex_1().min_h(0).overflow_y_scroll().child(group("run")).child(group("ready"))).child(last);
}

/** What a rail cell lists on hover. @param {Beads} v @param {Group} k @param {Theme} t @returns {Element} */
function hoverCard(v, k, t) {
  const list = v.view.columns[k], shown = list.slice(0, HOVER), stale = staleText(v), ids = idWidth(v, shown);
  return v_flex().w(340).pt(4).pb(6).rounded(6).bg(t.surface).border_1().border_color(t.border).shadow_lg().font_family("Geist").text_color(t.foreground)
    .child(h_flex().h(LINE).px(10).gap(6).items_center()
      .when(Boolean(v.git.name), (e) => e.child(txt(v.git.name, t.foreground).font_medium()).child(txt("·", t.dim)))
      .child(fill(NAME[k], k === "blocked" && list.length ? t.blocked : t.foreground)).child(mono(list.length, t.dim)))
    .when(Boolean(stale), (e) => e.child(h_flex().h(LINE).pl(10).pr(6).items_center()
      .child(fill(stale, t.error, 12).id("stale-" + k).tooltip(errorText(v))).child(retry(v, t, "retry-" + k))))
    .children(shown.map((b) => row(v, b, k, t, "hover-" + k, ids)))
    .when(!list.length, (e) => e.child(h_flex().h(EMPTY).px(10).child(txt(NOTHING[k], t.dim))))
    .when(list.length > HOVER, (e) => e.child(h_flex().h(EMPTY).px(10).items_center().child(txt(`${list.length - HOVER} more on the board`, t.dim))));
}

/** @param {Beads} v @param {Theme} t @returns {Element} */
function rail(v, t) {
  const error = errorText(v), stale = staleText(v);
  const box = v_flex().size_full().min_h(0).overflow_hidden().items_center().border_t(1).border_color(t.border);
  if (error) {
    const label = [stale ?? "Can't read beads", error, "Click to read again"].join("\n");
    box.child(press(h_flex().w(40).h(LINE).flex_none().items_center().justify_center().rounded(6), "rail-error", label, (cx) => v.refresh(cx))
      .tooltip(label).hover((s) => s.bg(t.hover)).child(icon("bang", t.error, 16)));
  }
  if (!v.view?.counts.total) return box;
  return box.child(div().h(4).flex_none()).children(GROUPS.map((k) => {
    const list = v.view.columns[k], n = list.length, urgent = list.some((b) => b.priority === 0);
    const cell = press(v_flex().w(40).h(urgent ? 64 : 48).flex_none().items_center().justify_center().gap(3).rounded(6), "rail-" + k,
      [`${NAME[k]} ${n}`, urgent && "has a P0", stale].filter(Boolean).join(", "), () => openBoard(v, { column: k }))
      .hover((s) => s.bg(t.hover)).child(glyph(k, t, 18, !n)).child(mono(n, !n ? t.lane : k === "blocked" ? t.blocked : t.foreground))
      .when(urgent, (e) => e.child(mono("P0", t.error).font_medium()));
    return HoverCard.new("rail-card-" + k).anchor("left_center").open_delay(250).close_delay(120).trigger(cell).content(hoverCard(v, k, t));
  }));
}

/** @param {Beads} v @param {Context} _cx @param {Theme} t @returns {Element} */
export function sidebar(v, _cx, t) {
  if (v.size.width < RAIL) return rail(v, t);
  return v.model?.snap.beads.length ? section(v, t) : without(v, t);
}
