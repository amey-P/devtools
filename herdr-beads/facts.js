// What the board window reads besides the beads: git, commits, the shown bead's text.
import { props } from "herdr";
import { samePath } from "./git/paths.js";
import { scan, settle as settleScan } from "./git/scan.js";
import { loadCommitLinks, refsKey } from "./commits.js";
import { loadDetail } from "./load.js";
import { message, worktreeRows } from "./place.js";

/** @import { AsyncContext } from "gpui-kit" */
/** @typedef {import("./main.js").default} Beads */

/** @param {Beads} v @param {AsyncContext} cx */
export async function readGit(v, cx) {
  // The sidebar shows no git facts, and a scan of every worktree isn't free.
  if (props()?.sidebar || !v.git.repo) return;
  const { repo } = v.git, now = v.guard(), current = () => now() && v.git.repo === repo;
  const result = await scan(v.runners(), repo, { surface: "window", drill: false, mode: "current", choice: null });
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
  const { model, git: { repo } } = v;
  if (props()?.sidebar || !model || !repo) return;
  const now = v.guard(), current = () => now() && v.git.repo === repo;
  try {
    const { git } = v.runners(), { beads, where } = model.snap;
    const key = JSON.stringify([await refsKey(git), beads.map((b) => [b.id, b.closeReason])]);
    if (!current() || key === v.linksKey) return;
    const links = await loadCommitLinks(git, beads, where.prefix);
    if (!current()) return;
    v.links = links;
    v.linksKey = key;
    cx.notify();
  } catch { /* keep the links there were; the next git read tries again */ }
}

/** @param {Beads} v @param {AsyncContext} cx */
export async function readDetail(v, cx) {
  const { shown: sel, model, place } = v, bead = sel && model?.byId.get(sel);
  if (props()?.sidebar || !bead || !place?.where) return;
  const key = sel + " " + bead.updated, { on } = v.at, bd = v.bdOn(on), now = v.guard();
  if (key === v.detailKey || !bd) return;
  const current = () => now() && v.shown === sel;
  try {
    const detail = await loadDetail(v.turned(on, cx), bd, place.cwd, sel);
    if (!current()) return;
    v.detail = detail;
    v.detailError = detail ? null : "bd no longer has " + sel;
    v.detailKey = key;
  } catch (e) {
    if (!current()) return;
    // What was read before stays on screen.
    if (!v.detail) v.detailError = message(e);
  }
  cx.notify();
}
