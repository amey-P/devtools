// Which folder's beads and repo to show. No herdr imports: IO comes in.
import { discover } from "./git/discover.js";
import { samePath } from "./git/paths.js";
import { where } from "./load.js";

/** @import { PaneInfo, SpaceInfo } from "herdr" */
/** @import { Exec, Where } from "./types" */
/** @import { Repo, RunGit, ReadFile, Page, Worktree, WorktreeSummary } from "./git/types" */

/**
 * @typedef {object} Place
 * @property {string} cwd the folder bd runs in
 * @property {Where | null} where null: no beads here, or bd could not say (`error`)
 * @property {string | null} error why bd could not say
 * @property {Repo | null} repo beads can live outside a git repo
 * @property {string | null} gitError
 */

/** @typedef {{ candidates: string[], on: string | null, tab: string | null }} Folders */

/**
 * Folders to look in, best first, and the machine they are on: the focused
 * terminal, then the tab's others, then the space's folder.
 * @param {{ props: any, panes: PaneInfo[], focused: { tab: string, pane: string | null, cwd: string | null } | null, spaces: SpaceInfo[] }} now
 * @param {Folders | null} last
 * @returns {Folders}
 */
export function folders({ props, panes, focused, spaces }, last) {
  if (props?.folder) return { candidates: [props.folder], on: props.on ?? null, tab: null };
  const tab = focused?.tab ?? null;
  // The board itself has the keyboard: it must not change repo because of that.
  if (last?.candidates.length && last.tab === tab && !focused?.pane && !focused?.cwd) return last;
  const space = spaces.find((s) => s.tabs.some((t) => t.id === tab)) ?? spaces.find((s) => s.active);
  const here = panes.filter((p) => p.tab === tab);
  const list = [
    focused?.cwd,
    here.find((p) => focused?.pane && p.pane === focused.pane)?.cwd,
    ...here.filter((p) => p.terminal).map((p) => p.cwd),
    space?.folder,
  ].filter(Boolean);
  return { candidates: list.filter((c, i) => list.findIndex((d) => samePath(c, d)) === i), on: space?.machine ?? null, tab };
}

/**
 * The first folder that has beads or a repo. A repo without beads stops the
 * search, or a terminal beside it would show another project's beads.
 * @param {string[]} candidates best first
 * @param {{ exec: Exec, bd: string | null, git: RunGit, read: ReadFile }} io bd is null when it isn't installed
 * @returns {Promise<Place | null>}
 */
export async function locate(candidates, { exec, bd, git, read }) {
  /** @type {Place | null} */
  let failed = null;
  for (const cwd of candidates) {
    const [beads, repo] = await Promise.allSettled([bd ? where(exec, bd, cwd) : null, discover(cwd, git, read)]);
    /** @type {Place} */
    const place = {
      cwd,
      where: beads.status === "fulfilled" ? beads.value : null,
      error: beads.status === "rejected" ? message(beads.reason) : null,
      repo: repo.status === "fulfilled" ? repo.value : null,
      gitError: repo.status === "rejected" ? message(repo.reason) : null,
    };
    if (place.where || place.repo) return place;
    if (place.error || place.gitError) failed ??= place;
  }
  return failed;
}

/** @param {any} error @returns {string} */
export const message = (error) => String(error?.message ?? error);

/**
 * The worktrees as rows, whichever page scan() chose: a repo with one checkout
 * gets a page about that checkout, not a list of one.
 * @param {Page | null} page
 * @returns {WorktreeSummary[]}
 */
export function worktreeRows(page) {
  if (page?.kind === "overview") return page.rows;
  if (page?.kind !== "detail" || !page.status) return [];
  /** @type {Worktree | undefined} */
  const tree = page.refs.worktrees.find((w) => !w.bare);
  if (!tree) return [];
  const last = page.commits.find((c) => !c.wip);
  return [{ ...tree, kind: "read", status: page.status, op: page.op, base: page.delta,
    tip: last ? { subject: last.subject, at: last.at } : null, error: null }];
}
