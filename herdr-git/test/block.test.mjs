import test from "node:test";
import assert from "node:assert/strict";
import { blockSize, stillAsked } from "../block.js";

const now = { open: false, width: 248, loaded: true, error: null };

test("folded or on the rail it is as tall as what it draws, open it shares the room", () => {
  assert.deepEqual(blockSize(now), { px: 56 });
  assert.deepEqual(blockSize({ ...now, open: true }), { weight: 1 });
  assert.deepEqual(blockSize({ ...now, open: true, width: 44 }), { px: 56 });
});

test("the Retry line is not cut, and an open section with nothing to show stays small", () => {
  assert.deepEqual(blockSize({ ...now, error: "git failed" }), { px: 84 });
  assert.deepEqual(blockSize({ ...now, open: true, loaded: false, error: "Not a git repository" }), { px: 56 });
  assert.equal(blockSize({ ...now, open: true, loaded: false }), null);
});

test("a height other than the one asked for is asked again, a shared one is not", () => {
  const px = JSON.stringify({ px: 56 }), weight = JSON.stringify({ weight: 1 });
  assert.equal(stillAsked(px, 412), "");
  assert.equal(stillAsked(px, 56.4), px);
  assert.equal(stillAsked(weight, 412), weight);
  assert.equal(stillAsked("", 412), "");
});
