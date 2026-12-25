// The detail panel's controls that change a bead: priority, claim, close, reopen, paste.
import { h_flex, v_flex, Input } from "gpui-base";
import { div } from "gpui-kit";
import { plural } from "./git/ui.js";
import { askClose, cancelClose, confirmClose, locked, write, writing } from "./actions.js";
import { pasteBead, pasteTarget } from "./paste.js";
import { button, ease, press, swallow, txt, cut, waitText } from "./ui.js";

/** @import { Context, Element } from "gpui-kit" */
/** @import { Theme } from "./git/types" */
/** @import { Bead } from "./types" */
/** @typedef {import("./main.js").default} Beads */

const REASON = 62;
const FOLD = /** @type {const} */ ({ duration: 150, easing: "ease-out" });

/** @param {Beads} v @param {Bead} bead @param {Theme} t */
function priorities(v, bead, t) {
  const no = locked(v), off = Boolean(no) || bead.status === "closed";
  const row = h_flex().flex_none().h(28).items_center().rounded(5).border_1().border_color(v.prefix?.id === bead.id ? t.accent : t.border);
  for (const p of [0, 1, 2, 3, 4]) {
    const on = bead.priority === p;
    const label = txt("P" + p, on ? (p ? t.foreground : t.error) : t.dim, 12).font_family("Geist Mono");
    const id = `pri-${p}-${bead.id}`;
    const cell = h_flex().w(32).h(26).flex_none().items_center().justify_center().rounded(4).when(on, (e) => e.bg(t.selected)).child(label);
    if (off) row.child(cell.id(id).when(!on, (e) => e.opacity(0.5)).tooltip(no ?? "Closed").on_mouse_down("left", swallow));
    else if (on) row.child(cell.id(id).on_mouse_down("left", swallow));
    else row.child(press(cell, id, `Set priority P${p}`, (cx) => write(v, cx, "priority", bead.id, p)).tooltip(`Set priority P${p}  (p ${p})`).hover((s) => s.bg(t.hover)));
  }
  return h_flex().child(row);
}

/** @param {Beads} v @param {Bead} bead @param {Element} copy @param {Theme} t */
function actions(v, bead, copy, t) {
  const no = locked(v), off = Boolean(no), parent = v.model.isParent(bead.id), column = v.model.columnOf(bead.id);
  const { id } = bead, row = h_flex().flex_none().gap(6).flex_wrap().items_center();
  if (v.closing === bead.id) {
    const blank = !v.reason.value().trim(), busy = Boolean(writing());
    return row.child(button("close-confirm-" + id, busy ? "Writing…" : "Confirm close", t, (cx) => confirmClose(v, cx),
      { main: true, off: off || blank, tip: no ?? (blank ? "Write a reason first" : "Enter") }))
      .child(button("close-cancel-" + id, "Cancel", t, (cx) => cancelClose(v, cx), { off: busy, tip: "Esc" }));
  }
  if (bead.status === "closed") row.child(button("reopen-" + id, "Reopen", t, (cx) => write(v, cx, "reopen", id), { main: true, off, tip: no ?? "Reopen" }));
  else {
    if (column === "ready") row.child(button("claim-" + id, "Claim", t, (cx) => write(v, cx, "claim", id), { main: true, off, tip: no ?? "c" }));
    row.child(button("close-bead-" + id, parent ? "Close epic…" : "Close…", t, (cx) => askClose(v, id, cx), { main: parent || column === "run", off, tip: no ?? "x" }));
  }
  const to = pasteTarget(v);
  if (to) {
    row.child(button("paste-" + id, "Paste into " + to.name, t, (cx) => pasteBead(v, id, cx), { icon: "prompt",
      tip: `${to.title ? `To: ${to.title}\n` : ""}Pastes the ID and title, without Enter.\nReplaces the clipboard.  (i)` }));
  }
  return row.child(copy);
}

/** @param {Beads} v @param {Theme} t */
const field = (v, t) => h_flex().id("reason").h(28).w_full().flex_none().px(8).items_center().rounded(5).border_1().border_color(v.reasoning ? t.accent : t.border)
  .on_mouse_down("left", swallow)
  .child(Input.new(v.reason).flex_1().min_w(0).h(26).text_size(13).text_color(t.foreground));

/** Always mounted, so that its height has something to move from. @param {Beads} v @param {Bead} bead @param {Theme} t */
function reason(v, bead, t) {
  const on = v.closing === bead.id, box = ease(v_flex().id("reason-box").w_full().h(on ? REASON : 0).flex_none().overflow_hidden(), "height", FOLD);
  if (!on) return box;
  const open = v.model.children(bead.id).filter((b) => b.status !== "closed").length, wait = v.model.waiting(bead.id)?.kind === "beads" ? waitText(v.model, bead) : "";
  const hint = wait ? wait + ". bd will refuse." : open ? `${plural(open, "bead")} in it still open. bd will refuse.` : "The reason is kept with the bead";
  return box.child(v_flex().w_full().h(REASON).flex_none().pt(8).gap(4).child(field(v, t)).child(cut(hint, wait || open ? t.blocked : t.dim, 12)));
}

/** The field of a bead that bd lost while the reason was typed. It keeps the keyboard until Esc. @param {Beads} v @param {string} id @param {Theme} t */
export const lostField = (v, id, t) => v_flex().flex_none().p(14).gap(9)
  .child(txt(`${id} is no longer in bd`, t.error).font_medium()).child(field(v, t))
  .child(h_flex().child(button("close-cancel-" + id, "Cancel", t, (cx) => cancelClose(v, cx), { tip: "Esc" })));

/** @param {Beads} v @param {Bead} bead @param {(cx: Context) => void} blockers @param {Theme} t */
function trouble(v, bead, blockers, t) {
  const x = v.trouble;
  if (x?.id !== bead.id) return null;
  const buttons = h_flex().flex_none().gap(6), open = v.model.children(bead.id).find((b) => b.status !== "closed");
  if (x.kind === "blocked" && v.model.waiting(bead.id)) buttons.child(button("view-blockers", "View blockers", t, blockers));
  if (x.kind === "children" && open) buttons.child(button("view-open", "View open beads", t, (cx) => v.open(open.id, cx)));
  buttons.child(button("dismiss", "Dismiss", t, () => { v.trouble = null; v.result = null; }));
  return v_flex().id("trouble").flex_none().w_full().mt(6).px(10).py(8).gap(7).rounded(5).bg(t.surface).border_1().border_color(t.error)
    .child(txt(x.head, t.error).font_medium())
    .child(v_flex().id("trouble-text").w_full().max_h(136).overflow_y_scroll().children(x.text.split("\n").map((line) =>
      div().w_full().flex_none().whitespace_normal().text_size(12).line_height("16px").font_family("Geist Mono").text_color(t.foreground).child(line))))
    .child(buttons);
}

/**
 * @param {Beads} v @param {Bead} bead @param {Element} copy the button that copies the ID
 * @param {(cx: Context) => void} blockers goes to what the bead waits on @param {Theme} t @returns {Element[]}
 */
export function editing(v, bead, copy, blockers, t) {
  const box = v_flex().w_full().child(actions(v, bead, copy, t)).child(reason(v, bead, t)), said = trouble(v, bead, blockers, t);
  return [priorities(v, bead, t), said ? box.child(said) : box];
}
