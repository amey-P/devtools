// Holding the reading place while the text changes width, and handing it to the window that replaces a floating one.
// `v` is the review (reader.js), which keeps the state and decides when to go wide.
/** @import { Block } from "./types"
 *  @import { AsyncContext, Context } from "gpui-kit"
 *  @import { Reader } from "./reader.js" */
import { motionNow } from "./kit.js";
import { fileKey, openReviewWindow, openWindow, replyKey } from "./spool.js";

/** A place in the document: `part` (0 to 1) of the way down one of its rows. `src`: the block's text, to find it again.
 *  @typedef {{ row: "head" | number, part: number, src?: string }} Spot */
/** What a floating review hands to the window that replaces it, wide or back to normal: whatever isn't on disk.
 *  `page`: the linked page shown, with the pages Back goes to (the first is the review's own, without its blocks).
 *  @typedef {{ wide: boolean, spot: Spot | null, side: string | null, sideTab: string, selected: string | null, target: string | null, replyTo: string | null,
 *    seq: number, lastSent: any, text: string | null, replyAt: number | null, replySource: string | null,
 *    page: { file: string, serial: number, blocks: Block[], back: { file: string | null, savedBlocks: Block[] }[] } | null }} Carried */

/** The text getting wider, or narrower again. @type {import("gpui-shell").TransitionPolicy} */
export const WIDEN = { duration: 180, easing: "ease-out" };
/** How long the document's rows must have kept their heights before it counts as laid out, and how long that may take. */
export const QUIET_MS = 80;
const SETTLE_MS = 1000;

/** The page and the place the replaced window was showing, over the content just loaded. @param {Reader} v @param {Carried} from */
export function takeUp(v, { page, spot }) {
  if (page) {
    v.mainEntry = { ...page.back[0], savedBlocks: v.blocks };
    for (const e of [v.mainEntry, ...page.back.slice(1)]) v.hops.push(e);
    v.hopFile = page.file;
    v.pageSerial = page.serial;
    v.blocks = page.blocks;
  }
  if (!spot) return;
  // The file may have changed meanwhile: the block with that text, else the one now in its place.
  const row = spot.row === "head" || v.blocks[spot.row]?.src === spot.src ? spot.row : v.blocks.findIndex((b) => b.src === spot.src);
  if (row !== "head" && !v.blocks.length) return;
  v.held = { ...spot, row: row === -1 ? Math.min(/** @type {number} */ (spot.row), v.blocks.length - 1) : row, quiet: 0 };
}

/** The document area has a new width: redraws when that changes what the wide button can do. @param {Reader} v @param {number} width @param {Context} cx */
export function docSized(v, width, cx) {
  const was = fills(v);
  v.docWidth = width;
  if (fills(v) !== was) cx.notify();
}

/** Whether a pane's text is as wide as it gets, wide or not. @param {Reader} v */
export function fills(v) { return !v.floating && !v.wide && v.docWidth > 0 && v.textWidth(v.docWidth, true) <= v.textWidth(v.docWidth, false); }

/** Opens the window that replaces this one. False when the review moved on while its notes were being saved, or when this
 *  window went and no other came (openWindow has said so).
 *  @param {Reader} v @returns {Promise<boolean>} */
export async function reopen(v) {
  // The next window reads the notes and the settings from disk, so they must be there first.
  const left = await v.saved();
  if (left) throw new Error(`your ${left.what} couldn't be saved first (${left.why})`);
  if (!v.canWiden || v.wideWaits) return false;
  const from = carried(v), at = { pane: v.pane, tab: v.tab };
  v.replaced = true; // Herdr may close this one before the call returns
  const opened = v.launch ? openWindow(v.launch.kind === "file" ? fileKey(v.launch.file) : replyKey(v.tab), { ...v.launch, ...at }, v.cfg, { from }) : await openReviewWindow(v.id, v.req, v.cfg, { ...at, from });
  if (opened === null) return false;
  if (!opened) throw new Error("Herdr opened no window");
  return true;
}

/** @param {Reader} v @returns {Carried} */
export function carried(v) {
  /** @type {{ file: string | null, savedBlocks: Block[] }[]} */
  const back = [];
  while (v.hops.depth) back.unshift(v.hops.pop());
  for (const e of back) v.hops.push(e);
  return { wide: !v.wide, spot: spot(v), side: v.side, sideTab: v.sideTab, selected: v.selected, target: v.target, replyTo: v.replyTo,
    seq: v.seq, lastSent: v.lastSent, text: v.liveFile || v.launch ? v.text ?? null : null,
    replyAt: v.replyAt ?? null, replySource: v.replySource ?? null,
    page: back.length ? { file: v.hopFile, serial: v.pageSerial, blocks: v.blocks, back: back.map((e, i) => (i ? e : { ...e, savedBlocks: [] })) } : null };
}

/** Switches in place: the width eases, and what is at the top of the view stays there.
 *  @param {Reader} v @param {Context | AsyncContext} cx */
export function widen(v, cx) {
  const room = v.docScroll.viewport_size().width, from = v.textWidth(room), going = v.easing;
  const at = v.held ?? spot(v), m = motionNow();
  v.wide = !v.wide;
  const to = v.textWidth(room);
  const time = !m.reduced && room > 0 && (going || from !== to) ? m.wait(WIDEN.duration) + 40 : 0;
  v.easing = null;
  if (time) {
    // Switched back on its way: it turns round from where it is.
    const e = v.easing = { from, to, on: !!going?.on };
    cx.timer.after(16, (cx) => { e.on = true; cx.notify(); });
    cx.timer.after(time, (cx) => { if (v.easing === e) { v.easing = null; cx.notify(); } });
  }
  v.held = at && { ...at, quiet: 0 };
  if (v.held) settle(v, cx, time + QUIET_MS);
  cx.notify();
}

/** What is at the top of the view; null at the top of the document. @param {Reader} v @returns {Spot | null} */
export function spot(v) {
  const y = v.docScroll.offset().y;
  if (!(y > 0)) return null;
  let top = 0;
  for (const row of v.rowKeys) {
    const height = v.near.tall(row);
    if (top + height > y && row !== "editor") return { row, part: (y - top) / height, src: row === "head" ? undefined : v.blocks[row]?.src };
    top += height;
  }
  return null;
}

/** Lets go of the held place once `ms` have passed and the rows have kept their heights for a moment.
 *  @param {Reader} v @param {Context | AsyncContext} cx @param {number} ms */
export function settle(v, cx, ms) {
  const held = v.held, end = Date.now() + ms + SETTLE_MS;
  held.quiet = Date.now() + ms;
  v.viewHeight = v.docScroll.viewport_size().height;
  const look = (/** @type {AsyncContext} */ cx) => {
    if (v.held !== held) { cx.notify(); return; } // something else was scrolled to
    const now = Date.now(), height = v.docScroll.viewport_size().height;
    if (height !== v.viewHeight) { v.viewHeight = height; held.quiet = Math.max(held.quiet, now + QUIET_MS); }
    // Not before it has been laid out once.
    const laid = height > 0 && v.near.heights[held.row] !== undefined;
    if (now < end && (now < held.quiet || !laid)) cx.timer.after(Math.max(16, Math.min(held.quiet, end) - now), look);
    else v.held = null;
    cx.notify();
  };
  cx.timer.after(ms, look);
}

/** A row of the document was laid out at a new height. @param {Reader} v @param {"head" | "editor" | number} row @param {number} height @param {Context} cx */
export function rowSized(v, row, height, cx) {
  v.near.sized(row, height);
  if (!v.held) return;
  v.held.quiet = Math.max(v.held.quiet, Date.now() + QUIET_MS);
  v.viewHeight = v.docScroll.viewport_size().height;
  cx.notify(); // it may have moved the held place: scroll again
}

/** The document isn't shown yet: a window that replaced another is still finding its place. @param {Reader} v */
export function arriving(v) { return !!v.from && (v.status === "loading" || !!v.held); }
