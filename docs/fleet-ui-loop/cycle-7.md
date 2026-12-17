# Fleet UI loop - cycle 7

- Worktree: `/Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui` (branch `fleet-ui/loop-2026-12-15`)
- Reviewed SHA / cycle baseline: `7130eefb4443e20fbd2efc9dbe4a6ad7cfe6a8f4`
- Goal: dossier material - system-level context and task-level metrics, honestly from Herdr data

## Review (fresh read-only reviewer `fleet-review-7`, deepseek-v4.1-flash on opencode-go)

Review file: `/tmp/fleet-ui-loop/cycle-7/review.md`
Screenshots: `/tmp/fleet-ui-loop/cycle-7/` (`before-catppuccin.png`, `before-zoom16.png`,
`before-zoom19.png`, `before-atom-one-dark.png`, `before-scoped-10.png`, plus settled re-captures
`before-*-settled.png`; after set `after-catppuccin.png`, `after-zoom16.png`, `after-zoom19.png`,
`after-atom-one-dark.png`, `after-scoped-10.png`). Live state snapshot:
`/tmp/fleet-ui-loop/cycle-7/live-state.md`.

Live state reviewed (cycle start): catppuccin, zoom 1.0, Fleet overlay closed, active space `markets`
/ tab `1` / terminal `t12t`, 3 spaces, 7 live agents (3 working, 3 unknown, 1 headless); no blocked
agents; shells/finished off. The reviewer inspected the closed overview at both themes and zooms and
the auto-scoped rail at zoom 1.0 (scratch `fleet-loop-*` sleep sub-agents, cleaned up). Dossier-open
visuals are unreachable live and were static-inferred from code/geometry/tests.

### Findings

| # | Severity | Title | Status |
|---|---|---|---|
| 1 | high | Dossier body was a flat mixed label/value dump with no Task vs System grouping; attention/now/state age not first | **fixed** |
| 2 | high | Dossier lacked space/tab/branch/machine workspace context; system metadata was split/duplicated | **fixed** |
| 3 | medium | Task-critical text truncated with no recovery, `turn 0` fabricated for unknown turns, message times dayless | **fixed** |

Previous cycle checked: cycle 6 persistent tile/open-rect/motion and shared-rect reveal fixes still
hold (code/tests; no regressions). The reviewer flagged that the first `before-zoom16/19` shots caught
the 300ms native spring mid-settle after zoom; the orchestrator re-captured settled shots and confirmed
the steady state is clean (transient springs are intended native motion, not a layout regression).

## Changes (parallel contract-first packets)

Both packets ran concurrently against a fixed pure dossier-model contract.

- **Packet `7-model`** — new `herdr-fleet/fleet/dossier.js`, new
  `herdr-fleet/test/dossier.test.mjs`:
  - Pure dossier model `dossier(n, ctx)` grouping one agent into ordered **Task**, **System** and
    **Activity** sections. Task: state/attention reason, now, title, task prompt, running command,
    ended reason, progress, and metrics (state age, up/runtime, turn only when >0). System:
    program/model/effort/permission/machine (always shown, `local` when local)/space/tab/branch/
    session (pane/headless)/cwd, plus keep/notify/pinned/task-sent flags and parent/children links.
    Activity: history for the sparkline and newest-first message rows with total/shown.
  - Honest formatting: absent fields omitted, no invented CPU/token gauges, no fabricated `turn 0`,
    progress only from `report.progress`, reason only from `report.kind` when blocked/error. Own
    `duration`/`clip`/`stamp`/`tilde`/`clean` formatting; `stamp` uses local-day prefixes for older
    messages; long task/running/message text carries its full normalized value as a tooltip.
  - `dossier.js` imports only `./tree.js` and `./messages.js` (tests assert only the allowed pure
    relative imports); UI does not recompute/mutate formatting. Tests: 53 pass (13 new dossier tests
    covering full/empty/ended/blocked/headless/long text/progress/turn/time/imports).
- **Packet `7-ui`** — `herdr-fleet/fleet/main.js` (ui.js untouched):
  - Consumes `dossierModel(n, ctx)` with area label/branch resolved from the card's overview area or
    the scoped group, plus tab/machine/home/terms/log/history/now. Cycle-6 persistent tile ids,
    geometry springs, summary/dossier crossfade, measurement, scroll and pointer behavior unchanged.
  - Dossier body reorganised: **TASK** heading, attention line (blocked/error + reason) first, then
    `now`, compact task metrics row (`state` age / `up` / honest `turn`), progress meter+percent+tip,
    then title/task/running/ended fields with tooltips. **SYSTEM** heading, aligned label/value grid
    for program/model/effort/permission/machine/space/tab/branch/session/cwd (full cwd in tooltip),
    parent/children links (existing select behavior), flag chips. **ACTIVITY** heading, last-hour
    sparkline, and message log with total + `latest N of M`, day-aware times, full-text tooltips and
    clickable other party when known. Absent model fields render nothing; fixed header/actions and
    capped scrolling body preserved.

No contract mismatch at integration; one small integration fix clamped out-of-range progress display
to 0..100%.

## Verification (orchestrator)

- `node --test herdr-fleet/test/*.test.mjs` -> **53 pass, 0 fail**.
- `node --test 'herdr-*/**/test/*.test.mjs'` -> **204 pass, 0 fail, 1 skipped** (`HERDR_GIT_FIXTURES`).
- `herdr-app check herdr-fleet/fleet` -> `check passed: herdr-fleet/fleet` (pre-existing `hc` +
  reload warnings only).
- `./install.sh install fleet` -> synced `mods/fleet`, check passed.
- `herdr-app status` -> `errors: []` throughout and after restore.
- **Live-confirmed reachable states:** closed overview at catppuccin zoom 1.0/1.6/1.9 and
  atom-one-dark zoom 1.0 (settled shots), auto-scoped rail at zoom 1.0 with scratch `fleet-loop-*`
  sub-agents; after shots show the same closed layout/cards and rail as before (no overview/scoped
  regression), header/footer zoom safety intact.
- **Static-inferred / needs-hands-on:** the open dossier Task/System/Activity layout, attention/now
  order, metrics row, progress meter, system grid, parent/children links, flags, activity sparkline
  and message log are verified by code, the pure model tests and geometry because pointer/keyboard
  automation for mods is unavailable. Hands-on checks are listed in `README.md`.
- **Live-state note:** the person changed their active tab/agent and agents while the cycle ran
  (reviewer saw `qwen`/`t1kj`; final active state is `markets` / new tab / `t1rv`). Their changes and
  active context were left intact instead of forcing the cycle-start snapshot. Theme catppuccin,
  zoom 1.0, Fleet overlay closed, errors `[]`; scratch `fleet-loop-*` agents were all killed/removed
  and helper agents cleaned up.

## Commit summary

`fleet-ui: cycle 7 - grouped honest dossier model (task/system/activity) and reorganized dossier pane`
