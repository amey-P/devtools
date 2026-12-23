import test from "node:test";
import assert from "node:assert/strict";
import { COLUMNS, buildModel, view } from "../model.js";

const bead = (id, over = {}) => ({
  id: "demo-" + id, title: "Title " + id, status: "open", priority: 2, type: "task", assignee: null, labels: [],
  created: 100, updated: 100, started: null, closed: null, parent: null, waitsOn: [], comments: 0, closeReason: null, ...over,
});
const on = (...ids) => ids.map((id) => "demo-" + id);
const model = (beads, ready = []) => buildModel({ where: { path: "/x/.beads", prefix: "demo" }, beads, ready: new Set(on(...ready)), at: 0 });
const ids = (list) => list.map((b) => b.id.slice(5));
const all = { epic: null, readyOnly: false, query: "" };

test("every item is in exactly one column, and parents are not items", () => {
  const m = model([
    bead("epic", { type: "epic" }), bead("kid", { parent: "demo-epic" }), bead("empty", { type: "epic" }),
    bead("run", { status: "in_progress" }), bead("done", { status: "closed" }), bead("later", { status: "deferred" }),
  ], ["epic", "kid", "empty"]);
  assert.deepEqual(COLUMNS, ["run", "ready", "blocked", "closed"]);
  assert.deepEqual(m.counts, { run: 1, ready: 2, blocked: 1, closed: 1, total: 5 });
  assert.equal(m.columnOf("demo-epic"), null);
  assert.equal(m.columnOf("demo-nope"), null);
  assert.equal(m.columnOf("demo-empty"), "ready");
  assert.equal(m.short("demo-kid"), "kid");
  assert.deepEqual(ids(m.children("demo-epic")), ["kid"]);
});

test("sort orders", () => {
  const m = model([
    bead("r1", { status: "in_progress", started: 1 }), bead("r2", { status: "in_progress", started: 9 }),
    bead("r0", { status: "in_progress", priority: 0 }),
    bead("old", { created: 1 }), bead("new", { created: 2 }), bead("key", { created: 3 }),
    bead("b2", { created: 2, waitsOn: on("key") }), bead("b1", { created: 1, waitsOn: on("key") }),
    bead("c1", { status: "closed", closed: 1 }), bead("c2", { status: "closed", closed: 2 }),
  ], ["old", "new", "key"]);
  assert.deepEqual(ids(m.columns.run), ["r0", "r2", "r1"]);
  assert.deepEqual(ids(m.columns.ready), ["key", "old", "new"]);
  assert.deepEqual(ids(m.columns.blocked), ["b1", "b2"]);
  assert.deepEqual(ids(m.columns.closed), ["c2", "c1"]);
});

test("waiting names blockers, a held parent, or the status", () => {
  const m = model([
    bead("a"), bead("done", { status: "closed" }), bead("b", { waitsOn: on("a", "done") }),
    bead("p", { waitsOn: on("a") }), bead("mid", { parent: "demo-p" }), bead("leaf", { parent: "demo-mid" }),
    bead("later", { status: "deferred" }), bead("sb", { status: "blocked" }), bead("sbkid", { parent: "demo-sb" }),
  ], ["a", "sbkid"]);
  assert.deepEqual(ids(m.waiting("demo-b").blockers), ["a"]);
  assert.equal(m.waiting("demo-leaf").parent.id, "demo-mid");
  assert.deepEqual(m.waiting("demo-later"), { kind: "status", status: "deferred" });
  assert.equal(m.waiting("demo-a"), null);
  assert.equal(m.waiting("demo-p"), null);
});

test("unblocks counts only a last open blocker", () => {
  const m = model([
    bead("a"), bead("x"), bead("done", { status: "closed" }),
    bead("one", { waitsOn: on("a", "done") }), bead("two", { waitsOn: on("a", "x") }),
    bead("gone", { waitsOn: on("a"), status: "closed" }), bead("later", { waitsOn: on("a"), status: "deferred" }),
    bead("p", { waitsOn: on("x") }), bead("under", { parent: "demo-p", waitsOn: on("a") }),
  ], ["a", "x"]);
  assert.deepEqual(ids(m.unblocks("demo-a")), ["one"]);
  assert.deepEqual(m.dependents("demo-a").map((d) => [d.bead.id.slice(5), d.others]), [["one", 0], ["two", 1], ["later", 0], ["under", 0]]);
});

test("a missing blocker counts as closed only if bd says ready", () => {
  const m = model([bead("a"), bead("r", { waitsOn: ["external:x:y"] }), bead("b", { waitsOn: on("a", "gone") })], ["a", "r"]);
  assert.equal(m.columnOf("demo-r"), "ready");
  assert.deepEqual(m.unblocks("demo-a"), []);
  assert.equal(m.dependents("demo-a")[0].others, 1);
});

test("epics count descendant items; finished needs every descendant closed", () => {
  const m = model([
    bead("top"), bead("sub", { parent: "demo-top", status: "closed" }),
    bead("k1", { parent: "demo-sub", status: "closed" }), bead("k2", { parent: "demo-top", status: "closed" }),
    bead("other"), bead("o1", { parent: "demo-other" }),
  ]);
  const top = m.epics.find((e) => e.bead.id === "demo-top");
  assert.deepEqual(top.progress, { closed: 2, total: 2 });
  assert.equal(top.finished, true);
  assert.equal(m.epics.find((e) => e.bead.id === "demo-other").finished, false);
});

test("filters: epic takes all descendants, query matches title or ID", () => {
  const m = model([
    bead("top"), bead("sub", { parent: "demo-top" }), bead("deep", { parent: "demo-sub", title: "Fix Parser" }),
    bead("near", { parent: "demo-top" }), bead("out", { title: "parser docs" }),
  ], ["deep"]);
  assert.equal(view(m, all).filtered, false);
  assert.deepEqual(view(m, { ...all, epic: "demo-top" }).counts, { run: 0, ready: 1, blocked: 1, closed: 0, total: 2 });
  assert.equal(view(m, { ...all, query: "PARSER" }).counts.total, 2);
  assert.equal(view(m, { ...all, query: "Mo-NeAr" }).counts.total, 1);
  assert.deepEqual(ids(view(m, { ...all, readyOnly: true }).columns.ready), ["deep"]);
  assert.equal(view(m, { ...all, readyOnly: true }).counts.total, 1);
});

test("cycles in parents and blockers end", () => {
  const m = model([
    bead("a", { parent: "demo-b" }), bead("b", { parent: "demo-a" }), bead("self", { parent: "demo-self", waitsOn: on("self") }),
    bead("c", { waitsOn: on("d"), parent: "demo-a" }), bead("d", { waitsOn: on("c") }),
  ]);
  assert.deepEqual(m.counts, { run: 0, ready: 0, blocked: 3, closed: 0, total: 3 });
  assert.deepEqual(ids(m.waiting("demo-d").blockers), ["c"]);
  view(m, { ...all, epic: "demo-a" });
  m.unblocks("demo-d");
});

test("2000 beads build quickly", () => {
  const beads = Array.from({ length: 2000 }, (_, i) => bead("n" + i, {
    status: ["open", "open", "closed", "in_progress"][i % 4], priority: i % 5, created: i,
    parent: i % 10 ? "demo-n" + (i - (i % 10)) : null, waitsOn: i > 3 ? on("n" + (i - 3), "n" + (i >> 1)) : [],
  }));
  // The best of five: a busy machine can stall any single run.
  let ms = Infinity;
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    assert.equal(model(beads).counts.total, 1800);
    ms = Math.min(ms, performance.now() - start);
  }
  assert.ok(ms < 100, `took ${ms} ms`);
});
