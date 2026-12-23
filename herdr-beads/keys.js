// The board's keys, and the footer words about them. No key acts on the board
// while a menu or a text field has the keyboard.
import { askClose, cancelClose, confirmClose, introduced, locked, write, writing } from "./actions.js";
import { detailKey } from "./detail.js";
import { closeBoard } from "./header.js";
import { COLUMNS } from "./model.js";
import { pasteBead } from "./paste.js";
import { NARROW, step } from "./rows.js";
import { spotOf } from "./select.js";
import { clicks } from "./ui.js";

/** @import { Context, KeyEvent } from "gpui-kit" */
/** @typedef {import("./main.js").default} Beads */

/** The detail panel has the keys only while it is drawn: closing it elsewhere may leave `focus` behind. @param {Beads} v */
const inDetail = (v) => v.focus === "detail" && v.panel && Boolean(v.shown);

export const KEYS = [
  ["h j k l, arrows", "Move"], ["1 2 3 4", "In progress, Ready, Blocked, Closed"], ["/", "Search"], ["Tab", "Detail, and back"],
  ["Enter", "Open the detail"], ["c", "Claim a ready bead"], ["x", "Close, with a reason"], ["p, then 0 to 4", "Set the priority"],
  ["i", "Paste the ID and title into the terminal"], ["y", "Copy the ID"], ["r", "Read again"], ["?", "These keys"], ["Esc", "Back or close"],
];

/** Only keys that do something now. @param {Beads} v */
export function hints(v) {
  if (v.reasoning) return "Enter confirm · Esc cancel, the text is kept";
  if (v.typing) return "Enter keep · Esc back to the board";
  if (v.menu) return "Esc close";
  const bead = v.shown ? v.model?.byId.get(v.shown) : null;
  if (!bead) return "r refresh · ? keys";
  const can = locked(v) || bead.status === "closed" ? [] : [...(v.model.columnOf(bead.id) === "ready" ? ["c claim"] : []), "x close", "p priority"];
  const move = inDetail(v) ? ["j k links", "Tab columns", "Esc back"] : [...(v.size.width < NARROW ? [] : ["1–4 columns"]), "Tab detail"];
  return [...move, ...can, ...(can.length ? [] : ["y copy"]), "? keys"].join(" · ");
}

// ── p, then a digit ───────────────────────────────────────────────────────

/** Everything that must stay as it was at the `p`. @param {Beads} v */
const scene = (v) => JSON.stringify([v.shown, v.focus, v.panel, v.menu, v.typing, v.reasoning, v.closing, v.generation, clicks.n, v.handle.is_focused()]);

/** The bead a waiting `p` belongs to. Anything that happened since cancels it. @param {Beads} v @returns {string | null} */
export function pending(v) {
  if (v.prefix && (v.prefix.filter !== v.filter || v.prefix.at !== scene(v))) v.prefix = null;
  return v.prefix?.id ?? null;
}

/** @param {Beads} v @param {string} id */
function askPriority(v, id) {
  if (introduced(v)) return;
  const no = locked(v);
  if (no) v.say(no, { bad: true });
  else if (v.model.byId.get(id)?.status !== "closed") {
    v.result = null;
    v.prefix = { id, at: scene(v), filter: v.filter };
  }
}

// ── Keys ──────────────────────────────────────────────────────────────────

/** @type {Record<string, "left" | "right" | "up" | "down">} */
const WAYS = { h: "left", left: "left", j: "down", down: "down", k: "up", up: "up", l: "right", right: "right" };

/** @param {Beads} v @param {Context} cx */
function leaveSearch(v, cx) {
  v.search.blur();
  v.typing = false;
  v.handle.focus();
  cx.notify();
}

/** What Escape undoes, innermost first; with nothing left it closes the board. @param {Beads} v @param {Context} cx */
function back(v, cx) {
  const { epic, readyOnly, query } = v.filter;
  if (v.menu) v.menu = null;
  else if (v.closing) { if (!writing()) cancelClose(v, cx); }
  else if (v.panel && v.trouble && v.trouble.id === v.shown) { v.trouble = null; v.result = null; }
  else if (inDetail(v)) v.focus = "list";
  else if (epic || readyOnly || query) v.setFilter({ epic: null, readyOnly: false, query: "" }, cx);
  else closeBoard(v);
}

/** The keys that act on the bead shown, from the lists and from the detail. @param {Beads} v @param {string} key @param {Context} cx @returns {(() => void) | null} */
function edit(v, key, cx) {
  const id = v.shown;
  if (!id || !v.model?.byId.has(id)) return null;
  if (key === "c" && v.model.columnOf(id) === "ready") return () => write(v, cx, "claim", id);
  if (key === "x") return () => askClose(v, id, cx);
  if (key === "p") return () => askPriority(v, id);
  if (key === "i") return () => pasteBead(v, id, cx);
  if (key === "y") return () => { cx.write_to_clipboard(id); v.say("Copied " + id, { id }); };
  return null;
}

/** The key's action, or null when the board has none for it. @param {Beads} v @param {KeyEvent} e @param {Context} cx @returns {(() => void) | null} */
function action(v, e, cx) {
  const key = e.key, typed = e.key_char ?? key;
  if (typed === "?" || (key === "/" && e.modifiers?.shift)) return () => { v.menu = v.menu === "keys" ? null : "keys"; };
  if (key === "escape") return () => back(v, cx);
  // A menu has the keyboard: nothing behind it may move.
  if (v.menu) return null;
  // Shift makes another key of a letter.
  if (!e.modifiers?.shift) {
    const change = edit(v, key, cx);
    if (change) return change;
  }
  if (inDetail(v)) return key === "tab" ? () => { v.focus = "list"; } : null;
  if (key === "r") return () => v.refresh(cx);
  if (!v.view) return null;
  if (key === "/") return () => { v.search.focus(); v.typing = true; };
  const way = WAYS[key];
  if (way) {
    return () => {
      const id = step(v.view, v.sel, way, v.size.width < NARROW);
      if (id) v.select(id, cx, { reveal: true });
    };
  }
  const column = COLUMNS[Number(key) - 1];
  if (column) return () => v.jump(column, cx);
  if (!v.sel || !spotOf(v.view, v.sel)) return null;
  if (key === "tab" || key === "enter") return () => { v.showPanel(cx); v.focus = "detail"; };
  return null;
}

/** Main calls it for every key pressed while the window has the focus.
 * @param {Beads} v @param {KeyEvent} e @param {Context} cx */
export function boardKey(v, e, cx) {
  const field = v.typing || v.reasoning;
  // A held key repeats: moving may, a change must not, and it does not cancel a `p` either.
  if (e.is_held && !(field ? e.key !== "enter" && e.key !== "escape" : WAYS[e.key])) {
    if (!e.modifiers?.control && !e.modifiers?.alt && !e.modifiers?.platform) cx.stop_propagation();
    return;
  }
  const m = e.modifiers, waiting = pending(v);
  if (v.prefix) { v.prefix = null; cx.notify(); }
  if (m?.control || m?.alt || m?.platform) return;
  if (field) {
    if (e.key !== "escape" && e.key !== "enter") return;
    cx.stop_propagation();
    if (v.typing) leaveSearch(v, cx);
    // A menu opened with the mouse is in front of the field.
    else if (v.menu) { if (e.key === "escape") { v.menu = null; cx.notify(); } }
    else if (!v.closing) v.leaveReason();
    else if (e.key === "enter") confirmClose(v, cx);
    else cancelClose(v, cx);
    return;
  }
  if (waiting) {
    // Whatever the key is, it was the answer to `p`.
    cx.stop_propagation();
    if (!m?.shift && /^[0-4]$/.test(e.key)) write(v, cx, "priority", waiting, Number(e.key));
    return;
  }
  if (inDetail(v) && !v.menu && detailKey(v, e, cx)) { cx.stop_propagation(); return; }
  const act = action(v, e, cx);
  if (!act) return;
  cx.stop_propagation();
  act();
  cx.notify();
}
