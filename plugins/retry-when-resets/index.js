import { verifiedReset } from "./adapters.js";
import { fetchUsage, supportsPlan } from "./usage.js";

const name = "retry-when-resets";

function sameTarget(ctx, { model, session }) {
  return session === ctx.sessionManager.getSessionId() && model.provider === ctx.model?.provider &&
    model.id === ctx.model.id && model.baseUrl === ctx.model.baseUrl && model.api === ctx.model.api;
}

function streamError(data) {
  const error = data?.response?.error ?? data?.error ??
    (data?.type === "error" || data?.type === "usage_limit_reached" ? data : undefined);
  if (!error) return;
  return {
    text: [error.type, error.code, error.message, typeof error === "string" ? error : ""].join(" "),
    resetsAt: error.resets_at ?? data.resets_at,
  };
}

/** @param {import("@earendil-works/pi-coding-agent").ExtensionAPI} pi */
export default function retryWhenResets(pi) {
  let attempt, failure, pending;
  let resuming = false;

  function cancel() {
    attempt = failure = undefined;
    const wait = pending;
    pending = undefined;
    if (!wait) return;
    wait.controller.abort();
    if (wait.timer) {
      clearTimeout(wait.timer);
      wait.ui.setStatus(name, undefined);
    }
  }

  pi.on("input", event => {
    if (event.source !== "extension") cancel();
  });
  for (const event of ["model_select", "session_start", "session_before_switch", "session_before_fork",
    "session_before_tree", "session_shutdown"]) pi.on(event, cancel);

  pi.on("before_agent_start", event => {
    cancel();
    resuming = event.messageType === "custom" && event.message.customType === name;
  });

  // pi 1.12 may start another agent loop for _prepareRetry, compaction or
  // queued work before agent_settled. Keep the resume guard across all of them.
  function startAttempt(_event, ctx) {
    cancel();
    if (!resuming && ctx.model) {
      attempt = { model: { ...ctx.model }, session: ctx.sessionManager.getSessionId() };
    }
  }
  pi.on("agent_start", startAttempt);
  pi.on("turn_start", startAttempt);
  pi.on("before_provider_headers", ({ headers }) => {
    // Explicit auth overrides can select a different account from pi's
    // registry. Do not retain those headers or perform a lookup for them.
    if (attempt && Object.keys(headers).some(key => /^(authorization|x-api-key|x-goog-api-key|chatgpt-account-id)$/i.test(key)))
      attempt = undefined;
  });
  pi.on("before_provider_request", () => {
    if (attempt) attempt.response = undefined;
  });
  pi.on("after_provider_response", ({ status, headers }) => {
    if (!attempt) return;
    const windows = {};
    for (const [key, value] of Object.entries(headers)) {
      if (/^x-codex-(primary|secondary)-(used-percent|window-minutes|reset-at)$/i.test(key))
        windows[key.toLowerCase()] = value;
    }
    attempt.response = { status, headers: windows };
  });
  pi.on("provider_stream_event", ({ provider, model, data }) => {
    if (!attempt || attempt.model.provider !== provider || attempt.model.id !== model) return;
    const stream = streamError(data);
    if (stream) (attempt.response ??= {}).stream = stream;
  });
  pi.on("message_end", ({ message }) => {
    if (message.role !== "assistant") return;
    failure = undefined;
    if (attempt && message.stopReason === "error" &&
        message.provider === attempt.model.provider && message.model === attempt.model.id) {
      failure = { ...attempt.response, model: attempt.model, session: attempt.session, error: message.errorMessage };
    }
    attempt = undefined;
  });

  function ready(ctx, target) {
    return sameTarget(ctx, target) && ctx.isIdle() && !ctx.hasPendingMessages();
  }

  async function schedule(ctx, target, wait) {
    const reset = await verifiedReset(target, () =>
      fetchUsage(target.model, ctx.modelRegistry, wait.controller.signal));
    if (wait !== pending) return;
    if (!reset || !ready(ctx, target)) return cancel();

    const due = reset + 30_000;
    wait.timer = setTimeout(() => {
      if (pending !== wait) return;
      cancel();
      if (Date.now() < due || !ready(ctx, target)) return;
      resuming = true;
      pi.sendMessage({
        customType: name, display: true,
        content: "The five-hour usage window has reset. Continue the interrupted task from where you stopped.",
      }, { triggerTurn: true });
    }, due - Date.now());
    wait.timer.unref();
    wait.ui.setStatus(name, `5h limit · resume at ${new Date(due).toLocaleTimeString()} · input cancels`);
  }

  pi.on("agent_settled", ({ aborted }, ctx) => {
    const target = failure;
    attempt = failure = undefined;
    resuming = false;
    if (aborted) return cancel();
    if (!target || !ready(ctx, target) || !supportsPlan(target.model, ctx.modelRegistry)) return;
    const wait = pending = { controller: new AbortController(), ui: ctx.ui };
    // Keep settlement non-blocking. A failed or cancelled lookup is final.
    schedule(ctx, target, wait).catch(() => {
      if (pending === wait) cancel();
    });
  });
}
