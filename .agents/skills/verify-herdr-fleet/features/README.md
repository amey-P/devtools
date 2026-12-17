# Fleet verification map

This directory is the maintained source for verifying the user-facing behavior of the Fleet mod (`herdr-fleet/fleet`, installed as Herdr `mods/fleet`). This map lives at `.agents/skills/verify-herdr-fleet/features/README.md`; all feature files linked below live in that same directory. Read this index before driving it, then use the matching feature file as the recipe.

## Baseline preconditions

- Run from the repo root (`agentctl`) with Node.js >= 22.15.
- No Herdr window is needed and none may be driven for verification. The harness loads the real `fleet/main.js` with host shims (`gpui-kit`, `gpui-base`, `herdr`), feeds a fixture fleet, and fires the mod's real handlers in an isolated temp work dir.
- Run `node .agents/skills/verify-herdr-fleet/drive.mjs doctor` once; require `doctor: PASS`. Default `doctor` is pure shim work (no `herdr-app` process, no real host calls). With `--mod <dir>` or `FLEET_MOD_DIR=<dir>`, `doctor` validates and renders that mod directory (which must contain `main.js`) and reports the selected mod source. `native-check` (or `doctor --native`) is opt-in and copies the checkout's mod to a disposable temp dir, runs the real host `herdr-app check` there, and removes the copy; `check` renders the initial view and runs `init()` unless guarded by `checking()` (Fleet guards its init side effects), so it is not an init-only sandbox.
- Give each run its own id: one safe path component under `${TMPDIR:-/tmp}/herdr-fleet-verify/runs/`, non-empty, max 128 chars, only `[A-Za-z0-9._-]`, no leading dot, no `/` or `\`, not `.` or `..`. Run dirs are created exclusively; reusing an existing id exits non-zero and leaves its storage untouched. Artifacts default to `artifacts/verify-herdr-fleet/<id>/` or the resolved `--out DIR`; the temp work dir records the actual artifact path in `run.json`.
- Fixtures (`.agents/skills/verify-herdr-fleet/driver/fixtures.mjs`): `empty` (no agents/spaces), `overview` (lead `t1` working with headless blocked child `t2`, docs `t3`, shell `t9`, empty space `scratch`), `messages` (`overview` plus `<hc>` blocks on `t1`/`t2` screens), `crossSpace` (`overview` plus `t4` in docs and a message from `t1` to `t4`), `wide` (six agents over web/docs, does not fit a small window).
- Start every recipe from a fresh Fleet on the named fixture unless a precondition says otherwise. `startWith(fixture)` starts a fresh Fleet while preserving this run's storage file, so it is only for steps that deliberately carry storage from an earlier step. `startFresh(fixture)` clears this run's own storage via the documented `storage.api.clear()` and then starts the fixture, so an independent step declares an empty storage precondition and cannot inherit prior storage silently. Reuse of storage is explicit: `reload()` is the warm reopen (same fixture/screens, fresh Fleet, call history resets); `coldReopen()` is the cold reopen (same storage file and fixture data, blank screens, storage re-read from disk, fresh host call log). Use `coldReopen()` for persistence tests.
- Never drive the person's live Herdr window; live-window rendering, GPUI layout/paint, global shortcut/palette bindings and QuickJS host behavior are unverified by this harness.

## Driving conventions

- Treat every command as literal. Keep scenario names and flags unchanged.
- Run a feature with `node .agents/skills/verify-herdr-fleet/drive.mjs run <scenario> --run-id <id> [--out DIR] [--mod DIR]`.
- Drive every action only through the harness primitives; never invoke handlers or set private state directly. Reading `run.fleet` state (for example `run.fleet.sel`, `run.fleet.filter`) is allowed for assertion convenience. Actions: `clickCard` (press on the card handler, release as window mouse-up on the canvas), `click`, `clickWhere`, `key`, `resize`, `wheel`, `wheelLines`, `drag`, `dragCanvas`, `clickCanvas`, `reload`, `coldReopen`. `click()`/`clickWhere()` throw when no click handler exists (including disabled controls); `mouseDown` throws when no left mouse-down handler exists.
- `render()` renders one frame, flushes pending promises, and renders one follow-up frame only when async work requested `cx.notify()`. Actions record `handlerNotify` and `notify`; steps record `notify`.
- Prefer existing stable handles: `fleet`, `fleet-header`, `fleet-header-left`, `fleet-footer`, `fleet-hint`, `fleet-legend`, `fleet-close`, `fleet-shells`, `fleet-finished`, `fleet-home`, `fleet-mode`, `fleet-help`, `fleet-help-overlay`, `fleet-rail`, `rail-overview`, `rail-<space id>`, `fleet-canvas`, `fleet-plane`, `fleet-empty`, `header-overflow`, `card-<addr>`, `card-summary-<addr>`, `card-dossier-<addr>`, `open-<addr>`, `open-head-<addr>`, `open-close-<addr>`, `open-body-<addr>`, `act-focus-<addr>`, `act-peek-<addr>`, `act-pin-<addr>`, `act-fold-<addr>`, `act-keep-<addr>`, `go-<addr>-<addr>`, `edge-<from>-<to>`, `stub-<local>-<far>`, `msg-<addr>-<msg>`, `msgto-<addr>-<msg>`, `area-<space id>`, `area-box-<space id>`, `empty-space:<space id>`, `empty-spaces`, `empty-show-shells`, `empty-show-finished`.
- Header/footer labels are tracked caps joined by hair spaces (U+200A); assertions normalize them (for example `F L E E T`). Card tags are plain caps (`OPUS`, `HEADLESS`). Write tracked labels in that spaced form in `hasText`/assertion strings (`S P A C E · P I N N E D`, `O V E R V I E W · P I N N E D`), not as `SPACE · PINNED`; whitespace normalization cannot insert the tracking gaps. The spaced spelling is what the rendered view and `observed` text contain. Dossier button labels are tracked too: assert `U N F O L D ␣`, `F O L D ␣`, `P I N`, `U N P I N` (or compare with all whitespace stripped). Rail/area labels render rollup, blocked, branch and selection marks as SVG icons (`mods/fleet/icons/*.svg`), not text glyphs: normalized rail row text is for example `web 1 3 main`, and area label text is for example `W E B 1 main` / `P I · B O X 2 1 remote-main`; never expect `▸`, `▲`, `○`, `◂` or `⎇` in text.
- Treat every step as an action plus its observable result. Maintainers adding a shipped path add or extend the matching module under `driver/scenarios/` (registry `driver/scenarios/index.mjs`); read-only reviewers must not edit those files and use an out-of-tree probe below.
- Visual diagnosis uses the isolated real-window capture: `node .agents/skills/verify-herdr-fleet/visual.mjs capture --state overview|empty --out FILE`. It owns a temp app home/core session, writes the PNG and a JSON sidecar, and removes them after teardown. It captures initial states only (`overview` seeds working/idle/blocked fake agents); it cannot click or type, so it does not prove dossier, message, filter, scoped-space or live-update visuals. Report objective defects separately from taste, and never point it at the person's window.

## Out-of-tree probes and mutation runs

- Run a scratch probe without touching the checkout: `node .agents/skills/verify-herdr-fleet/drive.mjs run --scenario-file "$TMPDIR/probe.mjs" --run-id <id> [--out DIR] [--mod DIR]`. The path is resolved from the current directory and must be an existing regular ES module with `export default async function (run)`. Missing files, directories, import errors, or a non-function default export exit `2` cleanly without creating a run dir or artifacts.
- The runner initializes `Run` on the default `overview` fixture and calls `run.init()` before the probe; a thrown assertion exits `1`, other errors exit `2`. Artifacts are identical to a built-in scenario (`meta.json`, `steps.json`, `after.json`, `assertions.txt`, `error.txt`) in the default or `--out` directory; custom runs record `scenario: "file:<absolute path>"`, `scenarioFile`, and the selected `mod` in `meta.json`.
- Probe primitives (no private setters needed): `step`, `expect`, `render`, `startWith` (fresh Fleet, storage preserved), `startFresh` (clears this run's own storage via `storage.api.clear()`, then starts), `reload`, `coldReopen`, `act`, `record`; actions `click`, `clickCard`, `clickWhere`, `mouseDown`, `mouseMove`, `mouseUp`, `clickCanvas`, `drag`, `dragCanvas`, `wheel`, `wheelLines`, `key`, `type`, `resize`; reads/state `byId`, `hasText`, `text`, `textNorm`, `view`, `snapshot`, `storageData`, `storage.api`, `effects()`, `host`, `root`, `fixture`, `fleet`, `actions`, `current`, `steps`, `outDir`, `workDir`, `fixtureName`. A simple probe needs no imports; for other fixtures import `.agents/skills/verify-herdr-fleet/driver/fixtures.mjs` by absolute path/URL and call `run.startFresh(fixture())` (or `run.startWith(fixture())` to carry storage), and element helpers `nodeOf`/`find`/`findHandler`/`childrenOf`/`textOf`/`compactView` are in `.agents/skills/verify-herdr-fleet/driver/element.mjs` (`findHandler(rootOrId)` reports whether a click handler is attached, for disabled-control assertions).
- Host-state mutation goes inside `run.act`: mutate `run.host` (`screens`, a terminal's `turn`, etc.), `await run.render()`, then read `run.current.actions.at(-1).delta` for `hcCalls`, `storageChanges`, `runs`, `closed`, `fixtureChanges` and `paint`.
- Worked probe (no imports; runs on `overview`):

```js
export default async function (run) {
  await run.step("host message update", async () => {
    await run.act("newMessage", { terminal: "t1" }, async () => {
      run.host.screens.t1 = '<hc from="t2 pi">Follow-up</hc>';
      run.host.terminals.find((t) => t.address === "t1").turn++;
      await run.render();
    });
    const delta = run.current.actions.at(-1).delta;
    run.expect("read issued for t1", delta.hcCalls.some((a) => a[0] === "read" && a[1] === "t1"), delta.hcCalls);
    run.expect("storage log changed", Boolean(delta.storageChanges.log), delta.storageChanges);
  });
}
```

- Probe controls importable from `.agents/skills/verify-herdr-fleet/driver/fakes/herdr.mjs` (absolute path/URL): `clock` (`set`, `advance`, `now`; backs `Date.now`), `setHcHook(kind, fn)` / `clearHcHook(kind)` for `ls`/`read` replies, and timers through `instrumentRun(run)`, `installTimers(cx)` and `fireTimers(ms)`.
- Mutation workflow: copy only the mod (`cp -R herdr-fleet/fleet "$TMPDIR/fleet-mutant"`), edit the copy, then run a shipped scenario or probe with `--mod "$TMPDIR/fleet-mutant"` or `FLEET_MOD_DIR="$TMPDIR/fleet-mutant"` (`--mod` wins). The directory must exist and contain a regular `main.js`; invalid paths exit non-zero before creating a run dir. A mutant expected to break a claim must fail the assertion (exit `1`) with failure details in the artifacts. Never copy the skill tree and never edit tracked product/scenario files for a mutation.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen. `steps.json` records ordered actions, assertions, `effectsBefore`/`effectsAfter` (dispatched `run()` commands, `closeOverlay()` calls, `hc()` calls, frame-scoped painted paths, cumulative paint totals, storage), `notify`, and a full snapshot after each step.
- Intermediate rendered evidence is present in `steps.json`: every action entry carries `view`, a compact `{ ids, text }` of the visible element ids in tree order plus normalized text, captured after the action, including failed actions; every assertion carries `observed`, the compact view at assertion time (never null, even when `details` is null; `details` keeps its existing shape). On assertion failure the associated action also stores `assertionObserved` alongside its own post-failure `view`, so both the action's post-failure view and the assertion's observed view are checkable without relying only on the end-of-step snapshot.
- Each action records its own delta (`runs`, `closed` with `closedIds`, `hcCalls`, `fixtureChanges`, `storageChanges`, current-frame `paint` with full path ops and cumulative totals, `reset`, `handlerNotify`, `notify`) and compact `view`, so effects and rendered state are attributed to the action that caused them. Painted paths are reset every frame: `effects.paintPaths` holds the current frame's full `move`/`line`/`cubic`/`dash`/`polygon` coordinates and close flags; cumulative `paintTotals` are separate.
- Mutation proof includes a read of the persisted storage file (`storageData`), per-action deltas, and, where relevant, a fresh cold instance on the same storage (`coldReopen()`). Warm `reload()` keeps fixture screens/call reset and is only for non-persistence or explicitly warm cases.
- Record the scenario name, feature file, run id and entry point in the artifact directory's `meta.json`; assertions and error details are in `assertions.txt` and `steps.json`.
- A dispatched command (`agent.focus`, `terminal.peek`, `terminal.pin`, `terminal.keep`) is proof of what Fleet asked Herdr to do, not proof Herdr performed it. Say so when reporting.
- `herdr-app check` (only via opt-in `native-check` on a disposable copy) renders the initial view and runs `init()`; it does not lay out or fire interactions, and runs real `init()` side effects unless the mod guards them with `checking()`. Fleet's init side effects are guarded; the copy is removed afterward.
- A real-window PNG shows only the captured state at that window size and seed data; a screenshot proves what is visible there, not that interactions elsewhere work. Trust the sidecar for commit/isolation and never claim an uncaptured state was visually verified.
- Report an unreachable path with the attempted command and the unmet precondition. Do not report a skipped entry point as verified through a different path.
- Keep artifacts after cleanup. `cleanup --run-id` reads the run's temp `run.json` record and reports the actual artifact directory even when `--out DIR` was used, removes only that validated temp work dir (`storage.json`/`run.json`), and never deletes artifacts; `--all` removes only direct children of the runs dir; artifacts are never deleted.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with the Fleet driver` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Overview canvas](./overview.md) covers cards, SVG icons/type scale, header counts and narrow-header overflow, space washes/labels without text glyphs, parent arrows, the empty/hidden-empty state with show controls, `rail-overview`, and automatic scoping on resize.
- [Agent dossier](./dossier.md) covers opening a card in place with responsive width and capped/scrollable body, fields/messages (`latest 8 of N` cap), links/absent disabled links, actions including `Shift+P`, visible `open-close-*`, header double-click stop, closing and persisted fold state.
- [Space scope and rail](./space-scope.md) covers the one-space view, SVG rail rows and `rail-overview` mode persistence, space switching, label double-click persistence, cross-space message chips (`m` jump, truncation, folded stub survival/dedupe) and scoped pan behavior.
- [Messages and activity](./messages.md) covers discovery and capture status (empty/scanning/failed-retrying with bounded backoff and same-turn recovery), dashed arrows, edge badge/`m` jumps, dossier message log (`latest 8 of N`), links/absent disabled links and persistence.
- [Filter and navigation](./filter-and-navigation.md) covers `/` filtering (dimmed matches, zero-match hide, folded auto-unfold, fleet-wide scoped filter), prefill/Esc restore, shells/finished toggles and pointer controls, blocked jump, visible-only keyboard/mouse selection/folding/pinning/message jump, help/header/footer budgets, targets/roles/type scale, hidden-empty copy, malformed storage defaults, panning/dragging/pan restore.
- [Live updates and finished agents](./live-updates.md) covers finished-terminal polling (failure/status/recovery), live → ended cards, recent visibility and expiry, ended dossier details/disabled semantics, `f` restoring older cards, delayed/queued screen reads, failed-read bounded-backoff same-turn retry and activity spark changes.
