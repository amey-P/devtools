---
name: verify-herdr-fleet
description: Verify the Fleet mod for the Herdr desktop app (the floating canvas of agent cards, parent/message arrows, space washes, dossiers and space rail in herdr-fleet/fleet). Use whenever a change touches the Fleet mod and you need scripted proof from the real mod code that a user path still works.
---

# Verify Fleet (herdr-fleet)

Drive the real `herdr-fleet/fleet/main.js` through a headless harness that loads the mod with the three host modules (`gpui-kit`, `gpui-base`, `herdr`) replaced by recording shims, renders its element tree with fixture fleets, and fires the mod's own click, mouse and key handlers. Each run is isolated (its own temp storage and work dir) and writes proof artifacts.

This does not start a Herdr window, does not touch the person's live window or `~/.config/herdr-app`, and does not run the GPUI layout/paint or QuickJS host. See **Evidence** for what that means for a proof claim.

## Launch

From the repo root (`agentctl`). No install or build step; the harness imports the checkout's current `herdr-fleet/fleet/*.js`.

```sh
node --test herdr-fleet/test
node .agents/skills/verify-herdr-fleet/drive.mjs doctor
```

Requires Node.js >= 22.15 (`module.registerHooks`). `drive.mjs` re-execs itself with `driver/loader.mjs`; you may also invoke it directly with `node --import ./.agents/skills/verify-herdr-fleet/driver/loader.mjs ./.agents/skills/verify-herdr-fleet/drive.mjs <command>`.

Each drive is its own process:

```sh
node .agents/skills/verify-herdr-fleet/drive.mjs run <scenario> --run-id <run-id>
```

Ready means the process exits `0` and wrote `artifacts/verify-herdr-fleet/<run-id>/` (`meta.json`, `steps.json`, `after.json`, `assertions.txt`). Its temp storage lives in `${TMPDIR:-/tmp}/herdr-fleet-verify/runs/<run-id>/storage.json`. Teardown:

```sh
node .agents/skills/verify-herdr-fleet/drive.mjs cleanup --run-id <run-id>
```

The live Herdr window is a shared instance. Do not run bare `herdr-app` or drive the person's window for verification; live-window rendering is unverified here (see **Evidence**). `herdr-app check` runs `init()` (which makes real read-only `hc` calls) and Herdr may write `jsconfig.json` / `*.d.ts`; only run it on a disposable copy, as `doctor` does.

## Doctor

```sh
node .agents/skills/verify-herdr-fleet/drive.mjs doctor
```

Read-only check of the harness before driving anything:

- Node version (`>= 22.15`), required Fleet and harness files.
- Imports the real `fleet/main.js`, renders the `overview` fixture, and requires `card-t1` and the `fleet` header.
- Copies `herdr-fleet/fleet` to a temp directory, runs `herdr-app check` on the copy, and removes it. It never writes into the repo and never drives a window. Existing warnings (`mod called hc; it runs for real`, stranded script tasks) are expected for this mod.
- Prints `INFO live-window verification: unavailable by design (no proven dedicated core/app home)`.
- Exits `0` only if every check passes.

## Drive

```sh
node .agents/skills/verify-herdr-fleet/drive.mjs list
node .agents/skills/verify-herdr-fleet/drive.mjs run overview --run-id overview-1
node .agents/skills/verify-herdr-fleet/drive.mjs run dossier --run-id dossier-1
node .agents/skills/verify-herdr-fleet/drive.mjs run spaceScope --run-id scope-1
node .agents/skills/verify-herdr-fleet/drive.mjs run messages --run-id msgs-1
node .agents/skills/verify-herdr-fleet/drive.mjs run filterAndNavigation --run-id nav-1
```

Scenarios and fixtures (fixtures are in `driver/fixtures.mjs`):

| Scenario | Fixture(s) | Feature file |
|---|---|---|
| `overview` | `empty`, `overview` | `features/overview.md` |
| `dossier` | `overview` | `features/dossier.md` |
| `spaceScope` | `wide`, `overview`, `crossSpace` | `features/space-scope.md` |
| `messages` | `messages` | `features/messages.md` |
| `filterAndNavigation` | `overview` | `features/filter-and-navigation.md` |

Driver primitives mirror the real handlers. Do not bypass them with private setters:

- `clickCard(id)` is a left mouse-down on the press handler inside `card-<id>`, then a window mouse-up on `fleet-canvas` (the real press/release pair). `click(id)` invokes an element's click handler (use for `open-head-*`, `go-*`, `msgto-*`, `edge-*`, `stub-*`, `act-*`, `rail-*`, `fleet-close`).
- `key(key, {shift, keyChar, control})` fires the root `on_key_down` (`/` filter, arrows, `h`/`j`/`k`/`l`, `tab`, `escape`, `n`, `s`, `f`, `z`, `[`, `]`, `r`, `0`, `p`, `k`+shift, `space`).
- `resize(width, height)` fires `on_size_change`; `wheel(dx, dy)` fires canvas scroll; `drag(id, dx, dy)` and `dragCanvas(dx, dy)` press, move and release; `clickCanvas()` presses and releases without movement.
- `reload()` creates a fresh Fleet instance on the same fixture and the same storage file, proving persisted state without replaying setup.

Stable handles already in the mod: `fleet`, `fleet-canvas`, `fleet-rail`, `fleet-close`, `card-<addr>`, `open-<addr>`, `open-head-<addr>`, `act-focus-<addr>`, `act-peek-<addr>`, `act-pin-<addr>`, `act-fold-<addr>`, `act-keep-<addr>`, `go-<addr>-<addr>`, `edge-<from>-<to>`, `stub-<local>-<far>`, `msg-<addr>-<id>`, `msgto-<addr>-<id>`, `rail-<space id>`, `area-<space id>`. Footer and header text (tracked caps with hair spaces) are normalized to single spaces in assertions.

The runner re-imports the checkout's current `herdr-fleet/fleet/main.js` on every process, so it always tests the code in the working tree. To drive a path not covered by a scenario, add a step in `driver/scenarios.mjs` using the same primitives and a fixture precondition, then run it and update the matching feature file.

## Evidence

Proof standards:

- Every `run.step("…", …)` records its actions, its assertions (`PASS`/`FAIL` with details), the host effects (dispatched `run()` commands, `closeOverlay()` calls, `hc()` calls, painted arrow paths) and a full element-tree snapshot after the step. Artifacts go to `artifacts/verify-herdr-fleet/<run-id>/`: `meta.json` (scenario, feature file, entry point, versions, exit code), `steps.json` (action → snapshot → assertions → effects), `after.json`, `assertions.txt`, `error.txt`.
- Assert the user action and the resulting state, not only the final screen. Mutation proof reads the persisted storage file independently (`storageData`) and, where relevant, reloads a fresh Fleet (`reload()`).
- A dispatched `run("agent.focus")` / `terminal.peek` / `terminal.pin` / `terminal.keep` proves Fleet asked Herdr to act; it does not prove Herdr carried it out. Name that distinction in a claim.
- The harness proves the real mod's data transforms, state and event handlers. It does not prove GPUI layout/paint, pointer hit-testing geometry, keyboard focus routing in the real window, QuickJS host behavior, global shortcut/palette bindings, header dragging/window position, or anything in the person's live Herdr window. Those remain unverified; do not report a skipped live path as verified through the harness.
- `herdr-app check` (used by doctor on a disposable copy) only loads the mod once and runs `init()`; it does not lay out the mod or fire interactions, and it really calls `hc` (read-only `ls`/`read`).
- Live-window checks are disabled: no dedicated non-shared `herdr-core` + `HERDR_APP_HOME` setup has been verified. If you ever enable one, it must own its scratch core/app home and clean up what it started; never touch the person's window.
- Keep artifacts after cleanup. Never delete `artifacts/verify-herdr-fleet/` during teardown.

## Cleanup

```sh
node .agents/skills/verify-herdr-fleet/drive.mjs cleanup --run-id <run-id>
node .agents/skills/verify-herdr-fleet/drive.mjs cleanup --all
```

`cleanup` removes only that run's temp work dir under `${TMPDIR:-/tmp}/herdr-fleet-verify/runs/` (its `storage.json` scratch state). It never removes artifacts and prints whether they still exist. The harness starts no background processes, servers or Herdr windows, so there is nothing else to kill. Run it after every run, including failed iterations, then confirm the artifacts path still exists.

## Helpers

- `drive.mjs` — CLI: `doctor`, `list`, `run <scenario> [--out DIR] [--run-id ID]`, `cleanup --run-id ID|--all`. Re-execs with the loader if run without `--import`.
- `driver/loader.mjs` — Node module hooks mapping `gpui-kit`, `gpui-base`, `herdr` to the shims below.
- `driver/element.mjs` — recording element builder (`div`, `v_flex`, `h_flex`, styles, handlers, tooltips), `PathBuilder`, snapshot and lookup helpers (`byId`, `find`, `invoke`, `textOf`).
- `driver/fakes/gpui-kit.mjs`, `gpui-base.mjs`, `herdr.mjs` — host shims; `herdr.mjs` holds the mutable fixture state, records `run`/`closeOverlay`/`hc`/`paint_path` calls and returns Promises for `hc` like the real host.
- `driver/fixtures.mjs` — fixture fleets (`empty`, `overview`, `messages`, `crossSpace`, `wide`); add a fixture when a journey needs a precondition the others lack.
- `driver/driver.mjs` — `Run` class: isolated storage, render/flush, click/mouse/key/wheel/resize/drag/reload primitives, step/assert recording and artifact writing.
- `driver/scenarios.mjs` — the scenario recipes listed under **Drive**.
- `features/` — maintained feature map; start at `features/README.md`.
