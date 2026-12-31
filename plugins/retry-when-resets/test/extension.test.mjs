import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate as flush } from "node:timers/promises";
import extension from "../index.js";

const now = Date.parse("2026-12-31T09:00:00Z");
const reset = now + 60_000;
const go = { provider: "opencode-go", id: "a", baseUrl: "https://opencode.ai/inference/go/openai/v1" };
const codex = { provider: "openai-codex", id: "b", baseUrl: "https://chatgpt.com/backend-api", api: "openai-codex-responses" };
const goUsage = { usage: { rolling: { percent: 100, resetsAt: reset / 1000 } } };
const wham = { rate_limit: { secondary_window: {
  limit_window_seconds: 18000, used_percent: 100, reset_at: reset / 1000,
} } };
const headers = {
  "X-Codex-Secondary-Window-Minutes": "300", "x-codex-secondary-used-percent": "100",
  "x-codex-secondary-reset-at": String(reset / 1000),
};
const token = `test.${Buffer.from(JSON.stringify({
  "https://api.openai.com/auth": { chatgpt_account_id: "example" },
})).toString("base64url")}.test`;

function setup(t, model = go) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now });
  const sent = [], handlers = new Map();
  const state = { idle: true, session: "s", queued: false, status: undefined, oauth: true };
  const auth = { ok: true, apiKey: model === codex ? token : "mock-key" };
  const ctx = {
    model, sessionManager: { getSessionId: () => state.session },
    isIdle: () => state.idle, hasPendingMessages: () => state.queued,
    ui: { setStatus: (_key, text) => { state.status = text; } },
    modelRegistry: {
      isUsingOAuth: () => state.oauth,
      getApiKeyAndHeaders: t.mock.fn(async selected => {
        assert.deepEqual(selected, model);
        return auth;
      }),
    },
  };
  const request = t.mock.method(globalThis, "fetch", async () => Response.json(goUsage));
  const emit = (type, event = {}) => handlers.get(type)?.({ type, ...event }, ctx);
  extension({
    on: (type, handler) => handlers.set(type, handler),
    sendMessage(message, options) {
      assert.equal(state.status, undefined);
      sent.push({ message, options });
    },
  });
  function start() {
    emit("agent_start");
    emit("turn_start");
    emit("before_provider_request");
  }
  function end(errorMessage = "GoUsageLimitError", stopReason = "error") {
    emit("message_end", { message: { role: "assistant", model: model.id, provider: model.provider,
      stopReason, errorMessage } });
    emit("agent_end");
  }
  function fail() {
    start();
    end();
    emit("agent_settled");
  }
  return { sent, state, ctx, auth, request, emit, start, end, fail, tick: ms => t.mock.timers.tick(ms) };
}

test("settles immediately, waits through the buffer, clears before one continuation and cannot loop", async t => {
  const { start, end, emit, request, tick, sent, state } = setup(t);
  start();
  end();
  assert.equal(request.mock.callCount(), 0);
  assert.equal(emit("agent_settled"), undefined);
  emit("agent_settled");
  await flush();
  assert.equal(request.mock.callCount(), 1);
  const [url, options] = request.mock.calls[0].arguments;
  assert.equal(url, "https://opencode.ai/zen/go/v1/usage");
  assert.equal(options.headers.Authorization, "Bearer mock-key");
  assert.equal(options.redirect, "error");
  assert.match(state.status, /resume at/);
  emit("input", { source: "extension" });
  tick(89_999);
  assert.equal(sent.length, 0);
  tick(1);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].options, { triggerTurn: true });
  assert.equal(sent[0].message.display, true);
  emit("before_agent_start", { messageType: "custom", message: sent[0].message });
  start();
  end();
  start(); // native retry within the continuation
  end();
  emit("agent_settled");
  await flush();
  assert.equal(request.mock.callCount(), 1);
  emit("before_agent_start", { messageType: "user" });
  start();
  end();
  emit("agent_settled");
  await flush();
  assert.equal(request.mock.callCount(), 2);
  tick(1_000_000);
  assert.equal(sent.length, 1);
});

test("final Codex headers work without a usage request or reading auth", async t => {
  const { emit, start, end, sent, request, ctx, tick } = setup(t, codex);
  start();
  emit("after_provider_response", { status: 429, headers });
  end("429");
  emit("agent_settled");
  await flush();
  tick(90_000);
  assert.equal(sent.length, 1);
  assert.equal(ctx.modelRegistry.getApiKeyAndHeaders.mock.callCount(), 0);
  assert.equal(request.mock.callCount(), 0);
});

test("only the final failed attempt can provide evidence after retries or a later success", async t => {
  const { emit, start, end, request, tick, sent } = setup(t, codex);
  for (const retry of ["agent_start", "turn_start", "before_provider_request", "after_provider_response"]) {
    start();
    emit("after_provider_response", { status: 429, headers });
    emit("provider_stream_event", { provider: codex.provider, model: codex.id, data: { error: { type: "usage_limit_reached" } } });
    if (retry === "agent_start" || retry === "turn_start") end("usage limit");
    emit(retry, { status: 200, headers: {} });
    end("connection failed");
    emit("agent_settled");
    await flush();
  }
  start();
  end("usage limit");
  start();
  end("", "stop");
  emit("agent_settled");
  start();
  end("usage limit");
  emit("agent_settled", { aborted: true });
  await flush();
  tick(90_000);
  assert.equal(request.mock.callCount(), 0);
  assert.equal(sent.length, 0);
});

test("a matching nested stream error triggers WHAM with the pi ChatGPT account", async t => {
  const { start, end, emit, request, tick, sent } = setup(t, codex);
  request.mock.mockImplementation(async () => Response.json(wham));
  const data = { type: "response.failed", response: { error: { code: "usage_limit_reached", resets_at: reset / 1000 } } };
  for (const model of ["other", codex.id]) {
    start();
    emit("after_provider_response", { status: 200, headers: {} });
    emit("provider_stream_event", { provider: codex.provider, model, data });
    end("Codex response failed");
    emit("agent_settled");
    await flush();
  }
  assert.equal(request.mock.callCount(), 1);
  const [url, options] = request.mock.calls[0].arguments;
  assert.equal(url, "https://chatgpt.com/backend-api/wham/usage");
  assert.deepEqual(options.headers, { Authorization: "Bearer " + token, "ChatGPT-Account-Id": "example" });
  tick(90_000);
  assert.equal(sent.length, 1);
});

for (const [provider, origin] of [["minimax", "https://api.minimax.io"], ["minimax-cn", "https://api.minimaxi.com"]]) {
  test(`${provider} keeps the selected model's region`, async t => {
    const { start, end, emit, request, tick, sent } = setup(t, { provider, baseUrl: origin + "/anthropic", id: "MiniMax-M4" });
    request.mock.mockImplementation(async () => Response.json({ model_remains: [
      { model_name: "General", current_interval_remaining_percent: 0, end_time: reset },
    ] }));
    start();
    end("rate limit");
    emit("agent_settled");
    await flush();
    assert.equal(request.mock.calls[0].arguments[0], origin + "/v1/token_plan/remains");
    tick(90_000);
    assert.equal(sent.length, 1);
  });
}

test("input, switch, shutdown, model selection or a new run cancels the wait", async t => {
  const { fail, emit, state, tick, sent } = setup(t);
  for (const event of ["input", "session_before_switch", "session_before_tree", "session_before_fork",
    "session_shutdown", "model_select", "agent_start"]) {
    fail();
    await flush();
    assert.ok(state.status, event);
    emit(event, { source: "interactive" });
    assert.equal(state.status, undefined);
  }
  tick(90_000);
  assert.equal(sent.length, 0);
});

test("cancellation aborts a pending lookup and a late answer cannot re-arm", async t => {
  const { fail, emit, request, tick, sent, state } = setup(t);
  const late = Promise.withResolvers();
  request.mock.mockImplementation(() => late.promise);
  fail();
  await flush();
  emit("input", { source: "rpc" });
  assert.ok(request.mock.calls[0].arguments[1].signal.aborted);
  late.resolve(Response.json(goUsage));
  await flush();
  assert.equal(state.status, undefined);
  tick(90_000);
  assert.equal(sent.length, 0);
});

for (const guard of ["busy", "queued", "session", "model"]) {
  test(`drops the attempt on a failed ${guard} check when the timer fires`, async t => {
    const { fail, state, ctx, tick, sent } = setup(t);
    fail();
    await flush();
    assert.ok(state.status);
    if (guard === "busy") state.idle = false;
    if (guard === "queued") state.queued = true;
    if (guard === "session") state.session = "other";
    if (guard === "model") ctx.model = { ...go, id: "other" };
    tick(90_000);
    assert.equal(sent.length, 0);
    assert.equal(state.status, undefined);
  });
}

test("rejects API keys on Codex, missing account claims and untrusted routes", async t => {
  const { emit, start, end, state, auth, ctx, request, tick, sent } = setup(t, codex);
  state.oauth = false;
  start();
  emit("after_provider_response", { status: 429, headers });
  end("usage limit");
  emit("agent_settled");
  await flush();
  state.oauth = true;
  auth.apiKey = "mock-api-key";
  start();
  end("usage limit");
  emit("agent_settled");
  await flush();
  auth.apiKey = token;
  ctx.model = { ...codex, baseUrl: "https://other.test/backend-api" };
  start();
  emit("after_provider_response", { status: 429, headers });
  end("usage limit");
  emit("agent_settled");
  await flush();
  tick(90_000);
  assert.equal(request.mock.callCount(), 0);
  assert.equal(sent.length, 0);
});

test("no fallback on missing or conflicting auth, failed HTTP, malformed JSON or network error", async t => {
  const { auth, fail, request, state, tick, sent } = setup(t);
  for (const overrides of [{ ok: false }, { apiKey: "" }, { baseUrl: "https://other.test" },
    { headers: { Authorization: "Bearer other" } }]) {
    const saved = { ...auth };
    Object.assign(auth, overrides);
    fail();
    await flush();
    for (const key of Object.keys(overrides)) auth[key] = saved[key];
  }
  assert.equal(request.mock.callCount(), 0);
  for (const result of [() => new Response("", { status: 401 }), () => new Response("invalid"),
    () => { throw new Error("offline"); }]) {
    request.mock.mockImplementation(result);
    fail();
    await flush();
    assert.equal(state.status, undefined);
  }
  assert.equal(request.mock.callCount(), 3);
  tick(90_000);
  assert.equal(sent.length, 0);
});

test("request-level auth overrides cannot trigger a registry-account lookup", async t => {
  const { start, end, emit, request, ctx } = setup(t);
  start();
  emit("before_provider_headers", { headers: { authorization: "Bearer different" } });
  end();
  emit("agent_settled");
  await flush();
  assert.equal(ctx.modelRegistry.getApiKeyAndHeaders.mock.callCount(), 0);
  assert.equal(request.mock.callCount(), 0);
});
