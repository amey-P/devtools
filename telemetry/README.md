# Agent telemetry (local-first mitmproxy capture)

A loopback mitmproxy service that captures model traffic from every coding agent and their in-app subagents, stores it in local gzipped JSONL (events + bodies; optional SQLite import), and never leaves the machine.

```sh
./install.sh install telemetry            # or: node scripts/telemetry.mjs install
./install.sh status telemetry             # ● current  ◐ differs  ○ missing
./install.sh telemetry doctor             # proxy/CA/env/herdr checks
./install.sh uninstall telemetry [--purge]
```

Options: `install telemetry --trust-os` (add the CA to the macOS login keychain), `--port N` (override the configured port), `--no-start` (render files without starting the service). After installing, new shells source `~/.config/agent-telemetry/env`; an already-running herdr-core needs one manual restart:

```sh
source "$HOME/.config/agent-telemetry/env" && hc server stop && hc server start
```

## How it works

```
agent process (shell, herdr child, in-app subagent, tool child)
  │  env: HTTPS_PROXY/HTTP_PROXY=http://127.0.0.1:48217
  │       NODE_EXTRA_CA_CERTS=<mitm CA>
  │       SSL_CERT_FILE=<system roots + mitm CA bundle>
  ▼
mitmdump on 127.0.0.1:48217 (launchd user agent / systemd user unit)
  │  CONNECT + TLS MITM with a locally generated CA (mode 700 confdir)
  │  forwards TLS to the real upstream, verifying upstream normally
  ├─ addon.py: parses responses (SSE/JSON/WebSocket),
  │    extracts model + token usage, appends one event per exchange to
  │    events/YYYY-MM-DD.jsonl.gz and sanitized LLM bodies to bodies/*.jsonl.gz
  └─ logs to ~/.local/state/agentctl/telemetry/{proxy.log,addon-errors.log}
```

Four independent layers, so a gap in one is covered by another where possible:

1. **Service**: `mitmdump --listen-host 127.0.0.1 --listen-port <port> --set confdir=... --scripts telemetry/addon.py`. macOS: LaunchAgent `dev.agentctl.telemetry`; Linux with systemd: user unit `agent-telemetry.service`; otherwise `~/.local/bin/agent-telemetry-proxy`. It must be running or agents with the proxy env fail to connect.
2. **CA**: mitmproxy generates its CA in `~/.local/state/agentctl/telemetry/mitmproxy/`. `NODE_EXTRA_CA_CERTS` adds the mitm CA for Node/Bun agents. `SSL_CERT_FILE`, `CURL_CA_BUNDLE`, `GIT_SSL_CAINFO`, `REQUESTS_CA_BUNDLE`, `AWS_CA_BUNDLE` point at `ca-bundle.pem` (system roots + mitm CA), because `SSL_CERT_FILE` replaces the trust store. Optional `--trust-os` adds the CA to the macOS login keychain; Linux OS trust prints the root command.
3. **Env delivery**: one generated file, `~/.config/agent-telemetry/env`, is sourced by the dotfiles zsh fragment `07-telemetry.zsh`, loaded into the macOS GUI session by the `dev.agentctl.telemetry-env` LaunchAgent, written to Linux `environment.d`, and mirrored into agent settings where it is safe (Claude `env`, opencode service env). `hc run` children inherit **herdr-core's** env, not the caller's, so the core has to be started with the env (see above).
4. **Storage/analysis**: `telemetry/addon.py` appends events to `events/YYYY-MM-DD.jsonl.gz` (metadata + token counts) and `bodies/YYYY-MM-DD.jsonl.gz` (sanitized request/response bodies for allowlisted LLM hosts, 5 MiB/direction cap, auth/cookie headers removed). The addon intentionally avoids SQLite because the Homebrew mitmproxy cask embeds a Python without the `sqlite3` module; JSONL also suits DuckDB. `telemetry/report.py` aggregates events directly using `telemetry/prices.json`; `telemetry/sqlite_import.py` snapshots the JSONL into `telemetry.sqlite` with the system `python3` when you want SQL queries.

### Per-agent wiring

| Agent | Proxy/CA mechanism | Notes |
|---|---|---|
| claude | `~/.claude/settings.json` `env` block (`HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`) | env from shell/herdr-core is still the primary layer; settings `env` covers launches that skip the shell |
| pi | env only (`HTTP(S)_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`) | pi's settings `httpProxy` alone makes pi fail TLS (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`) because pi has no CA setting; the installer does not patch it (and removes an older patch). Source the env / restart herdr-core |
| opencode | `opencode service set env HTTPS_PROXY HTTP_PROXY NO_PROXY NODE_EXTRA_CA_CERTS` (when binary exists), plus env | `--standalone` uses its own process env; env layer covers it |
| omp | env only (`HTTP(S)_PROXY`, `NO_PROXY`, `NODE_EXTRA_CA_CERTS`; `PI_PROXY*` overrides exist) | no config file patch; herdr-core env / shell env required |
| codex | env only (`HTTP(S)_PROXY`, `NO_PROXY`, `SSL_CERT_FILE` — `SSL_CERT_FILE` is the working CA var; `NODE_EXTRA_CA_CERTS` alone loops reconnecting) | WebSocket frames are captured; interactive app-server daemons use the daemon's env |
| unknown agents | inherits env if the process receives it and honors `HTTP(S)_PROXY` | generic parser fallback extracts `usage`/`model` |

Claude/opencode settings patches are idempotent, merge into existing JSON (other keys preserved), back up the original to `~/.local/state/agentctl/backup/`, and record previous values in `~/.local/state/agentctl/telemetry/managed.json`. `uninstall` restores a key only if it still holds the value we set; user-edited keys are left alone with a warning. pi is env-only: its `httpProxy` setting is never added and any patch from an earlier install is reverted on the next `install telemetry`.

## Config

`~/.config/agent-telemetry/config.json` (created with defaults if missing; never overwritten by later installs):

```json
{
  "port": 48217,
  "captureBodies": true,
  "bodyMaxBytes": 5242880,
  "keepBodiesDays": 7,
  "keepMetaDays": 30,
  "llmHosts": ["api.anthropic.com", "api.openai.com", "chatgpt.com", "api.deepseek.com", "api.minimax.io", "api.minimax.cn", "opencode.ai", "api.openrouter.ai", "zenmux.ai", "api.venice.ai"],
  "noProxyExtra": []
}
```

- `llmHosts` matches exact hosts or subdomains; bodies are stored only for these hosts, metadata rows are recorded for all HTTP(S) exchanges.
- Change the port in config (or `install telemetry --port N`), then rerun `./install.sh install telemetry` and re-source the env in shells (new agent settings refresh too).
- Events and bodies are pruned by the addon at startup and hourly (`keepBodiesDays`, `keepMetaDays`). The optional SQLite snapshot is rebuilt by `sqlite_import.py` and not pruned automatically.

## Analysis

```sh
python3 telemetry/report.py --since 7d
python3 telemetry/report.py --since 24h --by agent,provider,model
python3 telemetry/report.py --since 2026-12-01 --json

# optional SQL snapshot (uses system python3's sqlite3, not the addon)
python3 telemetry/sqlite_import.py
sqlite3 ~/.local/state/agentctl/telemetry/telemetry.sqlite \
  "select agent, provider, model, count(*), sum(input_tokens), sum(output_tokens) from exchanges group by 1,2,3;"

# or query the JSONL directly with DuckDB
duckdb -c "select agent, provider, model, count(*), sum(input_tokens) from read_json_auto('$HOME/.local/state/agentctl/telemetry/events/*.jsonl.gz') group by all"
```

Costs come from `telemetry/prices.json` (USD per million tokens, keys `provider/model` with `input`, `output`, `cache_read`, `cache_write`). Unknown models are reported with `unpriced` call count and `~` before the cost; these are estimates, not billing. Add your contracted prices to that file (do not commit secrets; prices are not secrets, but keep it intentional).

## Tests

```sh
python3 -m unittest discover -s telemetry/test -p 'test_*.py'
node --test scripts/test/telemetry.test.mjs
```

Fixtures live in `telemetry/test/fixtures/` (no real tokens).

## Limitations and risks

1. **Env reach is the boundary.** Only processes that inherit the variables and honor them are captured. `hc run` uses herdr-core's env; a nested `hc run` from a proxied agent loses the vars until the core itself has them. Agents on other machines (`hc --on`) need telemetry installed there too. GUI apps launched before the login env hook, apps that ignore proxy env, and detached helpers that scrub env bypass capture. Verify with `./install.sh telemetry doctor`.
2. **Client/proxy compatibility.** Some clients ignore `HTTP(S)_PROXY` (plain Node `fetch`/undici without proxy config or `NODE_USE_ENV_PROXY`); certificate-pinning clients cannot be MITM'd. Only HTTP(S)/WebSocket proxying is captured: QUIC/HTTP3, raw TCP/UDP, non-proxy-aware traffic and gRPC direct sockets are not. WebSocket binary/compressed frames are not parsed (counted only); provider event-shape changes can silently null token counts until parsers/fixtures are updated.
3. **CA trust is per-runtime.** Node/Bun need `NODE_EXTRA_CA_CERTS`; Rust/OpenSSL tools need `SSL_CERT_FILE` as a full bundle (system roots + mitm CA); curl/git/Python/AWS SDK children need their own variables (`CURL_CA_BUNDLE`, `GIT_SSL_CAINFO`, `REQUESTS_CA_BUNDLE`, `AWS_CA_BUNDLE`) — in testing, claude's Bash `curl` failed with `unable to get local issuer certificate` until given the CA. Apps using the OS trust store need `--trust-os` (macOS) or the printed Linux root steps. Regenerating/deleting the confdir invalidates trust; rerun `install telemetry`. The CA private key lives in the confdir (mode 600) — protect it; anyone with it can sign certificates your agents trust.
4. **Secrets/privacy.** The proxy sees plaintext prompts, responses and bearer/API tokens in memory. Stored bodies contain prompts and model outputs (headers redacted, query strings stripped) in mode-600 files under the state dir; metadata rows include host/path/model/tokens. Do not sync `~/.local/state/agentctl/telemetry` or backups to cloud storage; use `captureBodies: false` or shorter retention if sensitive. Raw mitmproxy flow files (`-w`) are intentionally not kept because they contain auth headers.
5. **Capture semantics.** Agent attribution is a User-Agent heuristic (`unknown` fallback); subagent calls are captured as ordinary model calls and not linked into a call tree. Side calls (judge models, model lists, analytics) are captured too and can inflate counts. Crashed clients mid-stream may leave partial rows; long SSE streams are buffered by mitmproxy (latency/memory pressure on very large streams); bodies are truncated at `bodyMaxBytes`. Costs are estimates (cache pricing, subscriptions, tiers, judge calls), not invoices.
6. **Availability/operations.** mitmdump must be running; if it stops, proxied agents fail until the service restarts. launchd/systemd user services only run while logged in; Termux/non-systemd hosts have no auto-start (use `agent-telemetry-proxy &` or termux-services). Moving the agentctl checkout requires rerunning `install telemetry` (service paths are absolute). Linux OS trust needs root; Windows is not handled by the current service/trust helpers. Multiple machines each need their own install; no aggregation across machines is included.
7. **Verification gaps.** Env variables are the tested layer. Claude settings `env` was verified from a clean shell (proxy + CA worked); opencode service env and omp `PI_PROXY*` were installed from docs/measured behavior but not exhaustively proven in-process; pi settings `httpProxy` was deliberately dropped after a clean-env test failed TLS (`UNABLE_TO_VERIFY_LEAF_SIGNATURE`). `telemetry doctor` and the smoke checklist below cover them. Codex was blocked by an account usage limit during testing (traffic/WebSocket capture verified, reply retested later). pi has no built-in subagent; its test used the example `subagent` extension.

### Smoke checklist (small prompts)

```sh
# 1. proxy and CA work
curl -sS -o /dev/null -w '%{http_code}\n' -x "$HTTPS_PROXY" --cacert "$SSL_CERT_FILE" https://example.com
# 2. one tiny call per installed agent (claude, pi, omp, opencode, codex when quota allows)
claude -p --max-turns 1 --no-session-persistence "Reply OK"
# 3. verify capture rows (no secrets printed)
python3 telemetry/report.py --since 1h
```

If pi reports `unable to verify the first certificate`, the process is missing `NODE_EXTRA_CA_CERTS`: source `~/.config/agent-telemetry/env` in the shell or restart herdr-core with the env (`./install.sh telemetry doctor` shows which layer is missing).

For a realistic run, ask claude to spawn one subagent with its Agent tool, omp with `task`, or opencode with `subagent`; all model calls should appear in the captured events (host/path/status/tokens). `hc run` children need the core restarted with the env once (`source ~/.config/agent-telemetry/env && hc server stop && hc server start`).
