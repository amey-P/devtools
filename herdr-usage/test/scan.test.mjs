import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const scanner = fileURLToPath(new URL("../agent-usage/scan.mjs", import.meta.url));
const timestamp = "2026-06-01T12:00:00.000Z";

// Start a fresh process with no inherited credentials or executables (including
// macOS security). Install the stub before loading any scanner code.
function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), "usage-"));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  function write(file, data) {
    const full = join(home, file);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, Array.isArray(data) ? data.map(x => JSON.stringify(x) + "\n").join("") : JSON.stringify(data));
  }
  const env = { HOME: home, PATH: home, TZ: "UTC", CODEX_HOME: join(home, "cli") };
  const stub = join(home, "stub.cjs");
  writeFileSync(stub, `
    Date.now = () => Date.parse("${timestamp}");
    const fs = require("node:fs");
    const calls = [];
    let authReads = 0, sessionReads = 0;
    const { readFileSync, readdirSync } = fs;
    fs.readFileSync = (file, ...args) => {
      if (String(file).endsWith("/auth.json")) authReads++;
      return readFileSync(file, ...args);
    };
    fs.readdirSync = (dir, ...args) => {
      if (dir.endsWith("/sessions")) sessionReads++;
      return readdirSync(dir, ...args);
    };
    let active = 0, peak = 0;
    global.fetch = async (url, {headers, redirect}) => {
      calls.push(url);
      const reply = JSON.parse(process.env.REPLIES)[url];
      if (!reply || redirect !== "error" || headers.Authorization !== "Bearer " + reply.token ||
          headers["ChatGPT-Account-Id"] !== reply.account || headers["anthropic-beta"] !== reply.beta) {
        process.exitCode = 2;
        throw Error("Unexpected request");
      }
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      if (reply.fail) throw Error(headers.Authorization);
      return { ok: !reply.status, status: reply.status || 200, json: async () => reply.body };
    };
    process.on("exit", () => fs.writeFileSync("calls.json", JSON.stringify({ calls, peak, authReads, sessionReads })));
  `);
  function run(keys, replies, script = scanner) {
    const args = ["--require", stub, script, "--services", keys];
    if (replies) args.push("--limits");
    const stdout = execFileSync(process.execPath, args, {
      cwd: home, env: { ...env, REPLIES: JSON.stringify(replies ?? {}) }, encoding: "utf8",
    });
    const cache = join(home, ".cache/herdr-agent-usage/scan.json");
    assert.doesNotMatch(stdout, /fixture-secret|Bearer/);
    if (existsSync(cache)) assert.doesNotMatch(readFileSync(cache, "utf8"), /fixture-secret|Bearer/);
    return JSON.parse(stdout);
  }
  function scan(keys, replies) {
    const result = run(keys, replies);
    assert.equal(result.error, undefined);
    return result.providers;
  }
  return { home, write, env, scan, run, requests: () => JSON.parse(readFileSync(join(home, "calls.json"))) };
}

const wham = "https://chatgpt.com/backend-api/wham/usage";
const balance = "https://api.deepseek.com/user/balance";
const remains = "https://api.minimax.cn/v1/token_plan/remains";
const piLog = ".pi/agent/sessions/messages.jsonl";
const message = (id, provider, input) => ({ type: "message", timestamp, id, message: {
  role: "assistant", provider, model: "test", usage: { input, cost: { total: input / 10 } },
} });

test("a missing catalog or an empty selection never starts scans or requests", (t) => {
  const { home, run, scan, requests } = fixture(t);
  for (const name of ["scan.mjs", "vendors.mjs"]) copyFileSync(join(dirname(scanner), name), join(home, name));
  const result = run("codex", {}, join(home, "scan.mjs"));
  assert.match(result.error, /services.json/);
  assert.deepEqual(result.providers, {});
  assert.deepEqual(scan("", {}), {});
  assert.deepEqual(requests(), { calls: [], peak: 0, authReads: 0, sessionReads: 0 });
});

test("pi slices dedupe before filtering, work without pi enabled and leave pi totals intact", (t) => {
  const { write, scan, requests } = fixture(t);
  write(piLog, [message(1, "deepseek", 400), message(1, "minimax", 10), message(2, "deepseek", 5),
    message(3, "deepseek-other", 25), message(4, "openai-codex", 60)]);
  const slices = scan("minimax,deepseek");
  assert.deepEqual(Object.keys(slices), ["deepseek", "minimax"]);
  assert.deepEqual(slices.deepseek.models, [{ model: "deepseek/test", tokens: 5, cost: 0.5 }]);
  assert.equal(slices.deepseek.daily.at(-1).tokens, 5);
  assert.equal(slices.minimax.week.in, 10);
  assert.equal(slices.minimax.estimated, false);
  const { pi, ...again } = scan("pi,minimax,deepseek");
  assert.deepEqual(again, slices);
  assert.deepEqual(pi.today, { in: 100, out: 0, cw: 0, cr: 0, cost: 10, msgs: 4 });
  assert.equal(requests().sessionReads, 1);
  assert.equal(requests().authReads, 0);
});

test("parallel refresh uses trusted origins, isolates failures and caches results", (t) => {
  const { write, scan, env, requests } = fixture(t);
  write(piLog, [message(1, "minimax", 15)]);
  write(".pi/agent/auth.json", { minimax: { key: "fixture-secret-mm" }, deepseek: { key: "ignored" } });
  write(".mmx/config.json", { region: "cn", base_url: "https://invalid.example" });
  env.DEEPSEEK_API_KEY = "fixture-secret-ds";
  env.MINIMAX_BASE_URL = "https://invalid.example";
  const keys = "minimax,deepseek";
  assert.equal(scan(keys).deepseek.limits, undefined);
  const result = scan(keys, {
    [balance]: { token: env.DEEPSEEK_API_KEY, body: { balance_infos: [{ currency: "USD", total_balance: "0" }] } },
    [remains]: { token: "fixture-secret-mm", fail: true },
  });
  assert.equal(requests().peak, 2);
  assert.equal(requests().authReads, 1);
  assert.equal(result.minimax.today.in, 15);
  assert.equal(result.minimax.limits.state, "error");
  assert.equal(result.deepseek.limits.balance.amount, 0);
  assert.ok(result.deepseek.limits_at);
  assert.deepEqual(scan(keys), result);
  assert.deepEqual(requests().calls, []);
  assert.equal(requests().authReads, 0);
});

test("WHAM works without CLI sessions and uses exactly one complete account pair", (t) => {
  const { write, scan } = fixture(t);
  write("cli/auth.json", { tokens: { access_token: "fixture-secret-cli" } });
  write(".pi/agent/auth.json", { "openai-codex": { access: "fixture-secret-pi", accountId: "pi" } });
  const body = { rate_limit: { primary_window: { used_percent: 21, reset_after_seconds: 60 } } };
  const { codex } = scan("codex", { [wham]: { token: "fixture-secret-pi", account: "pi", body } });
  assert.equal(codex.limits.source, "api");
  assert.equal(codex.limits.windows[0].resets_at, "2026-06-01T12:01:00.000Z");
  write("cli/auth.json", { tokens: { access_token: "fixture-secret-cli", account_id: "cli" } });
  const rejected = scan("codex", { [wham]: { token: "fixture-secret-cli", account: "cli", status: 401 } });
  assert.equal(rejected.codex.limits.state, "stale");
});

test("newest usable log snapshot keeps its event age across cached scans and yields to WHAM", (t) => {
  const { write, scan } = fixture(t);
  const at = "2026-06-01T11:00:00.000Z";
  const event = (timestamp, pct, seconds) => ({ timestamp, type: "event_msg", payload: {
    type: "token_count", rate_limits: { primary: { used_percent: pct, window_minutes: 300, resets_in_seconds: seconds } },
  } });
  write("cli/sessions/a.jsonl", [event(at, 12, 7200), event(timestamp, null, 100)]);
  write("cli/sessions/b.jsonl", [event("2026-06-01T10:00:00Z", 19, 18000)]);
  write("cli/sessions/c.jsonl", [event("2026-06-01T11:30:00Z", 31, 1)]);
  const token = "fixture-secret-cli", account = "cli";
  write("cli/auth.json", { tokens: { access_token: token, account_id: account } });
  const refresh = body => scan("codex", { [wham]: { token, account, body } }).codex;
  const fallback = refresh({ rate_limit: {} });
  assert.equal(fallback.limits.source, "logs");
  assert.equal(fallback.limits_at, at);
  assert.equal(fallback.limits.as_of, at);
  assert.equal(fallback.limits.windows[0].resets_at, "2026-06-01T13:00:00.000Z");
  assert.deepEqual(scan("codex").codex, fallback);
  const live = refresh({ rate_limit: { primary_window: { used_percent: 42 } } });
  assert.equal(live.limits.windows[0].pct, 42);
  assert.deepEqual(scan("codex").codex, live);
});

test("Go uses store aliases, Claude reports expired credentials, and estimates require a listed price", (t) => {
  const { write, scan, requests } = fixture(t);
  write(".local/share/opencode/auth.json", { "opencode-zen": { key: "fixture-secret-go" } });
  write(".claude/.credentials.json", { claudeAiOauth: { accessToken: "fixture-secret-expired", expiresAt: 1 } });
  write(".claude/projects/test.jsonl", [{ type: "assistant", timestamp,
    message: { model: "claude-sonnet", usage: { input_tokens: 1000 } } }]);
  const rows = scan("opencode-go,claude,codex,deepseek", {
    "https://opencode.ai/zen/go/v1/usage": { token: "fixture-secret-go", body: { usage: { rolling: { percent: 12 } } } },
  });
  assert.equal(rows["opencode-go"].limits.windows[0].pct, 12);
  assert.equal(rows["opencode-go"].today, undefined);
  assert.equal(rows.claude.limits.state, "stale");
  assert.equal(rows.claude.estimated, true);
  assert.equal(rows.codex.estimated, false);
  assert.equal(rows.deepseek.limits.state, "signed-out");
  assert.equal(requests().authReads, 3); // CLI, pi (shared by three vendors), OpenCode
});
