import { test } from "node:test";
import assert from "node:assert/strict";
import { record, buckets, glyph } from "../fleet/activity.js";

const M = 60000;

test("record keeps changes only, dating the first by status_ms", () => {
  const now = 100 * M;
  let h = record({}, [{ address: "t1", status: "working", statusAt: now - 5 * M, live: true }], now);
  assert.deepEqual(h.t1, [[now - 5 * M, "working"]]);
  const same = record(h, [{ address: "t1", status: "working", live: true }], now + M);
  assert.equal(same, h);
  h = record(h, [{ address: "t1", status: "idle", live: true }], now + 2 * M);
  assert.deepEqual(h.t1.at(-1), [now + 2 * M, "idle"]);
  h = record(h, [{ address: "t1", status: null, live: false }], now + 3 * M);
  assert.equal(h.t1.at(-1)[1], "ended");
});

test("a late status_ms backdates a lone first span", () => {
  const h = record({ t1: [[50 * M, "working"]] }, [{ address: "t1", status: "working", statusAt: 20 * M, live: true }], 60 * M);
  assert.deepEqual(h.t1, [[20 * M, "working"]]);
});

test("record prunes past two hours but keeps the state in force", () => {
  const now = 1000 * M;
  const h = record({ t1: [[now - 300 * M, "working"], [now - 200 * M, "idle"], [now - 10 * M, "working"]] }, [], now);
  assert.deepEqual(h.t1.map(([, s]) => s), ["idle", "working"]);
});

test("buckets measure busy share and blocked", () => {
  const now = 10 * M;
  const list = /** @type {[number, string][]} */ ([[0, "idle"], [5 * M, "working"], [7.5 * M, "blocked"], [8 * M, "idle"]]);
  const b = buckets(list, now, 10, M);
  assert.equal(b[0].busy, 0);
  assert.equal(b[0].known, true);
  assert.equal(b[5].busy, 1);
  assert.equal(b[7].busy, 1);
  assert.equal(b[7].blocked, true);
  assert.equal(b[9].busy, 0);
  assert.equal(glyph(b[5]), "⣿");
  assert.equal(glyph(b[0]), "⠀");
  assert.equal(glyph({ busy: 0, known: false }), " ");
  assert.equal(glyph({ busy: 0.3, known: true }), "⣤");
});
