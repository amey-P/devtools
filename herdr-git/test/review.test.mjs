import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStatus } from "../load.js";
import { conflictSummary, stateLabel, sortWorktrees, totals } from "../worktrees.js";

const status = (paths = []) => parseStatus("# branch.head task\0# branch.oid " + "a".repeat(40) +
  "\0" + paths.map(p => `u UU N... 1 1 1 1 a b c ${p}\0`).join(""));
const row = (path, extra = {}) => ({ kind: "read", path, status: status(), ...extra });

test("conflict disclosure shows two complete paths and a remainder", () => {
  assert.equal(conflictSummary(status(["one"])), "1 conflict · one");
  assert.equal(conflictSummary(status([".gitignore", "doc file"])), "2 conflicts · .gitignore · doc file");
  assert.equal(conflictSummary(status(["one", "two", "three", "four"])), "4 conflicts · one · two +2");
  assert.equal(conflictSummary(status()), "");
});

test("operations and blocked agents never inflate conflict counts or lose priority to Here", () => {
  const merge = row("merge", { op: { op: "merge" } });
  const conflict = row("conflict", { status: status(["a", "b"]), op: merge.op });
  const list = [row("here"), row("ahead", { base: { ahead: 2 } }), row("blocked"), merge, conflict,
    { path: "unknown", kind: "unreadable", error: "Cannot read status" }];
  const agents = new Map(["blocked", "conflict"].map(path => [path, [{ status: "blocked" }]]));
  assert.equal(stateLabel(merge), "Merge in progress");
  assert.equal(stateLabel(conflict), "2 conflicts");
  assert.equal(totals([merge], agents).conflicted, 0);
  assert.equal(totals(list, agents).conflicted, 2);
  assert.equal(totals(list, agents).blocked, 2);
  assert.deepEqual(sortWorktrees(list, agents).map(w => w.path),
    ["conflict", "merge", "blocked", "unknown", "ahead", "here"]);
});
