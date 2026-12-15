# Fleet UI loop - cycle 3

- Worktree: `/Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui` (branch `fleet-ui/loop-2026-12-15`)
- Reviewed SHA: `0b1db222d10c111a841c9b218792d8037180147b` (cycle 2 commit; HEAD before cycle 3 commit)
- Baseline: `c69051244e4080b90fc6c09b489ebbf54eb0884b`

## Review (fresh read-only reviewer `fleet-review-3`, deepseek-v4.1-flash on opencode-go)

Review file: `/tmp/fleet-ui-loop/cycle-3/review.md`
Screenshots: `/tmp/fleet-ui-loop/cycle-3/` (`before-catppuccin.png`, `before-atom-one-dark.png`,
`zoom-out.png`, `zoom-in.png`, `zoom-in-14.png`, `zoom-in-16.png`, `zoom-in-16-reopen.png`,
`zoom-16-catppuccin.png`, `zoom-reset-catppuccin.png`, `crop-*.png`, and after shots `after.png`,
`after-zoom16-open.png`, `after-zoom16-reopen.png`, `after-zoom-reset.png`).

Live state reviewed: catppuccin + atom-one-dark, 2560x1440, zoom 0.9/1.0/1.1/1.3/1.6, overview auto,
default toggles, 7 live agents in `markets`/`qwen`, 0 blocked, 0 msgs 30m. `win98` still not applicable
(invalid theme file). Pointer/keyboard states not scriptable.

### Previous cycle checked
- Cycle 2 fix 2 (pane terminals absent from `agents()` not HEADLESS / placed by pane): **verified fixed**.
- Cycle 2 fix 4 (header IDLE/UNKNOWN; null-status card word): **verified fixed**.
- Cycle 2 fix 3 (filter no-match message/hide ghost cards): **verified fixed (code)**.
- Cycle 1 fixes 2a/2b/3/5: **still hold, no regressions**.
- Cycle 2 deferred 1 (dossier overflow): **still open** -> finding 2, deferred to cycle 4.
- Cycle 2 deferred 5 / cycle 1 deferred 1 (cross-space child placement): **still open** -> fixed this cycle.
- Cycle 1 deferred 4 (overview top-pinned): **still open / low**, not promoted (top anchoring stable;
  remedy is a preference).

### Findings

| # | Severity | Title | Status |
|---|---|---|---|
| 1 | high | Fleet's layout width/height ignore Herdr app zoom, clipping the overview at high zoom | **fixed** |
| 2 | medium | Dossier can outgrow the canvas and clip its lower fields and action buttons (no max height or scroll) | deferred |
| 3 | medium | A sub-agent with its own pane is still drawn/counted in its parent's space (cycle 1 deferred #1) | **fixed** |
| 4 | medium | Scoped space mode has no pointer path back to overview and no hover/cursor signifier to enter it | deferred |
| 5 | low | Tab tag synthesis makes distinct tabs "2" and "tab 2" both render `TAB 2` | **fixed** |

- **Chosen for cycle 3:** findings 1, 3, 5 - zoom/layout scaling (high, live-confirmed), cross-space child
  placement (medium, pure-module repro; deferred twice), and tab tag collision (low, live-confirmed).
- **Deferred:** finding 2 (dossier max height/scroll) and finding 4 (scoped-mode pointer route to
  overview / area-label affordance). Both remain open for cycle 4.

## Changes

- `herdr-fleet/fleet/main.js`
  - Imports `settings` from herdr; adds `zoom() = Number(settings().zoom) || 1`.
  - `on_size_change` stores raw window px in `winWidth`/`winHeight`; `render()` derives logical
    `this.width`/`this.height` from the stored window size over the current zoom on every render, so
    zoom changes while Fleet is open are picked up.
  - Pointer/wheel handling (`pressCanvas`, `pressCard`, `movePointer`, `wheel`) divides event positions
    and deltas by the same zoom; the 3px click/drag threshold stays in logical px.
  - Card tab tag renders `c.tab` verbatim (no `tab ${n}` synthesis), so numeric tab `2` and custom tab
    `tab 2` no longer collide (`2` vs `TAB 2`).
- `herdr-fleet/fleet/tree.js`
  - Adds `nestsUnder(child, parent)`: a shown child nests under its parent only when its own valid
    placement space equals the parent's; a child with its own pane/labels in another valid space is
    emitted as a root of that space (not duplicated under the parent, term.parent link kept for the
    dossier). Edges are derived from nested children, so no cross-space parent edge is drawn.
- `herdr-fleet/test/tree.test.mjs`
  - Added pure tests: cross-space child with its own pane roots in its own space, counts 1/1, t2 in
    beta, no cross-space parent edge, term.parent intact; headless and same-space own-pane children
    still nest under their parent.

## Verification (orchestrator)

- `node --test herdr-fleet/test/*.test.mjs` -> 34 pass, 0 fail.
- `node --test 'herdr-*/**/test/*.test.mjs'` -> 185 pass, 0 fail, 1 skipped (HERDR_GIT_FIXTURES).
- `herdr-app check herdr-fleet/fleet` -> `check passed: herdr-fleet/fleet`.
- `./install.sh install fleet` from the worktree -> synced `mods/fleet`, check passed.
- Live zoom verification: opened Fleet at zoom 1.0 (`after.png`), zoomed while open to 1.6
  (`after-zoom16-open.png`), closed/reopened at 1.6 (`after-zoom16-reopen.png`), reset to 1.0
  (`after-zoom-reset.png`). At 1.6 the whole overview (markets + qwen cards) is visible and centered
  inside the 1280x720 logical viewport with no clipping; reset restores the 1.0 layout. Footer key hint
  still ellipsizes at 1.6 (pre-existing micro-text density, not clipping content).
- Live tab tags: `t12t` shows `1`, `t1k1`/`t1kf` show `2`, `t1hc` shows `TAB 2` - distinct; no other
  tag regressions (`HEADLESS | DEEPSEEK-V4.1-FLASH` still fits).
- `herdr-app status`: `errors: []`; overlay closed, zoom restored to 1.0, theme catppuccin, active
  space/tab/agent restored to markets/tab 1/t12t.
- Findings 3 is static-inferred live (no cross-space child exists in the live fleet) but covered by the
  new pure-module tests (`layoutCanvas` areas/edges assertions).

## Commit summary

`fleet-ui: cycle 3 - zoom-aware layout and pointer math, cross-space child placement, distinct tab tags`
