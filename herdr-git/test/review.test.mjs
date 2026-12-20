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

test("density uses the entire checkout count, enforces narrow wrapping and honours overrides", async () => {
  const { density } = await import("../worktrees.js");
  assert.equal(density(5, 780), "relaxed");
  assert.equal(density(6, 780), "compact");
  assert.equal(density(17, 620), "relaxed");
  assert.equal(density(12, 780, "relaxed"), "relaxed");
  assert.equal(density(2, 780, "compact"), "compact");
});

test("j/k walks the rendered order while agent status changes and filtering retains the nearest path", async () => {
  const { reviewList, moveReview } = await import("../worktrees.js");
  const list = [row("c"), row("b"), row("a")];
  const agents = new Map([["c", [{ status: "blocked" }]]]);
  const state = { selected: null, frozen: null, needsOnly: false };
  const page = reviewList(list, agents, state);
  assert.deepEqual(page.rows.map(w => w.path), ["c","a","b"]);
  assert.equal(state.selected, "c");
  assert.equal(moveReview(page.rows, state, 1), 1);
  assert.equal(state.selected, "a");
  agents.clear();
  agents.set("b", [{ status: "blocked" }]);
  const refreshed = reviewList(list, agents, state);
  assert.deepEqual(refreshed.rows.map(w => w.path), ["c","a","b"]);
  moveReview(refreshed.rows, state, 1);
  assert.equal(state.selected, "b");
  moveReview(refreshed.rows, state, -1);
  assert.equal(state.selected, "a");
  state.needsOnly = true;
  const filtered = reviewList(list, agents, state);
  assert.deepEqual(filtered.rows.map(w => w.path), ["b"]);
  assert.equal(state.selected, "b");
  assert.equal(filtered.needs, 1);
  assert.equal(filtered.total.count, 3);
});
