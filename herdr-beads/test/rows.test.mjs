import test from "node:test";
import assert from "node:assert/strict";
import { buildModel, view } from "../model.js";
import { branchName, cardMeta, epicChips, hereLine, repoLine, sizes, step } from "../rows.js";
import { waitText } from "../words.js";

const NOW = Date.now() / 1000;
const bead = (id, more = {}) => ({ id, title: id, status: "open", priority: 2, type: "task", assignee: null, labels: [],
  created: NOW - 2 * 86400, updated: NOW, started: null, closed: null, parent: null, waitsOn: [], comments: 0, closeReason: null, ...more });
const model = (beads, ready = []) => buildModel({ where: { path: "/r/.beads", prefix: "demo" }, beads, ready: new Set(ready), at: Date.now() });
const all = { epic: null, readyOnly: false, query: "" };

const beads = [
  bead("demo-a", { status: "in_progress", started: NOW - 720 }),
  bead("demo-b", { waitsOn: ["demo-a"] }),
  bead("demo-c", { waitsOn: ["demo-a", "demo-d"] }),
  bead("demo-d"),
  bead("demo-e", { status: "deferred" }),
];
const m = model(beads, ["demo-d"]);

test("wait text names its blockers, shorter on a narrow card", () => {
  assert.equal(waitText(m, m.byId.get("demo-b")), "Waits on a, in progress");
  assert.equal(waitText(m, m.byId.get("demo-b"), true), "Waits on a");
  assert.equal(waitText(m, m.byId.get("demo-c")), "Waits on a, d");
  assert.equal(waitText(m, m.byId.get("demo-c"), true), "Waits on a +1");
  assert.equal(waitText(m, m.byId.get("demo-e")), "Deferred");
  assert.equal(waitText(m, m.byId.get("demo-d")), "");
});

test("card meta keeps only what is known", () => {
  const links = new Map([["demo-a", [{ hash: "abc", at: NOW - 360, subject: "x" }]]]);
  const run = m.byId.get("demo-a");
  assert.deepEqual(cardMeta(m, links, run, "run", 383), { wait: "", text: "Unblocks 1 · 1 commit · 6m ago", commits: 0, time: "for 12m" });
  assert.deepEqual(cardMeta(m, links, run, "run", 234), { wait: "", text: "Unblocks 1", commits: 1, time: "12m" });
  assert.equal(cardMeta(m, links, { ...run, started: null }, "run", 383).time, "");
  assert.equal(cardMeta(m, new Map(), m.byId.get("demo-d"), "ready", 383).time, "2d old");
});

test("sizes: four columns, empty ones narrow, one list under 1200", () => {
  const wide = sizes(2048, view(m, all), true);
  assert.equal(wide.stack, false);
  assert.equal(wide.detail, 440);
  assert.equal(wide.column("closed"), 132);
  assert.ok(3 * wide.column("run") + 132 + 36 <= wide.list);
  const narrow = sizes(1000, view(m, all), true);
  assert.deepEqual([narrow.stack, narrow.list, narrow.detail, narrow.column("closed")], [true, 372, 604, 372]);
  assert.equal(sizes(1000, view(m, all), false).list, 976);
});

test("movement stays in a column, and runs on in the stacked list", () => {
  const v = view(m, all);
  const [first, second] = v.columns.blocked.map((b) => b.id);
  assert.equal(step(v, first, "down", false), second);
  assert.equal(step(v, "demo-a", "down", false), "demo-a");
  assert.equal(step(v, "demo-a", "down", true), "demo-d");
  assert.equal(step(v, "demo-a", "right", false), "demo-d");
  assert.equal(step(v, "demo-a", "left", false), "demo-a");
  assert.equal(step(v, null, "down", false), "demo-a");
});

test("epic chips put open ones first and always show the filter", () => {
  const epic = (id, status = "open") => ({ bead: bead(id, { status }), progress: { closed: 0, total: 1 }, finished: false });
  const epics = [epic("demo-1", "closed"), epic("demo-2"), epic("demo-3"), epic("demo-4")];
  const ids = (r) => r.shown.map((e) => e.bead.id);
  assert.deepEqual(ids(epicChips(epics, null, 2)), ["demo-2", "demo-3"]);
  assert.deepEqual(ids(epicChips(epics, "demo-1", 2)), ["demo-2", "demo-1"]);
  assert.deepEqual(ids(epicChips(epics, "demo-4", 5)), ["demo-2", "demo-3", "demo-4"]);
  assert.equal(epicChips(epics, null, 5).hidden, 1);
});

const tree = (path, branch, more = {}) => ({ path, branch, head: "0123456789", kind: "read", op: null, base: null, tip: null, error: null,
  status: { changes: new Map(), conflicts: [] }, prunable: false, ...more });

test("git rows say only what was read", () => {
  assert.equal(hereLine(null).branch, "");
  assert.deepEqual(hereLine(tree("/r", "main")), { branch: "main", changed: "Clean", base: "", subject: "", at: 0 });
  const here = tree("/r", null, { base: { ahead: 4, behind: 1, ref: "main" }, status: { changes: new Map([["f", []]]), conflicts: [] } });
  assert.equal(hereLine(here).branch, "@ 0123456");
  assert.equal(hereLine(here).changed, "1 file changed");
  assert.equal(hereLine(here).base, "4 ahead, 1 behind main");
});

test("trouble names the worktree with its operation, conflicts and blocked agent", () => {
  const rows = [tree("/r", "main"), tree("/r2", "fix", { op: { op: "rebase" }, status: { changes: new Map([["f", []]]), conflicts: [{ path: "f" }] } })];
  const agents = new Map([["/r", [{ status: "working" }]], ["/r2", [{ status: "blocked" }]]]);
  const line = repoLine(rows, agents);
  assert.deepEqual([line.count, line.dirty, line.label], [2, 1, "1 agent working"]);
  assert.equal(line.trouble.length, 1);
  assert.deepEqual([line.trouble[0].branch, line.trouble[0].op, line.trouble[0].conflicts, line.trouble[0].blocked.status], ["fix", "Rebasing", 1, "blocked"]);
  assert.equal(repoLine(rows, new Map()).label, "");
});

test("a worktree in a rebase goes by its branch, not by the commit it stands on", () => {
  const row = /** @type {any} */ ({ path: "/w", branch: null, head: "abcdef1234", op: { op: "rebase", branch: "fix/rows" } });
  assert.equal(branchName(row), "fix/rows");
  assert.equal(branchName({ ...row, op: null }), "@ abcdef1");
});
