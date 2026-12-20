// Which agents work in which worktree, and which worktree needs you first.
// Pure (no herdr imports, callers pass panes() and spaces()) so it can be tested in Node.
import { plural } from "./ui.js";
import { norm, samePath, within } from "./paths.js";

/** @import { WorktreeSummary } from "./types" */
/** @import { PaneInfo, SpaceInfo } from "herdr" */

/**
 * Agent terminals by the worktree their folder is in. Nested worktrees (a
 * `.worktrees/x` inside the main checkout) go to the deepest one. Only panes in
 * spaces on machine `on` count: the same path on another machine is another folder.
 * @param {string[]} paths the worktrees' folders
 * @param {PaneInfo[]} panes
 * @param {SpaceInfo[]} spaces
 * @param {string | null} on
 * @returns {Map<string, PaneInfo[]>} keyed by the path as given
 */
export function agentsByWorktree(paths, panes, spaces, on) {
  /** @type {Map<string, PaneInfo[]>} */
  const out = new Map();
  for (const p of paths) out.set(p, []);
  /** @type {Map<string, string | null>} */
  const machineOfTab = new Map();
  for (const s of spaces) for (const t of s.tabs) machineOfTab.set(t.id, s.machine ?? null);
  // Deepest first, so the first hit is the innermost worktree.
  const byDepth = [...paths].sort((a, b) => norm(b).length - norm(a).length);
  for (const p of panes) {
    if (!p.terminal || !p.cwd || !(p.status || p.program?.agent)) continue;
    if ((machineOfTab.get(p.tab) ?? null) !== (on ?? null)) continue;
    const hit = byDepth.find((w) => samePath(p.cwd, w) || within(p.cwd, w));
    if (hit) out.get(hit).push(p);
  }
  return out;
}

/** @param {import("./types").Status} status */
export function conflictSummary(status) {
  const files = status.conflicts;
  if (!files.length) return "";
  const paths = files.slice(0, 2).map(f => f.path).join(" · ");
  return plural(files.length, "conflict") + " · " + paths + (files.length > 2 ? ` +${files.length - 2}` : "");
}

/** @param {import("./types").Operation} operation */
export function operationLabel(operation) {
  return { merge: "Merge", rebase: "Rebase", "cherry-pick": "Cherry-pick", revert: "Revert", bisect: "Bisect" }[operation.op] + " in progress";
}

/** @param {WorktreeSummary} w */
export function stateLabel(w) {
  if (w.status?.conflicts.length) return plural(w.status.conflicts.length, "conflict");
  if (w.op) return operationLabel(w.op);
  if (w.error) return w.error;
  if (!w.status) return "Unknown";
  return w.status.changes.size ? `${w.status.changes.size} changed` : "Clean";
}

const priority = { conflict: 0, operation: 1, blocked: 2, unknown: 3, dirty: 4, ahead: 5, clean: 6 };

/** @param {WorktreeSummary} w @param {{ status: string | null }[]} agents @returns {keyof typeof priority} */
export function attention(w, agents) {
  if (w.status?.conflicts.length) return "conflict";
  if (w.op) return "operation";
  if (agents.some(a => a.status === "blocked")) return "blocked";
  if (w.error || !w.status) return "unknown";
  if (w.status.changes.size) return "dirty";
  if (w.base?.ahead) return "ahead";
  return "clean";
}

/** @param {WorktreeSummary[]} list @param {Map<string, { status: string | null }[]>} agents */
export function sortWorktrees(list, agents) {
  return list.map(w => ({ ...w, attention: attention(w, agents.get(w.path) ?? []) }))
    .sort((a, b) => priority[a.attention] - priority[b.attention] ||
      (b.tip?.at ?? 0) - (a.tip?.at ?? 0) || a.path.localeCompare(b.path));
}

/**
 * Totals for the overview header and the sidebar's summary row.
 * @param {{ path: string, dirty?: boolean | null, status?: import("./types").Status | null, op?: unknown, prunable: boolean }[]} list
 * @param {Map<string, { status: string | null }[]>} agents
 * @returns {{ count: number, dirty: number, conflicted: number, blocked: number, working: number }}
 */
export function totals(list, agents) {
  let dirty = 0, conflicted = 0, blocked = 0, working = 0;
  for (const w of list) {
    if (w.status ? w.status.changes.size > 0 : w.dirty) dirty++;
    conflicted += w.status?.conflicts.length ?? 0;
    for (const a of agents.get(w.path) ?? []) {
      if (a.status === "blocked") blocked++;
      else if (a.status === "working") working++;
    }
  }
  return { count: list.length, dirty, conflicted, blocked, working };
}
