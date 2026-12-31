# Retry when resets for pi

If a five-hour plan limit interrupts a task, pi shows a local resume time
in the footer and stays idle. **30 seconds after the advertised reset**, the
extension sends one visible message asking pi to continue where it stopped.
The original error stays in the transcript. A second limit on that continuation
ends the attempt.

## Use

From the agentctl checkout, try it for one session or install it locally.

```sh
pi -e ./plugins/retry-when-resets
./install.sh install plugins retry-when-resets pi
./install.sh uninstall plugins retry-when-resets pi
```

Restart pi or use `/reload` after installing or removing it. Keep pi open.
The in-memory timer does not keep a print process alive or survive a restart.

Submit input, start another run, change models, switch sessions, fork, navigate
the session tree or quit to cancel. Cancellation also discards an in-flight
usage lookup. When the timer fires, pi must still be idle in the same session
on the same provider and model with no queued messages. Otherwise the extension
drops the continuation.

## Which limits qualify?

| pi provider | Required evidence |
| --- | --- |
| `minimax`, `minimax-cn` | The region's `/v1/token_plan/remains` reports zero remaining for the active text model or shared General interval, with `end_time` in epoch milliseconds. Disabled rows are ignored. If the percentage is absent, zero `usage_count` means none left only with a positive total. |
| `opencode-go` | `/zen/go/v1/usage` reports `usage.rolling.percent >= 100` with `resetsAt` in epoch seconds or ISO format. `GoUsageLimitError` triggers the check even when it suggests enabling available balance. |
| `openai-codex` with ChatGPT OAuth | A primary or secondary `x-codex-` header group reports 300 minutes, at least 100% used and an epoch-second reset together. Otherwise WHAM `/backend-api/wham/usage` must identify a spent 18,000-second window with `reset_at` or `reset_after_seconds`. |

Only the failed attempt supplies headers and stream errors. When the error
suggests a plan limit but needs confirmation, the extension makes at most one
usage request with pi's active model credentials. It uses fixed provider
endpoints and derives the ChatGPT account ID from the same OAuth bearer.
The package imports endpoint definitions from this checkout's
`herdr-usage/agent-usage/vendors.mjs`. It never searches other CLI accounts.

A reset must be in the future and within five hours. A short time left,
`Retry-After`, stream `resets_at`, primary position or a suggested number of
minutes cannot establish the window. Conflicting limits, weekly or monthly
exhaustion, billing, admin or auth errors, OpenAI API keys and unverified
resets leave the error alone. There are no probes or fallback delays.

## Native retry order in pi 1.12

Pi's `AgentSession._handlePostAgentRun` calls `_prepareRetry` **before**
`agent_before_settle` and `agent_settled`. Provider retries can occur even
earlier. The extension waits for the final `agent_settled`, so a native retry
can run first. If that succeeds, the extension does nothing.

The extension leaves pi's settings unchanged. To disable pi's own agent and
provider retries, merge the following into pi's settings. This also turns off
native retry for transient failures on other providers.

```json
{
  "retry": {
    "enabled": false,
    "provider": { "maxRetries": 0 }
  }
}
```

## Test

Run `node --test plugins/retry-when-resets/test/*.test.mjs` from the repo root.
Tests use synthetic pi events, mock HTTP responses and a fake clock.
