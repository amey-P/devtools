---
name: verify-herdr-beads-git
description: "Preview and verify the bead+git view: herdr-beads (sidebar section and board window) and herdr-git (sidebar section and graph window). Use for live design input in a browser, scripted visual screenshots and ARIA snapshots, click/type/key interaction proof, or before reporting a change to either mod works."
---

# Preview and verify the bead+git view (herdr-beads + herdr-git)

This skill has two lanes over one surface:

1. **Design input — live browser preview.** `scripts/harness/preview.mjs` mounts the real `herdr-beads` or `herdr-git` view through `scripts/harness/host.mjs` and serves its recorded element tree as an interactive HTML/CSS page. A person opens the printed URL, switches scenes and themes, clicks, types and presses keys, and sees the real mod handlers and state change. It is fast, isolated, and uses invented fixtures only.
2. **Visual+interactive verification — isolated headless Chrome.** `.agents/skills/verify-herdr-beads-git/scripts/preview-verify.mjs` launches the same preview on a dedicated port, drives it with headless Chrome over CDP, saves screenshots, ARIA snapshots, text and read-only state into `artifacts/verify-herdr-beads-git/evidence/<run-id>/`, and cleans up everything it started except the evidence.

The maintained feature map is `.agents/skills/verify-herdr-beads-git/features/README.md`; feature files below live under `features/`.

## Surfaces and scope

- **Previewed scene set** (fixture `.agents/skills/verify-herdr-beads-git/fixtures/beads-git.mjs`): an invented `shop` repository with three worktrees (`shop`, `search`, `docs`), a bare origin, an unlanded `bead/shop-1` branch, a stash, dirty files and two invented agents; an invented bead list with a goal, an in-progress bead, ready/blocked/closed work, a finished goal and P0 work.
- **Beads scenes:** sidebar 248, rail 44, short form (180px), no-beads empty state, board 1400, board narrow 1000, board with `bd` refusing.
- **Git scenes:** sidebar 248 open (and closed strip), rail 44, worktree overview window, single-checkout detail window.
- **Stand-in boundary (what is faked):** the Herdr host modules (`herdr`, `gpui-kit`, `gpui-base`) are shims from `scripts/harness/host.mjs`; `git` runs for real on a temporary invented repository; `bd` is an in-memory fake over invented beads; the browser is our HTML/CSS rendering of the real recorded element tree, not Herdr's GPUI renderer. Everything in `herdr-beads/*.js` and `herdr-git/*.js` is the real current source.
- **Not verified here:** GPUI layout/paint, QuickJS host behavior, the live Herdr window, palette entries and global shortcuts, real `bd`/watchFolder timing or writes, video/motion feel, and native focus routing. For real rendered frames use `scripts/harness/lab.mjs` / `herdr-app check` on a disposable copy; do not report preview pixels as GPUI-rendered proof.
- **Preview-only scene switch:** when a click makes a sidebar call `mod.open` (or a board opens a git overlay), the preview moves to the matching `openTargets` scene (`beads-board`, `git-window`). That is a preview convenience; it does not prove Herdr's own `mod.open`/`openOverlay` handling.

## Design input (live browser preview)

From the repo root:

```sh
node scripts/harness/preview.mjs --fixture .agents/skills/verify-herdr-beads-git/fixtures/beads-git.mjs
```

It prints `preview: http://127.0.0.1:<port>/` and the scene names. Open that URL in a browser (the scene and theme can also be picked in the page toolbar or by URL: `/?scene=beads-board&theme=dark`).

- The toolbar selects a scene and `dark`/`light` theme and has `Reload scene`.
- Click anywhere, use `/` + typing, Escape/Enter/Tab/arrows/letters, and fill the Search or close-reason field; the page sends events to the real mod handlers and re-renders.
- Hover rail cells to see HoverCard content; click a sidebar bead or the git worktrees shortcut to move to the board/window scene; open popups remain open until clicked away.
- Scenes are listed by `browser scenes` (or `/scenes` on the server). `--port <n>` fixes the port; `--theme light` starts light; `--fixture` can point at any module exporting `{ scenes: { name: { title, size, mount(ctx) } } }`.
- No Herdr window, live `HERDR_APP_HOME`, or real project data is used. The preview server stays until Ctrl-C and removes its temp workspace on exit.

## Launch

Run from the repo root (`agentctl`). Each run needs a unique `RUN_ID`; never reuse a live run's id.

```sh
export RUN_ID="beads-git-verify-$(date +%Y%m%d-%H%M%S)-$$"
node .agents/skills/verify-herdr-beads-git/scripts/preview-verify.mjs --run-id "$RUN_ID" launch --scene beads-board --theme dark
```

What `launch` does (all under `$TMPDIR/verify-herdr-beads-git-$RUN_ID`):

1. Creates an isolated runtime directory, picks a free `127.0.0.1` port, and creates `artifacts/verify-herdr-beads-git/evidence/$RUN_ID/`.
2. Starts `scripts/harness/preview.mjs` with the fixture and chosen scene/theme; records the exact server PID and origin in `<runtime>/state.json`.
3. Waits for `GET /state` to answer with the mounted scene, writes `launch.txt` into the evidence folder, and prints the origin, PID, and evidence path.

Ready means the server answers `/state` **and** [`doctor`](#doctor) passes. Teardown is `cleanup` (see [Cleanup](#cleanup)).

Optional baseline tests before driving:

```sh
node --test scripts/harness/test/preview.test.mjs
```

## Doctor

Read-only check of the isolated instance (Node >= 22.15, harness/fixture files, both mods present, Chrome available, state file, isolated runtime, evidence dir, server PID alive and ours, port owned by our server, `/state` answer, known scene):

```sh
node .agents/skills/verify-herdr-beads-git/scripts/preview-verify.mjs --run-id "$RUN_ID" doctor
```

Exit `0` and prints `doctor: ok (12 checks)` only when every check passes. On any `FAIL`, run `cleanup`, then `launch` again with a fresh `RUN_ID` (or fix the root cause). `doctor` never writes to the runtime or evidence.

## Drive

The helper is `.agents/skills/verify-herdr-beads-git/scripts/preview-verify.mjs` (Node builtins only, uses the shared `scripts/harness/chrome.mjs` CDP helper; browser commands need Google Chrome/Chromium, override with `CHROME_BIN`). All commands take `--run-id "$RUN_ID"`.

- `browser open <scene|path|url>` opens a preview scene by name (uses `--theme` or the launch theme), or a path/URL on the isolated origin, and waits for the page to render.
- `browser click --role <role> --name <name> [--index N] [--button left|right]` clicks a visible element by accessible name (exact match first, then substring). Roles used here: `button` (`[role=button]`), `textbox`, `heading`, `link`, `option`. Mods mark their pressable rows with `role="button"` and `aria-label`; overview rows and cards are often `div` without `role` — target them with `--selector '[data-id^="row-"]' --index 0` or a stable `data-id` handle.
- `browser click --selector <css> [--index N] [--button left|right]` targets a stable handle such as `[data-id="card-shop-2"]`, `[data-id="fold"]`, `[data-id="git-strip"]`, `[data-id="search"] input`, or `[data-id^="c-"]`.
- `browser hover --selector <css>` or `--role/--name` moves the real mouse over an element (used for HoverCard rail cells; CSS reveals the card content).
- `browser fill --selector <css> --value <text>` or `--placeholder <text> --value <text>` sets an input value and dispatches input/change (Search, close reason).
- `browser key <key> [--shift] [--control] [--alt] [--platform]` sends a real key event to the page and the mod's focused control. Names: `escape`, `enter`, `tab`, `up`, `down`, `left`, `right`, `space`, `backspace`, or a single character (for example `/`, `3`, `?`, `x`).
- `browser wait --text <text> [--absent] [--timeout MS]` polls rendered body text (respects CSS-hidden content).
- `browser snapshot --path <file>` saves the ARIA tree plus URL/title; `browser screenshot --path <file>` saves a PNG; `browser text [--path <file>]` prints body text; `browser url` prints URL/title.
- `browser eval <expr> [--path <file>]` evaluates a read-only JS expression and prints JSON — use it for computed box sizes, folded heights, contrast or clipping checks, never to drive actions.
- `scenes` lists the fixture's scenes; `inspect [--out <file>]` prints the server `/state` JSON and server log tail; `state [--out <file>]` prints launch identity; `url [--scene NAME] [--theme ...]` prints a scene URL.

The feature map lives in [features/README.md](features/README.md). Read its baseline preconditions and entry contract before driving a feature; follow the matching feature file literally.

## Evidence

Every run writes evidence to `artifacts/verify-herdr-beads-git/evidence/<RUN_ID>/` (created by `launch`; `cleanup` never removes it). Use these proof standards:

- Exercise the real user path: click/fill/key through the browser driver (real CDP input), never call mod handlers or the preview server's `/event` directly.
- Capture the action **and** resulting state:
  - UI proof: an ARIA snapshot and a screenshot that show the scene identity, the action result (selection, detail, banner/footer, menu, filter counts, detail panel), and the invented fixture content:
    ```sh
    node .agents/skills/verify-herdr-beads-git/scripts/preview-verify.mjs --run-id "$RUN_ID" browser snapshot --path "artifacts/verify-herdr-beads-git/evidence/$RUN_ID/beads-claim.aria.txt"
    node .agents/skills/verify-herdr-beads-git/scripts/preview-verify.mjs --run-id "$RUN_ID" browser screenshot --path "artifacts/verify-herdr-beads-git/evidence/$RUN_ID/beads-claim.png"
    ```
  - State proof: `browser text --path <file>` and/or `browser eval <expr> --path <file>` for the resulting text, selected card/detail, computed folded height, filter counts, or visible hover card.
  - Server-side read-only proof: `inspect --out "<evidence>/<name>.json"` records the live preview `/state` (scene, size, text, closed) after the actions.
- Mocks are allowed only at the production boundary already isolating the external system: the host shims and invented `bd`/git repository. Never mock the mods' own state or bypass their handlers.
- A screenshot or "text appeared" alone is not proof: pair the action with the observed state change (card moves from Ready to In progress after Claim, detail switches bead, folded height becomes `0px`, scene URL changes after a link, error line appears with Retry).
- Report an unreachable/skipped journey with the attempted command and the unmet precondition. Never mark an entry point verified through a different path.
- Evidence files are small text/PNG artifacts. Do not put secrets in them; the fixture and isolated Chrome profile contain no user data.

## Cleanup

```sh
node .agents/skills/verify-herdr-beads-git/scripts/preview-verify.mjs --run-id "$RUN_ID" cleanup
```

Cleanup stops only PIDs recorded in this run's `state.json` (the headless Chrome group and the preview server PID), waits for the port to be free, verifies no tracked PID remains, removes the exact `$TMPDIR/verify-herdr-beads-git-$RUN_ID` runtime directory, and prints JSON with `portFree`, `remainingPids`, `runtimeRemoved`, `evidencePreserved`. It never kills by process name and refuses to remove anything other than that exact temp directory; it never deletes evidence.

Run cleanup after **every** attempt, including failed/partial ones. After cleanup, confirm the proof survives:

```sh
ls -la "artifacts/verify-herdr-beads-git/evidence/$RUN_ID"
test -s "artifacts/verify-herdr-beads-git/evidence/$RUN_ID/launch.txt"
```

If `state.json` is missing, cleanup still removes the exact temp runtime for that `RUN_ID` and reports evidence status. If Chrome or the server was already dead, cleanup skips it; if a port stays owned by an untracked process, cleanup exits nonzero and reports `portFree: false` rather than killing something it did not start.

## Helpers

- `.agents/skills/verify-herdr-beads-git/scripts/preview-verify.mjs` — the executable driver (invoked above; `--help` prints the subcommand list).
- `scripts/harness/preview.mjs` — live preview server and CLI (design input + the HTTP surface the driver uses). Serves `/`, `/state`, `/scenes`, `/event`; accepts `--fixture`, `--scene`, `--theme`, `--port`, `--host`.
- `scripts/harness/preview-html.mjs` — recorded element tree to HTML/CSS renderer (flex/absolute/paint paths/SVG icons/inputs/popups/hovercards/scrollbars).
- `scripts/harness/host.mjs` — the shared Node host shim for Herdr mods (real mod code, element tree recording, handlers, virtual lists, timers, shared state, path-addressed input).
- `scripts/harness/chrome.mjs` — shared headless Chrome/CDP helper (isolated profile, screenshots, snapshots, input events, cleanup).
- `scripts/harness/test/preview.test.mjs` — unit tests for the renderer flags/paths and every fixture scene in both themes.
- `.agents/skills/verify-herdr-beads-git/fixtures/beads-git.mjs` — invented `shop` repo, fake `bd`, agents/spaces, and scene definitions.
- `.agents/skills/verify-herdr-beads-git/features/` — the maintained feature map and recipes.

## Maintenance notes

The source of truth for behavior is `herdr-beads/*.js`, `herdr-git/*.js`, their tests, and `README.md`; do not treat other verification skills as source of truth. When a mod changes, update the affected fixture scene and feature file first, then re-run `node --test scripts/harness/test/preview.test.mjs` and this skill's proof. The preview is deliberately a separate renderer from GPUI; when a visual claim depends on real GPUI paint/layout, capture a real frame with `scripts/harness/lab.mjs` / `herdr-app check` on a disposable copy and say so.
