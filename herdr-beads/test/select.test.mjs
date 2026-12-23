import test from "node:test";
import assert from "node:assert/strict";
import { settleSelection, spotOf } from "../select.js";

/** @returns {any} */
const view = (run, ready, blocked, closed) => ({ columns: Object.fromEntries(Object.entries({ run, ready, blocked, closed })
  .map(([k, ids]) => [k, ids.map((id) => ({ id }))])) });

test("a listed bead stays selected, wherever it moved", () => {
  assert.equal(settleSelection(view(["a"], ["b"], [], []), "b", { column: "run", index: 0 }), "b");
  assert.deepEqual(spotOf(view(["a"], ["c", "b"], [], []), "b"), { column: "ready", index: 1 });
});

test("else the bead that took its place, the last one, or the closest column", () => {
  const was = { column: "ready", index: 1 };
  assert.equal(settleSelection(view(["a"], ["b", "d"], [], []), "gone", was), "d");
  assert.equal(settleSelection(view(["a"], ["b"], [], []), "gone", was), "b");
  assert.equal(settleSelection(view(["a"], [], ["x", "y"], []), "gone", was), "y");
  assert.equal(settleSelection(view(["a"], [], [], ["z"]), "gone", was), "a");
});

test("nothing listed selects nothing; the first bead starts selected", () => {
  assert.equal(settleSelection(view([], [], [], []), "a", null), null);
  assert.equal(settleSelection(view([], ["b"], [], []), null, null), "b");
});
