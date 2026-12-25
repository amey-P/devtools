// Reads repository state with git, no herdr imports: each loader gets a
// `git(args)` already bound to the repo's folder and machine. Parsers are pure.
import { norm, join, base, samePath } from "./paths.js";

/** @import { Repo, RunIn, ReadFile, Status, NumStat, Ref, Commit, Branch, Worktree, Stash, Operation, RefsState, RecentCommit, Insight, Base, BaseDelta, Oid, Range } from "./types" */

// Reads write nothing under .git (no index refresh, lock or fsmonitor
// cookie), so the folder watch never sees our own reads.
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false", "-c", "color.ui=false", "-c", "core.quotepath=false"];
export const LIMIT = 400;
const US = "\x1f", RS = "\x1e";

/** @param {string} text @returns {string[]} */
const lines = (text) => text.split(/\r?\n/).filter(Boolean);

/** @param {string} text @returns {Oid | null} */
const fullOid = text => /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(text) ? /** @type {Oid} */ (text) : null;

/** @param {string} text @returns {Status} */
export function parseStatus(text) {
  /** @type {Map<string, import("./types").FileChange[]>} */
  const changes = new Map();
  /** @type {Status} */
  const out = { changes, branch: null, oid: null, upstream: null, ahead: 0, behind: 0, staged: [], modified: [], untracked: [], conflicts: [] };
  /** @param {"staged"|"modified"|"untracked"|"conflicts"} group @param {string} path @param {string} code */
  function record(group, path, code) {
    if (!path || !code) throw new Error("Incomplete status record");
    const file = { path, code };
    const entries = changes.get(path) ?? [];
    entries.push(file);
    changes.set(path, entries);
    out[group].push(file);
  }
  let sawHead = false, sawOid = false;
  const parts = text.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (!line) continue;
    if (line.startsWith("# ")) {
      const [, k, ...v] = line.split(" ");
      if (k === "branch.head") {
        sawHead = Boolean(v[0]);
        out.branch = v.join(" ") === "(detached)" ? null : v.join(" ");
      } else if (k === "branch.oid") {
        sawOid = true;
        if (v[0] === "(initial)") continue;
        out.oid = fullOid(v[0]);
        if (!out.oid) throw new Error("Invalid HEAD");
      }
      else if (k === "branch.upstream") out.upstream = v.join(" ");
      else if (k === "branch.ab") { out.ahead = Math.abs(+v[0]); out.behind = Math.abs(+v[1]); }
      continue;
    }
    const f = line.split(" ");
    if (f[0] === "1" || f[0] === "2") {
      const xy = f[1], path = f.slice(f[0] === "1" ? 8 : 9).join(" ");
      if (f[0] === "2") i++; // the original path follows as its own entry
      if (xy[0] !== ".") record("staged", path, xy[0]);
      if (xy[1] !== ".") record("modified", path, xy[1]);
    } else if (f[0] === "u") record("conflicts", f.slice(10).join(" "), "U");
    else if (f[0] === "?") record("untracked", line.slice(2), "?");
    else throw new Error("Unrecognized status record");
  }
  if (!sawHead || !sawOid || (!out.branch && !out.oid)) throw new Error("Missing status header");
  return out;
}

/** @param {string} text @returns {Record<string, NumStat>} */
export function parseNumstat(text) {
  /** @type {Record<string, NumStat>} */
  const stats = Object.create(null);
  for (const entry of text.split("\0")) {
    const [a, d, ...rest] = entry.split("\t");
    if (!rest.length) continue;
    stats[rest.join("\t")] = { add: Number(a) || 0, del: Number(d) || 0, binary: a === "-" };
  }
  return stats;
}

/**
 * @param {string} text the %D decorate list
 * @param {string[]} remotes remote names from `git remote`
 * @returns {Ref[]}
 */
export function parseRefs(text, remotes) {
  /** @type {Ref[]} */
  const refs = [];
  for (const raw of text.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (raw.startsWith("HEAD -> ")) refs.push({ kind: "head", name: raw.slice(8) });
    else if (raw === "HEAD") refs.push({ kind: "detached", name: "HEAD" });
    else if (raw.startsWith("tag: ")) refs.push({ kind: "tag", name: raw.slice(5) });
    else {
      const remote = remotes.find((r) => raw.startsWith(r + "/"));
      if (remote) { if (!raw.endsWith("/HEAD")) refs.push({ kind: "remote", remote, name: raw.slice(remote.length + 1) }); }
      else refs.push({ kind: "local", name: raw });
    }
  }
  // A remote branch on the same commit as its local twin is listed with the local ref.
  for (const r of refs) if (r.kind === "remote") {
    const twin = refs.find((l) => (l.kind === "local" || l.kind === "head") && l.name === r.name);
    if (twin) { twin.synced = (twin.synced ?? []).concat(r.remote); r.hidden = true; }
  }
  const order = { head: 0, detached: 0, local: 1, remote: 2, tag: 3 };
  return refs.filter((r) => !r.hidden).sort((a, b) => order[a.kind] - order[b.kind]);
}

/**
 * `%(upstream:track,nobracket)`: "ahead 2, behind 1", "gone" or "".
 * @param {string} text
 * @returns {{ ahead: number, behind: number, gone: boolean }}
 */
export function parseTrack(text) {
  const a = /ahead (\d+)/.exec(text), b = /behind (\d+)/.exec(text);
  return { ahead: a ? +a[1] : 0, behind: b ? +b[1] : 0, gone: text.trim() === "gone" };
}

export const BRANCH_FORMAT = ["%(refname)", "%(upstream:short)", "%(upstream:track,nobracket)", "%(committerdate:unix)",
  "%(objectname:short)", "%(worktreepath)", "%(HEAD)", "%(contents:subject)"].join("%1f");

/** @param {string} text @returns {Branch[]} */
export function parseBranches(text) {
  return lines(text).map((l) => {
    const [name, upstream, track, at, oid, worktree, head, subject] = l.split(US);
    return { name: name.replace(/^refs\/heads\//, ""), upstream: upstream || null, ...parseTrack(track ?? ""), at: +at || 0, oid: oid ?? "",
      worktree: worktree ? norm(worktree) : null, head: head === "*", subject: subject ?? "" };
  });
}

/** `git worktree list --porcelain -z`. @param {string} text @returns {Worktree[]} */
export function parseWorktrees(text) {
  /** @type {Worktree[]} */
  const out = [];
  /** @type {Worktree | null} */
  let cur = null;
  for (const field of text.split("\0")) {
    if (!field) { cur = null; continue; }
    const sp = field.indexOf(" ");
    const k = sp < 0 ? field : field.slice(0, sp), v = sp < 0 ? "" : field.slice(sp + 1);
    if (k === "worktree") { cur = { primary: out.length === 0, path: norm(v), head: null, branch: null, bare: false, detached: false, locked: false, prunable: false, dirty: null }; out.push(cur); continue; }
    if (!cur) continue;
    if (k === "HEAD") cur.head = /^0+$/.test(v) ? null : v;
    else if (k === "branch") cur.branch = v.replace(/^refs\/heads\//, "");
    else if (k === "bare") cur.bare = true;
    else if (k === "detached") cur.detached = true;
    else if (k === "locked") cur.locked = true;
    else if (k === "prunable") cur.prunable = true;
  }
  return out;
}

/** @param {string} text @returns {Stash[]} */
export function parseStashes(text) {
  return lines(text).map((l) => { const [ref, subject, at] = l.split(US); return { ref, subject: subject ?? "", at: +at || 0 }; });
}

/** `git remote -v` → name → fetch URL. @param {string} text @returns {Record<string, string>} */
export function parseRemotes(text) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const l of lines(text)) {
    const [name, url, kind] = l.split(/\s+/);
    if (name && url && (kind === "(fetch)" || !(name in out))) out[name] = url;
  }
  return out;
}

/** @param {string} text @returns {Commit[]} */
export function parseLog(text, /** @type {string[]} */ remotes, /** @type {string | null} */ headOid) {
  return text.split(RS).map((r) => r.replace(/^[\r\n]+|[\r\n]+$/g, "")).filter(Boolean).map((r) => {
    const [hash, parents, author, email, at, refs, subject] = r.split(US);
    return { hash, parents: parents ? parents.split(" ") : [], author, email, at: +at, refs: parseRefs(refs ?? "", remotes), subject: subject ?? "", head: hash === headOid };
  });
}

/** @param {"all"|"normal"} mode */
export const statusArgs = (mode) => ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=" + mode, "--no-renames"];

/**
 * Lines added and removed across staged, modified and conflicted files (untracked have no counts).
 * @param {Status | null} s
 * @returns {{ add: number, del: number }}
 */
export function changeTotals(s) {
  let add = 0, del = 0;
  if (s) for (const f of [...s.staged, ...s.modified, ...s.conflicts]) { add += f.add ?? 0; del += f.del ?? 0; }
  return { add, del };
}

// ── Loaders ──────────────────────────────────────────────────────────────

/**
 * Working-tree status with line counts. Bare repos have none.
 * @param {Repo} repo
 * @param {RunIn} git
 * @returns {Promise<Status | null>}
 */
export async function loadStatus(repo, git) {
  if (!repo.root) return null;
  const [st, staged, unstaged] = await Promise.all([
    git(statusArgs("all")),
    git(["diff", "--cached", "--numstat", "-z", "--no-renames"]),
    git(["diff", "--numstat", "-z", "--no-renames"]),
  ]);
  if (st.code !== 0) throw new Error(st.stderr.trim() || "git status failed");
  const status = parseStatus(st.stdout);
  const sStats = parseNumstat(output(staged, "Staged stats")), uStats = parseNumstat(output(unstaged, "Working stats"));
  for (const f of status.staged) Object.assign(f, sStats[f.path] ?? {});
  for (const f of [...status.modified, ...status.conflicts]) Object.assign(f, uStats[f.path] ?? {});
  return status;
}

/**
 * `git log -1 --format=%s%x1f%ct` output → the last commit's subject and time.
 * @param {string} text
 * @returns {{ subject: string, at: number } | null}
 */
export function parseTip(text) {
  const [subject, at] = text.trim().split("\x1f");
  return at ? { subject: subject.trim() || "(no subject)", at: Number(at) } : null;
}

/** @param {import("./types").ExecResult} result @param {string} action */
export function output(result, action) {
  if (result.code !== 0) throw new Error(action + ": " + (result.stderr.trim() || "read failed"));
  return result.stdout;
}

/** @param {Repo} repo @param {RunIn} git @param {Worktree[]} worktrees @param {boolean} detail @returns {Promise<RefsState>} */
export async function loadRefs(repo, git, worktrees, detail) {
  const [br, st, rm, tag] = await Promise.all([
    git(["for-each-ref", "refs/heads", `--format=${BRANCH_FORMAT}`]),
    git(["stash", "list", "--format=%gd%x1f%s%x1f%ct"]),
    detail ? git(["remote", "-v"]) : null,
    detail ? git(["describe", "--tags", "--long"]) : null,
  ]);
  const described = tag?.code === 0 ? parseDescribe(tag.stdout) : null;
  const branches = parseBranches(output(br, "Branches"));
  for (const b of branches) if (b.worktree && samePath(b.worktree, repo.commonDir)) b.worktree = null;
  return {
    branches, worktrees,
    stashes: parseStashes(output(st, "Stashes")),
    remotes: rm ? parseRemotes(output(rm, "Remotes")) : {},
    tag: described?.tag ?? null,
    tagSince: described?.since ?? 0,
  };
}

/** Worktrees read per refresh, at most; and how many at once. */
export const MAX_WORKTREES = 40;
const PARALLEL = 4;

/**
 * Runs `fn` over `items`, `limit` at a time.
 * @template T
 * @param {T[]} items
 * @param {(item: T) => Promise<void>} fn
 * @param {number} [limit]
 * @returns {Promise<void>}
 */
export async function pool(items, fn, limit = PARALLEL) {
  let next = 0;
  const worker = async () => { while (next < items.length) await fn(items[next++]); };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Resolve once per request. The picker stores a local name, never a revision expression.
 * @param {RunIn} git @param {Branch[]} branches @param {string | null} choice @returns {Promise<Base>} */
export async function resolveBase(git, branches, choice) {
  const locals = new Set(branches.map(b => b.name));
  /** @param {string} ref @param {"config"|"local"|"remote-fallback"|"picker"} source @returns {Promise<Base>} */
  async function verify(ref, source) {
    const result = await git(["rev-parse", "--verify", "--end-of-options", ref + "^{commit}"]);
    const oid = result.code === 0 ? fullOid(result.stdout.trim()) : null;
    if (!oid) return { kind: "none", reason: "invalid" };
    return { kind: "resolved", ref, name: ref.replace(/^refs\/(heads|remotes)\//, ""), source, oid };
  }
  if (choice) return locals.has(choice) ? verify("refs/heads/" + choice, "picker") : { kind: "none", reason: "invalid" };
  const config = await git(["config", "--get", "herdr.base"]);
  if (config.code === 0) {
    const value = config.stdout.trim();
    if (!value) return { kind: "none", reason: "invalid" };
    if (locals.has(value)) return verify("refs/heads/" + value, "config");
    return verify(value.startsWith("refs/") ? value : "refs/remotes/" + value, "config");
  }
  if (config.code !== 1) output(config, "Base configuration");
  const remote = await git(["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]);
  const target = remote.code === 0 ? remote.stdout.trim() : "";
  const counterpart = target.replace(/^refs\/remotes\/origin\//, "");
  const local = [counterpart, "main", "master", "trunk"].find(name => locals.has(name));
  if (local) return verify("refs/heads/" + local, "local");
  if (target) return verify(target, "remote-fallback");
  return { kind: "none", reason: "missing" };
}

/** @param {RunIn} git @param {Base} base @param {Status | null} status @returns {Promise<BaseDelta | null>} */
export async function compare(git, base, status) {
  if (base.kind === "none" || !status?.oid) return null;
  if (status.branch && base.ref === "refs/heads/" + status.branch) {
    if (status.oid !== base.oid) throw new Error("Base moved during scan");
    return null;
  }
  const range = { base: base.oid, head: status.oid };
  const lr = await git(["rev-list", "--left-right", "--count", `${range.base}...${range.head}`]);
  const counts = parseLeftRight(output(lr, "Comparison"));
  if (!counts) throw new Error("Invalid comparison");
  return { ref: base.name, range, ...counts };
}

/** @param {Base} base */
export function baseLabel(base) {
  if (base?.kind !== "resolved") return "Choose base";
  return "Base " + base.name + (base.source === "remote-fallback" ? " (remote)" : "");
}

/**
 * `rev-list --left-right --count base...HEAD` → commits only on base (behind) and only on HEAD (ahead).
 * @param {string} text
 * @returns {{ behind: number, ahead: number } | null}
 */
export function parseLeftRight(text) {
  const m = /^\s*(\d+)\s+(\d+)\s*$/.exec(text);
  return m ? { behind: +m[1], ahead: +m[2] } : null;
}

/**
 * `git describe --tags --long` → the tag and how many commits HEAD is past it.
 * @param {string} text e.g. "v1.2-5-gabc1234" (tags may contain dashes)
 * @returns {{ tag: string, since: number } | null}
 */
export function parseDescribe(text) {
  const m = /^(.+)-(\d+)-g[0-9a-f]+$/.exec(text.trim());
  return m ? { tag: m[1], since: +m[2] } : null;
}

const RECENT_FORMAT = ["%h", "%an", "%ae", "%ct", "%s"].join("%x1f");

/** @param {string} text @returns {RecentCommit[]} */
export function parseRecent(text) {
  return lines(text).map((l) => {
    const [hash, author, email, at, subject] = l.split(US);
    return { hash, author: author ?? "", email: email ?? "", at: +at || 0, subject: subject ?? "" };
  }).filter((c) => c.hash);
}

/**
 * Recent commits and optional incoming history for the sidebar.
 * @param {RunIn} git
 * @param {Status | null} status
 * @param {boolean} [showIncoming]
 * @returns {Promise<Insight>}
 */
export async function loadInsight(git, status, showIncoming = false) {
  /** @param {string[]} args */
  const out = (args) => git(args).then(r => output(r, "Recent history"));
  const [recent, incoming] = await Promise.all([
    out(["log", "-n", "6", `--format=${RECENT_FORMAT}`, status?.oid ?? "HEAD", "--"]),
    showIncoming && status?.behind ? out(["log", "-n", "4", `--format=${RECENT_FORMAT}`, "HEAD..@{u}"]) : Promise.resolve(""),
  ]);
  return {
    recent: parseRecent(recent),
    incoming: parseRecent(incoming),
  };
}

/**
 * A rebase, merge, cherry-pick, revert or bisect in progress, from files in the git dir.
 * @param {Repo} repo
 * @param {ReadFile} read
 * @returns {Promise<Operation | null>}
 */
export async function loadOperation(repo, read) {
  /** @type {(name: string) => Promise<string | null>} */
  const at = (name) => read(join(repo.gitDir, name));
  const [rmHead, rmNum, rmEnd, rmOnto, raNext, raLast, raHead, merge, pick, revert, bisect] = await Promise.all([
    at("rebase-merge/head-name"), at("rebase-merge/msgnum"), at("rebase-merge/end"), at("rebase-merge/onto"),
    at("rebase-apply/next"), at("rebase-apply/last"), at("rebase-apply/head-name"),
    at("MERGE_HEAD"), at("CHERRY_PICK_HEAD"), at("REVERT_HEAD"), at("BISECT_LOG"),
  ]);
  /** @param {string | null} s */
  const num = (s) => (s && /\d/.test(s) ? +s.trim() : null);
  /** @param {string | null} s */
  const branch = (s) => (s ? s.trim().replace(/^refs\/heads\//, "") : null);
  if (rmHead != null || rmNum != null) return { op: "rebase", step: num(rmNum), total: num(rmEnd), branch: branch(rmHead), onto: rmOnto ? rmOnto.trim().slice(0, 7) : null };
  if (raNext != null) return { op: "rebase", step: num(raNext), total: num(raLast), branch: branch(raHead), onto: null };
  if (merge != null) return { op: "merge", step: null, total: null, branch: null, onto: merge.trim().slice(0, 7) };
  if (pick != null) return { op: "cherry-pick", step: null, total: null, branch: null, onto: pick.trim().slice(0, 7) };
  if (revert != null) return { op: "revert", step: null, total: null, branch: null, onto: revert.trim().slice(0, 7) };
  if (bisect != null) return { op: "bisect", step: null, total: null, branch: null, onto: null };
  return null;
}

/**
 * The commit list for the graph, newest first, with a pseudo-commit for uncommitted changes.
 * @param {RunIn} git
 * @param {{oid: Oid | null, dirty: number, remotes: string[]} & ({mode:"all"|"current"}|{mode:"ahead",range:Range})} opts
 * @returns {Promise<Commit[]>}
 */
export async function loadLog(git, opts) {
  const { mode, oid, remotes, dirty } = opts;
  /** @type {Commit[]} */
  let commits = [];
  const rev = mode === "ahead" ? `${opts.range.base}..${opts.range.head}` : mode === "all" ? "--all" : oid;
  if (rev) {
    const log = await git(["log", rev, "--topo-order", "-n", String(LIMIT),
      `--format=${RS}%H${US}%P${US}%an${US}%ae${US}%at${US}%D${US}%s`, "--"]);
    commits = parseLog(output(log, "History"), remotes, oid);
  }
  if (dirty && oid) commits.unshift({ hash: "wip", wip: true, parents: [oid], refs: [], subject: "Uncommitted changes", author: "", email: "", at: 0 });
  return commits;
}

/**
 * What a changed path means: "ignore", "status" (work tree) or "refs" (HEAD, refs, index, an operation).
 * @param {string} path
 * @param {Repo} repo
 * @returns {"ignore" | "status" | "refs"}
 */
export function classifyChange(path, repo) {
  const p = norm(path);
  if (p.endsWith(".lock")) return "ignore";
  for (const g of [repo.gitDir, repo.commonDir]) {
    const gg = norm(g);
    if (p === gg) return "refs"; // a root path: refresh everything
    if (p.startsWith(gg + "/")) {
      const rest = p.slice(gg.length + 1);
      if (/^(objects|logs|hooks|info|lfs)(\/|$)/.test(rest) || /^(FETCH_HEAD|COMMIT_EDITMSG|gc\.pid|AUTO_MERGE)$/.test(rest)) return "ignore";
      return "refs";
    }
  }
  if (repo.root && p === norm(repo.root)) return "refs";
  // A work tree's own .git dir (when gitDir is elsewhere this is a pointer file, rarely touched).
  if (/\/\.git(\/|$)/.test(p)) return base(p) === "index" ? "refs" : "ignore";
  // bd's Dolt storage: even a bd read rewrites it and git ignores it. Tracked .beads files still count.
  const inTree = repo.root && p.startsWith(norm(repo.root) + "/") ? p.slice(norm(repo.root).length) : "";
  if (/\/\.beads\/(embeddeddolt|dolt|proxieddb)(\/|$)/.test(inTree)) return "ignore";
  return "status";
}

/** @param {RunIn} git @param {Range} range @returns {Promise<import("./types").Subject[]>} */
export async function loadSubjects(git, range) {
  const result = await git(["log", "--topo-order", "-n", "3", "--format=%H%x1f%ct%x1f%s",
    `${range.base}..${range.head}`, "--"]);
  const subjects = lines(output(result, "Ahead commits")).map(line => {
    const [raw, time, ...text] = line.split(US);
    const hash = fullOid(raw);
    if (!hash || !/^\d+$/.test(time)) throw new Error("Invalid commit preview");
    return { hash, at: Number(time), subject: text.join(US) || "(no subject)" };
  });
  if (!subjects.length) throw new Error("Range changed. Refresh the worktrees.");
  return subjects;
}
