const FIVE_HOURS = 18_000_000;

// Error text only identifies the kind of failure. It never supplies a delay.
function planError({ model, status, error, stream, headers }) {
  if (status && status !== 429 && (status < 200 || status >= 300)) return false;
  const text = [error, stream?.text].join(" ").replace(/[_-]/g, " ");
  if (/\b(401|402|403|weekly|monthly|daily|7 days?|per minute|per second|pay as you go|payg)\b|FreeUsageLimitError/i.test(text)) return false;
  if (/insufficient quota|billing|payment|out of budget|insufficient (funds|balance|credits?)|credit balance/i.test(text)) return false;
  if (/subscription sharing|admin|workplace|usage not included|not (available|included) on/i.test(text)) return false;
  if (/\bauth\b|invalid (api )?key|unauthori[sz]ed|authenticat|forbidden|permission|access denied|(invalid|expired) token/i.test(text)) return false;
  if (/context (length|window)|prompt too long/i.test(text)) return false;
  if (model.provider === "opencode-go" && /GoUsageLimitError/i.test(text)) return true;
  if (/balance|credits?/i.test(text)) return false;
  if (/usage limit|quota (exceeded|exhausted)|plan limit|5 ?h(our)?s? limit/i.test(text)) return true;
  if (model.provider === "minimax" || model.provider === "minimax-cn")
    return /rate limit|token plan|too many requests/i.test(text);
  // A bare 429 or Retry-After carries no plan evidence.
  return model.provider === "openai-codex" &&
    (/rate limit/i.test(text) || (status === 429 && Object.keys(headers ?? {}).some(k => k.endsWith("-used-percent"))));
}

// MiniMax calls the number still available "usage_count". Never use it
// to override a reported percentage or infer exhaustion from a zero total.
function remaining(row, period) {
  const prefix = `current_${period}_`;
  const percent = row[prefix + "remaining_percent"];
  if (percent !== undefined) return Number.isFinite(percent) && percent >= 0 ? percent : NaN;
  const total = row[prefix + "total_count"], count = row[prefix + "usage_count"];
  if (total === undefined && count === undefined) return;
  return Number.isFinite(total) && total > 0 && Number.isFinite(count) && count >= 0 && count <= total ? count : NaN;
}

async function miniMax({ model }, lookup) {
  const data = await lookup();
  if (!Array.isArray(data?.model_remains) || (data.base_resp && data.base_resp.status_code !== 0)) return;
  const rows = data.model_remains.filter(row => typeof row?.model_name === "string" && row.current_interval_status !== 3);
  const exact = rows.filter(row => row.model_name.toLowerCase() === model.id.toLowerCase());
  const candidates = exact.length ? exact : rows.filter(row => /^general$/i.test(row.model_name));
  if (candidates.length !== 1) return;
  const [row] = candidates;
  if (remaining(row, "interval") !== 0) return;
  const week = remaining(row, "weekly");
  if (row.current_weekly_status !== 3 && week !== undefined && !(week > 0)) return;
  if (row.start_time !== undefined && (!Number.isSafeInteger(row.start_time) || row.end_time - row.start_time !== FIVE_HOURS)) return;
  return row.end_time;
}

function seconds(value) {
  return Number.isSafeInteger(value) ? value * 1000 : undefined;
}

async function openCodeGo(_failure, lookup) {
  const usage = (await lookup())?.usage;
  const rolling = usage?.rolling;
  if (!Number.isFinite(rolling?.percent) || rolling.percent < 100) return;
  for (const other of [usage.weekly, usage.monthly]) {
    if (other != null && (!Number.isFinite(other.percent) || other.percent < 0 || other.percent >= 100)) return;
  }
  const at = rolling.resetsAt;
  if (typeof at === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/i.test(at))
    return Date.parse(at);
  return seconds(at);
}

function headerNumber(value) {
  return /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;
}

// Keep a veto distinct from missing data. A known competing limit must
// never become a reason to try another source.
function codexHeaders(headers) {
  const spent = [];
  for (const bucket of ["primary", "secondary"]) {
    const name = `x-codex-${bucket}-`;
    const used = headers[name + "used-percent"];
    if (used === undefined) continue;
    const percent = headerNumber(used);
    if (!Number.isFinite(percent)) return null;
    const minutes = headers[name + "window-minutes"];
    if (percent < 100) {
      if (headerNumber(minutes) === 300) return null;
      continue;
    }
    if (minutes !== undefined && headerNumber(minutes) !== 300) return null;
    spent.push({ minutes, at: headers[name + "reset-at"] });
  }
  if (spent.length > 1) return null;
  if (!spent.length || spent[0].minutes === undefined || spent[0].at === undefined) return;
  return seconds(headerNumber(spent[0].at)) ?? null;
}

function wham(rate, now) {
  const spent = [];
  for (const [key, window] of Object.entries(rate ?? {})) {
    if (!key.endsWith("_window") || window == null) continue;
    if (!Number.isFinite(window.used_percent) || window.used_percent < 0) return;
    if (window.used_percent >= 100) spent.push(window);
  }
  if (spent.length !== 1 || spent[0].limit_window_seconds !== 18000) return;
  const window = spent[0];
  if (window.reset_at != null) return seconds(window.reset_at);
  return now + seconds(window.reset_after_seconds);
}

async function chatGPT({ headers = {}, stream }, lookup, now) {
  let reset = codexHeaders(headers);
  if (reset === undefined) {
    const data = await lookup();
    reset = wham(data?.rate_limit, now());
  }
  if (stream?.resetsAt !== undefined && seconds(stream.resetsAt) !== Math.floor(reset / 1000) * 1000) return;
  return reset;
}

const adapters = new Map([
  ["minimax", miniMax], ["minimax-cn", miniMax],
  ["opencode-go", openCodeGo], ["openai-codex", chatGPT],
]);

export async function verifiedReset(failure, lookup, now = Date.now) {
  const adapter = adapters.get(failure.model.provider);
  if (!adapter || !planError(failure)) return;
  const at = await adapter(failure, lookup, now);
  const left = at - now();
  if (Number.isSafeInteger(at) && left > 0 && left <= FIVE_HOURS) return at;
}
