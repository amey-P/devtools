// Arrival routing: where a review that arrives on its own goes. Pure helpers, no imports, so Node can test them
// alongside the mod (main.js) and the bridge. A review is "here" only when its workspace id is exactly the focused
// workspace id; a request without req.space is never here, so older requests fall back to the pill safely.

/** Valid window.arrive values. */
export const ARRIVALS = ["auto", "pill", "open", "inbox"];
/** What an arrival does: the answer the launcher writes to meta.json (main.js runLauncher). */
export const ACTIONS = ["inbox", "pill", "open", "here"];
/** The same values named as what an arrival targets. */
export const TARGETS = ACTIONS;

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
