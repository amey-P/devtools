# Fleet UI loop - cycle 4

- Worktree: `/Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui` (branch `fleet-ui/loop-2026-12-15`)
- Reviewed SHA: `059b447c718ec888748d228665b004736996f3bb` (cycle 3 commit; HEAD before cycle 4 commit)
- Baseline: `c69051244e4080b90fc6c09b489ebbf54eb0884b`

## Review (fresh read-only reviewer `fleet-review-4`, deepseek-v4.1-flash on opencode-go)

Review file: `/tmp/fleet-ui-loop/cycle-4/review.md`
Screenshots: `/tmp/fleet-ui-loop/cycle-4/` (`before-catppuccin.png`, `before-atom-one-dark.png`,
`zoom-13.png`, `zoom-in-16.png`, `zoom-in-16-reopen.png`, `zoom-scoped.png`, `stub-scoped-19c.png`,
`states-blocked-error.png`, `states-empty-chip.png`, `msg-overview-10.png`, `scoped-19-aod.png`,
`after.png`).

Live state reviewed: catppuccin + atom-one-dark, 2560x1440 fullscreen, zoom 1.0/1.3/1.6/1.9
(auto-scoped at 1.9 with scratch spaces), 7 original agents in `markets`/`qwen`, workload states
exercised with scratch spaces (`fleet-loop-states`, `fleet-loop-empty`, `fleet-loop-msgB`): blocked/error
cards, empty-space chip/rail, cross-space message edge badge and stub chips. All scratch spaces were
closed and the live state restored. `win98` still not applicable (invalid theme file); pointer/keyboard
automation still unavailable.

### Previous cycle checked
- Cycle 3 fix 1 (zoom-aware layout/pointer math): **verified fixed** at 1.6 open/reopen, 1.3, 1.9 scoped;
  reset restores 1.0.
- Cycle 3 fix 3 (cross-space child placement): **verified fixed** (pure tests, 34 pass).
- Cycle 3 fix 5 (tab tags distinct): **verified fixed** (`1`, `2`, `TAB 2`).
- Cycle 1/2 fixes: **still hold, no regressions** (header counts, quiet done cards, tagged truncation,
  zero-blocked contrast, pane-based headless, filtered-empty code).
- Open deferred items: dossier overflow -> finding 1; scoped-mode pointer/affordance -> finding 2;
  overview top-pinned -> finding 3.

### Findings

| # | Severity | Title | Status |
|---|---|---|---|
| 1 | medium | Dossier can outgrow the canvas and clip its lower fields and action buttons (no max height or scroll) | **fixed** |
| 2 | medium | Scoped mode has no pointer path back to overview, and overview space labels have no signifier to enter it | **fixed** |
| 3 | low | Overview is pinned to the top of the canvas, leaving more than half the window empty | **fixed** |

All 3 were assigned and fixed this cycle. No open deferred findings remain from cycles 1-4.

## Changes

- `herdr-fleet/fleet/main.js` (only file changed)
  - **Dossier fit/scroll:** `openCard()` takes the canvas viewport height `vh`, caps the dossier with
    `max_h(vh - 16)`, keeps the header and action button row fixed (`flex_none`), and puts tags, kv rows,
    last-hour sparkline and message log in a `flex_1().basis(auto).min_h(0).overflow_y_scroll()` body so
    short dossiers look unchanged and tall ones scroll. The dossier's `on_size_change` records its
    measured logical height (`size.height / zoom()`, clamped to the cap) in `openH` and re-runs `reveal`;
    `select()` and `canvas()` reset `openH` when the selected card changes. `reveal()` now reserves
    `max(card height, measured capped dossier height, fallback 360 clamped to cap)` for its vertical
    pan (x behavior unchanged), so a dossier opened near the bottom pans just enough to fit
    `[12, vh - 12]` and stays in place when it already fits.
  - **Scoped-mode pointer path/affordance:** `rail()` gains a top `rail-overview` row (`◂ overview`,
    `cursor_pointer`, hover wash, tooltip "Show all spaces (z)", mouse-down stop) that sets mode to
    `overview` on click, followed by a hairline separator; keyboard `z` behavior unchanged. The overview
    space-label container in `canvas()` gains `cursor_pointer`, a hover background wash + border
    (transparent base border, no layout shift; position/padding adjusted so the text sits at the old
    spot), and tooltip "Double-click to open this space". The scoped heading remains non-interactive.
  - **Overview vertical centering:** when `!this.scoped`, `autoPan.y = over.fits ?
    Math.round((vh - ch) / 2) : 0` using `ch = max(a.y + a.h) + 20`, mirroring the existing x centering;
    panned/dragged, scoped, `r` and `0` behavior unchanged.

## Verification (orchestrator)

- `node --test herdr-fleet/test/*.test.mjs` -> 34 pass, 0 fail.
- `node --test 'herdr-*/**/test/*.test.mjs'` -> 185 pass, 0 fail, 1 skipped (HERDR_GIT_FIXTURES).
- `herdr-app check herdr-fleet/fleet` -> `check passed: herdr-fleet/fleet`.
- `./install.sh install fleet` from the worktree -> synced `mods/fleet`, check passed.
- Live after shot: `/tmp/fleet-ui-loop/cycle-4/after.png` at zoom 1.0, catppuccin. Confirmed the
  overview is vertically centered (content bounds roughly balanced top/bottom in the canvas) while
  header counts (`06 LIVE  00 BLOCKED  01 WORKING  03 DONE  01 IDLE  01 UNKNOWN  01 HEADLESS  04 MSGS
  30M`), card tags (`1`, `2`, `TAB 2`, `HEADLESS | DEEPSEEK-V4.1-FLASH`) and legend remain correct.
- Dossier and scoped-rail changes are static-inferred live: no pointer/keyboard automation opens the
  dossier, and scoped mode is not reachable with only the two fitting spaces at any tested zoom (it
  was live-reached by the reviewer at zoom 1.9 with scratch spaces). Code geometry was reviewed; the
  next fresh reviewer will verify these with its scratch-space technique.
- `herdr-app status`: `errors: []`; overlay closed, zoom 1.0, theme catppuccin, active space/tab/agent
  restored to markets/tab 1/t12t.

## Commit summary

`fleet-ui: cycle 4 - capped scrolling dossier, scoped overview control and label affordance, centered overview`
