// Arrival routing (mod/arrival.js): the same-workspace rule and what the launcher does for each arrival setting.
//   node --test herdr-peruse/test
import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTIONS, ARRIVALS, TARGETS, arriveAction, clickTarget, sameSpace } from "../mod/arrival.js";

test("sameSpace compares the exact space id only", () => {
  assert.equal(sameSpace({ space: "w1" }, { space: "w1" }), true);
  assert.equal(sameSpace({ space: "w1" }, { space: "w2" }), false);
  assert.equal(sameSpace({ space: "w1" }, null), false);
  assert.equal(sameSpace({ space: "w1" }, { space: null }), false);
});

test("sameSpace is false without req.space, even when focus has no space either", () => {
  assert.equal(sameSpace({}, { space: "w1" }), false);
  assert.equal(sameSpace({ space: null }, { space: null }), false);
  assert.equal(sameSpace({ space: undefined }, { space: undefined }), false);
  assert.equal(sameSpace(null, { space: "w1" }), false);
  assert.equal(sameSpace(undefined, null), false);
});

test("each arrival setting picks its action", () => {
  assert.equal(arriveAction("inbox", false), "inbox");
  assert.equal(arriveAction("inbox", true), "inbox");
  assert.equal(arriveAction("pill", false), "pill");
  assert.equal(arriveAction("pill", true), "pill");
  assert.equal(arriveAction("open", false), "open");
  assert.equal(arriveAction("open", true), "open");
});

test("auto opens here in the same workspace and shows the pill elsewhere", () => {
  assert.equal(arriveAction("auto", true), "here");
  assert.equal(arriveAction("auto", false), "pill");
});

test("an unknown or missing arrival behaves like auto", () => {
  for (const arrive of ["", "sometimes", null, undefined]) {
    assert.equal(arriveAction(arrive, true), "here");
    assert.equal(arriveAction(arrive, false), "pill");
  }
});

test("the exported constants cover every value the helpers return", () => {
  assert.deepEqual(ARRIVALS, ["auto", "pill", "open", "inbox"]);
  assert.deepEqual(ACTIONS, ["inbox", "pill", "open", "here"]);
  assert.deepEqual(TARGETS, ["origin", "here"]);
  for (const arrive of ARRIVALS) {
    for (const here of [true, false]) assert.ok(ACTIONS.includes(arriveAction(arrive, here)));
  }
});

test("left click goes to the review and right click opens here", () => {
  assert.equal(clickTarget("left"), "origin");
  assert.equal(clickTarget("right"), "here");
  assert.ok(TARGETS.includes(clickTarget("left")));
  assert.ok(TARGETS.includes(clickTarget("right")));
});

test("any other press does nothing", () => {
  for (const button of ["middle", "back", "forward", "", null, undefined, "LEFT"]) {
    assert.equal(clickTarget(button), null);
  }
});
