// Arrival routing: where a review that arrives on its own goes. Pure helpers, no imports, so Node can test them
// alongside the mod (main.js) and the bridge. A review is "here" only when its workspace id is exactly the focused
// workspace id; a request without req.space is never here, so older requests fall back to the pill safely.

/** Valid window.arrive values. */
export const ARRIVALS = ["auto", "pill", "open", "inbox"];
/** What an arrival does: the answer the launcher writes to meta.json (main.js runLauncher). */
export const ACTIONS = ["inbox", "pill", "open", "here"];
/** What a press on a waiting review targets: the review's own place (`origin`), or here where the person is. */
export const TARGETS = ["origin", "here"];

/** True when `req` came from the workspace the person is focused on: the exact space id, never a folder or cwd.
 *  A request without `space`, or a missing focus, is not here.
 *  @param {{ space?: string | null } | null | undefined} req
 *  @param {{ space?: string | null } | null | undefined} focused
 *  @returns {boolean} */
export function sameSpace(req, focused) {
  return !!req?.space && req.space === focused?.space;
}

/** What the launcher should do for arrival setting `arrive`: inbox, pill, open, or (for auto / an unknown value)
 *  here in the person's workspace, else the pill. `sameSpace` is sameSpace(req, focused()).
 *  @param {string | null | undefined} arrive
 *  @param {boolean} sameSpace
 *  @returns {"inbox" | "pill" | "open" | "here"} */
export function arriveAction(arrive, sameSpace) {
  if (arrive === "inbox") return "inbox";
  if (arrive === "pill") return "pill";
  if (arrive === "open") return "open";
  return sameSpace ? "here" : "pill";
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

/** The pill's width in px: the single source for the launcher (PILL.width) and pillHeight(). */
export const PILL_WIDTH = 340;
/** Collapsed pill height (the header bar). */
export const PILL_HEADER = 40;
/** Height of one unstacked row (row + gap). */
export const PILL_ROW = 34;
/** Most rows drawn before the expanded list scrolls. */
export const PILL_CAP = 6;
/** Bottom padding under the expanded rows. */
export const PILL_BOTTOM = 8;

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

/** Geometry for the pill overlay: width is always PILL_WIDTH (340). Collapsed is 40 (the header bar); expanded is
 *  the header plus one row per item, capped at PILL_CAP rows (extra items scroll inside the list).
 *  @param {number} count @param {boolean} expanded
 *  @returns {{ width: number, height: number }} */
export function pillHeight(count, expanded) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (!expanded || n === 0) return { width: PILL_WIDTH, height: PILL_HEADER };
  return { width: PILL_WIDTH, height: PILL_HEADER + Math.min(n, PILL_CAP) * PILL_ROW + PILL_BOTTOM };
}
