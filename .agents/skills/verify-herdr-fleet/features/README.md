# Fleet verification map

This directory is the maintained source for verifying the user-facing behavior of the Fleet mod (`herdr-fleet/fleet`, installed as Herdr `mods/fleet`). Read this index before driving it, then use the matching feature file as the recipe.

## Baseline preconditions

- Run from the repo root (`agentctl`) with Node.js >= 22.15.
- No Herdr window is needed and none may be driven for verification. The harness loads the real `fleet/main.js` with host shims (`gpui-kit`, `gpui-base`, `herdr`), feeds a fixture fleet, and fires the mod's real handlers in an isolated temp work dir.
- Run `node .agents/skills/verify-herdr-fleet/drive.mjs doctor` once; require `doctor: PASS`.
- Give each run its own id (`--run-id <id>`); its state is `${TMPDIR:-/tmp}/herdr-fleet-verify/runs/<id>/storage.json` and its artifacts are `artifacts/verify-herdr-fleet/<id>/`.
- Fixtures (`driver/fixtures.mjs`): `empty` (no agents/spaces), `overview` (lead `t1` working with headless blocked child `t2`, docs `t3`, shell `t9`, empty space `scratch`), `messages` (`overview` plus `<hc>` blocks on `t1`/`t2` screens), `crossSpace` (`overview` plus `t4` in docs and a message from `t1` to `t4`), `wide` (six agents over web/docs, does not fit a small window).
- Start every recipe from a fresh Fleet on the named fixture (`run.startWith(...)`) unless a precondition says otherwise. Reuse of storage is explicit (reload tests).
- Never drive the person's live Herdr window; live-window rendering, GPUI layout/paint, global shortcut/palette bindings and QuickJS host behavior are unverified by this harness.

## Driving conventions

- Treat every command as literal. Keep scenario names and flags unchanged.
- Run a feature with `node .agents/skills/verify-herdr-fleet/drive.mjs run <scenario> --run-id <id>`.
- Drive through the harness primitives, never private state: `clickCard` (press on the card handler, release as window mouse-up on the canvas), `click`, `key`, `resize`, `wheel`, `drag`, `dragCanvas`, `clickCanvas`, `reload`.
- Prefer existing stable handles: `card-<addr>`, `open-<addr>`, `open-head-<addr>`, `act-focus-<addr>`, `act-peek-<addr>`, `act-pin-<addr>`, `act-fold-<addr>`, `act-keep-<addr>`, `go-<addr>-<addr>`, `edge-<from>-<to>`, `stub-<local>-<far>`, `msgto-<addr>-<msg>`, `rail-<space id>`, `area-<space id>`, `fleet-rail`, `fleet-canvas`, `fleet-close`.
- Header/footer labels are tracked caps joined by hair spaces (U+200A); assertions normalize them (for example `F L E E T`). Card tags are plain caps (`OPUS`, `HEADLESS`).
- Treat every step as an action plus its observable result; add the action to `driver/scenarios.mjs` if the map lists a path no scenario drives.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen. `steps.json` records actions, assertions, host effects (dispatched `run()` commands, `closeOverlay()` calls, `hc()` calls, painted arrow paths) and a snapshot after each step.
- Mutation proof includes a read of the persisted storage file (`storageData`) and, where relevant, a fresh instance on the same storage (`reload()`).
- Record the scenario name, feature file, run id and entry point in the artifact directory's `meta.json`; assertions and error details are in `assertions.txt` and `steps.json`.
- A dispatched command (`agent.focus`, `terminal.peek`, `terminal.pin`, `terminal.keep`) is proof of what Fleet asked Herdr to do, not proof Herdr performed it. Say so when reporting.
- `herdr-app check` only loads the mod once (`init()` runs and makes read-only `hc` calls); it does not lay out or fire interactions.
- Report an unreachable path with the attempted command and the unmet precondition. Do not report a skipped entry point as verified through a different path.
- Keep `artifacts/verify-herdr-fleet/` after cleanup.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with the Fleet driver` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Overview canvas](./overview.md) covers cards, header counts, space washes, parent arrows, the empty state and automatic scoping on resize.
- [Agent dossier](./dossier.md) covers opening a card in place, its fields and links, its actions, closing it and persisted fold state.
- [Space scope and rail](./space-scope.md) covers the one-space view, the rail, space switching and cross-space message chips.
- [Messages and activity](./messages.md) covers message discovery from agent screens, dashed arrows, count navigation, the dossier message log and persistence.
- [Filter and navigation](./filter-and-navigation.md) covers `/` filtering, shells/finished toggles, blocked jump, keyboard/mouse selection, folding, panning and dragging.
