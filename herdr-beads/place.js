// Which folder's beads and repo to show. No herdr imports: IO comes in.
import { discover } from "./git/discover.js";
import { samePath } from "./git/paths.js";
import { where } from "./load.js";

/** @import { PaneInfo, SpaceInfo } from "herdr" */
/** @import { Exec, Where } from "./types" */
/** @import { Page, Repo, RunGit, ReadFile, WorktreeSummary } from "./git/types" */

/**
 * @typedef {object} Place
 * @property {string} cwd the folder bd runs in
 * @property {string | null} on its machine
 * @property {boolean} sure the machine is known, not guessed: without that nothing may be written
 * @property {Where | null} where null: no beads here, or bd could not say (`error`)
 * @property {boolean} noBd bd is not installed there
 * @property {string | null} error why bd could not say
 * @property {Repo | null} repo beads can live outside a git repo
 * @property {string | null} gitError
 */

/** A folder and the machine it is on. @typedef {{ cwd: string, on: string | null, sure: boolean }} Folder */
/** @typedef {{ candidates: Folder[], tab: string | null }} Folders */

/** The database of a place, the same for every folder that uses it. @param {Place | null} place */
export const dbOf = (place) => (place?.where ? JSON.stringify([place.on, place.where.path]) : null);

/** The machine in a terminal's address, "vps/t2"; none for this one. @param {string} address */
export const machineOf = (address) => (address.includes("/") ? address.slice(0, address.lastIndexOf("/")) : null);

/**
 * Folders to look in, best first, each with its own machine: the focused
 * terminal, then the tab's others, then the space's folder. A terminal in a
 * layout block or a window can be on another machine than the tab.
 * @param {{ props: any, panes: PaneInfo[], focused: { tab: string, pane: string | null, terminal?: string | null, cwd: string | null } | null, spaces: SpaceInfo[] }} now
 * @param {Folders | null} last
 * @returns {Folders}
 */
export function folders({ props, panes, focused, spaces }, last) {
  if (props?.folder) return { candidates: [{ cwd: props.folder, on: props.on ?? null, sure: true }], tab: null };
  const tab = focused?.tab ?? null;
  // The board itself has the keyboard: it must not change repo because of that.
  if (last?.candidates.length && last.tab === tab && !focused?.pane && !focused?.cwd) return last;
  const space = spaces.find((s) => s.tabs.some((t) => t.id === tab)) ?? spaces.find((s) => s.active);
  const here = panes.filter((p) => p.tab === tab && p.terminal);
  /** @param {{ terminal: string | null, cwd: string | null } | undefined} p @returns {Folder | null} */
  const of = (p) => (p?.cwd ? { cwd: p.cwd, on: p.terminal ? machineOf(p.terminal) : space?.machine ?? null, sure: Boolean(p.terminal) } : null);
  const pane = here.find((p) => focused?.pane && p.pane === focused.pane);
  const list = /** @type {Folder[]} */ ([
    of(focused ? { cwd: focused.cwd, terminal: focused.terminal ?? pane?.terminal ?? null } : undefined),
    of(pane),
    // The keyboard may be in the window that is opening: this pane had it before.
    of(here.find((p) => p.focused)),
    ...here.map(of),
    space?.folder ? { cwd: space.folder, on: space.machine ?? null, sure: true } : null,
  ].filter(Boolean));
  return { candidates: list.filter((c, i) => list.findIndex((d) => samePath(c.cwd, d.cwd) && c.on === d.on) === i), tab };
}

/** @typedef {{ exec: Exec, bd: () => Promise<string | null>, git: RunGit, read: ReadFile }} Io */

/**
 * The first folder that has beads or a repo. A repo without beads stops the
 * search, and so does a failure: only a clear "nothing here" may lead to a
 * terminal beside it, or another project's beads would take its place.
 * @param {Folder[]} candidates best first
 * @param {(on: string | null) => Io} io of a machine; `bd` gives null when it isn't installed
 * @returns {Promise<Place | null>}
 */
export async function locate(candidates, io) {
  for (const { cwd, on, sure } of candidates) {
    const { exec, bd: find, git, read } = io(on), bd = await find();
    const [beads, repo] = await Promise.allSettled([bd ? where(exec, bd, cwd) : null, discover(cwd, git, read)]);
    /** @type {Place} */
    const place = {
      cwd, on, sure, noBd: !bd,
      where: beads.status === "fulfilled" ? beads.value : null,
      error: beads.status === "rejected" ? message(beads.reason) : null,
      repo: repo.status === "fulfilled" ? repo.value : null,
      gitError: repo.status === "rejected" ? message(repo.reason) : null,
    };
    if (place.where || place.repo || place.error || place.gitError) return place;
  }
  return null;
}

/** @param {any} error @returns {string} */
export const message = (error) => String(error?.message ?? error);

/** @param {Page | null} page @returns {WorktreeSummary[]} */
export const worktreeRows = (page) => (page?.kind === "overview" ? page.rows : []);
