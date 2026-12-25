// Arrival routing (mod/arrival.js): the same-workspace rule and what the launcher does for each arrival setting.
//   node --test herdr-peruse/test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTIONS, ARRIVALS, NOTCH, TARGETS, arriveAction, cardMax, clickTarget, isLive, Retraction, STALE_MS, dueHere, notchLeft, notchSize, pillItems, pillLabel,
} from "../mod/arrival.js";

test("each arrival setting picks its action", () => {
  assert.equal(arriveAction("inbox"), "inbox");
  assert.equal(arriveAction("open"), "open");
  assert.equal(arriveAction("pill"), "wait");
  assert.equal(arriveAction("auto"), "wait");
  for (const arrive of ["", "sometimes", null, undefined]) assert.equal(arriveAction(arrive), "wait");
  for (const arrive of ARRIVALS) assert.ok(ACTIONS.includes(arriveAction(arrive)));
});

const at = (id, space) => ({ id, req: { space } });
const waiting = [at("a1", "A"), at("b1", "B"), at("a2", "A"), { id: "none", req: {} }, { id: "nulls", req: { space: null } }];

test("under auto, the reviews from the focused workspace are due", () => {
  assert.deepEqual(dueHere("auto", waiting, "A").map((r) => r.id), ["a1", "a2"]);
  assert.deepEqual(dueHere("auto", waiting, "B").map((r) => r.id), ["b1"]);
  assert.deepEqual(dueHere("auto", waiting, "C"), []);
});

test("an unknown arrival behaves like auto", () => {
  for (const arrive of ["", "sometimes", null, undefined]) {
    assert.deepEqual(dueHere(arrive, waiting, "A").map((r) => r.id), ["a1", "a2"]);
  }
});

test("pill, inbox and open never open a review by workspace", () => {
  for (const arrive of ["pill", "inbox", "open"]) assert.deepEqual(dueHere(arrive, waiting, "A"), []);
});

test("without a focused workspace nothing is due, and a review without a space never is", () => {
  assert.deepEqual(dueHere("auto", waiting, null), []);
  assert.deepEqual(dueHere("auto", waiting, undefined), []);
  assert.deepEqual(dueHere("auto", waiting, ""), []);
});

test("the targets cover what a press returns", () => {
  assert.deepEqual(TARGETS, ["origin", "here"]);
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

test("collapsed, the notch is the header alone for any count", () => {
  for (const n of [0, 1, 2, 5, 10]) assert.deepEqual(notchSize(n, false), { width: 340, height: 36, body: 0 });
});

test("expanded, the notch is the header, one row each and the bottom padding, capped", () => {
  assert.deepEqual(notchSize(0, true), { width: 340, height: 36, body: 0 });
  assert.deepEqual(notchSize(1, true), { width: 400, height: 36 + 34 + 8, body: 34 });
  assert.deepEqual(notchSize(3, true), { width: 400, height: 36 + 3 * 34 + 8, body: 3 * 34 });
  const capped = { width: 400, height: 36 + 6 * 34 + 8, body: 6 * 34 };
  for (const n of [6, 7, 8, 50]) assert.deepEqual(notchSize(n, true), capped);
});

test("a card takes the rows' place, at the open width", () => {
  for (const expanded of [false, true]) {
    assert.deepEqual(notchSize(4, expanded, 120), { width: 400, height: 156, body: 120 });
  }
  assert.deepEqual(notchSize(1, false, 0), { width: 400, height: 36, body: 0 });
});

test("the window holds the widest shape and its shoulders, centred and never off the left edge", () => {
  assert.ok(NOTCH.window >= NOTCH.openWidth + 2 * NOTCH.shoulder);
  assert.equal(notchLeft(2560), (2560 - NOTCH.window) / 2);
  assert.equal(notchLeft(1001), Math.round((1001 - NOTCH.window) / 2));
  assert.equal(notchLeft(300), 0);
});

test("a card is capped to the window, with room to stay usable in a tiny one", () => {
  assert.equal(cardMax(1440), 1440 - NOTCH.header - 40);
  assert.equal(cardMax(500.6), 500 - NOTCH.header - 40);
  assert.equal(cardMax(100), 120);
});

test("a notch counts as up only while it beats, is open and isn't retracting", () => {
  const up = { closed: false, age: 0, closing: false };
  assert.equal(isLive(up), true);
  assert.equal(isLive({ ...up, age: STALE_MS }), false);
  assert.equal(isLive({ ...up, closed: true }), false);
  assert.equal(isLive({ ...up, closing: true }), false, "an arrival then opens a new one");
});

test("only the retraction under way may close the window", () => {
  const r = new Retraction();
  assert.equal(r.active, false);
  const first = r.start();
  assert.equal(r.current(first), true);
  r.cancel();
  assert.equal(r.current(first), false);
  const second = r.start();
  assert.equal(r.current(first), false, "the first timer can't cut the second short");
  assert.equal(r.current(second), true);
  assert.equal(r.active, true);
});
