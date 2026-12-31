import test from "node:test";
import assert from "node:assert/strict";
import { verifiedReset } from "../adapters.js";

const now = Date.parse("2026-12-31T09:00:00Z");
const hour = 3_600_000;
const reset = now + hour;
const at = reset / 1000;
const mini = { model: { provider: "minimax", id: "MiniMax-M4" }, error: "rate limit exceeded" };
const go = { model: { provider: "opencode-go" }, error: "GoUsageLimitError: enable available balance usage" };
const codex = { model: { provider: "openai-codex" }, error: "You have hit your ChatGPT usage limit. Try again in ~60 min." };
const check = (failure, data) => verifiedReset(failure, () => data, () => now);
const noLookup = failure => verifiedReset(failure, () => assert.fail("unexpected lookup"), () => now);

const general = { model_name: "General", current_interval_remaining_percent: 0, end_time: reset };
const exact = { ...general, model_name: "minimax-m4", start_time: reset - 5 * hour };
const rows = (...model_remains) => check(mini, { model_remains });

test("MiniMax selects the active model, or General when no enabled exact row exists", async () => {
  const other = { ...exact, model_name: "MiniMax-M3" };
  const disabled = { ...exact, current_interval_total_count: 0, current_interval_status: 3 };
  assert.equal(await rows(other, { ...general, current_interval_remaining_percent: 90 }, exact), reset);
  assert.equal(await rows(other, disabled, general), reset);
  assert.equal(await rows(other, disabled), undefined);
  assert.equal(await rows(general, { ...exact, current_interval_remaining_percent: 1 }), undefined);
  assert.equal(await rows(exact, exact), undefined);
  assert.equal(await check(mini, { model_remains: [exact], base_resp: { status_code: 1004 } }), undefined);
});

test("MiniMax counts mean remaining and only replace an absent percentage", async () => {
  const counts = { ...general, current_interval_remaining_percent: undefined,
    current_interval_total_count: 12, current_interval_usage_count: 0 };
  assert.equal(await rows(counts), reset);
  for (const change of [{ current_interval_total_count: 0 }, { current_interval_usage_count: 12 },
    { current_interval_remaining_percent: 1 }, { current_interval_remaining_percent: "0" },
    { current_interval_remaining_percent: null }, { current_interval_total_count: undefined }])
    assert.equal(await rows({ ...counts, ...change }), undefined);
});

test("MiniMax rejects other intervals, exhausted weeks and wrong reset units", async () => {
  for (const change of [{ current_weekly_remaining_percent: 0 }, { start_time: reset - 7 * 24 * hour },
    { current_weekly_total_count: 12, current_weekly_usage_count: 0 }, { end_time: at },
    { end_time: undefined, weekly_end_time: reset }, { end_time: now }])
    assert.equal(await rows({ ...general, ...change }), undefined);
  assert.equal(await rows({ ...general, current_weekly_status: 3, current_weekly_remaining_percent: 0 }), reset);
});

const rolling = { percent: 100, resetsAt: at };
const goUsage = (changes, other) => check(go, { usage: { rolling: { ...rolling, ...changes }, ...other } });

test("Go balance upsell permits a lookup, only a spent rolling lane proves exhaustion", async () => {
  assert.equal(await goUsage(), reset);
  assert.equal(await goUsage({ percent: 105, resetsAt: new Date(reset).toISOString() }), reset);
  assert.equal(await goUsage({ resetsAt: "2026-12-31T15:30:00+05:30" }), reset);
  for (const changes of [{ percent: 99.99 }, { percent: "100" }, { resetsAt: undefined },
    { resetsAt: reset }, { resetsAt: "12:00" }, { resetsAt: String(at) }])
    assert.equal(await goUsage(changes), undefined);
  for (const key of ["weekly", "monthly"]) {
    assert.equal(await goUsage({}, { [key]: rolling }), undefined);
    assert.equal(await goUsage({}, { [key]: { percent: 12 } }), reset);
  }
});

test("time remaining is bounded independently of window duration", async () => {
  for (const offset of [-1, 0, 18001]) assert.equal(await goUsage({ resetsAt: now / 1000 + offset }), undefined);
  assert.equal(await goUsage({ resetsAt: now / 1000 + 18000 }), now + 5 * hour);
});

function bucket(name, minutes = 300, percent = 100, seconds = at) {
  return { [`x-codex-${name}-window-minutes`]: String(minutes),
    [`x-codex-${name}-used-percent`]: String(percent), [`x-codex-${name}-reset-at`]: String(seconds) };
}
const wham = { limit_window_seconds: 18000, used_percent: 100, reset_at: at };
const usage = (primary_window, secondary_window) => ({ rate_limit: { primary_window, secondary_window } });

test("ChatGPT pairs all three headers within either bucket and skips WHAM", async () => {
  for (const name of ["primary", "secondary"])
    assert.equal(await noLookup({ ...codex, headers: bucket(name) }), reset);
  const headers = { ...bucket("primary", 10080, 88), ...bucket("secondary") };
  assert.equal(await noLookup({ ...codex, headers }), reset);
  for (const bad of [bucket("primary", 10080), { ...headers, ...bucket("primary", 10080) },
    bucket("primary", 300, 100, now / 1000), bucket("primary", 300, 100, reset)])
    assert.equal(await noLookup({ ...codex, headers: bad }), undefined);
});

test("ChatGPT cannot combine buckets, position or raw stream resets into five-hour proof", async () => {
  const headers = { ...bucket("primary"), "x-codex-secondary-reset-at": String(at) };
  delete headers["x-codex-primary-reset-at"];
  assert.equal(await check({ ...codex, headers }, {}), undefined);
  const stream = { text: "usage_limit_reached", resetsAt: at };
  assert.equal(await check({ ...codex, stream }, {}), undefined);
  assert.equal(await check({ ...codex, stream }, usage(wham)), reset);
  assert.equal(await check({ ...codex, stream }, usage({ ...wham, reset_at: at + 300 })), undefined);
});

test("WHAM requires exact seconds, exhaustion and a valid reset, with either order", async () => {
  const week = { ...wham, limit_window_seconds: 604800 };
  assert.equal(await check(codex, usage(wham)), reset);
  const relative = { ...wham, reset_at: undefined, reset_after_seconds: 3600 };
  assert.equal(await check(codex, usage({ ...week, used_percent: 99 }, relative)), reset);
  for (const data of [usage(week), usage(week, wham), usage(wham, wham),
    usage({ ...wham, limit_window_seconds: undefined }), usage({ ...wham, used_percent: 99 }),
    usage({ ...relative, reset_at: now / 1000 }), usage({ ...relative, reset_after_seconds: -1 }),
    usage({ ...wham, reset_at: reset }), { primary_window: wham }])
    assert.equal(await check(codex, data), undefined);
});

test("hard stops, unrelated failures, bare 429s and unsupported providers never query usage", async () => {
  for (const failure of [mini, go, codex]) {
    for (const reason of ["billing", "insufficient_quota", "workspace admin limit", "subscription_sharing_usage_limit_exceeded",
      "authentication failed", "monthly limit", "weekly limit", "FreeUsageLimitError", "pay-as-you-go", "context length"])
      assert.equal(await noLookup({ ...failure, error: failure.error + " " + reason }), undefined, reason);
    for (const error of ["Retry-After: 3600", "429", "available balance", "connection closed"])
      assert.equal(await noLookup({ ...failure, status: 429, error }), undefined);
    for (const status of [401, 402, 403, 500])
      assert.equal(await noLookup({ ...failure, status }), undefined);
  }
  for (const provider of ["openai", "opencode", "opencode-zen", "anthropic"])
    assert.equal(await noLookup({ ...codex, model: { provider } }), undefined);
});

test("a known unspent five-hour bucket or conflicting exhausted windows veto fallback", async () => {
  for (const headers of [bucket("primary", 300, 5), { ...bucket("primary"), ...bucket("secondary") }])
    assert.equal(await noLookup({ ...codex, headers }), undefined);
  assert.equal(await check(codex, { rate_limit: { primary_window: wham,
    monthly_window: { used_percent: 100, limit_window_seconds: 2592000 } } }), undefined);
});
