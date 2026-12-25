// Lists whose rows open and close natively when a read moves beads. Used by the
// sidebar and the board.
//
// Every row sits in a slot with a set height, because only a set height can
// have a transition. A leaving slot stays mounted at 0, clipped, until a later
// draw. An arriving slot is mounted at 0, since a first appearance has no
// transition, and opens when its content reports its first layout.
import { v_flex } from "gpui-base";
import { ease } from "./ui.js";

/** @import { Element } from "gpui-kit" */
/** @import { Bead, Filter, Model } from "./types" */
/** @typedef {import("./main.js").default} Beads */
/** @typedef {{ bead: Bead, height: number }} Row */
/** @typedef {{ kind: "arrive" } | { kind: "leave", row: Row, after: string | null }} Move */
/** @typedef {{ model: Model, filter: Filter, limit: number, rows: Row[], moves: Map<string, Move>, at: number }} Drawn */

const SLOT = /** @type {const} */ ({ duration: 140, easing: "ease-out" });
/** A little longer than the transition. */
const DONE = 150;
const MOST = 4;

/**
 * What came and went between two lists; empty when more than MOST did.
 * @param {Row[]} before @param {Row[]} after @returns {Map<string, Move>}
 */
export function diff(before, after) {
  /** @type {Map<string, Move>} */
  const moves = new Map();
  const old = new Set(before.map((r) => r.bead.id)), now = new Set(after.map((r) => r.bead.id));
  before.forEach((row, i) => { if (!now.has(row.bead.id)) moves.set(row.bead.id, { kind: "leave", row, after: before[i - 1]?.bead.id ?? null }); });
  for (const { bead } of after) if (!old.has(bead.id)) moves.set(bead.id, { kind: "arrive" });
  return moves.size > MOST ? new Map() : moves;
}

/**
 * The rows to draw, leaving ones back in their old place.
 * @param {Row[]} rows @param {Map<string, Move>} moves
 * @returns {{ bead: Bead, height: number, full: number, arriving: boolean }[]}
 */
export function place(rows, moves) {
  const out = rows.map(({ bead, height }) => {
    const arriving = moves.get(bead.id)?.kind === "arrive";
    return { bead, height: arriving ? 0 : height, full: height, arriving };
  });
  for (const move of moves.values()) {
    if (move.kind !== "leave") continue;
    const at = move.after ? out.findIndex((r) => r.bead.id === move.after) : -1;
    out.splice(at + 1, 0, { bead: move.row.bead, height: 0, full: move.row.height, arriving: false });
  }
  return out;
}

/**
 * A list's rows, in slots.
 * @param {Beads} v
 * @param {string} key the list's name, unique in this view
 * @param {Bead[]} items
 * @param {(bead: Bead) => number} heightOf the row's height, with the gap under it
 * @param {(bead: Bead) => Element} draw
 * @returns {Element[]}
 */
export function slots(v, key, items, heightOf, draw) {
  const rows = items.map((bead) => ({ bead, height: heightOf(bead) }));
  const last = v.lists.get(key), now = Date.now();
  // Only a new read moves rows: a filter or "Show more" just shows another list.
  const read = last && last.model !== v.model && last.filter === v.filter && last.limit === v.limit;
  const kept = last && !read && last.filter === v.filter && last.limit === v.limit && now - last.at < DONE;
  const moves = read ? diff(last.rows, rows) : kept ? last.moves : new Map();
  v.lists.set(key, { model: v.model, filter: v.filter, limit: v.limit, rows, moves, at: read ? now : last?.at ?? 0 });
  return place(rows, moves).map(({ bead, height, full, arriving }) => {
    const inner = v_flex().id(`in-${key}-${bead.id}`).w_full().h(full).flex_none().child(draw(bead));
    if (arriving) inner.on_size_change((_size, cx) => { if (moves.delete(bead.id)) cx.notify(); });
    // Its full height is part of the id: a card that wraps anew after a resize is
    // a new slot at once, not a move to animate.
    return ease(v_flex().id(`slot-${key}-${bead.id}-${full}`).w_full().h(height).flex_none().overflow_hidden(), "height", SLOT).child(inner);
  });
}
