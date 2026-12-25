// Which agents work in which worktree, and which worktree needs you first.
// Pure (no herdr imports, callers pass panes() and spaces()) so it can be tested in Node.
import { compact, plural } from "./ui.js";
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

/** @param {import("./types").Status} status @param {boolean} [includeCount] */
export function conflictSummary(status, includeCount = true) {
  const files = status.conflicts;
  if (!files.length) return "";
  const paths = files.slice(0, 2).map(f => f.path).join(" · ");
  return (includeCount ? plural(files.length, "conflict") + " · " : "") + paths + (files.length > 2 ? ` +${files.length - 2}` : "");
}

/** @param {import("./types").Operation} operation */
export function operationLabel(operation) {
  return { merge: "Merge", rebase: "Rebase", "cherry-pick": "Cherry-pick", revert: "Revert", bisect: "Bisect" }[operation.op] + " in progress";
}

/** @param {import("./types").Status | null} status @param {import("./types").Operation | null} operation */
export function railMark(status, operation) {
  if (status?.conflicts.length) return "!" + compact(status.conflicts.length);
  if (operation) return operation.op[0].toUpperCase();
  if (!status) return "?";
  return status.changes.size ? compact(status.changes.size) : "✓";
}

/** @param {import("./types").Status} status */
export function checkoutLabel(status) {
  if (status.conflicts.length) return plural(status.conflicts.length, "conflict");
  return status.changes.size ? status.changes.size + " changed" : "Clean";
}

/** @param {WorktreeSummary} w */
export function stateLabel(w) {
  if (w.status?.conflicts.length) return checkoutLabel(w.status);
  if (w.op) return operationLabel(w.op);
  if (w.error) return w.error;
  return w.status ? checkoutLabel(w.status) : "Unknown";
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

/** @typedef {ReturnType<typeof sortWorktrees>[number]} DisplayRow */
/** @typedef {{selected: string | null, expanded: string | null, preview: string | null, frozen: string[] | null, needsOnly: boolean, density: "auto" | "compact" | "relaxed"}} Review */
/** @returns {Review} */
export function newReview() {
  return { selected: null, expanded: null, preview: null, frozen: null, needsOnly: false, density: "auto" };
}

/** @param {number} count @param {number} width @param {Review["density"]} [override] */
export function density(count, width, override = "auto") {
  if (width < 680) return "relaxed";
  return override === "auto" ? (count >= 6 ? "compact" : "relaxed") : override;
}

/** Reconcile selection after filtering or removal. Keep the displayed sequence for input.
 * @param {WorktreeSummary[]} list @param {Map<string, {status: string | null}[]>} agents
 * @param {Review} review @param {DisplayRow[]} [previous] */
export function reviewList(list, agents, review, previous = []) {
  const all = sortWorktrees(list, agents);
  if (review.frozen) {
    const rank = new Map(review.frozen.map((p, i) => [p, i]));
    all.sort((a, b) => (rank.get(a.path) ?? Infinity) - (rank.get(b.path) ?? Infinity));
    review.frozen = all.map(w => w.path);
  }
  const needs = all.filter(w => priority[w.attention] <= priority.unknown);
  const rows = review.needsOnly ? needs : all;
  if (!rows.some(w => w.path === review.selected)) {
    const old = previous.findIndex(w => w.path === review.selected);
    review.selected = rows[Math.max(0, Math.min(rows.length - 1, old))]?.path ?? null;
  }
  if (!rows.some(w => w.path === review.expanded)) review.expanded = null;
  return { rows, needs: needs.length, total: totals(list, agents) };
}

/** @param {DisplayRow[]} rows @param {Review} review @param {number} delta */
export function moveReview(rows, review, delta) {
  if (!rows.length) return -1;
  review.frozen ??= rows.map(w => w.path);
  const index = rows.findIndex(w => w.path === review.selected);
  const next = Math.max(0, Math.min(rows.length - 1, index + delta));
  review.selected = rows[next].path;
  return next;
}
