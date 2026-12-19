---
name: verify-herdr-fleet
description: Verify the Fleet mod for the Herdr desktop app (the floating canvas of agent cards, parent/message arrows, space washes, dossiers and space rail in herdr-fleet/fleet). Use whenever a change touches the Fleet mod and you need scripted proof from the real mod code that a user path still works.
---

# Verify Fleet (herdr-fleet)

Drive the real `herdr-fleet/fleet/main.js` through a headless harness that loads the mod with the three host modules (`gpui-kit`, `gpui-base`, `herdr`) replaced by recording shims, renders its element tree with fixture fleets, and fires the mod's own click, mouse and key handlers. Each run is isolated (its own temp storage and work dir), records per-action effect deltas, and writes proof artifacts.

This does not start a Herdr window, does not touch the person's live window or `~/.config/herdr-app`, and does not run the GPUI layout/paint or QuickJS host. See **Evidence** for what that means for a proof claim.

The maintained feature map is at `.agents/skills/verify-herdr-fleet/features/README.md`; all feature files below live under `.agents/skills/verify-herdr-fleet/features/`.

## Launch

From the repo root (`agentctl`). No install or build step; the harness imports the checkout's current `herdr-fleet/fleet/*.js`.

```sh
node --test herdr-fleet/test
node .agents/skills/verify-herdr-fleet/drive.mjs doctor
# Optional opt-in real-host check on a disposable copy:
node .agents/skills/verify-herdr-fleet/drive.mjs native-check
```

Requires Node.js >= 22.15 (`module.registerHooks`). `drive.mjs` re-execs itself with `driver/loader.mjs`; you may also invoke it directly with `node --import ./.agents/skills/verify-herdr-fleet/driver/loader.mjs ./.agents/skills/verify-herdr-fleet/drive.mjs <command>`.

Run ids are single safe path components under `${TMPDIR:-/tmp}/herdr-fleet-verify/runs/`: non-empty, at most 128 characters, only `[A-Za-z0-9._-]`, no leading dot, no `/` or `\`, and never `.` or `..`. `run`, `cleanup --run-id` and the default artifact directory reject invalid ids with non-zero exit and no filesystem change. Run directories are created exclusively, so reusing an existing (active or stale) id fails non-zero and preserves its storage; run `cleanup --run-id <id>` first if you intend to reuse an old id.

Each drive is its own process:

```sh
node .agents/skills/verify-herdr-fleet/drive.mjs run <scenario> --run-id <run-id>
```

Ready means the process exits `0` and wrote its artifact directory (`artifacts/verify-herdr-fleet/<run-id>/` by default, or the `--out DIR` path) with `meta.json`, `steps.json`, `after.json`, `assertions.txt` and `error.txt`. Its temp work dir lives in `${TMPDIR:-/tmp}/herdr-fleet-verify/runs/<run-id>/` (`storage.json` plus the `run.json` record naming the actual artifact directory). Teardown:

```sh
node .agents/skills/verify-herdr-fleet/drive.mjs cleanup --run-id <run-id>
```

The live Herdr window is a shared instance. Do not run bare `herdr-app` or drive the person's window for verification; live-window rendering is unverified here (see **Evidence**). `herdr-app check` runs `init()` and renders the initial view, and Herdr may write `jsconfig.json` / `*.d.ts`; only run it through the opt-in `native-check`, which works on a disposable copy.

## Doctor and native check

```sh
node .agents/skills/verify-herdr-fleet/drive.mjs doctor
```

Default `doctor` is pure shim work: it makes no real host call and starts no `herdr-app` process. It defaults to the checkout's `herdr-fleet/fleet`; with `--mod <dir>` or `FLEET_MOD_DIR=<dir>` it validates and renders the selected mod directory instead and reports the chosen mod source.

- Node version (`>= 22.15`) and required harness files.
- The selected mod directory contains `main.js` and the other Fleet modules (`--mod` or `FLEET_MOD_DIR` overrides the default checkout mod).
- Imports `FLEET_MAIN` from `driver/driver.mjs` and requires it to resolve to the selected `main.js` and export the Fleet view.
- Renders the `overview` fixture through the recording shims and requires `card-t1` and the `fleet` header.
- Prints `INFO live-window verification: unavailable by design (no proven dedicated core/app home)` and exits `0` only if every check passes.

```sh
node .agents/skills/verify-herdr-fleet/drive.mjs native-check
# equivalent alias:
node .agents/skills/verify-herdr-fleet/drive.mjs doctor --native
```

`native-check` is opt-in and runs the **real host** process `herdr-app check` on a disposable copy of the checkout's `herdr-fleet/fleet` (filtering generated `*.d.ts`, `jsconfig.json`, `tsconfig.json`), then removes the copy and asserts it is gone. `herdr-app check` semantics: it renders the initial view and runs `init()`; side effects run unless guarded, so it is **not** an init-only sandbox. Fleet's `init()` returns after state setup when `checking()` (the `herdr` module export) is true, skipping `pollFinished`, timers and the `nextCommand` spawn; the harness's `herdr` shim returns `false`. `native-check` fails if `herdr-app check` reports the `mod called hc; it runs for real` warning. Existing unrelated `WARN`s are printed as notes.

## Drive

```sh
node .agents/skills/verify-herdr-fleet/drive.mjs list
node .agents/skills/verify-herdr-fleet/drive.mjs run overview --run-id overview-1
node .agents/skills/verify-herdr-fleet/drive.mjs run dossier --run-id dossier-1
node .agents/skills/verify-herdr-fleet/drive.mjs run spaceScope --run-id scope-1
node .agents/skills/verify-herdr-fleet/drive.mjs run messages --run-id msgs-1
node .agents/skills/verify-herdr-fleet/drive.mjs run filterAndNavigation --run-id nav-1
```

Scenarios live in `driver/scenarios/index.mjs` (registry exporting `SCENARIOS`) plus one module per scenario (`overview.mjs`, `dossier.mjs`, `spaceScope.mjs`, `messages.mjs`, `filterAndNavigation.mjs`, `liveUpdates.mjs`). Fixtures are in `driver/fixtures.mjs`. Feature files live under `.agents/skills/verify-herdr-fleet/features/` (map: `.agents/skills/verify-herdr-fleet/features/README.md`).

| Scenario | Fixture(s) | Feature file |
|---|---|---|
| `overview` | `empty`, `overview` | `.agents/skills/verify-herdr-fleet/features/overview.md` |
| `dossier` | `overview` | `.agents/skills/verify-herdr-fleet/features/dossier.md` |
| `spaceScope` | `wide`, `overview`, `crossSpace` | `.agents/skills/verify-herdr-fleet/features/space-scope.md` |
| `messages` | `messages` | `.agents/skills/verify-herdr-fleet/features/messages.md` |
| `filterAndNavigation` | `overview` | `.agents/skills/verify-herdr-fleet/features/filter-and-navigation.md` |
| `liveUpdates` | `liveUpdates`, `wide` | `.agents/skills/verify-herdr-fleet/features/live-updates.md` |

Driver primitives mirror the real handlers. Drive actions only through them and never set private state; read-only `run.fleet` state is allowed for assertion convenience:

- `clickCard(id)` is a left mouse-down on the press handler inside `card-<id>`, then a window mouse-up on `fleet-canvas` (the real press/release pair). `click(id)` invokes an element's or descendant's click handler (use for `open-head-*`, `open-close-*`, `go-*`, `msgto-*`, `edge-*`, `stub-*`, `act-*`, `rail-*`, `rail-overview`, `fleet-close`, `fleet-shells`, `fleet-finished`, `fleet-home`, `fleet-mode`, `fleet-help`, `empty-show-shells`, `empty-show-finished`). `click()` and `clickWhere()` throw when no click handler exists (including disabled/inactive controls); `mouseDown` throws when no left mouse-down handler exists.
- `key(key, {shift, keyChar, control})` fires the root `on_key_down` (`/` filter, arrows, `h`/`j`/`k`/`l`, `tab`, `escape`, `n`, `s`, `f`, `z`, `[`, `]`, `r`, `0`, `p`, `k`+shift, `p`+shift, `m`, `?`, `space`).
- `resize(width, height)` fires `on_size_change`; `wheel(dx, dy)` fires canvas scroll with `delta`, and `wheelLines(dx, dy)` fires it with legacy `delta_lines`; `drag(id, dx, dy)` and `dragCanvas(dx, dy)` press, move and release; `clickCanvas()` presses and releases without movement.
- `startWith(fixture)` starts a fresh Fleet on that fixture while preserving this run's storage file, so a step can deliberately carry storage from an earlier step. `startFresh(fixture)` clears this run's own storage via the documented `storage.api.clear()` before starting the fixture, so a step declares an empty storage precondition and cannot inherit prior storage silently. Use `startFresh()` for independent steps unless carried storage is part of the precondition.
- `reload()` is the warm reopen: a fresh Fleet on the same fixture/screens and same storage file, with host call history reset. `coldReopen()` is the cold path: fresh `Run`-equivalent state on the same storage file and fixture data, blank screens (`screens: {}`), a storage adapter re-read from disk, and a fresh host call log. Use `coldReopen()` for persistence proof.
- `render()` renders one frame, flushes pending promises, and renders a follow-up frame only when async work (for example `hc read`) requested `cx.notify()` during the flush. It does not blindly re-render twice. Each action records `handlerNotify` (what the handler asked for) and `notify` (the whole action including async follow-up); each step records `notify`.

Stable handles already in the mod: `fleet`, `fleet-header`, `fleet-header-left`, `fleet-footer`, `fleet-hint`, `fleet-legend`, `fleet-close`, `fleet-filter`, `fleet-next`, `fleet-filter-edit`, `fleet-filter-keep`, `fleet-filter-clear`, `fleet-filter-pill`, `fleet-shells`, `fleet-finished`, `fleet-home`, `fleet-relayout`, `fleet-mode`, `fleet-help`, `fleet-help-overlay`, `fleet-help-close`, `fleet-canvas`, `fleet-plane`, `fleet-empty`, `fleet-rail`, `rail-overview`, `rail-<space id>`, `header-overflow`, `header-machines-more`, `machine-<name>`, `card-<addr>`, `card-summary-<addr>`, `card-dossier-<addr>`, `open-head-<addr>`, `open-close-<addr>`, `open-body-<addr>`, `act-focus-<addr>`, `act-peek-<addr>`, `act-pin-<addr>`, `act-fold-<addr>`, `act-keep-<addr>`, `go-<addr>-<addr>`, `edge-<from>-<to>`, `stub-<local>-<far>`, `msg-<addr>-<id>`, `msgto-<addr>-<id>`, `area-<space id>`, `area-box-<space id>`, `empty-space:<space id>`, `empty-spaces`, `empty-show-shells`, `empty-show-finished`. An open dossier is the `card-dossier-<addr>` layer (`run.isOpen(addr)`), with inner `open-head-*`, `open-close-*`, `open-body-*`, `open-alert-*`, `open-activity-*`, `open-progress-*`, `open-messages-*` and `open-system-*` ids. Footer and header text (tracked caps with hair spaces) are normalized to single spaces in assertions; rail/area/dossier icons are SVG (`mods/fleet/icons/*.svg`) and contribute no text, so do not expect text glyph markers like `▸`, `▲`, `○`, `◂` or `⎇`.

The runner re-imports the selected Fleet mod (`herdr-fleet/fleet/main.js` by default, or `--mod DOM`/`FLEET_MOD_DIR`) on every process, so it tests the code in the working tree or disposable mod copy. Maintainers adding a shipped path add or extend the matching module under `driver/scenarios/` with the same primitives and a fixture precondition, then run it and update the matching feature file. Read-only reviewers must not edit `driver/scenarios/`; use an out-of-tree scenario file as below.

## Out-of-tree probes and mutation runs

Read-only reviewers can add a scratch probe under `$TMPDIR` and point the harness at a disposable mutant mod without touching tracked files:

```sh
node .agents/skills/verify-herdr-fleet/drive.mjs run --scenario-file "$TMPDIR/probe.mjs" --run-id probe-1 [--out DIR] [--mod DIR]
```

### Probe contract

- `--scenario-file <path>` is resolved from the current directory and must be an existing regular file. The module is an ES module with `export default async function (run)`.
- Missing files, directories, import/syntax failures, and modules without a function default export are rejected with a clean error and exit `2`, before any run dir or artifact dir is created.
- The runner creates an isolated `Run` on the default `overview` fixture and calls `run.init()` before invoking the scenario. A thrown assertion exits `1`; any other thrown error exits `2`. Artifacts are written exactly like a built-in scenario: `meta.json`, `steps.json`, `after.json`, `assertions.txt`, `error.txt` in the default artifact dir or `--out DIR`. Custom runs record `scenario: "file:<absolute path>"`, `scenarioFile`, and the selected `mod` directory in `meta.json`.
- Run primitives sufficient for a probe (drive actions through primitives; no private setters needed):
  - Steps/assertions/lifecycle: `step(name, fn)`, `expect(text, condition, details)` (records and throws on false), `render()`, `startWith(fixture)` (fresh Fleet, storage preserved), `startFresh(fixture)` (clears this run's own storage via `storage.api.clear()`, then starts), `reload()` (warm reopen), `coldReopen()` (persistence proof), `act(name, detail, fn, opts)`, `record(name, detail)`.
  - User actions: `click(id, {clickCount})`, `clickCard(id, {clickCount})`, `clickWhere(label, pred, {clickCount})`, `mouseDown(id, {clickCount, x, y})`, `mouseMove(x, y)`, `mouseUp()`, `clickCanvas()`, `drag(id, dx, dy)`, `dragCanvas(dx, dy)`, `wheel(dx, dy)`, `wheelLines(dx, dy)`, `key(key, {keyChar, shift, control})`, `type(text)`, `resize(width, height)`.
  - Reads/state: `byId(id)`, `hasText(s)`, `text()`, `textNorm()`, `view()`, `snapshot()`, `storageData`, `storage.api`, `effects()`, `host`, `root`, `fixture`, `fleet`, `actions`, `current`, `steps`, `outDir`, `workDir`, `fixtureName`.
- A simple probe needs no imports because `run` starts initialized on `overview`. For another fixture, import `.agents/skills/verify-herdr-fleet/driver/fixtures.mjs` by absolute path/URL and pass a fixture to `run.startWith(...)` (storage preserved) or `run.startFresh(...)` (empty storage); element-tree helpers (`nodeOf`, `find`, `childrenOf`, `textOf`) live in `.agents/skills/verify-herdr-fleet/driver/element.mjs`.

Host-state mutation goes inside `run.act` so the render and its effects are recorded as one action: mutate `run.host` (`screens`, a terminal's `turn`, etc.), `await run.render()`, then read `run.current.actions.at(-1).delta` for `hcCalls`, `storageChanges`, `runs`, `closed`, `fixtureChanges` and `paint`.

```js
// $TMPDIR/probe.mjs (no imports; runs on overview)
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

Time and host-reply controls are exported from `.agents/skills/verify-herdr-fleet/driver/fakes/herdr.mjs` (import by absolute path/URL): `clock` (`set`, `advance`, `now`; backs `Date.now`), `setHcHook(kind, fn)` and `clearHcHook(kind)` for `ls`/`read` replies, and timers via `instrumentRun(run)` (wraps the run's Fleet class), `installTimers(cx)` and `fireTimers(ms)`.

### Mutation workflow

1. Copy only the mod to a disposable directory: `cp -R herdr-fleet/fleet "$TMPDIR/fleet-mutant"`.
2. Edit the copy's `main.js` (never tracked product code).
3. Drive it with `--mod "$TMPDIR/fleet-mutant"`, or the environment equivalent `FLEET_MOD_DIR="$TMPDIR/fleet-mutant" node .agents/skills/verify-herdr-fleet/drive.mjs run <scenario> ...`; `--mod` overrides `FLEET_MOD_DIR`.
4. The mod directory must exist and contain a regular `main.js`; otherwise the run exits non-zero before creating a run dir or artifacts. `doctor` also honors `--mod`/`FLEET_MOD_DIR` and reports the selected mod.
5. A mutant expected to break a claim must make the matching assertion fail (exit `1`), with the failure recorded in `assertions.txt`, `steps.json` and `error.txt`. Do not copy the skill tree; the checkout harness drives the selected mod directory directly.

## Visual capture (isolated, macOS)

For visual diagnosis, use a real Herdr window that the run starts and owns. The helper creates a disposable app home and core session, installs the checkout's Fleet mod, seeds spaces with working, idle and blocked fake agents, opens Fleet, and captures the real window with `herdr-app shot`.

```sh
node .agents/skills/verify-herdr-fleet/visual.mjs capture --state overview --out artifacts/verify-herdr-fleet-reviews/visual/overview.png
node .agents/skills/verify-herdr-fleet/visual.mjs capture --state empty --out artifacts/verify-herdr-fleet-reviews/visual/empty.png
```

Each capture writes the PNG and a sidecar JSON with commit, state, seeded spaces, owned app PID, core session and isolation note. The helper uses `/Applications/Herdr.app/Contents/MacOS/Herdr` unless `HERDR_APP_BIN` is set, never reads the person's app home, and removes its temp home after stopping only the app and core it started. The PNG and sidecar survive.

This lane captures only the initial `overview` (three seeded spaces) and `empty` Fleet states. It does not click, type or navigate, so dossier, messages, filter, scoped-space and live-update states are not captured. Objective visual defects (clipping, overlap, contrast, wrong/missing labels) can be reported from these screenshots; taste (hierarchy, spacing, polish) is advisory and not a functional verification gate. Never substitute a headless snapshot for a screenshot claim.

## Evidence

Proof standards:

- Every `run.step("…", …)` records its ordered actions, its assertions (`PASS`/`FAIL` with details and an `observed` compact view), `effectsBefore` and `effectsAfter` (dispatched `run()` commands, `closeOverlay()` calls, `hc()` calls, frame-scoped painted paths, cumulative paint totals, storage), `notify`, and a full element-tree snapshot after the step.
- Intermediate rendered evidence is present per action and per assertion. Every action entry carries `view`: a compact `{ ids, text }` of the visible element ids in tree order plus normalized text, captured after the action, including failed actions. Every assertion record carries `observed` (the same compact view captured at assertion time, never null, even when `details` is null); `details` keeps its existing shape. When an assertion fails, the associated action also carries `assertionObserved` alongside its own post-failure `view`, so both failure-time views are checkable from `steps.json` without relying on the end-of-step snapshot.
- Each action carries its own delta: new `runs`, new `closed` (and `closedIds`), new `hcCalls`, `fixtureChanges`, `storageChanges`, current-frame `paint` (`frame`, full `paths`, cumulative `totals`), `reset` when a restart/reopen replaced the host logs, plus `handlerNotify`, `notify`, and its compact `view`. Attribute effects to the action that caused them with this delta, not step totals.
- `effects().paintPaths` and `step.effects*.paintPaths` are the current render frame's full path ops (`move`, `line`, `cubic`, `dash`, `polygon` coordinates and close flag, `close`), reset at every render frame. Cumulative `paintTotals` (`frames`, `paths`, `ops`, `strokes`, `fills`) and `paintFrame` are recorded separately, so a frame with no paths reads empty instead of inheriting older paths.
- Assert the user action and the resulting state, not only the final screen. Mutation proof reads the persisted storage file independently (`storageData`), uses per-action deltas, and uses `coldReopen()` for persistence so fixture screens do not mask missing storage reads.
- A dispatched `run("agent.focus")` / `terminal.peek` / `terminal.pin` / `terminal.keep` proves Fleet asked Herdr to act; it does not prove Herdr carried it out. Name that distinction in a claim.
- The harness proves the real mod's data transforms, state and event handlers. It does not prove GPUI layout/paint, pointer hit-testing geometry, keyboard focus routing in the real window, QuickJS host behavior, global shortcut/palette bindings, header dragging/window position, or anything in the person's live Herdr window. Those remain unverified; do not report a skipped live path as verified through the harness.
- `herdr-app check` (used only by opt-in `native-check` on a disposable copy) renders the initial view and runs `init()`; it does not lay out the mod or fire interactions, and its side effects run unless the mod guards them with `checking()`. Fleet guards its init side effects; the check still runs as the real host process.
- Live-window checks are disabled: no dedicated non-shared `herdr-core` + `HERDR_APP_HOME` setup has been verified. If you ever enable one, it must own its scratch core/app home and clean up what it started; never touch the person's window.
- Keep artifacts after cleanup. Never delete `artifacts/verify-herdr-fleet/` during teardown.

## Cleanup

```sh
node .agents/skills/verify-herdr-fleet/drive.mjs cleanup --run-id <run-id>
node .agents/skills/verify-herdr-fleet/drive.mjs cleanup --all
```

`cleanup --run-id` validates the id as one safe path component, asserts the resolved path is contained under `${TMPDIR:-/tmp}/herdr-fleet-verify/runs/`, reads the temp `run.json` record for the actual artifact directory (including a resolved `--out DIR`), removes only that run's temp work dir (`storage.json` and `run.json`), and prints whether that recorded artifact directory still exists. Without a record it falls back to `artifacts/verify-herdr-fleet/<id>`. `cleanup --all` removes only direct children of the runs directory. Both refuse paths outside the runs directory and never remove artifacts. Invalid ids exit non-zero without touching the filesystem. The harness starts no background processes, servers or Herdr windows, so there is nothing else to kill. Run cleanup after every run, including failed iterations, then confirm the artifacts path still exists.

## Helpers

- `drive.mjs` — CLI: `doctor [--native] [--mod DIR]`, `native-check`, `list`, `run (<scenario> | --scenario-file PATH) [--out DIR] [--run-id ID] [--mod DIR]`, `cleanup --run-id ID|--all`. Validates and confines run ids, creates run dirs exclusively with a `run.json` outDir record, rejects invalid scenario/mod paths cleanly, honors `FLEET_MOD_DIR`, and re-execs with the loader if run without `--import`.
- `driver/loader.mjs` — Node module hooks mapping `gpui-kit`, `gpui-base`, `herdr` to the shims below.
- `driver/element.mjs` — recording element builder (`div`, `v_flex`, `h_flex`, styles, handlers, tooltips), `PathBuilder` with full path ops, snapshot, compact view and lookup helpers (`byId`, `find`, `invoke`, `textOf`, `compactView`).
- `driver/fakes/gpui-kit.mjs`, `gpui-base.mjs`, `herdr.mjs` — host shims; `herdr.mjs` holds mutable fixture state, records `run`/`closeOverlay`/`hc`/`paint_path` calls, marks render frames (`beginFrame()`), keeps cumulative paint totals, exports `checking() => false`, and returns Promises for `hc` like the real host.
- `driver/fixtures.mjs` — fixture fleets (`empty`, `overview`, `messages`, `crossSpace`, `wide`); add a fixture when a journey needs a precondition the others lack.
- `driver/driver.mjs` — `Run` class: isolated storage, `FLEET_MAIN` (honors `FLEET_MOD_DIR`), render/flush follow-up rules, strict click/mouse/key/wheel/resize/drag primitives, `startWith()` (storage preserved) and `startFresh()` (storage cleared via `storage.api.clear()`), `reload()` warm reopen, `coldReopen()` cold reopen, per-action effect deltas/notify/compact views, assertion observed views, frame-scoped paint evidence, step/assert recording and artifact writing.
- `driver/scenarios/index.mjs` and per-scenario modules — the scenario recipes listed under **Drive**.
- `visual.mjs` — isolated real-window screenshot capture (`capture --state overview|empty --out FILE`) plus PNG/sidecar evidence; never uses the person's window.
- `features/` — maintained feature map; start at `features/README.md`.

Additional scenarios `navigation` and `preference` cover suspension (fleet-restore and fleet-filter-clear) and scoped persistence. See filter-and-navigation.md and space-scope.md.

`accuracy`, `unknown` and `authorship` cover split counts, live shell state and folded chip authorship (overview.md and space-scope.md).

`search` and `helpKeys` cover fleet-matches, committed Clear and shortcut precedence (filter-and-navigation.md).

`narrow`, `recovery` and `badges` cover fleet-picker, fleet-picker-menu, fleet-show-agents, offscreen dispatch and directional badge spacing (space-scope.md and messages.md).

`freshness`, `steady` and `start` cover first-seen message timing, non-pulsing urgency marks with a pulsing ring, and the empty view's start instruction (overview.md). Header fit uses a native-calibrated width estimate; verify clipping with `visual.mjs`, not the shim.

Run `inspector` for fleet-attention, fleet-panel, fleet-detail, fleet-back, attention-lead and fleet-system (dossier.md). Next and Filter are header controls. The recovery scenario uses an ordinary card for offscreen dispatch.
