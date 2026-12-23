// What the board window reads besides the beads: git, commits, the shown bead's text.
import { props } from "herdr";
import { samePath } from "./git/paths.js";
import { scan, settle as settleScan } from "./git/scan.js";
import { loadCommitLinks } from "./commits.js";
import { loadDetail } from "./load.js";
import { message, worktreeRows } from "./place.js";

/** @import { AsyncContext } from "gpui-kit" */
/** @typedef {import("./main.js").default} Beads */

/** @param {Beads} v @param {AsyncContext} cx */
export async function readGit(v, cx) {
  // The sidebar shows no git facts, and a scan of every worktree isn't free.
  if (props()?.sidebar || !v.git.repo) return;
  const { repo } = v.git, current = () => v.git.repo === repo;
  // "bare" asks for the summary of each checkout even when there is only one. The
  // full page reads the history and both diffs, for one line on the board.
  const result = await scan(v.runners(), { ...repo, kind: "bare" }, { surface: "window", drill: false, mode: "current", choice: null });
  if (!current()) return;
  v.scanned = settleScan(v.scanned, result);
  const rows = worktreeRows(v.scanned.kind === "failed" ? null : v.scanned.value);
  v.git = { ...v.git, rows, here: rows.find((w) => samePath(w.path, repo.root)) ?? (rows.length === 1 ? rows[0] : null),
    error: v.scanned.kind === "ok" ? null : v.scanned.error };
  v.linksLane.ask(cx);
  cx.notify();
}

/** Commits are read again only when a branch tip or a close reason changed. @param {Beads} v @param {AsyncContext} cx */
export async function readLinks(v, cx) {
  const { model, scanned, db, git: { repo } } = v;
  if (props()?.sidebar || !model || !repo || !scanned || scanned.kind === "failed") return;
  const current = () => v.git.repo === repo && v.db === db;
  try {
    const { git } = v.runners(), { beads } = model.snap;
    const key = JSON.stringify([db, scanned.value.refs.branches.map((b) => [b.name, b.oid]), beads.map((b) => [b.id, b.closeReason])]);
    if (key === v.linksKey) return;
    const links = await loadCommitLinks(git, beads);
    if (!current()) return;
    v.links = links;
    v.linksKey = key;
    cx.notify();
  } catch { /* keep the links there were; the next git read tries again */ }
}

/** @param {Beads} v @param {AsyncContext} cx */
export async function readDetail(v, cx) {
  const { shown: sel, model, place, db } = v, bead = sel && model?.byId.get(sel);
  if (props()?.sidebar || !bead || !place?.where || !v.panel) return;
  const key = JSON.stringify([db, sel, bead.updated]);
  if (key === v.detailKey) return;
  const current = () => v.shown === sel && v.db === db;
  try {
    const detail = await v.inTurn(place.on, cx, async (exec, bd) => (bd ? loadDetail(exec, bd, place.cwd, sel) : undefined));
    if (!current() || detail === undefined) return;
    v.detail = detail;
    v.detailError = detail ? null : "bd no longer has " + sel;
    v.detailKey = key;
  } catch (e) {
    if (!current()) return;
    // What was read before stays on screen, under the error.
    v.detailError = message(e);
  }
  cx.notify();
}
