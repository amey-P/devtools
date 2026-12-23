// What the board window shows and where, worked out before drawing. Pure.
import { base } from "./git/paths.js";
import { plural } from "./git/ui.js";
import { sortWorktrees, totals } from "./git/worktrees.js";
import { COLUMNS } from "./model.js";
import { age, waitText } from "./words.js";
import { spotOf } from "./select.js";

/** @import { Bead, Column, CommitLinks, Epic, Model, View } from "./types" */
/** @import { WorktreeSummary } from "./git/types" */
/** @import { PaneInfo } from "herdr" */

export const PAD = 12, LIST = 372, NARROW = 1200, DETAIL = 440;
const EMPTY_COLUMN = 132, TIGHT = 300;

/**
 * Widths of the board's parts. Under NARROW the four columns become one list.
 * @param {number} width the window @param {View} view @param {boolean} panel the detail panel is shown
 */
export function sizes(width, view, panel) {
  const stack = width < NARROW;
  const list = stack ? (panel ? LIST : width - 2 * PAD) : width - 2 * PAD - (panel ? DETAIL : 0);
  const detail = !panel ? 0 : stack ? Math.max(0, width - LIST - 2 * PAD) : DETAIL;
  const empty = COLUMNS.filter((c) => !view.columns[c].length).length;
  const some = empty === COLUMNS.length ? 0 : empty;
  const each = Math.floor((list - (COLUMNS.length - 1) * PAD - some * EMPTY_COLUMN) / (COLUMNS.length - some));
  /** @param {Column} c */
  const column = (c) => (stack ? list : some && !view.columns[c].length ? EMPTY_COLUMN : each);
  return { stack, list, detail, column };
}

/**
 * A card's second line: the amber reason, what closing it frees, its commits and its time.
 * @param {Model} model @param {CommitLinks} links @param {Bead} bead @param {Column} column @param {number} width of the card
 */
export function cardMeta(model, links, bead, column, width) {
  const tight = width < TIGHT;
  const wait = column === "blocked" ? waitText(model, bead, tight) : "";
  const freed = column === "blocked" || column === "closed" ? 0 : model.unblocks(bead.id).length;
  const commits = column === "run" ? links.get(bead.id) ?? [] : [];
  const said = [freed ? "Unblocks " + freed : ""];
  if (commits.length && !tight) said.push(plural(commits.length, "commit"), age(commits[0].at) + " ago");
  const since = column === "run" ? bead.started : column === "closed" ? bead.closed : bead.created;
  const time = !since ? "" : tight || column === "closed" ? age(since) : column === "run" ? "for " + age(since) : age(since) + " old";
  return { wait, text: said.filter(Boolean).join(" · "), commits: tight ? commits.length : 0, time };
}

/**
 * Where a movement key goes. In the stacked list up and down run on into the next group.
 * @param {View} view @param {string | null} sel @param {"left" | "right" | "up" | "down"} way @param {boolean} stack
 * @returns {string | null}
 */
export function step(view, sel, way, stack) {
  const at = spotOf(view, sel);
  if (!at) return COLUMNS.map((c) => view.columns[c][0]).find(Boolean)?.id ?? null;
  const delta = way === "up" || way === "left" ? -1 : 1;
  if (way === "up" || way === "down") {
    if (stack) {
      const all = COLUMNS.flatMap((c) => view.columns[c]);
      const i = all.findIndex((b) => b.id === sel);
      return all[Math.max(0, Math.min(all.length - 1, i + delta))].id;
    }
    const list = view.columns[at.column];
    return list[Math.max(0, Math.min(list.length - 1, at.index + delta))].id;
  }
  for (let c = COLUMNS.indexOf(at.column) + delta; c >= 0 && c < COLUMNS.length; c += delta) {
    const list = view.columns[COLUMNS[c]];
    if (list.length) return list[Math.min(at.index, list.length - 1)].id;
  }
  return sel;
}

/**
 * The epics shown as chips: open ones first come, and the filtering one always.
 * @param {Epic[]} epics @param {string | null} active @param {number} most
 * @returns {{ shown: Epic[], hidden: number }}
 */
export function epicChips(epics, active, most) {
  const shown = epics.filter((e) => e.bead.status !== "closed").slice(0, most);
  const on = epics.find((e) => e.bead.id === active);
  if (on && !shown.includes(on)) shown.splice(Math.min(shown.length, most - 1), 1, on);
  return { shown, hidden: epics.length - shown.length };
}

/** A rebase detaches HEAD, so its branch comes from the operation. @param {WorktreeSummary} w */
export const branchName = (w) => w.branch ?? w.op?.branch ?? (w.head ? "@ " + w.head.slice(0, 7) : base(w.path));

/** @param {PaneInfo} a */
export const agentName = (a) => a.program?.name ?? a.app ?? "agent";

/** The first git row, about the focused worktree. Absent facts are "". @param {WorktreeSummary | null} here */
export function hereLine(here) {
  const none = { branch: "", changed: "", base: "", subject: "", at: 0 };
  if (!here) return none;
  if (here.kind !== "read") return { ...none, branch: branchName(here), changed: here.error };
  const n = here.status.changes.size;
  return {
    branch: branchName(here),
    changed: n ? plural(n, "file") + " changed" : "Clean",
    base: here.base ? `${here.base.ahead} ahead, ${here.base.behind} behind ${here.base.ref}` : "",
    subject: here.tip?.subject ?? "",
    at: here.tip?.at ?? 0,
  };
}

const DOING = { merge: "Merging", rebase: "Rebasing", "cherry-pick": "Cherry-picking", revert: "Reverting", bisect: "Bisecting" };

/**
 * The second git row: totals, the worktrees in trouble, and every agent.
 * @param {WorktreeSummary[]} rows @param {Map<string, PaneInfo[]>} agents
 */
export function repoLine(rows, agents) {
  const { count, dirty } = totals(rows, agents);
  const trouble = sortWorktrees(rows, agents).map((w) => ({
    path: w.path,
    branch: branchName(w),
    op: w.op ? DOING[w.op.op] : "",
    conflicts: w.status?.conflicts.length ?? 0,
    blocked: (agents.get(w.path) ?? []).find((a) => a.status === "blocked") ?? null,
  })).filter((w) => w.op || w.conflicts || w.blocked);
  const everyone = rows.flatMap((w) => (agents.get(w.path) ?? []).map((agent) => ({ agent, branch: branchName(w) })));
  const working = everyone.filter((a) => a.agent.status === "working").length;
  const label = !everyone.length ? "" : working ? plural(working, "agent") + " working" : plural(everyone.length, "agent");
  return { count, dirty, trouble, agents: everyone, label };
}
