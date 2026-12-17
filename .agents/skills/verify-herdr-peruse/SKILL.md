---
name: verify-herdr-peruse
description: "Verify herdr-peruse, the Peruse review surface in the Herdr app (markdown documents, plans, file views, quick decisions, review inbox, settings and the browser page). Use when changing herdr-peruse, before reporting it works, when a peruse review/decision/send action needs proof, or when asked to run or debug the peruse verification map."
---

# Verify herdr-peruse

This skill drives **herdr-peruse** the way a user does, in an isolated instance: it installs the repo's mods into a throwaway `HERDR_APP_HOME`, starts the real Peruse web server (`mod/bin/serve.mjs`, the server behind `peruse.mjs web`), publishes real reviews through Peruse's production entry points (Claude plan/ask hooks, `peruse.mjs`, `ask.mjs`), and drives the browser review page with headless Chrome. Every write is confined to a temp runtime directory; evidence is kept under `artifacts/verify-herdr-peruse/evidence/<run-id>/`.

**Surfaces and scope**

- **Primary surface verified here:** the browser review page served by Peruse (`peruse web`) plus its CLI/bridge entry points (`peruse.mjs`, `ask.mjs`, the Claude plan/ask hooks, `install.mjs config`). The browser page is a production client of the same spool the Herdr pane uses (inbox, review blocks, annotations, approvals, sends, choice answers, read state).
- **Native Herdr pane / pill / inbox / settings window:** not driven. They require the live Herdr app and its window; this skill must never drive the user's live Herdr window or write `~/.config/herdr-app`. Verify native-only behavior by code review and `node --test herdr-peruse/test`, not by this skill.
- **Stand-in boundary (what is faked):** only the external Herdr app boundary is stubbed on `PATH`: `herdr-app ls` reports a synthetic terminal (`t-verify`), `herdr-app do mod.open` writes the same `meta.json` overlay answer the launcher would, and `hc send` logs to the run's `hc-sent.jsonl`. The fake `HOME` keeps `sendLater` away from the real `~/.local/bin/hc`. Everything inside Peruse (installer, config, bridge, spool, HTTP server, web app, hooks) is real.
- **Not verified in the stand-in:** real Herdr desktop arrival routing (pill/floating/split), native window rendering, live `hc send` delivery into a real terminal, Tailscale `peruse web --tailscale`, and a real Claude/pi process choosing to call the hook/extension. List those as unverified if the task touches them.

## Launch

Run from the repo root of the worktree under test. Each run needs a unique `RUN_ID`; never reuse a live run's id and never point `HERDR_APP_HOME` at `~/.config/herdr-app`.

```sh
export RUN_ID="peruse-verify-$(date +%Y%m%d-%H%M%S)-$$"
node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" launch
```

What `launch` does (all under `$TMPDIR/verify-herdr-peruse-$RUN_ID`):

1. Creates an isolated `HERDR_APP_HOME` (`<runtime>/app-home`), fake `HOME` (`<runtime>/home`), fake `herdr-app`/`hc` shims on `PATH`, and a clean spool.
2. Runs the real `node herdr-peruse/install.mjs install` against that isolated home (copies the four mods and verifies the install), then `node herdr-peruse/install.mjs config web.port <free-port>`.
3. Starts the installed `mods/peruse/bin/serve.mjs` on a free `127.0.0.1` port with `HERDR_APP_HOME`, `PERUSE_WEB_PORT`, and `PERUSE_WEB_GRACE_MS=86400000`; records the exact PID in `<runtime>/state.json`.
4. Waits until `GET /api/health` returns `{"ok":true,"app":"peruse"}`, writes `launch.txt` into the evidence folder, and prints the origin, PID, isolated home, and evidence directory.

Ready means the server answers health **and** [`doctor`](#doctor) passes. Launch is not complete until `doctor` passes.

Teardown is `cleanup` (see [Cleanup](#cleanup)). For a short-lived CLI or hook there is no extra server: launch installs the mods once, then each `publish ...` starts the real CLI/hook in its own tracked process with stdin/stdout/stderr captured under `<runtime>/clients/<key>/`.

## Doctor

Read-only check that the instance is worth driving (process up, PID and port ours, isolated paths, installed build current, config port, shim boundary, web health):

```sh
node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" doctor
```

Exit `0` and prints `doctor: ok (10 checks)` only when every check passes. On any `FAIL`, run `cleanup`, then `launch` again with a fresh `RUN_ID` (or fix the root cause). `doctor` never writes to the spool or config.

## Drive

The helper is `.agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs` (executable, Node builtins only; browser commands need Google Chrome/Chromium, override with `CHROME_BIN`). All commands take `--run-id "$RUN_ID"`. Run it from the repo root; relative paths in evidence/fixture arguments resolve from the repo root.

Publishing reviews (production entry points, fake Herdr boundary on `PATH`):

- `publish plan <file>` runs `plugins/peruse/bin/claude-plan.mjs` with the fixture file as `ExitPlanMode` plan input. It starts the hook in the background and returns once the new review request appears in the spool; prints `review=<id> client=<key>`. `client-result <key>` waits for the hook to exit with the decision and prints its JSON stdout/stderr/exit. This is how a plan reaches the spool with `kind: "plan"`.
- `publish doc <file> [--wait]` runs `peruse.mjs <file>` (send mode by default, decision mode with `--wait`); prints `review=<id>` (send) or `review=<id> client=<key>` (`--wait`).
- `publish open <file>` runs `peruse.mjs open <file>` (`kind: "file"`, `target: null`; send mode, person-opened). If the fake terminal has `app: pi` notes go to the tab's agent; with `set-agent none` notes are saved to `<file>.notes.md`.
- `publish ask <ask.mjs args...>` passes arguments literally to the installed `ask.mjs` (e.g. a question with `-o` options, or a spec JSON file). Prints `review=<id> client=<key>`.
- `publish ask-hook <spec.json>` runs `plugins/peruse/bin/claude-ask.mjs` with `tool_input.questions` from the spec (Claude `AskUserQuestion` entry point). Prints `review=<id> client=<key>`.
- `set-agent <pi|none> [--status idle|blocked]` changes what the fake `herdr-app ls` reports. Use `none` only for the save-beside-file journey; set `pi` back afterwards.
- `fixture <name>` copies a fixture from `.agents/skills/verify-herdr-peruse/fixtures/` into `<runtime>/work/<name>` (removing an old `.notes.md` beside it) and prints the absolute path. Never open the repo fixture in place for a send journey: save-beside-file writes beside the opened file.

Browser driving (headless Chrome via CDP, isolated profile under the runtime dir):

- `browser open <path|url>` navigates to `$ORIGIN<path>` and waits until the page finishes loading/rendering.
- `browser click --role <role> --name <name> [--index N]` clicks a **visible** element by accessible name (exact match first, then substring). Roles used by this app: `button`, `link`, `option` (quick-decision `.opt` rows), `heading`, `textbox`. Use `--index` when several visible elements share a name.
- `browser click --selector <css> [--index N] [--name <name>]` targets a stable CSS handle when no role/name fits (e.g. `.choice button` for a question's note button).
- `browser hover --selector <css> [--index N]` moves the real mouse over an element. **Hover a `.block` before clicking Comment/Delete/Replace**: the block toolbar only becomes visible/hoverable on hover (CSS `opacity`/`pointer-events`), like a real pointer.
- `browser fill --placeholder <text> --value <text>` or `--selector <css> --value <text>` sets an input/textarea value and dispatches `input`/`change` so the page's note state updates. Placeholder matching tries exact text after whitespace normalization, then substring, so shortened placeholders like `"Your comment"` match `"Your comment…"`.
- `browser wait --text <text> [--absent] [--timeout MS]` polls the rendered body text; prevents sleeping on async decisions/sends.
- `browser snapshot --path <file>`, `browser screenshot --path <file>`, `browser text [--path <file>]`, `browser url` produce evidence. Snapshots include accessibility state properties such as `[disabled]`, `[checked]` and `[selected]`.

Observation and side effects:

- `state [--out <file>]` prints launch identity (port, PIDs, isolated paths, fake terminal).
- `url` prints the origin with trailing slash; `web-url` runs the installed `peruse.mjs web` against the running server and asserts it prints that same URL.
- `config <install.mjs config args>` runs the real settings CLI against the isolated app home, preserving its exit code/stdout/stderr (e.g. `config window.place right`, `config window.place`, `config window.place --reset`).
- `inspect <review-id> [--out <file>]` prints raw spool side effects (`request.json` summary, `decision.json`, `sent.json`, `cancelled`, file list, fake `hc send` log, and saved `notes.json` content when present). This is the read-only second view of stored state.
- `hc-log [--out <file>]` and `wait-hc --text <text> [--timeout MS]` inspect/wait on what `hc send` received (approve-with-notes uses `sendLater`, so wait for its entry rather than a fixed sleep).
- `client-result <key> [--timeout MS] [--out <file>]` waits for a waiting publisher/ask client, then prints `{key, exit, stdout, stderr}` as JSON. For plan/ask hooks, stdout is the real hook decision JSON. `--out` writes the JSON even when the client is still pending and the command exits `2`, so timeout evidence is kept.

Interaction rules grounded in the app:

- The page is a SPA at `/` (inbox) and `/r/<review-id>`. The fixed action bar exposes `Dismiss`, `Request changes`, `Approve` / `Approve with notes` / `Approve, drop notes` for decision reviews; `Done reading` and `Send notes` for send reviews; `Dismiss` and `Submit answers` for choices.
- Adding a note: hover the `.block` (or click `Add a general note` / `Add a note on the whole plan`), click the toolbar action, fill the editor (`Your comment…`, `Why delete it? (optional)…`, `What it should say instead`, `Your note…`, `Feedback on the plan as a whole…`), then click `Add note` (or `Save` when editing). Delete notes may have empty text; replace notes need new text.
- Choice fences and quick decisions: click visible option text (`browser click --role option --name "..."` for AskUserQuestion cards, `--role button --name "<option>"` for a ` ```choice ` fence's chip). `Other` exposes an input with placeholder `Your answer…`; `+ Add a note` exposes a per-question textarea.
- `Dismiss` and `Approve, drop notes` call `confirm()`; the browser helper auto-accepts JavaScript dialogs so a click does not hang, but evidence should still show the resulting banner/state.
- Never call the HTTP API directly to approve/send/answer; drive the browser UI so the real user path is exercised. `curl` is only for read-only health/host/origin guard checks (see the settings feature).

The feature map lives in [features/README.md](features/README.md). Read its baseline preconditions and entry contract before driving a feature; follow the matching feature file literally.

## Evidence

Every run writes evidence to `artifacts/verify-herdr-peruse/evidence/<RUN_ID>/` (named location; created by `launch`; `cleanup` never removes it). Use these proof standards:

- Exercise the real user path: publish through `publish` (real hook/CLI), act through `browser click/fill`, not internal API setters or direct edits of spool files.
- Capture the action **and** resulting state:
  - UI proof: an ARIA snapshot and a screenshot that show Peruse identity, the review title/kind, the action result banner or state tag, and the annotated/sent content:
    ```sh
    node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" browser snapshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/plan-approved.aria.txt"
    node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" browser screenshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/plan-approved.png"
    ```
  - CLI proof: save `client-result` to evidence (`--out`), which records exit code, stdout and stderr (hook decision JSON, `ask.mjs` JSON answers, `peruse.mjs --wait` feedback); on timeout it writes `{key, pending: true, stdout, stderr}` before exiting `2`.
  - Side-effect proof: `inspect <id> --out <evidence>/<name>.json` plus, where relevant, `wait-hc --text ...` / `hc-log --out ...` and `cat` of a saved `.notes.md`. Confirm the stored `decision.json`/`sent.json` and delivered `hc send` text agree with what the UI showed.
- Mocks are allowed only at the production boundary already isolating the external system: the fake Herdr app (`herdr-app`) and `hc send` sink. Never mock Peruse's own HTTP server, bridge, or web app; never seed `request.json` directly.
- A dry run or "done" banner alone is not proof. Verify files/messages actually written (`decision.json`, `sent.json`, `<file>.notes.md`, `hc-sent.jsonl`) and that `request.json` metadata/content length matches the fixture (`inspect` prints `contentLength` and the spool `dir` if you need a read-only direct read of the full content).
- Report an unreachable/skipped journey with the attempted command and the unmet precondition. Never mark an entry point verified through a different path.
- Evidence files are small text/PNG artifacts. Do not put secrets in them; the isolated home contains no user data.

## Cleanup

```sh
node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" cleanup
```

Cleanup stops only PIDs recorded in this run's state (waiting publishers by process group so signal handlers can mark reviews interrupted/cancelled, the headless Chrome process group, and the isolated server PID), waits for the port to be free, verifies no tracked PID remains, removes the exact `$TMPDIR/verify-herdr-peruse-$RUN_ID` runtime directory, and prints JSON with `portFree`, `remainingPids`, `runtimeRemoved`, `evidencePreserved`. It never kills by process name and refuses to remove anything other than that exact temp directory; it never deletes evidence.

Run cleanup after **every** attempt, including failed/partial ones. After cleanup, confirm the proof survives:

```sh
ls -la "artifacts/verify-herdr-peruse/evidence/$RUN_ID"
test -s "artifacts/verify-herdr-peruse/evidence/$RUN_ID/launch.txt"
```

If `state.json` is missing, cleanup still removes the exact temp runtime for that `RUN_ID` and reports evidence status. If Chrome or the server was already dead, cleanup skips it; if a port stays owned by an untracked process, cleanup exits nonzero and reports `portFree: false` rather than killing something it did not start.

## Helpers

- `.agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs` — the executable driver (invoked above; `--help` prints the subcommand list). It has no npm dependencies, uses Node's built-in `fetch`/`WebSocket`, and requires Node 22+ (this repo's Node 26 is fine) plus Chrome/Chromium for browser commands. `doctor`/cleanup use `ps` and `lsof`; the feature recipes also use `jq` (settings assertions) and `curl` (health/host/origin guard); install `jq` if it is missing (stock macOS does not ship it).
- `.agents/skills/verify-herdr-peruse/fixtures/` — deterministic fixtures used by the map: `release-plan.md`, `doc.md`, `doc.html`, `notes-target.md`, `ask-spec.json`.
- `.agents/skills/verify-herdr-peruse/features/` — the maintained feature map and recipes.

## Maintenance notes

Generated with the pstack `create-verification-skill` method at `/Volumes/amey/Users/amey/.local/share/pi/pstack/pstack/skills/create-verification-skill/SKILL.md` (and its `references/feature-map-example/`), following the pstack contract for Launch, Doctor, Drive, Evidence, Cleanup, Helpers and the feature map's four H2 sections. The source of truth for behavior is `herdr-peruse/` code, its `README.md`, `mod/web/app.js`, `mod/bin/*.mjs`, and `herdr-peruse/test/*.test.mjs`; do not treat other verification skills as source of truth. When the app changes, update the affected feature file and its fixture first, then re-run this skill's proof; use `/maintain-verification-skill` to keep the map honest.
