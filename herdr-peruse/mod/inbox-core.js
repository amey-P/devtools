// The inbox's rules as pure functions (no herdr, gpui or fs): what's in the queue, its order, filters, counts, where
// the selection goes, and how what's on disk now joins what's on screen. inbox.js only draws the result.
//
// Records in: spool.js readReview()'s, with `live` set by the caller, plus `who` (agent name) and `where`
// ("space › tab") for search, and `silent`: its terminal runs, but no agent in it reports to Herdr.
//
// Items out (QueueItem): the newest record of a version group, plus
//   key        the group's identity, stable across versions: select by it
//   versions   how many records the group has
//   members    all of them, newest first
//   section    "needs" | "done": the heading the row goes under. Draw rows in array order with a heading where it
//              changes; don't derive it from needsYou, which differs for a row holding its place.
// and, only from mergeArrivals:
//   newer      a later version's item, offered but not swapped in: this item is still the version that was on screen
//   removed    (selected) its record left the queue (deleted from disk, or aged out); it needs nothing
//   fate       (selected) "removed" | "replaced" | "answered": what happened to it, for Detail.update
//   slot       internal: the sort position it holds
//
// mergeArrivals(shown, latest, { hold, selected }) -> { items, held, unshown }
//   shown: the last call's `items` ([] at first); latest: buildQueue() of the disk now; selected: the selected key.
//   items: what to draw. held: new requests kept back. unshown: the N of "N new" (held plus items with `newer`);
//   showing them is another call with hold: false. Nothing is held while nothing shown needs you, except that the
//   selected item is never swapped for another version on its own. Call it again when the selection moves, so the
//   row that was holding its place settles.
import { reviewGroupKey } from "./review-key.js";

/** @import { ReviewRecord, ReviewRequest, ReviewState } from "./types" */
/** @typedef {ReviewRecord & { who?: string; where?: string; silent?: boolean }} InboxRecord */
/** @typedef {[rank: number, time: number]} Slot */
/** @typedef {InboxRecord & { key: string; versions: number; members: InboxRecord[]; section: "needs" | "done";
 *    newer?: QueueItem; removed?: boolean; fate?: "removed" | "replaced" | "answered"; slot?: Slot }} QueueItem */

const WEEK = 7 * 86400e3;
export const FILTERS = [["all", "All"], ["docs", "Docs"], ["plan", "Plans"], ["ask", "Asks"], ["choice", "Decisions"]];
/** @type {ReviewState[]} */
const DECIDED = ["approved", "changes", "answered", "clarify", "sent", "read", "dismissed"];

/** Documents to read: what agents published (doc), files the person opened, and send-mode asks.
 *  @param {Pick<ReviewRequest, "kind" | "mode">} req @returns {boolean} */
export const isDoc = (req) => req.kind === "doc" || req.kind === "file" || (req.kind === "ask" && req.mode === "send");

/** The icon for what a review is. @param {Pick<ReviewRequest, "kind" | "mode">} req */
export const iconOf = (req) => (isDoc(req) ? "doc" : req.kind === "choice" ? "decision" : (req.kind ?? "plan") === "plan" ? "plan" : "ask");

/** Pending oldest first, then drafts and unread oldest first, then resolved newest first.
 *  @param {InboxRecord} r @returns {Slot} */
const place = (r) => r.needsYou ? [r.state === "pending" ? 0 : 1, r.req.created] : [2, -r.at];
/** @param {Slot} slot @returns {"needs" | "done"} */
const sectionOf = (slot) => slot[0] < 2 ? "needs" : "done";
/** @param {QueueItem} a @param {QueueItem} b @returns {number} */
const inOrder = (a, b) => {
  const x = a.slot ?? place(a), y = b.slot ?? place(b);
  return x[0] - y[0] || x[1] - y[1] || a.id.localeCompare(b.id);
};

/** @param {InboxRecord[]} records @param {number} now @returns {QueueItem[]} */
export function buildQueue(records, now) {
  /** @type {Map<string, InboxRecord[]>} */
  const groups = new Map();
  for (const record of records) {
    const r = { ...record };
    // Waiting, but its agent is gone (killed without cleaning up): nothing will read a decision.
    if (r.state === "pending" && !r.live) { r.state = "orphaned"; r.needsYou = false; }
    const key = reviewGroupKey(r.req);
    const g = groups.get(key);
    if (g) g.push(r);
    else groups.set(key, [r]);
  }
  /** @type {QueueItem[]} */
  const items = [];
  for (const [key, members] of groups) {
    members.sort((a, b) => b.req.created - a.req.created || a.id.localeCompare(b.id));
    const top = members[0];
    if (top.needsYou || now - top.at < WEEK) items.push({ ...top, key, versions: members.length, members, section: sectionOf(place(top)) });
  }
  return items.sort(inOrder);
}

/** @param {QueueItem} item @param {string} filter @param {string} [query] @returns {boolean} */
export function matches(item, filter, query = "") {
  const kind = item.req.kind ?? "plan";
  if (filter === "docs" ? !isDoc(item.req) : filter !== "all" && (kind !== filter || isDoc(item.req))) return false;
  const q = query.trim().toLowerCase();
  return !q || [item.req.title, item.who, item.where].some((s) => !!s && s.toLowerCase().includes(q));
}

/** The header's numbers cover everything that needs you; `filters` counts what each filter would show for `query`.
 *  @param {QueueItem[]} items @param {string} [query]
 *  @returns {{ decisions: number; drafts: number; unread: number; filters: Record<string, number> }} */
export function counts(items, query = "") {
  /** @param {ReviewState} state */
  const needing = (state) => items.filter((x) => x.needsYou && x.state === state).length;
  return {
    decisions: needing("pending"), drafts: needing("draft"), unread: needing("open"),
    filters: Object.fromEntries(FILTERS.map(([f]) => [f, items.filter((x) => matches(x, f, query)).length])),
  };
}

/** The key to select among `visible`. @param {string | null} prevKey @param {QueueItem[]} visible @returns {string | null} */
export function resolveSelection(prevKey, visible) {
  const item = visible.find((x) => x.key === prevKey) ?? visible.find((x) => x.needsYou) ?? visible[0];
  return item?.key ?? null;
}

/** The next item after `key` that needs you, wrapping once; from the top when `key` isn't there.
 *  @param {string | null} key @param {QueueItem[]} visible @returns {QueueItem | null} */
export function nextWaiting(key, visible) {
  const from = visible.findIndex((x) => x.key === key);
  for (let n = 1; n <= visible.length; n++) {
    const item = visible[(from + n) % visible.length];
    if (item.needsYou && item.key !== key) return item;
  }
  return null;
}

/** See the top of this file.
 *  @param {QueueItem[]} shown @param {QueueItem[]} latest @param {{ hold?: boolean; selected?: string | null }} [opts]
 *  @returns {{ items: QueueItem[]; held: QueueItem[]; unshown: number }} */
export function mergeArrivals(shown, latest, { hold = true, selected = null } = {}) {
  const next = new Map(latest.map((x) => [x.key, x]));
  /** The shown version as it is on disk now. @param {QueueItem} s */
  const current = (s) => next.get(s.key)?.members.find((m) => m.id === s.id);
  const holding = hold && shown.some((s) => current(s)?.needsYou);
  /** @type {QueueItem[]} */
  const items = [];
  for (const s of shown) {
    const top = next.get(s.key);
    next.delete(s.key);
    const sel = s.key === selected;
    const now = top?.members.find((m) => m.id === s.id);
    const later = !!top && top.id !== s.id && top.req.created >= s.req.created;
    const keep = sel ? (now ? hold && top.id !== s.id : hold || !later) : holding && !!now && later && top.needsYou;
    if (!keep && !top) continue;
    /** @type {QueueItem} */
    let item = top;
    if (keep) {
      item = now ? { ...now, key: s.key, versions: top.versions, members: top.members, section: s.section }
        : { ...s, needsYou: false, removed: true, newer: undefined, fate: undefined };
      if (later) item.newer = top;
    }
    // The selected row, and one whose newer version waits, stay where they are.
    if (keep || (sel && top.id === s.id)) {
      item = { ...item, slot: s.slot ?? place(s) };
      item.section = sectionOf(item.slot);
    }
    if (sel) {
      const fate = item.removed ? "removed" : item.newer || item.state === "replaced" ? "replaced"
        : !item.needsYou && (s.needsYou || s.fate === "answered") && DECIDED.includes(item.state) ? "answered" : undefined;
      item = { ...item, fate };
    }
    items.push(item);
  }
  /** @type {QueueItem[]} */
  const held = [];
  for (const x of next.values()) (holding && x.needsYou ? held : items).push(x);
  return { items: items.sort(inOrder), held, unshown: held.length + items.filter((x) => x.newer).length };
}
