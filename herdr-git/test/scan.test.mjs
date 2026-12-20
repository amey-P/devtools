import { test } from "node:test";
import assert from "node:assert/strict";
import { scan, settle } from "../scan.js";

const repo = { root: "/main", kind: "main", gitDir: "/main/.git", commonDir: "/main/.git" };
const oid = "a".repeat(40);
const list = (name) => `worktree /${name}\0HEAD ${oid}\0branch refs/heads/${name}\0\0`;
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
const failed = { code: 128, stdout: "", stderr: "permission denied" };
const request = { surface: "window", drill: false, mode: "auto", choice: null };
function runners({ worktrees = ok(list("main") + list("task")), bad, read = async () => null } = {}) {
  const calls = [];
  const gitAt = async (path, args) => {
    calls.push([path, ...args]);
    switch (args[0]) {
      case "worktree": return worktrees;
      case "status": return path === bad ? failed : ok(`# branch.head ${path.slice(1)}\0# branch.oid ${oid}\0` + (path === "/task" ? "? folder/\0" : ""));
      case "config": case "symbolic-ref": return { code: 1, stdout: "", stderr: "" };
      case "rev-parse": return args.includes("--absolute-git-dir") ? ok(path + "/.git") : failed;
      case "log": return args.includes("-1") ? ok("Subject\x1f100") : ok();
      default: return ok();
    }
  };
  return { git: args => gitAt("/main", args), gitAt, read, calls };
}

test("a failed list cannot route to an empty page and Retry can recover", async () => {
  const failure = await scan(runners({ worktrees: failed }), repo, request);
  assert.equal(failure.kind, "failed");
  assert.match(failure.error, /permission denied/);
  const good = await scan(runners(), repo, request);
  assert.equal(good.kind, "ok");
  const stale = settle(good, failure);
  assert.equal(stale.kind, "stale");
  assert.deepEqual(stale.value.rows.map(w => w.path), ["/main", "/task"]);
  assert.equal(settle(stale, good).kind, "ok");
});

test("overview reads each checkout once, isolates failures and avoids graph and numstat", async () => {
  const io = runners({ bad: "/task" });
  const result = await scan(io, repo, request);
  assert.equal(result.value.kind, "overview");
  assert.deepEqual(result.value.rows.map(w => w.kind), ["read", "unreadable"]);
  assert.equal(io.calls.filter(c => c.includes("worktree")).length, 1);
  assert.deepEqual(io.calls.filter(c => c.includes("status")).map(c => c[0]).sort(), ["/main","/task"]);
  assert.ok(!io.calls.some(c => c.includes("400") || c.includes("--numstat")));
});

test("one ordinary checkout opens history directly, bare roots never get a status", async () => {
  const io = runners({ worktrees: ok(list("main")) });
  assert.equal((await scan(io, repo, request)).value.kind, "detail");
  assert.ok(io.calls.some(c => c.includes("400")));
  const bare = runners({ worktrees: ok("worktree /bare\0bare\0\0") });
  const result = await scan(bare, { ...repo, root: null, kind: "bare" }, request);
  assert.equal(result.value.kind, "overview");
  assert.deepEqual(result.value.rows, []);
  assert.ok(!bare.calls.some(c => c.includes("status")));
});

test("sidebar counts untracked-only siblings and never calls a failed probe clean", async () => {
  const io = runners({worktrees: ok(list("main") + list("task") + list("broken")), bad: "/broken"});
  const result = await scan(io, repo, { ...request, surface: "sidebar" });
  assert.deepEqual(result.value.refs.worktrees.map(w => w.dirty), [false, true, null]);
  assert.ok(io.calls.some(c => c[0] === "/task" && c.includes("--untracked-files=normal")));
});

test("an unreadable operation is distinct from an idle checkout", async () => {
  const io = runners({ read: async path => {
    if (path === "/task/.git/MERGE_HEAD") throw new Error("denied");
    return null;
  } });
  const { value } = await scan(io, repo, request);
  assert.equal(value.rows[0].error, null);
  assert.match(value.rows[1].error, /denied/);
});

test("missing and capped checkouts stay visible without claiming status", async () => {
  const entries = list("main") + Array.from({ length: 40 }, (_, i) => list("task" + i)).join("") +
    "worktree /gone\0prunable missing\0\0";
  const io = runners({ worktrees: ok(entries) });
  const { value } = await scan(io, repo, request);
  assert.deepEqual(value.rows.slice(-2).map(w => w.kind), ["unscanned", "missing"]);
  assert.equal(io.calls.filter(c => c.includes("status")).length, 40);
});
