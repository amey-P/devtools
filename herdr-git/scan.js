// One request enumerates once, then reads only the surface that will draw it.
import { loadBase, loadInsight, loadLog, loadOperation, loadRefs, loadStatus, MAX_WORKTREES,
  output, parseLeftRight, parseStatus, parseTip, parseWorktrees, pool, statusArgs } from "./load.js";
import { norm, samePath } from "./paths.js";

/** @import { Repo, Worktree, WorktreeSummary, Runners, Page, Read, Scan, ScanRequest, RunIn } from "./types" */

/** @template T @param {Scan<T> | null} before @param {Read<T>} result @returns {Scan<T>} */
export function settle(before, result) {
  if (result.kind === "failed" && before && before.kind !== "failed") {
    return { kind: "stale", value: before.value, error: result.error };
  }
  return result;
}

/** @param {RunIn} git @param {string | null} base @param {string | null} oid */
async function compare(git, base, oid) {
  if (!base || !oid) return null;
  const lr = await git(["rev-list", "--left-right", "--count", base + "..." + oid]);
  const counts = parseLeftRight(output(lr, "Comparison"));
  if (!counts) throw new Error("Invalid comparison");
  return { ref: base, ...counts };
}

/** @param {Runners} io @param {Repo} repo @param {Worktree} w @param {string | null} base @returns {Promise<WorktreeSummary>} */
async function summary(io, repo, w, base) {
  /** @type {RunIn} */
  const git = args => io.gitAt(w.path, args);
  try {
    const status = parseStatus(output(await git(statusArgs("all")), "Status"));
    if (status.oid !== w.head || status.branch !== w.branch) throw new Error("HEAD changed during scan");
    /** @type {WorktreeSummary} */
    const row = { ...w, kind: "read", status, op: null, base: null, tip: null, error: null };
    // Independent failures must not hide an already observed conflict.
    const [operation, delta, tip] = await Promise.allSettled([
      operationAt(io, repo, w, git),
      compare(git, base, status.oid),
      status.oid ? git(["log", "-1", "--format=%s%x1f%ct", status.oid, "--"]).then(r => parseTip(output(r, "Tip"))) : null,
    ]);
    if (operation.status === "fulfilled") row.op = operation.value;
    if (delta.status === "fulfilled") row.base = delta.value;
    if (tip.status === "fulfilled") row.tip = tip.value;
    for (const result of [operation, delta, tip]) {
      if (result.status === "rejected") { row.error = String(result.reason?.message ?? result.reason); break; }
    }
    return row;
  } catch (error) {
    return { ...w, kind: "unreadable", error: String(error.message ?? error) };
  }
}

/** @param {Runners} io @param {Repo} repo @param {Worktree} w @param {RunIn} git */
async function operationAt(io, repo, w, git) {
  const gitDir = samePath(w.path, repo.root) ? repo.gitDir :
    w.primary ? repo.commonDir : norm(output(await git(["rev-parse", "--absolute-git-dir"]), "Git directory").trim());
  if (!gitDir) throw new Error("Missing Git directory");
  return loadOperation({ ...repo, gitDir }, io.read);
}

/** @param {Runners} io @param {Repo} repo @param {ScanRequest} request @returns {Promise<Read<Page>>} */
export async function scan(io, repo, request) {
  try {
    const { git, gitAt, read } = io;
    const listed = output(await git(["worktree", "list", "--porcelain", "-z"]), "Worktrees");
    const entries = parseWorktrees(listed);
    if (!entries.length) throw new Error("Incomplete worktree list");
    const trees = entries.filter(w => !w.bare);
    const sidebar = request.surface === "sidebar";
    const overview = !sidebar && (repo.kind === "bare" || (!request.drill && trees.length > 1));
    const [refs, base] = await Promise.all([loadRefs(repo, git, entries, !sidebar && !overview), loadBase(git)]);
    const here = trees.find(w => samePath(w.path, repo.root));
    const active = trees.filter(w => !w.prunable && w !== here).slice(0, MAX_WORKTREES - Number(Boolean(here)));
    if (overview) {
      const selected = new Set(active);
      if (here) selected.add(here);
      /** @type {WorktreeSummary[]} */
      const rows = trees.map(w => w.prunable ? { ...w, kind: "missing", error: "Missing folder" }
        : { ...w, kind: "unscanned", error: "Scan limit reached" });
      await pool(trees.map((w, i) => ({ w, i })).filter(({ w }) => selected.has(w) && !w.prunable),
        async ({ w, i }) => { rows[i] = await summary(io, repo, w, base); });
      return { kind: "ok", value: { kind: "overview", refs, base, rows } };
    }
    const [status, op] = await Promise.all([loadStatus(repo, git), repo.root ? loadOperation(repo, read) : null]);
    if (here && status) here.dirty = status.changes.size > 0;
    if (sidebar) {
      await pool(active, async w => {
        try { w.dirty = parseStatus(output(await gitAt(w.path, statusArgs("normal")), "Status")).changes.size > 0; }
        catch { w.dirty = null; }
      });
      const insight = status?.oid ? await loadInsight(git, status, base) : null;
      return { kind: "ok", value: { kind: "sidebar", refs, base, status, op, insight, delta: insight?.base ?? null } };
    }
    const delta = await compare(git, base, status.oid);
    const commits = await loadLog(repo, git, { all: request.all, since: request.since ? base : null,
      oid: status.oid, dirty: status.changes.size, remotes: Object.keys(refs.remotes) });
    return { kind: "ok", value: { kind: "detail", refs, base, status, op, delta, commits } };
  } catch (error) {
    return { kind: "failed", error: String(error.message ?? error) };
  }
}
