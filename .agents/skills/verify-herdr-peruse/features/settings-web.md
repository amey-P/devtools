# Settings and web access

Settings live in `<HERDR_APP_HOME>/data/peruse/config.json` (only values that differ from the defaults, plus `$schema`), edited by the settings screen (native Herdr window) or the `install.mjs config` CLI. The same data drives the browser server started by `peruse.mjs web`; its health endpoint and host/origin guards are the network face of Peruse.

## Sub-features

- `settings-show`: `config` prints every setting, its effective value and source (`default` / `config`), truncating long text values (over ~52 chars) with `…`; use `config <key>` or `config.json` for the full text. `config <key>` prints one value or node.
- `settings-set`: `config <key> <value>` validates and writes only differences from defaults; booleans/numbers/enums parse as their setting type; `\n` in text becomes a newline.
- `settings-reject`: an invalid value exits nonzero with a clear message and leaves `config.json` unchanged.
- `settings-keys`: besides the window, reading and prompt keys, `config` lists `ui.wide` (default `false`), `ui.codeFont` (default empty), `ui.codeSize` (default `0`) and `ui.codeTheme` (default `herdr`).
- `settings-reset`: `config <key> --reset` removes the override and returns the default.
- `settings-file`: `config.json` keeps only non-default keys (empty groups removed) and carries `$schema`; path is printed by `config path`.
- `web-url`: `peruse.mjs web` prints the configured `http://127.0.0.1:<port>/` URL and the server answers `GET /api/health` with `{"ok":true,"app":"peruse"}`.
- `web-guard-host`: requests with a foreign `Host` header are refused with `403 Host not allowed.`
- `web-guard-origin`: writes without an allowed `Origin` (or with a foreign origin) are refused with `403 Cross-origin request refused.`
- `web-404`: unknown paths, traversal attempts and unknown review ids are `404` (not file reads).

## How to get to it (user POV)

- From a terminal: `node install.mjs config [key [value|--reset]]`, `node install.mjs config path`, `node install.mjs config edit` (opens `$EDITOR`; avoid in automation). In this skill drive it with `config ...` against the isolated app home.
- Start the browser server with `node mod/bin/peruse.mjs web` (or it starts in the background whenever a review opens); browse to the printed URL.
- In native Herdr: ⚙ in a review/inbox or the "Peruse settings" command palette entry opens the settings window (native surface, not driven here).

## Driving it with peruse-verify

Preconditions:

- A freshly launched run with `doctor: ok`. `launch` has already set `web.port` to a free port in the isolated `config.json`, so `web.port` is the one non-default setting initially.
- `CONFIG=$(node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" config path)` resolves to `<runtime>/app-home/data/peruse/config.json`.
- The server is running; `origin` is `http://127.0.0.1:<port>/` (use `url`).

- **Show settings and current value.** Run `node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" config`. Exit `0`; output groups settings under `window`, `ui`, `plan`, `web`, `prompts` and marks `web.port` as `config` while other settings are `default`. `config window.place` prints `float`. Save the full output to evidence if needed with `config > "artifacts/verify-herdr-peruse/evidence/$RUN_ID/config-defaults.txt"`.
- **Set a valid value and inspect the minimal file.** Run `config window.place right`; exit `0`. Run `config window.place`; stdout is `right`. Run `jq -e '.window.place == "right" and ((.window | keys) == ["place"]) and (.web.port | type == "number") and .["$schema"] == "../../mods/peruse/config.schema.json"' "$CONFIG"`; exit `0` (only the changed `window.place` is stored under `window`; `web.port` and `$schema` are there and defaults like `window.arrive`/`ui.*` are absent). Save `jq . "$CONFIG" > "artifacts/verify-herdr-peruse/evidence/$RUN_ID/config-minimal.json"`.
- **Reject invalid values.** Run `config window.place sideways`; exit `1`, stderr is `error: window.place must be one of float, right, down, tab`, and `config window.place` still prints `right` (`jq` file unchanged). Also `config window.focus maybe` exits `1` with `error: window.focus must be boolean`. Do not continue as if the invalid write succeeded.
- **Prompts text with newline and reset.** Run `config prompts.deny "Revise the plan:\n\n"`; exit `0`. Run `jq -e '.prompts.deny == "Revise the plan:\n\n"' "$CONFIG"`; exit `0`. Run `config prompts.deny --reset`; exit `0`; `jq -e 'has("prompts") | not' "$CONFIG"` exits `0` (the empty group is removed). Reset the window setting with `config window.place --reset`; `config window.place` prints `float`, and `jq -e 'has("window") | not' "$CONFIG"` exits `0` while `web.port` remains.
- **Web URL and health.** Run `web-url`; stdout is `http://127.0.0.1:<port>/` and exits `0` (it runs the installed `peruse.mjs web`, which finds the running server and prints the configured URL). Confirm it matches `url` and run `curl -sS "$(node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" url)api/health"`; stdout is `{"ok":true,"app":"peruse"}`. Save the health JSON to `artifacts/verify-herdr-peruse/evidence/$RUN_ID/web-health.json`.
- **Host and origin guard (read-only checks).** Capture the status codes and refusal bodies:
  ```sh
  {
    curl -s -w '\nforeign-host=%{http_code}\n' -H 'Host: evil.example' "$(node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" url)api/reviews"
    curl -s -w '\nforeign-origin=%{http_code}\n' -X POST -H 'Origin: https://evil.example' -H 'Content-Type: application/json' -d '{"action":"approve"}' "$(node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" url)api/reviews/rv-x/decide"
    curl -s -w '\nno-origin=%{http_code}\n' -X POST -H 'Content-Type: application/json' -d '{"action":"approve"}' "$(node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" url)api/reviews/rv-x/decide"
    curl -s -w '\ntraversal=%{http_code}\n' --path-as-is "$(node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" url)../config.json"
    curl -s -w '\nunknown-review=%{http_code}\n' "$(node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" url)api/reviews/rv-unknown"
  } > "artifacts/verify-herdr-peruse/evidence/$RUN_ID/web-guard.txt"
  ```
  The file contains `Host not allowed.` with `foreign-host=403`, `{"error":"Cross-origin request refused."}` with both `foreign-origin=403` and `no-origin=403`, `{"error":"Not found."}` with `traversal=404`, and `{"error":"No such review."}` with `unknown-review=404`. Use `curl` only for these read-only guard checks, never to decide/review/send.

## Gotchas

- `launch` deliberately sets `web.port` in the isolated `config.json` so the server uses a free port; do not reset or change `web.port` during a running verification (the server keeps its listening port until restarted, and `web-url` checks the stored/printed URL). Use a new `RUN_ID` for a new port.
- `config` writes only values that differ from `config.defaults.json`; default values are removed, empty groups disappear, and `$schema` points at `mods/peruse/config.schema.json`. Unknown keys exit `1`; a value with the wrong type or outside a rule (for example `ui.textSize 30`, `web.port 80`, `window.width 50`) is rejected and the file stays unchanged.
- `prompts.*` values can be a string or an array of lines; the CLI joins remaining args with spaces and converts the two-character sequence `\n` into a newline. Quote values with spaces. `config edit` launches `$EDITOR`/`vi` and is interactive; never call it in an automated verification.
- The guard rejects any `Host` outside loopback, `localhost`, `[::1]`, `*.ts.net`, Tailscale `100.64.0.0/10` and one-label hostnames; POS writes require an allowed `Origin`. `tailscale serve` (`peruse web --tailscale`) is not exercised here and stays unverified.
- `peruse web` only starts the server if it is not already healthy on the configured port; it prints the URL and exits `0`. The isolated launch started the server directly with its PID recorded so cleanup can stop exactly that process.
- The browser 404 page for `/r/rv-unknown` is an `alert` banner whose `All reviews` recovery link meets ≥4.5:1 contrast on both light and dark error tints (`--link-error`); the API 404 body itself stays `{"error":"No such review."}`. At ≤1024px `.banner a` shares the 44px `min-height`/inline-flex touch rule, so the `All reviews` link is at least 44px tall at 1024×768 and 320×700 (both themes) without changing its link-error color.
- The native settings window (tabs Window, Reading, Code and Agent text; saving as you go with no Save button; per-setting reset and Reset all; the font lists and the code preview) and how open reviews follow a change are native-pane behavior, covered by `node --test herdr-peruse/test` and not driven here; this recipe verifies the shared config file, schema-driven validation, CLI precedence and web server contract that back it.
