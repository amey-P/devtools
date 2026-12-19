// Node-only. Readers turn log lines into records. Vendors independently select
// a reader (optionally a provider slice) and an authenticated limits request.
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";

/** @import {Limits, LimitWindow} from "./types.js" */

// One session-log line, parsed into: [day, model, in, out, cacheWrite5m, cacheWrite1h, cacheRead, cost|null, dedupeKey|null].
/** @typedef {[string, string, number, number, number, number, number, number | null, string | null]} Rec */
/** @typedef {{ at: string, limits: Limits }} Snapshot */
/** @typedef {{ model?: string, snapshot?: Snapshot }} FileState */
/** @typedef {{ dirs: string[], parseLine: (o: any, st: FileState) => Rec | null }} Reader */
/** @typedef {{ source: string, prefix?: string }} Usage */
/** @typedef {{ bearer: string, headers?: Record<string, string>, expiresAtMs?: number, plan?: string }} Auth */
/** @typedef {(file: string) => any} ReadJson */
/** @typedef {{ auth: (read: ReadJson) => Auth | null, url: string | ((read: ReadJson) => string), parse: (json: any, nowMs: number) => Limits, fallback?: "snapshot" }} RequestDef */

const HOME = os.homedir();
const CLAUDE = process.env.CLAUDE_CONFIG_DIR || path.join(HOME, ".claude");
const CODEX = process.env.CODEX_HOME || path.join(HOME, ".codex");
const PI = path.join(HOME, ".pi", "agent");

// $ per million tokens: [input, output, cache write 5m, cache write 1h, cache read].
// First matching prefix wins. Estimates only (API list prices).
/** @type {Array<[string, [number, number, number, number, number]]>} */
const PRICES = [
  ["claude-fable", [10, 50, 12.5, 20, 0.25]],
  ["claude-mythos", [10, 50, 12.5, 20, 0.25]],
  ["claude-opus-5-5", [4, 20, 5, 8, 0.2]],
  ["claude-opus-4-5", [5, 25, 6.25, 10, 0.5]],
  ["claude-opus-4-1", [15, 75, 18.75, 30, 1.5]],
  ["claude-opus-4-0", [15, 75, 18.75, 30, 1.5]],
  ["claude-opus-4-2", [15, 75, 18.75, 30, 1.5]],
  ["claude-opus", [5, 25, 6.25, 10, 0.5]],
  ["claude-sonnet-4-6", [3, 15, 3.75, 6, 0.3]],
  ["claude-sonnet-4", [3, 15, 3.75, 6, 0.3]],
  ["claude-sonnet", [2, 10, 2.5, 4, 0.2]],
  ["claude-haiku-5", [0.1, 0.5, 0.125, 0.2, 0.01]],
  ["claude-haiku", [1, 5, 1.25, 2, 0.1]],
];
/** @type {(model: string) => [number, number, number, number, number] | null} */
export const priceFor = (model) => (PRICES.find(([p]) => (model || "").startsWith(p)) || [null, null])[1];

/** @type {(ts: number | string) => string | null} */
export const dayOf = (ts) => {
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** @type {Record<string, Reader>} */
export const readers = {
  claude: {
    dirs: [path.join(CLAUDE, "projects")],
    parseLine(o) {
      const u = o?.message?.usage;
      if (o?.type !== "assistant" || !u) return null;
      const day = dayOf(o.timestamp);
      if (!day) return null;
      const cw = u.cache_creation_input_tokens || 0;
      const cw1h = u.cache_creation?.ephemeral_1h_input_tokens || 0;
      const key = o.message.id ? `${o.message.id}:${o.requestId || ""}` : null;
      return [day, o.message.model || "", u.input_tokens || 0, u.output_tokens || 0,
        Math.max(0, cw - cw1h), cw1h, u.cache_read_input_tokens || 0, null, key];
    },
  },
  pi: {
    dirs: [path.join(PI, "sessions")],
    parseLine(o) {
      const u = o?.message?.usage;
      if (o?.type !== "message" || o.message.role !== "assistant" || !u) return null;
      const day = dayOf(o.timestamp);
      if (!day) return null;
      const model = [o.message.provider, o.message.model].filter(Boolean).join("/");
      return [day, model, u.input || 0, u.output || 0, u.cacheWrite || 0, 0, u.cacheRead || 0,
        typeof u.cost?.total === "number" ? u.cost.total : null, o.id ? `pi:${o.id}` : null];
    },
  },
  codex: {
    dirs: [path.join(CODEX, "sessions")],
    // Codex reports running totals per session; we record the per-turn delta.
    parseLine(o, st) {
      const p = o?.payload;
      if (o?.type === "turn_context" && p?.model) { st.model = p.model; return null; }
      if (o?.type !== "event_msg" || p?.type !== "token_count") return null;
      const at = Date.parse(o.timestamp);
      if (p.rate_limits && Number.isFinite(at) && (!st.snapshot || at > Date.parse(st.snapshot.at))) {
        const limits = parseCodex(p.rate_limits, at);
        if (limits.windows?.length) st.snapshot = { at: o.timestamp, limits };
      }
      const last = p.info?.last_token_usage;
      const day = dayOf(o.timestamp);
      if (!last || !day) return null;
      const cached = last.cached_input_tokens || 0;
      return [day, st.model || "codex", Math.max(0, (last.input_tokens || 0) - cached),
        (last.output_tokens || 0), 0, 0, cached, null, null];
    },
  },
};

// Credentials are resolved only for a requested refresh. read() memoizes each file.
const PI_AUTH = path.join(PI, "auth.json");
const GO_AUTH = path.join(process.env.OPENCODE_CONFIG_DIR || path.join(HOME, ".local/share/opencode"), "auth.json");
const GO_NAMES = ["opencode-go", "opencode-zen", "opencode"];

/** @param {string[]} env @param {string[]} names @param {string[]} [stores] @returns {RequestDef["auth"]} */
function apiKey(env, names, stores = [PI_AUTH]) {
  return (read) => {
    for (const name of env) {
      const bearer = process.env[name]?.trim();
      if (bearer) return { bearer };
    }
    for (const file of stores) {
      const auth = read(file);
      for (const name of names) {
        const key = auth?.[name]?.key;
        if (typeof key === "string" && key.trim()) return { bearer: key.trim() };
      }
    }
    return null;
  };
}

/** @param {ReadJson} read @returns {Auth | null} */
function claudeAuth(read) {
  const found = [read(path.join(CLAUDE, ".credentials.json"))?.claudeAiOauth];
  if (process.platform === "darwin") {
    try {
      const text = execFileSync("security", ["find-generic-password", "-s", "Claude Code-credentials", "-w"],
        { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
      found.push(JSON.parse(text)?.claudeAiOauth);
    } catch {}
  }
  const c = found.filter((c) => c?.accessToken).sort((a, b) => (b.expiresAt || 0) - (a.expiresAt || 0))[0];
  return c ? { bearer: c.accessToken, expiresAtMs: c.expiresAt, plan: c.subscriptionType,
    headers: { "anthropic-beta": "oauth-2025-04-20" } } : null;
}

/** @param {ReadJson} read @returns {Auth | null} */
function codexAuth(read) {
  const cli = read(path.join(CODEX, "auth.json"))?.tokens;
  if (cli?.access_token && cli.account_id)
    return { bearer: cli.access_token, headers: { "ChatGPT-Account-Id": cli.account_id } };
  const pi = read(PI_AUTH)?.["openai-codex"];
  return pi?.access && pi.accountId ? { bearer: pi.access, expiresAtMs: pi.expires,
    headers: { "ChatGPT-Account-Id": pi.accountId } } : null;
}

/** @param {ReadJson} read */
function minimaxUrl(read) {
  const cn = read(path.join(HOME, ".mmx/config.json"))?.region === "cn";
  return `https://api.minimax.${cn ? "cn" : "io"}/v1/token_plan/remains`;
}

/** @param {number | string} time */
function iso(time) {
  const date = new Date(time);
  return time != null && Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/** @param {string} label @param {number} minutes @param {number} pct @param {number | string} reset @returns {LimitWindow | null} */
function windowOf(label, minutes, pct, reset) {
  return Number.isFinite(pct) ? { label, minutes, pct: Math.max(0, Math.min(100, pct)), resets_at: iso(reset) } : null;
}

/** @param {LimitWindow[]} items @returns {Limits} */
function limits(...items) {
  const windows = items.filter(Boolean);
  return windows.length ? { state: "ok", windows } : { state: "error", error: "No usage windows" };
}

/** @param {any} j */
function parseClaude(j) {
  /** @param {any} w @param {string} label @param {number} minutes */
  const win = (w, label, minutes) => windowOf(label, minutes, w?.utilization, w?.resets_at);
  return limits(win(j?.five_hour, "5h", 300), win(j?.seven_day, "week", 10080),
    win(j?.seven_day_opus, "week · opus", 10080), win(j?.seven_day_sonnet, "week · sonnet", 10080));
}

/** WHAM and token_count use different units and names for the same windows.
 * @param {any} j @param {number} nowMs @returns {Limits} */
function parseCodex(j, nowMs) {
  const rate = j?.rate_limit ?? j;
  /** @param {any} w @param {string} fallback */
  function win(w, fallback) {
    if (!w) return null;
    const minutes = w.window_minutes ?? (w.limit_window_seconds / 60 || 0);
    const label = minutes >= 10000 ? "week" : minutes >= 60 ? `${Math.round(minutes / 60)}h` : fallback;
    const at = w.reset_at ?? w.resets_at;
    const reset = Number.isFinite(at) ? at * 1000 : nowMs + (w.reset_after_seconds ?? w.resets_in_seconds) * 1000;
    return windowOf(label, minutes, w.used_percent, reset);
  }
  const result = limits(win(rate?.primary_window ?? rate?.primary, "primary"),
    win(rate?.secondary_window ?? rate?.secondary, "secondary"));
  if (typeof j?.plan_type === "string") result.plan = j.plan_type;
  return result;
}

/** @param {any} j */
function parseGo(j) {
  /** @param {any} w @param {string} label @param {number} minutes */
  const win = (w, label, minutes) => windowOf(label, minutes, w?.percent,
    typeof w?.resetsAt === "number" ? w.resetsAt * 1000 : w?.resetsAt);
  const u = j?.usage;
  return limits(win(u?.rolling, "5h", 300), win(u?.weekly, "week", 10080), win(u?.monthly, "month", 43200));
}

/** @param {any} j @returns {Limits} */
function parseBalance(j) {
  let balance;
  for (const row of j?.balance_infos ?? []) {
    const currency = row?.currency;
    const raw = row?.total_balance;
    const amount = typeof raw === "string" && raw.trim() ? Number(raw) : raw;
    if (!Number.isFinite(amount) || typeof currency !== "string" || !/^[A-Z]{3}$/.test(currency)) continue;
    if (!balance || currency === "USD") balance = { currency, amount, low: j.is_available === false };
    if (currency === "USD") break;
  }
  return balance ? { state: "ok", balance } : { state: "error", error: "No valid balance" };
}

/** @param {any} j @returns {Limits} */
function parseMinimax(j) {
  if (j?.base_resp?.status_code != null && j.base_resp.status_code !== 0)
    return { state: "error", error: "Plan request failed" };
  const rows = (j?.model_remains ?? []).filter(/** @param {any} r */ (r) => r &&
    !(r.current_interval_total_count === 0 && r.current_weekly_total_count === 0 &&
      r.current_interval_status === 3 && r.current_weekly_status === 3));
  /** @param {RegExp} pattern */
  const find = (pattern) => rows.find(/** @param {any} r */ (r) => pattern.test(r.model_name));
  const row = find(/^MiniMax-M/i) ?? find(/general|shared|text/i);
  if (!row) return limits();

  // Both fields measure remaining quota. Apply any weekly boost before converting to used.
  /** @param {string} period */
  function used(period) {
    const key = `current_${period}_`;
    let remaining = row[key + "remaining_percent"];
    if (!Number.isFinite(remaining)) {
      const count = row[key + "usage_count"], total = row[key + "total_count"];
      if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(count) || count < 0 || count > total) return NaN;
      remaining = 100 * count / total;
    }
    if (period === "weekly" && Number.isFinite(row.weekly_boost_permille)) remaining *= row.weekly_boost_permille / 1000;
    return 100 - remaining;
  }
  const minutes = Math.round((row.end_time - row.start_time) / 60000) || 0;
  return limits(windowOf(minutes ? `${Math.round(minutes / 60)}h` : "interval", minutes, used("interval"), row.end_time),
    row.current_weekly_status === 3 ? null : windowOf("week", 10080, used("weekly"), row.weekly_end_time));
}

/** @type {Record<string, { usage?: Usage, limits?: RequestDef }>} */
export const vendors = {
  claude: {
    usage: { source: "claude" },
    limits: { auth: claudeAuth, url: "https://api.anthropic.com/api/oauth/usage", parse: parseClaude },
  },
  codex: {
    usage: { source: "codex" },
    limits: { auth: codexAuth, url: "https://chatgpt.com/backend-api/wham/usage", parse: parseCodex, fallback: "snapshot" },
  },
  pi: { usage: { source: "pi" } },
  "opencode-go": {
    limits: {
      auth: apiKey(["OPENCODE_GO_API_KEY", "OPENCODE_API_KEY", "OPENCODE_ZEN_API_KEY"], GO_NAMES, [PI_AUTH, GO_AUTH]),
      url: "https://opencode.ai/zen/go/v1/usage", parse: parseGo,
    },
  },
  deepseek: {
    usage: { source: "pi", prefix: "deepseek/" },
    limits: { auth: apiKey(["DEEPSEEK_API_KEY"], ["deepseek"]), url: "https://api.deepseek.com/user/balance", parse: parseBalance },
  },
  minimax: {
    usage: { source: "pi", prefix: "minimax/" },
    limits: { auth: apiKey(["MINIMAX_API_KEY"], ["minimax"]), url: minimaxUrl, parse: parseMinimax },
  },
};
