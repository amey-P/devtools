// node --test herdr-sidebar/space-tree/test/
// AgentInfo.since is epoch milliseconds.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ageLabel, tabWait } from "../age.js";

const S = 1000, M = 60 * S, H = 60 * M, D = 24 * H;
const now = 1_800_000_000_000;
const ago = (ms) => now - ms;

test("ageLabel: working, idle or null since gives null", () => {
  assert.equal(ageLabel("working", ago(5 * M), now), null);
  assert.equal(ageLabel("idle", ago(5 * M), now), null);
  assert.equal(ageLabel("blocked", null, now), null);
  assert.equal(ageLabel("done", null, now), null);
});

test("ageLabel: under 60s or future since gives now", () => {
  assert.equal(ageLabel("blocked", ago(0), now), "now");
  assert.equal(ageLabel("blocked", ago(59 * S), now), "now");
  assert.equal(ageLabel("done", ago(59_999), now), "now");
  assert.equal(ageLabel("done", now + 5 * M, now), "now");
});

test("ageLabel: minutes", () => {
  assert.equal(ageLabel("blocked", ago(60 * S), now), "1m");
  assert.equal(ageLabel("done", ago(4 * M + 10 * S), now), "4m");
  assert.equal(ageLabel("done", ago(59 * M), now), "59m");
});

test("ageLabel: hours", () => {
  assert.equal(ageLabel("blocked", ago(60 * M), now), "1h");
  assert.equal(ageLabel("blocked", ago(23 * H + 59 * M), now), "23h");
});

test("ageLabel: days", () => {
  assert.equal(ageLabel("done", ago(24 * H), now), "1d");
  assert.equal(ageLabel("done", ago(3 * D), now), "3d");
});

test("tabWait: oldest blocked wins over older done", () => {
  const r = tabWait(
    [
      { status: "done", since: ago(30 * M) },
      { status: "blocked", since: ago(5 * M) },
      { status: "blocked", since: ago(10 * M) },
    ],
    now,
  );
  assert.deepEqual(r, { status: "blocked", label: "10m" });
});

test("tabWait: else the oldest done", () => {
  const r = tabWait(
    [
      { status: "working", since: ago(90 * M) },
      { status: "done", since: ago(2 * M) },
      { status: "done", since: ago(2 * H) },
      { status: "idle", since: ago(5 * D) },
    ],
    now,
  );
  assert.deepEqual(r, { status: "done", label: "2h" });
});

test("tabWait: ignores since null", () => {
  const r = tabWait(
    [
      { status: "blocked", since: null },
      { status: "done", since: ago(3 * M) },
    ],
    now,
  );
  assert.deepEqual(r, { status: "done", label: "3m" });
  assert.equal(tabWait([{ status: "blocked", since: null }], now), null);
});

test("tabWait: null when no agent qualifies", () => {
  assert.equal(tabWait([], now), null);
  assert.equal(
    tabWait([{ status: "working", since: ago(M) }, { status: "idle", since: ago(M) }], now),
    null,
  );
});
