# Fleet UI loop - cycle 5

- Worktree: `/Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui` (branch `fleet-ui/loop-2026-12-15`)
- Reviewed SHA: `5783933592c393b4e54b5bba833df6b381209c9c` (cycle 4 commit; HEAD before cycle 5 commit)
- Baseline: `c69051244e4080b90fc6c09b489ebbf54eb0884b`

## Review (fresh read-only reviewer `fleet-review-5`, deepseek-v4.1-flash on opencode-go)

Review file: `/tmp/fleet-ui-loop/cycle-5/review.md`
Screenshots: `/tmp/fleet-ui-loop/cycle-5/` (`before-catppuccin.png`, `before-atom-one-dark.png`,
`zoom-16/17/18/19.png` + crops, `scoped-19-*.png`, `overview-10-scratch*.png`,
`after-cleanup-overview-10.png`, and after shots `after.png`, `after-zoom17/18/19.png` + header/footer
crops, `after-reset.png`).

Live state reviewed: catppuccin + atom-one-dark, 2560x1440, zoom 1.0/1.6/1.7/1.8/1.9, auto-scoped at
1.9 with scratch spaces, 7 original agents in `markets`/`qwen`, blocked/error/empty states exercised via
scratch `fleet-loop-*` spaces (cleaned up). `win98` still inapplicable; pointer/keyboard automation
unavailable.

### Previous cycle checked
- Cycle 4 fix 1 (dossier cap/scroll/reveal): **verified fixed** by code/geometry (static-inferred; not
  live-opened); residual wheel/scrollbar risk became finding 2.
- Cycle 4 fix 2 (scoped overview row + label affordance): **verified fixed**; overview row live-seen in
  auto-scoped view at zoom 1.9; label hover/cursor/tooltip verified by code.
- Cycle 4 fix 3 (overview vertical centering): **verified fixed** live at zoom 1.0 (2 and 5 spaces).
- Cycle 1-3 fixes: **still hold, no regressions**.
- Carried minors reassessed and not promoted: scoped filter counts current space only; HEADLESS subset
  of LIVE in totals row; Fleet done vs Herdr idle cross-surface status; footer hint truncation (folded
  into finding 1); unknown-status program icon mismatch; blank unknown sparkline buckets.

### Findings

| # | Severity | Title | Status |
|---|---|---|---|
| 1 | medium | Header close control and clock clip off at zoom 1.7+, and footer key hints truncate earlier | **fixed** |
| 2 | medium | Capped dossier body: wheel likely also pans the canvas, and the scroll area has no visible cue | **fixed** |
| 3 | low | Scoped rail truncates long space names with no tooltip, so similarly named spaces look identical | **fixed** |

All 3 were assigned and fixed this cycle. No open findings remain from cycles 1-5 (only the carried
low/nit observations listed above, which were deliberately not promoted).

## Changes

- `herdr-fleet/fleet/main.js` (only file changed)
  - **Header/footer at high zoom:** `header()` is split into a shrinkable left group
    (`flex_1().min_w(0).overflow_hidden().gap(16)` with `FLEET | counts`) and a `flex_none()` right
    group (machines, divider, clock, close `✕`), removing the spacer; right controls stay visible and
    lower-priority left counts clip first at narrow logical widths. `footer()` adds
    `COMPACT_HINT_W = 1500` logical px: below it the hint swaps to a compact key list that keeps
    `←↑↓→ · ⇥ · ↵ · p · n · / · s · f · [ ] space (scoped) · z overview/one space · r · 0 · esc`; the
    full hint is unchanged at normal width (zoom 1.0, 2048 logical px). Filter hint and right-aligned
    view label unchanged.
  - **Dossier scroll:** the open-card outer `v_flex` now has
    `.on_scroll_wheel((_e, cx) => cx.stop_propagation())` so wheel over the dossier never pans the
    canvas; the scrollable body uses `.overflow_y_scrollbar()` for a visible scrollbar affordance while
    keeping `flex_1().flex_basis("auto").min_h(0)` so short dossiers keep their natural height.
  - **Rail tooltips:** each live rail row has `.tooltip(full name, or "name / branch" when branch is
    shown)`; empty-space rows have `.tooltip(name)`. No layout/visual change.

## Verification (orchestrator)

- `node --test herdr-fleet/test/*.test.mjs` -> 34 pass, 0 fail.
- `node --test 'herdr-*/**/test/*.test.mjs'` -> 185 pass, 0 fail, 1 skipped (HERDR_GIT_FIXTURES).
- `herdr-app check herdr-fleet/fleet` -> `check passed: herdr-fleet/fleet`.
- `./install.sh install fleet` from the worktree -> synced `mods/fleet`, check passed.
- Live after shots at zoom 1.0 (`after.png`), 1.7 (`after-zoom17.png`), 1.8, 1.9 (`after-zoom19.png`
  plus header/footer crops) and after `app.zoom_reset` (`after-reset.png`). Confirmed: at zoom 1.9 the
  header right group shows `● local ● pi | 19:07:05 ✕` fully while left counts clip after `01
  HEADLESS`; footer compact hint ends with `z one space · r · 0 · esc` with `OVERVIEW · AUTO` intact;
  at zoom 1.7 the clock and `✕` are fully visible; at zoom 1.0 header, footer and centered overview
  match the pre-change layout.
- Dossier wheel stop/scrollbar and rail tooltips are static-inferred live (no pointer automation); code
  reviewed and `herdr-app check` passed. The next verifier can confirm dossier/rail behavior hands-on.
- `herdr-app status`: `errors: []`; overlay closed, zoom 1.0, theme catppuccin, active space/tab/agent
  restored to markets/tab 1/t12t.

## Commit summary

`fleet-ui: cycle 5 - zoom-safe header/footer, dossier wheel/scrollbar cue, rail name tooltips`
