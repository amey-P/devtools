// node --test herdr-git/test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createGate } from "../visible.js";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

// Put a fresh gate into the hidden state.
const hiddenGate = () => {
  const g = createGate();
  g.step(false);
  return g;
};

test("initial state is visible and not paused", () => {
  assert.equal(createGate().paused, false);
});

test("visible + true -> run, stays visible", () => {
  const g = createGate();
  assert.equal(g.step(true), "run");
  assert.equal(g.paused, false);
  assert.equal(g.step(true), "run");
});

test("visible + false -> skip, becomes hidden", () => {
  const g = createGate();
  assert.equal(g.step(false), "skip");
  assert.equal(g.paused, true);
});

test("visible + null -> skip, becomes hidden", () => {
  const g = createGate();
  assert.equal(g.step(null), "skip");
  assert.equal(g.paused, true);
});

test("hidden + false -> skip, stays hidden", () => {
  const g = hiddenGate();
  assert.equal(g.step(false), "skip");
  assert.equal(g.paused, true);
});

test("hidden + null -> skip, stays hidden", () => {
  const g = hiddenGate();
  assert.equal(g.step(null), "skip");
  assert.equal(g.paused, true);
});

test("hidden + true -> resume, becomes visible", () => {
  const g = hiddenGate();
  assert.equal(g.step(true), "resume");
  assert.equal(g.paused, false);
  assert.equal(g.step(true), "run");
});

test("paused is true exactly while hidden, over a sequence", () => {
  const g = createGate();
  const seq = [true, false, false, null, true, true, null, true];
  const hidden = [false, true, true, true, false, false, true, false];
  seq.forEach((v, i) => {
    g.step(v);
    assert.equal(g.paused, hidden[i], `after step ${i} (${v})`);
  });
});

test("exactly one resume per hidden->visible edge", () => {
  const g = createGate();
  const seq = [true, false, false, true, true, true, null, null, true, false, true, true];
  const out = seq.map((v) => g.step(v));
  assert.deepEqual(out, [
    "run", "skip", "skip", "resume", "run", "run",
    "skip", "skip", "resume", "skip", "resume", "run",
  ]);
  assert.equal(out.filter((r) => r === "resume").length, 3);
});

test("gates are independent instances", () => {
  const a = createGate();
  const b = createGate();
  a.step(false);
  assert.equal(a.paused, true);
  assert.equal(b.paused, false);
});

test("the three visible.js copies are byte-identical", () => {
  const git = readFileSync(here("../visible.js"));
  const usage = readFileSync(here("../../herdr-usage/agent-usage/visible.js"));
  const peruse = readFileSync(here("../../herdr-peruse/mod/visible.js"));
  assert.ok(git.equals(usage), "herdr-git vs herdr-usage/agent-usage");
  assert.ok(git.equals(peruse), "herdr-git vs herdr-peruse/mod");
});
