// Arrival routing (mod/arrival.js): the same-workspace rule and what the launcher does for each arrival setting.
//   node --test herdr-peruse/test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIONS, ARRIVALS, TARGETS, PILL_BOTTOM, PILL_CAP, PILL_HEADER, PILL_ROW, PILL_WIDTH,
  arriveAction, clickTarget, pillHeight, pillItems, pillLabel, sameSpace,
} from "../mod/arrival.js";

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

const rec = (id, created, extra = {}) => ({ id, req: { id, created, ...(extra.req ?? {}) }, ...extra });

test("pillItems handles empty, one and many records, newest first", () => {
  assert.deepEqual(pillItems([]), []);
  assert.deepEqual(pillItems(null), []);
  assert.deepEqual(pillItems(undefined), []);
  const one = rec("a", 10);
  assert.deepEqual(pillItems([one]).map((r) => r.id), ["a"]);
  const many = [rec("old", 100), rec("new", 300), rec("mid", 200)];
  assert.deepEqual(pillItems(many).map((r) => r.id), ["new", "mid", "old"]);
  // Input order is not mutated.
  assert.deepEqual(many.map((r) => r.id), ["old", "new", "mid"]);
});

test("pillItems filters needsYou when present and keeps records without the field", () => {
  const records = [
    rec("waiting", 1, { needsYou: true }),
    rec("done", 2, { needsYou: false }),
    { req: { created: 3 } },
  ];
  assert.deepEqual(pillItems(records).map((r) => r.req.created), [3, 1]);
});

test("pillLabel names the agent, kind and space › tab", () => {
  const plan = { agent: "claude", kind: "plan", parent: { app: "claude-code", space_name: "agentctl", tab_name: "work" } };
  assert.equal(pillLabel(plan), "Claude Code · Plan · agentctl › work");
  const choice = { agent: "pi", kind: "choice", parent: { app: "pi", space_name: "Peruse", tab_name: null } };
  assert.equal(pillLabel(choice), "pi · Decision · Peruse");
  const ask = { agent: "codex", kind: "ask", parent: { app: null, space_name: null, tab_name: "t1" } };
  assert.equal(pillLabel(ask), "Codex · Ask · t1");
});

test("pillLabel falls back to the parent app, then An agent, and omits a missing place", () => {
  assert.equal(pillLabel({ agent: null, kind: "doc", parent: { app: "claude", space_name: null, tab_name: null } }), "Claude Code · Document");
  assert.equal(pillLabel({ agent: null, kind: "ask", parent: { app: null } }), "An agent · Ask");
  assert.equal(pillLabel({ kind: "plan" }), "An agent · Plan");
  assert.equal(pillLabel(null), "An agent · Review");
});

test("pillHeight is 40 collapsed for any count and width is always 340", () => {
  for (const n of [0, 1, 2, 5, 10]) {
    assert.deepEqual(pillHeight(n, false), { width: 340, height: 40 });
    assert.equal(pillHeight(n, false).width, PILL_WIDTH);
  }
  assert.equal(PILL_WIDTH, 340);
  assert.equal(PILL_HEADER, 40);
});

test("pillHeight expands to header + rows with a cap and scrolls beyond it", () => {
  assert.deepEqual(pillHeight(0, true), { width: PILL_WIDTH, height: PILL_HEADER });
  assert.deepEqual(pillHeight(1, true), { width: PILL_WIDTH, height: PILL_HEADER + PILL_ROW + PILL_BOTTOM });
  assert.deepEqual(pillHeight(2, true), { width: PILL_WIDTH, height: PILL_HEADER + 2 * PILL_ROW + PILL_BOTTOM });
  const capped = pillHeight(PILL_CAP, true).height;
  assert.equal(capped, PILL_HEADER + PILL_CAP * PILL_ROW + PILL_BOTTOM);
  assert.equal(pillHeight(PILL_CAP + 1, true).height, capped);
  assert.equal(pillHeight(50, true).height, capped);
  assert.ok(pillHeight(1, true).height > 40);
  assert.ok(pillHeight(1, true).height < pillHeight(2, true).height);
});
