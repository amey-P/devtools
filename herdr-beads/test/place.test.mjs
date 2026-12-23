import test from "node:test";
import assert from "node:assert/strict";
import { folders, locate, worktreeRows } from "../place.js";
import { bd } from "./host.mjs";

const pane = (pane, tab, cwd) => ({ pane, tab, terminal: pane, cwd });
const spaces = [{ id: "s", active: true, folder: "/space", machine: "vps", tabs: [{ id: "t" }] }];
const panes = [pane("a", "t", "/a"), pane("b", "t", "/b/"), pane("c", "other", "/c")];

test("the focused terminal comes first, then the tab's others, then the space's folder", () => {
  const at = folders({ props: null, panes, focused: { tab: "t", pane: "b", cwd: "/b" }, spaces }, null);
  assert.deepEqual(at, { candidates: ["/b", "/a", "/space"], on: "vps", tab: "t" });
  assert.deepEqual(folders({ props: { folder: "/x" }, panes, focused: null, spaces }, at), { candidates: ["/x"], on: null, tab: null });
});

test("the board taking the keyboard keeps the folder; another tab does not", () => {
  const at = folders({ props: null, panes, focused: { tab: "t", pane: "b", cwd: "/b" }, spaces }, null);
  assert.equal(folders({ props: null, panes, focused: { tab: "t", pane: null, cwd: null }, spaces }, at), at);
  assert.equal(folders({ props: null, panes, focused: { tab: "other", pane: null, cwd: null }, spaces }, at).candidates[0], "/c");
});

const io = (repos, bdPath = "bd") => {
  const { exec } = bd(repos);
  return { exec: (argv, cwd) => exec(argv, { cwd }), bd: bdPath, git: (args, cwd) => exec(["git", ...args], { cwd }), read: async () => null };
};

test("folders outside any project are skipped, a repo without beads is not", async () => {
  const both = { "/plain": null, "/beads": { beads: [] } };
  assert.equal((await locate(["/tmp", "/beads"], io(both))).where.path, "/beads/.beads");
  const plain = await locate(["/plain", "/beads"], io(both));
  assert.equal(plain.where, null);
  assert.equal(plain.repo.root, "/plain");
  assert.equal(await locate(["/tmp"], io(both)), null);
  assert.equal((await locate(["/beads"], io(both, null))).where, null);
});

test("a failing bd is reported next to the repo", async () => {
  const at = io({ "/r": { beads: [] } });
  const place = await locate(["/r"], { ...at, exec: async () => ({ code: 1, stdout: "", stderr: "Error: database is locked" }) });
  assert.equal(place.error, "database is locked");
  assert.equal(place.repo.root, "/r");
});

test("a repo with one checkout gives one row", () => {
  const tree = { path: "/r", bare: false, branch: "main" };
  const page = { kind: "detail", refs: { worktrees: [{ path: "/r.git", bare: true }, tree] }, status: { branch: "main" }, op: null,
    delta: { ahead: 1 }, commits: [{ wip: true, subject: "", at: 0 }, { subject: "Fix", at: 9 }] };
  const [row] = worktreeRows(/** @type {any} */ (page));
  assert.equal(row.path, "/r");
  assert.deepEqual(row.tip, { subject: "Fix", at: 9 });
  assert.equal(row.base.ahead, 1);
  assert.deepEqual(worktreeRows(null), []);
});
