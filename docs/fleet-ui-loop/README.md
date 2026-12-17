# Fleet UI review/implementation loop - summary (cycles 1-9)

- Worktree: `/Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui` (branch `fleet-ui/loop-2026-12-15`)
- Baseline commit: `c69051244e4080b90fc6c09b489ebbf54eb0884b` (`main` at loop start)
- Cycles 1-5 final code commit: `9346d57a0e4cb7c742e08105c78875d3e2392aa4` (cycle 5)
- Cycles 6-9 covered in the continuation section at the end; final code commit `ef4d8a7` (cycle 9),
  independent final verification PASS (`/tmp/fleet-ui-loop/final-verify-6-9.md`)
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
2. **Pointer affordances**: rail `overview` row click (chevron-left SVG icon; pins overview), overview space-label
   hover/cursor/tooltip + double-click to scope (persists the chosen space), card hover/drag/pan, close `✕`, tag/rail tooltips.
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
     mismatch vs `herdr-app ls`; unknown leading sparkline buckets render blank; `win98` theme file
     is invalid/unapplicable for live testing. (The scoped-mode filter was later changed to search
     the whole fleet and switch to a matching space.)
6. **Design judgment calls**: cross-space children are split out of their parent (no cross-space
   parent edge; dossier parent link still works); compact footer threshold is 1500 logical px; rail
   overview row sets mode to pinned `overview`.

## Rollback

- Per cycle: `git -C /Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui revert <sha>`
  (keeps history; creates a revert commit). Never amend/rebase/push.
- Put the live installed Fleet mod back to the `main` checkout version:
  `cd /Volumes/amey/Users/amey/workspace/devtools/agentctl && ./install.sh install fleet`
- Leave the worktree on `fleet-ui/loop-2026-12-15`; do not merge/rebase/push/delete the worktree.

---

# Cycles 6-9 (open/close choreography, dossier material, overall feel, packing physics)

Continuation of the loop after the 5-cycle summary above. Baseline for cycle 6:
`a89c301fc6c7bf60e429589923353a86e8d3e819`; final cycle-9 code commit:
`ef4d8a758883a8dc9a0aa02743e9632c96d04a11` (docs-only README commit follows).
Independent final verification for 6-9: **PASS** (`/tmp/fleet-ui-loop/final-verify-6-9.md`; no blocking
regressions, one minor non-blocking observation: inactive prev dossier action buttons omit leading
icons during the 200 ms fade-out).

## Cycles 6-9

| Cycle | Review summary (fresh reviewer) | Commit / rollback | Verification |
|---|---|---|---|
| 6 | Open dossier overlaid siblings/areas/edges; no persistent tile identity/motion; open rect/reveal inconsistent; double-click focus bypassed. Fixed: pure open-footprint layout + shared `open` rect/`fits` from closed layout, one persistent `card-<id>` tile with native springs and summary/dossier opacity crossfade, `area-box`/edge/stub motion, shared-rect reveal + auto-pan restore, pointer selection through `select()` and double-click focus. | `7130eefb4443e20fbd2efc9dbe4a6ad7cfe6a8f4`; `git -C /Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui revert 7130eef` | 40 fleet / 191 full pass, check passed, live closed overview/scoped at themes/zoom 1.0-1.9; open/switch motion static-inferred. |
| 7 | Dossier was a flat mixed dump, lacked workspace context, fabricated `turn 0` and unrecoverable truncation. Fixed: pure `dossier.js` Task/System/Activity model with honest omission, workspace/machine/parent/child/flags facts, day-aware messages/tooltips; dossier reorganized with attention/now, metrics/progress first, system grid and activity log. | `742fe47`; `git -C ... revert 742fe47` | 53 fleet / 204 full pass, check passed; live closed shots; dossier-open static-inferred. |
| 8 | One terminal mono for every role; mixed Unicode glyphs/borrowed spinner; no pressed states or shared motion tokens. Fixed: Geist prose/names, Geist Mono metadata, terminal mono for braille/fixed columns; 24 Fleet SVGs under `mods/fleet/icons`; FAST/SOFT/SETTLE/PULSE tokens, `.active` feedback, blocked/error-only pulse; dossiers mount for selected (+one prev) tiles so large fleets render. | `10252f1`; `git -C ... revert 10252f1` | 58 fleet / 209 full pass (after cycle 9; cycle-8 commit: 53/204), check passed; live themes/zoom/scoped incl. 30 scratch agents. |
| 9 | 30-sub-agent scoped render interrupted; areas swapped when a later space grew; auto-pan snapped; packing wasted rows/stub column; close/switch unmounted dossier. Fixed: model only for selected/prev tiles, skyline input/tree order, height-aware packing, stub column only when needed, eased auto-pan with 1:1 drag, `prevSel` dossier fade-out. | `ef4d8a7`; `git -C ... revert ef4d8a7` | 58 fleet / 209 full (1 skipped), check passed; live 36-live auto-scoped render, closed overview/scoped at themes/zoom; final verifier PASS. |

`git -C ...` is shorthand for `git -C /Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui`.

## Tests and checks (final cycles 6-9 state)

- `node --test herdr-fleet/test/*.test.mjs` -> 58 pass, 0 fail.
- `node --test 'herdr-*/**/test/*.test.mjs'` -> 209 pass, 0 fail, 1 skipped (`HERDR_GIT_FIXTURES`).
- `herdr-app check herdr-fleet/fleet` -> check passed (only pre-existing `hc` + reload warnings).
- `./install.sh install fleet` -> synced `mods/fleet` including all 24 `icons/*.svg`; check passed.
- `herdr-app status` -> `errors: []` after every cycle/final verification; latest Fleet installed live.
- Final independent verification report: `/tmp/fleet-ui-loop/final-verify-6-9.md` (**PASS**).

## Screenshots and artifacts (cycles 6-9, not committed)

- `/tmp/fleet-ui-loop/cycle-6/` ... `/tmp/fleet-ui-loop/cycle-9/`: live-state snapshots, review.md,
  before/after shots (catppuccin 1.0/1.6/1.9, atom-one-dark 1.0, scoped rail; cycle 9 includes
  `before-scoped-30.png` interrupted and fixed `after-scoped-30.png`).
- `/tmp/fleet-ui-loop/final-verify-6-9.md`: independent final verification (PASS).
- `/tmp/fleet-ui-loop/cycles.tsv`: baseline + cycle 1-9 SHAs/summaries.
- `/tmp/fleet-ui-loop/handoff-report.md`: resumed handoff report for the person.

## Hands-on checks for cycles 6-9 (no pointer/keyboard automation for mods)

1. **Open/close/switch:** click a card in the first and a later space; confirm the tile springs into
   the dossier, siblings/areas reflow without overlap, header/outside/Esc close, switching fades one
   dossier out and the next in, double-click focuses, near-edge open stays in view, closing restores
   the centered overview unless you panned.
2. **Dossier:** open short and tall dossiers at zoom 1.0/1.6; check attention/now, metrics/progress,
   task/system grid (space/tab/branch/machine/session/cwd), parent/child links, flags, activity
   sparkline, message log/time/tooltips, scrollbar/wheel without canvas pan, fixed action row.
3. **Typography/icons/motion:** compare Geist prose vs Geist Mono metadata vs braille/fixed columns in
   both themes; status/branch/chevron/close/message icons crisp at 10-14px; hover/press `.active`
   feedback, blocked/error pulse restrained, working spinner only; legend solid vs dashed swatches.
4. **Packing/reflow:** zoom 1.0/1.6/1.9, fold/unfold, `/` filter/no-match, `s`/`f`, `z`, `[`/`]`,
   add/remove/space switch; confirm no overlaps, stable space order, dense packing, 1:1 card drag/canvas
   pan, eased auto-pan/reveal/home, `r`/`0` reset, 30+ agent scoped render.
5. **Carried pre-existing minors (not regressions):** header left counts clip by design at high zoom;
   `fits` 10% tolerance can overlap the legend at extreme zoom; scoped compact footer truncates above
   ~2.0; HEADLESS is a subset of LIVE; `done` vs Herdr `idle` naming; unknown sparkline leading
   buckets blank; `win98` theme unusable for live testing; final verifier's minor inactive
   action-icon gap during a prev-dossier fade-out. (Area-label double-click was later fixed to
   persist the chosen space via `showSpace` + `setMode("space")` across a cold reopen.)

## Rollback (cycles 6-9 + docs)

- Per cycle: `git -C /Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui revert <sha>`
  (never amend/rebase/push).
- Docs-only README commit: `git revert <docs-sha>` (does not change the installed mod).
- Live mod back to the `main` checkout: `cd /Volumes/amey/Users/amey/workspace/devtools/agentctl && ./install.sh install fleet`.
- Leave the worktree on `fleet-ui/loop-2026-12-15`; do not merge/rebase/push/delete it.
