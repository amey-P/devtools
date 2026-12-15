# Fleet UI loop - cycle 2

- Worktree: `/Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui` (branch `fleet-ui/loop-2026-12-15`)
- Reviewed SHA: `4e54003060e7f0499dbd394fd16d5b661b164422` (cycle 1 commit; HEAD before cycle 2 commit)
- Baseline: `c69051244e4080b90fc6c09b489ebbf54eb0884b`

## Review (fresh read-only reviewer `fleet-review-2`, deepseek-v4.1-flash on opencode-go)

Review file: `/tmp/fleet-ui-loop/cycle-2/review.md`
Screenshots: `/tmp/fleet-ui-loop/cycle-2/` (`before-catppuccin.png`, `before-atom-one-dark.png`,
`zoom-out-09.png`, `zoom-in-11.png`, `crops`, `after.png`, `after-header-2x.png`,
`after-markets-2x.png`, `after-qwen-2x.png`).

Live state reviewed: catppuccin + atom-one-dark, 2560x1440, zoom 1.0 (also 0.9/1.1), overview auto,
default toggles, 7 live agents in `markets`/`qwen`, 0 blocked, 0 msgs 30m. `win98` still could not be
applied live (invalid theme file, not a Fleet issue). Pointer/keyboard states remain non-scriptable.

### Previous cycle checked
- Cycle 1 finding 2a (header DONE count, conditional HEADLESS): **verified fixed** (residual IDLE/unknown
  became cycle 2 finding 4).
- Cycle 1 finding 2b (quieter done cards): **verified fixed**.
- Cycle 1 finding 3 (predictable tag truncation/tooltips): **verified fixed**.
- Cycle 1 finding 5 (zero-blocked contrast): **verified fixed**.
- Cycle 1 deferred finding 1 (cross-space child placement): **still open**, deferred again as cycle 2
  finding 5.
- Cycle 1 deferred finding 4 (overview top-pinned): **still open / low**, not promoted.

### Findings

| # | Severity | Title | Status |
|---|---|---|---|
| 1 | medium | Dossier can outgrow the canvas and clip its lower fields and action buttons (no max height or scroll) | deferred |
| 2 | medium | A pane terminal with no agent status report is tagged HEADLESS and inflates the HEADLESS count | **fixed** |
| 3 | medium | Filter with no matches never shows "Nothing matches"; every card dims to 25% | **fixed** |
| 4 | medium | Header status totals don't reconcile when idle/unknown agents exist; null-status card shows only a duration | **fixed** |
| 5 | medium | A sub-agent with its own pane is drawn/counted in its parent's space (cycle 1 deferred #1) | deferred |

- **Chosen for cycle 2:** findings 2, 4, 3 - status/count truthfulness and filtered-empty feedback, all
  coherent and small; findings 2 and 4 are live-verifiable in the current live state.
- **Deferred:** finding 1 (dossier overflow/scroll needs layout + scroll handling; static-inferred) and
  finding 5 (cross-space child placement needs a design choice on parent edges/stubs). Both remain open.

## Changes

- `herdr-fleet/fleet/main.js`
  - Imports `panes()` from herdr and passes it into `buildTree` as `panes: paneList`.
  - `header()`: renders `NN IDLE` when `census.idle > 0` and `NN UNKNOWN` when `census.unknown > 0`
    (muted), so blocked+working+done+idle+unknown reconciles to LIVE; zero counts stay hidden.
  - `card()`: null-status duration now reads `unknown <duration>`; `openCard()` time kv uses `unknown`
    for the state word.
  - `canvas()`: computes `matched` nodes for an active filter and `noMatch`; when `noMatch`, renders
    `Nothing matches "<q>".` and hides cards, open card, areas, paths and edge counts (no ghost sea at
    25% opacity); matching filters and the no-agents/no-filter copy unchanged.
- `herdr-fleet/fleet/tree.js`
  - `buildTree` accepts optional `panes`; builds pane ownership from every terminal pane (deriving space
    from the pane's tab id via `input.spaces`, keeping pinned/focused from `agents()` where present,
    ignoring mod panes), with `agents()` fallback when `panes` is absent. Uses this map for `headless`,
    placement (`place`), pane/focused flags and `shownStatus` hasPane, so a pane terminal absent from
    `agents()` (e.g. `t1hc`) is not headless and is placed in its pane's space/tab. `wanted()` keeps
    `agentPanes` so shell visibility is unchanged.
  - `census()` adds `unknown` for live agents with null/unknown status; known buckets plus unknown sum
    to `live`.
- `herdr-fleet/test/tree.test.mjs`
  - Census test covers unknown and asserts blocked+working+done+idle+unknown = live.
  - New pure-logic test: a pane terminal absent from `agents()` is placed by its `panes()` tab,
    `headless: false`, pane/focused set; a real headless sub-agent stays headless; census counts it as
    unknown, not headless.

## Verification (orchestrator)

- `node --test herdr-fleet/test/*.test.mjs` -> 32 pass, 0 fail.
- `node --test 'herdr-*/**/test/*.test.mjs'` -> 183 pass, 0 fail, 1 skipped (HERDR_GIT_FIXTURES).
- `herdr-app check herdr-fleet/fleet` -> `check passed: herdr-fleet/fleet`.
- `./install.sh install fleet` from the worktree -> synced `mods/fleet`, check passed.
- `herdr-app status` -> `errors: []` before and after live check; overlay closed afterwards; active
  space/tab/theme left unchanged (markets tab 1, catppuccin, zoom 1.0).
- Live after shot: `/tmp/fleet-ui-loop/cycle-2/after.png` (+ `after-header-2x.png`,
  `after-markets-2x.png`, `after-qwen-2x.png`). Confirmed: header reads `06 LIVE  00 BLOCKED  01 WORKING
  03 DONE  01 IDLE  01 UNKNOWN  01 HEADLESS  00 MSGS 30M` (sums to 6 live); `t1hc` card shows
  `TAB 2` only (no HEADLESS) and `unknown 8h29`; `fleet-ui-loop` (headless) still shows `HEADLESS |
  DEEPSEEK-V4.1-FLASH` and is the single HEADLESS count.
- Filter no-match state is static-inferred (no keyboard automation); code path reviewed above.

## Commit summary

`fleet-ui: cycle 2 - pane-based headless/placement, honest header counts, filtered-empty state`
