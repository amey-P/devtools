// Arrival routing: where a review that arrives on its own goes. Pure helpers, no imports, so Node can test them
// alongside the mod (main.js) and the bridge. The rule under "auto": a waiting review opens as soon as the person is
// in its workspace (its exact space id); every other one waits on the pill. Arrival and switching workspaces are the
// same event (pill.js openDue). A request without req.space is never due, so it waits on the pill.

/** Valid window.arrive values. */
export const ARRIVALS = ["auto", "pill", "open", "inbox"];
/** What an arrival does: a toast and the inbox, open at once, or wait (on the pill, until it is due). */
export const ACTIONS = ["inbox", "open", "wait"];
/** What a press on a waiting review targets: the review's own place (`origin`), or here where the person is. */
export const TARGETS = ["origin", "here"];

/** What the launcher does for arrival setting `arrive`. auto, pill and any unknown value wait.
 *  @param {string | null | undefined} arrive
 *  @returns {"inbox" | "open" | "wait"} */
export function arriveAction(arrive) {
  return arrive === "inbox" || arrive === "open" ? arrive : "wait";
}

/** Waiting reviews to open now: under auto (or an unknown value), those from the focused workspace `space`.
 *  @template {{ req?: { space?: string | null } | null }} R
 *  @param {string | null | undefined} arrive @param {R[]} waiting @param {string | null | undefined} space
 *  @returns {R[]} */
export function dueHere(arrive, waiting, space) {
  const auto = arrive === "auto" || !ARRIVALS.includes(/** @type {string} */ (arrive));
  return auto && space ? waiting.filter((r) => r?.req?.space === space) : [];
}

/** What a press on a waiting review does: a left press goes to the review (`origin`), a right press opens it here,
 *  where the person is (`here`). Any other button (middle, back, forward) does nothing.
 *  @param {string | null | undefined} button
 *  @returns {"origin" | "here" | null} */
export function clickTarget(button) {
  if (button === "left") return "origin";
  if (button === "right") return "here";
  return null;
}

/** The notch's geometry in px: the single source for the window and everything drawn in it (pill.js). `width` and
 *  `header` are the collapsed shape, `openWidth` the expanded one; `shoulder` is the concave piece beside the top
 *  edge; `window` is the overlay's fixed width: the widest shape, its two shoulders and 2px each side for the
 *  expand spring's overshoot. */
export const NOTCH = Object.freeze({
  width: 340, openWidth: 400, header: 36, row: 34, cap: 6, bottom: 8, shoulder: 12, radius: 18, window: 428,
});

/** The notch's shape: `width` × `height`, and `body`, the height under the header that rows (or a card) fill.
 *  Collapsed is the header alone. Expanded is one row per item, capped at NOTCH.cap (the rest scroll). `card`:
 *  the height of a card that takes the rows' place (it includes its own bottom padding), else null.
 *  @param {number} count @param {boolean} expanded @param {number | null} [card]
 *  @returns {{ width: number, height: number, body: number }} */
export function notchSize(count, expanded, card = null) {
  if (card !== null) return { width: NOTCH.openWidth, height: NOTCH.header + card, body: card };
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (!expanded || n === 0) return { width: NOTCH.width, height: NOTCH.header, body: 0 };
  const body = Math.min(n, NOTCH.cap) * NOTCH.row;
  return { width: NOTCH.openWidth, height: NOTCH.header + body + NOTCH.bottom, body };
}

/** The tallest a card's body may be in a Herdr window `windowHeight` px tall; past it the card scrolls.
 *  @param {number} windowHeight @returns {number} */
export const cardMax = (windowHeight) => Math.max(120, Math.floor(windowHeight) - NOTCH.header - 40);

/** The overlay's left edge that centres it in a Herdr window `windowWidth` px wide.
 *  @param {number} windowWidth @returns {number} */
export const notchLeft = (windowWidth) => Math.max(0, Math.round((windowWidth - NOTCH.window) / 2));

/** A notch whose beat is this old has gone without saying. */
export const STALE_MS = 1500;

/** Whether the launcher can leave an arrival to the notch that is up. One that is retracting may close before it sees
 *  the arrival, so it doesn't count: a new one is opened under the same key.
 *  @param {{ closed: boolean, age: number, closing: boolean }} n `age`: ms since its last beat */
export const isLive = ({ closed, age, closing }) => !closed && !closing && age < STALE_MS;

/** The retraction under way. Each has its own token, so the timer of one that was cancelled closes nothing. */
export class Retraction {
  constructor() {
    /** @type {object | null} */
    this.token = null;
  }
  get active() { return this.token !== null; }
  /** @returns {object} */
  start() { return (this.token = {}); }
  cancel() { this.token = null; }
  /** @param {object} token */
  current(token) { return this.token === token; }
}

/** Display names by agent app (same as ui.js AGENT_NAMES; duplicated here because arrival.js has no imports).
 *  @type {Record<string, string | undefined>} */
const AGENT_NAMES = { claude: "Claude Code", "claude-code": "Claude Code", pi: "pi", codex: "Codex" };
/** Kind names for a pill row. @type {Record<string, string | undefined>} */
const KIND_NAMES = { plan: "Plan", choice: "Decision", doc: "Document", ask: "Ask", file: "File", reply: "Reply" };

/** Waiting reviews for the pill: records that still need the person (filtering `needsYou` when it is present),
 *  newest first by req.created. Does not mutate `records`.
 *  @param {Array<{ needsYou?: boolean, req?: { created?: number } }> | null | undefined} records
 *  @returns {Array<any>} */
export function pillItems(records) {
  return (Array.isArray(records) ? records.slice() : [])
    .filter((r) => r && (r.needsYou === undefined || r.needsYou))
    .sort((a, b) => (Number(b?.req?.created) || 0) - (Number(a?.req?.created) || 0));
}

/** A row label for a waiting review: agent + kind, plus `space › tab` from req.parent when present.
 *  @param {any} req
 *  @returns {string} */
export function pillLabel(req) {
  const parent = req?.parent;
  const who = AGENT_NAMES[req?.agent] ?? AGENT_NAMES[parent?.app] ?? "An agent";
  const kind = KIND_NAMES[req?.kind] ?? "Review";
  const where = [parent?.space_name, parent?.tab_name].filter(Boolean).join(" › ");
  return where ? `${who} · ${kind} · ${where}` : `${who} · ${kind}`;
}
