import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseServices } from "../agent-usage/config.js";
import { readers, vendors } from "../agent-usage/vendors.mjs";

const now = Date.parse("2026-06-01T00:00:00Z");
const reset = "2026-06-01T05:00:00.000Z";
const parse = (key, json) => vendors[key].limits.parse(json, now);

test("the catalog covers each vendor once and invalid catalogs never enable defaults", () => {
  const catalog = parseServices(readFileSync(new URL("../agent-usage/services.json", import.meta.url), "utf8"));
  assert.deepEqual(catalog.map(s => s.key).sort(), Object.keys(vendors).sort());
  for (const { usage } of Object.values(vendors)) if (usage) assert.ok(readers[usage.source]);
  for (const text of [null, "{", "{}", '{"services":[{"key":"pi"},{}]}']) assert.deepEqual(parseServices(text), []);
});

test("Claude and Go preserve window order and normalize reset times", () => {
  const claude = parse("claude", { five_hour: { utilization: 0, resets_at: reset }, seven_day_sonnet: { utilization: 20 } });
  assert.deepEqual(claude.windows, [
    { label: "5h", minutes: 300, pct: 0, resets_at: reset },
    { label: "week · sonnet", minutes: 10080, pct: 20, resets_at: null },
  ]);
  const go = parse("opencode-go", { usage: {
    monthly: { percent: 110, resetsAt: reset }, rolling: { percent: 24, resetsAt: Date.parse(reset) / 1000 },
  } });
  assert.deepEqual(go.windows.map(w => [w.label, w.pct, w.resets_at]), [["5h", 24, reset], ["month", 100, reset]]);
});

test("WHAM prefers absolute resets, otherwise uses seconds from fetch time", () => {
  const result = parse("codex", { plan_type: "plus", rate_limit: {
    primary_window: { used_percent: 20, limit_window_seconds: 18000, reset_at: Date.parse(reset) / 1000, reset_after_seconds: 1 },
    secondary_window: { used_percent: 0, limit_window_seconds: 604800, reset_after_seconds: 18000 },
  } });
  assert.equal(result.plan, "plus");
  assert.deepEqual(result.windows, [
    { label: "5h", minutes: 300, pct: 20, resets_at: reset },
    { label: "week", minutes: 10080, pct: 0, resets_at: reset },
  ]);
  for (const rate_limit of [null, {}, { primary_window: {} }]) assert.equal(parse("codex", { rate_limit }).state, "error");
});

test("DeepSeek prefers valid USD, including zero, and falls back to CNY without a bar", () => {
  const cny = { currency: "CNY", total_balance: "31.75" };
  const usd = total_balance => ({ currency: "USD", total_balance });
  assert.deepEqual(parse("deepseek", { balance_infos: [cny] }), {
    state: "ok", balance: { currency: "CNY", amount: 31.75, low: false },
  });
  assert.deepEqual(parse("deepseek", { is_available: false, balance_infos: [cny, usd("0")] }).balance,
    { currency: "USD", amount: 0, low: true });
  for (const raw of [null, "", " ", "oops", "Infinity", false]) {
    assert.equal(parse("deepseek", { balance_infos: [usd(raw)] }).state, "error");
    assert.equal(parse("deepseek", { balance_infos: [usd(raw), cny] }).balance.currency, "CNY");
  }
});

const text = {
  model_name: "MiniMax-M2", start_time: now, end_time: Date.parse(reset),
  current_interval_usage_count: 2, current_interval_total_count: 10,
  current_weekly_usage_count: 7, current_weekly_total_count: 10,
};
const minimax = (...model_remains) => parse("minimax", { model_remains, base_resp: { status_code: 0 } });

test("MiniMax prefers text and reads counts as remaining, with independent resets", () => {
  const excluded = { model_name: "MiniMax-M1", current_interval_total_count: 0, current_weekly_total_count: 0,
    current_interval_status: 3, current_weekly_status: 3, current_interval_remaining_percent: 0 };
  const general = { ...text, model_name: "General", current_interval_remaining_percent: 99 };
  const video = { ...text, model_name: "Video-01" };
  assert.deepEqual(minimax(excluded, general, video, text).windows, [
    { label: "5h", minutes: 300, pct: 80, resets_at: reset },
    { label: "week", minutes: 10080, pct: 30, resets_at: null },
  ]);
  assert.equal(minimax(excluded, video, general).windows[0].pct, 1);
  assert.equal(minimax(excluded, video).state, "error");
});

test("MiniMax prefers percentages, boosts weekly remaining, clamps and hides unsupported weeks", () => {
  const row = { ...text, current_interval_remaining_percent: 80, current_weekly_remaining_percent: 40,
    weekly_boost_permille: 1500, weekly_end_time: Date.parse(reset) };
  assert.deepEqual(minimax(row).windows.map(w => [w.pct, w.resets_at]), [[20, reset], [40, reset]]);
  assert.deepEqual(minimax({ ...row, current_interval_remaining_percent: 110, current_weekly_status: 3 }).windows.map(w => w.pct), [0]);
  assert.equal(minimax({ ...text, current_interval_total_count: 0, current_weekly_status: 3 }).state, "error");
  assert.equal(parse("minimax", { model_remains: [row], base_resp: { status_code: 1004 } }).state, "error");
});
