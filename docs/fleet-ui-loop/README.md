# Fleet UI review/implementation loop - 5-cycle summary

- Worktree: `/Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui` (branch `fleet-ui/loop-2026-12-15`)
- Baseline commit: `c69051244e4080b90fc6c09b489ebbf54eb0884b` (`main` at loop start)
- Final commit: `9346d57a0e4cb7c742e08105c78875d3e2392aa4` (cycle 5; docs-only README commit follows)
- Model for all roles: `opencode-go/deepseek-v4.1-flash` through opencode-go; no global
  reviewer/worker templates used.
- Independent final verification: **PASS** (`/tmp/fleet-ui-loop/final-verify.md`; no regressions found).

## Cycles

| Cycle | Review summary (fresh reviewer) | Commit SHA | Rollback | Verification |
|---|---|---|---|---|
| 1 | Header omitted DONE/IDLE counts and done cards were as loud as working; long card tags clipped mid-glyph with no tooltip; zero-blocked header count used dim (~3.2:1). Fixed: `NN DONE` (conditional), conditional HEADLESS, quieter done cards (600 weight + muted now line), compact model tag + shrink/ellipsis + tooltips, zero-blocked uses muted. Deferred: cross-space child placement, overview top-pin. | `4e54003060e7f0499dbd394fd16d5b661b164422` | `git -C /Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui revert 4e54003060e7f0499dbd394fd16d5b661b164422` | 31 fleet tests, 182 full pass / 1 skipped, check passed, live shot at zoom 1.0, status `errors: []` |
| 2 | Pane terminal without agent status (`t1hc`) was tagged/counted HEADLESS; header totals did not reconcile (no IDLE/UNKNOWN); filtered-empty "Nothing matches" was unreachable (cards just dimmed). Fixed: `panes()` drives headless/placement (fallback to `agents()`), census `unknown` + header IDLE/UNKNOWN + `unknown <duration>` card word, no-match filter message with ghosts/areas hidden. Deferred: dossier overflow, scoped-mode pointer path, cross-space child placement. | `0b1db222d10c111a841c9b218792d8037180147b` | `git -C ... revert 0b1db222d10c111a841c9b218792d8037180147b` | 32 fleet tests, 183 full pass / 1 skipped, check passed, live shot `/tmp/fleet-ui-loop/cycle-2/after.png`, status `errors: []` |
| 3 | **High**: layout width/height ignored Herdr app zoom, clipping the overview at zoom 1.3/1.6; cross-space child with own pane still grouped under parent; tabs `2` and `tab 2` both rendered `TAB 2`. Fixed: logical sizes derived from window px over `settings().zoom` each render, pointer/wheel deltas divided by zoom; `nestsUnder` roots cross-space children in their own space with no cross-space edge; tab tag verbatim (distinct `2` vs `TAB 2`). Deferred: dossier overflow, scoped-mode pointer path. | `059b447c718ec888748d228665b004736996f3bb` | `git -C ... revert 059b447c718ec888748d228665b004736996f3bb` | 34 fleet tests, 185 full pass / 1 skipped, check passed, live shots at zoom 1.0/1.6 open+reopen/reset, status `errors: []` |
| 4 | Dossier could outgrow canvas and clip action row; scoped mode had no pointer route back to overview and area labels no signifier; overview pinned to top left >50% empty. Fixed: dossier capped to `vh-16` with fixed header/actions, scrollable body, measured height + reveal; rail `◂ overview` row + area-label cursor/hover/tooltip; `autoPan.y` centers fitting overviews. | `5783933592c393b4e54b5bba833df6b381209c9c` | `git -C ... revert 5783933592c393b4e54b5bba833df6b381209c9c` | 34 fleet tests, 185 full pass / 1 skipped, check passed, live shot `/tmp/fleet-ui-loop/cycle-4/after.png` (centered overview), status `errors: []` |
| 5 | At zoom 1.7+ header clipped clock and ✕ close (only pointer close); footer hint ellipsized before `z`/`esc`; capped dossier could pan canvas on wheel and had no scrollbar cue; scoped rail truncated long names with no tooltip. Fixed: header left group shrinks/clips while right group (machines/clock/✕) stays visible; compact footer hint below 1500 logical px keeping mode keys + `z`/`esc`; dossier `.on_scroll_wheel(stop_propagation)` + `overflow_y_scrollbar()`; rail row/empty tooltips. | `9346d57a0e4cb7c742e08105c78875d3e2392aa4` | `git -C ... revert 9346d57a0e4cb7c742e08105c78875d3e2392aa4` | 34 fleet tests, 185 full pass / 1 skipped, check passed, live shots at zoom 1.0/1.7/1.8/1.9/reset, status `errors: []` |

`git -C ...` is shorthand for `git -C /Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui`.

## Tests and checks (final state)

- `node --test herdr-fleet/test/*.test.mjs` -> 34 pass, 0 fail.
- `node --test 'herdr-*/**/test/*.test.mjs'` -> 185 pass, 0 fail, 1 skipped (`HERDR_GIT_FIXTURES`).
- `herdr-app check herdr-fleet/fleet` -> `check passed: herdr-fleet/fleet` (only pre-existing `hc` and
  timer-reload warnings).
- `./install.sh install fleet` (from the worktree) -> synced `mods/fleet`, check passed.
- `herdr-app status` -> `errors: []` after every cycle and after final verification.
- Final independent verification report: `/tmp/fleet-ui-loop/final-verify.md` (verdict PASS).

## Screenshots and artifacts (not committed)

- `/tmp/fleet-ui-loop/cycle-1/` ... `/tmp/fleet-ui-loop/cycle-5/`: before/after screenshots and crops
  per cycle, plus `review.md` written by each reviewer.
- `/tmp/fleet-ui-loop/final/`: final verification screenshots.
- `/tmp/fleet-ui-loop/final-verify.md`: independent final verification report.
- `/tmp/fleet-ui-loop/cycles.tsv`: baseline + cycle SHAs/summaries.
- `/tmp/fleet-ui-loop/handoff-report.md`: paused handoff report for the person.

## Open decisions and hands-on checks for the person

`herdr-app commands` has no pointer/keystroke automation for mods, so these were verified by code and
live app-state changes only and need hands-on confirmation:

1. **Dossier open/capped scroll**: open a message/task-heavy card near the bottom at zoom 1.0 and 1.6;
   confirm the fixed header/action row, the middle scrollbar cue, wheel scrolling the body without
   panning the canvas, and Esc/header close.
2. **Pointer affordances**: rail `◂ overview` click (returns to overview), overview space-label
   hover/cursor/tooltip + double-click to scope, card hover/drag/pan, close `✕`, tag/rail tooltips.
3. **Keyboard/focus**: arrows/hjkl, Tab/Shift-Tab, Enter, p, Shift-K, Space, n, `/` filter + no-match
   message, s/f toggles, z, `[`/`]`, r, 0, Esc ladder, focus visibility on the frameless window.
4. **Persisted pan/mode/toggles** across reopen (`z overview` pins mode; `0` resets pan; `r` relayout).
5. **Low-severity observations left as-is** (pre-existing / extreme zoom, not regressions):
   - At zoom 2.3 (logical width ~890) the scoped compact footer hint ellipsizes before `r · 0 · esc`
     (close ✕ and right header group stay visible); cycle 5 acceptance covered 1.7-1.9.
   - At zoom 2.1 with two spaces the pre-existing 10% `fits` tolerance lets the fixed bottom-right
     legend overlap the last card's duration (`graph.js` `fits` unchanged).
   - Header left counts may clip mid-label at high zoom by design (`overflow_hidden`) while the right
     controls stay visible.
   - Carried minors not promoted: `HEADLESS` is a subset of `LIVE` in the header row; Fleet shows
     core `done` where `herdr-app ls` says `idle`; the unknown-status pane (`t1hc`) shows Docker/app
     mismatch vs `herdr-app ls`; scoped-mode filter counts only the shown space; unknown leading
     sparkline buckets render blank; `win98` theme file is invalid/unapplicable for live testing.
6. **Design judgment calls**: cross-space children are split out of their parent (no cross-space
   parent edge; dossier parent link still works); compact footer threshold is 1500 logical px; rail
   overview row sets mode to pinned `overview`.

## Rollback

- Per cycle: `git -C /Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui revert <sha>`
  (keeps history; creates a revert commit). Never amend/rebase/push.
- Put the live installed Fleet mod back to the `main` checkout version:
  `cd /Volumes/amey/Users/amey/workspace/devtools/agentctl && ./install.sh install fleet`
- Leave the worktree on `fleet-ui/loop-2026-12-15`; do not merge/rebase/push/delete the worktree.
