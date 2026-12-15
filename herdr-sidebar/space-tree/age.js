// How long a blocked or done agent has waited. `since` is epoch milliseconds.

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

/** @param {string} status @param {number | null | undefined} since @param {number} now @returns {string | null} */
export function ageLabel(status, since, now) {
  if (status !== "blocked" && status !== "done") return null;
  if (since == null) return null;
  const ms = now - since;
  if (ms < MIN) return "now";
  if (ms < HOUR) return `${Math.floor(ms / MIN)}m`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h`;
  return `${Math.floor(ms / DAY)}d`;
}

// The longest wait in a tab: the oldest blocked agent, else the oldest done one.
/** @param {{status: string, since: number | null | undefined}[]} agents @param {number} now @returns {{status: "blocked" | "done", label: string} | null} */
export function tabWait(agents, now) {
  for (const status of /** @type {const} */ (["blocked", "done"])) {
    let oldest = null;
    for (const a of agents) {
      if (a.status !== status || a.since == null) continue;
      if (oldest == null || a.since < oldest) oldest = a.since;
    }
    if (oldest != null) {
      const label = ageLabel(status, oldest, now);
      if (label) return { status, label };
    }
  }
  return null;
}
