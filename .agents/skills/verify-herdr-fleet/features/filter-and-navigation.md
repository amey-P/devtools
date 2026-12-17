# Filter and navigation

Fleet is keyboard- and mouse-drivable: `/` filters the fleet by dimming unmatched cards, `s`/`f` toggle shell and finished terminals, `n` jumps to the next blocked or errored agent with wraparound, arrows/`h`/`j`/`k`/`l` and `Tab` move the visible selection, Enter focuses, `Space` folds, `p` peeks, `Shift-K` gives a headless agent a pane, and the canvas pans, drags cards, resets layout and closes.

## Sub-features

- `nav-filter` opens the filter with `/`, appends typed characters and removes them with Backspace; unmatched closed cards dim to opacity 0.25 while remaining in a populated layout; `Nothing matches "<query>".` appears only when the layout has zero nodes.
- `nav-filter-commit` commits the filter with Enter (footer shows `/ <query>`), clears it with `Esc`, and treats `Esc` as a same-instance ladder (active filter → committed filter → selection → close).
- `nav-toggles` toggles shells with `s` and every finished terminal with `f`; both persist in storage, restore on a cold reopen, and update the footer hint.
- `nav-blocked` jumps to the next blocked or errored agent with `n`, wrapping across blocked and error agents in tree order.
- `nav-keys` selects with arrows/`h`/`j`/`k`/`l`, cycles with `Tab`/`Shift-Tab`; the selected agent is visibly shown by its open dossier replacing its card; focuses with `Enter` or a double-click, peeks with `p`, keeps a headless agent with `Shift-K`, and folds/unfolds with `Space`.
- `nav-mouse` clears selection on an empty-canvas click, pans with the wheel, legacy line-wheel deltas or empty-canvas drag, ignores movements under the 3px drag threshold, drags cards to move them with rendered coordinates, and resets moved cards with `r` and the view home with `0`.
- `nav-close` closes Fleet with the header close button (`fleet-close`) or `Esc` with nothing else open; focus closes Fleet exactly once with overlay `fleet`.
- `nav-empty` keeps the canvas empty state and filter no-match message accurate on an empty fleet.

## How to get to it (user POV)

- Open Fleet (`ctrl-shift-a` or palette "Fleet: agents, sub-agents and their messages").
- Use keys on the Fleet canvas: `/`, `s`, `f`, `n`, arrows/`h j k l`, `Tab`/`Shift-Tab`, `Enter`, `p`, `Shift-K`, `Space`, `z`, `[`/`]`, `r`, `0`, `Esc`.
- Use the mouse: click cards, double-click a card to focus, drag cards or empty canvas, scroll to pan, click the close `✕`.

## Driving it with the Fleet driver

Preconditions:

- `doctor` passes.
- Fixture `overview` at 1100×700 (has `t1` working, `t2` blocked headless, `t3` idle, shell `t9`, space `scratch`).
- The urgent-wrap check uses a local copy of `overview` with `t3` changed to `status: "error"` (so `t2` is blocked and `t3` is errored); the empty check uses the `empty` fixture at 900×600.
- Fresh Fleet per group unless persisted state is the subject. Rendered coordinates are read from the element tree: the canvas plane's `left`/`top` (first child of `fleet-canvas`) and each visible `card-<addr>`'s `left`/`top`.

- **Filter.** Run `node .agents/skills/verify-herdr-fleet/drive.mjs run filterAndNavigation --run-id nav-1`. Press `/`, type `worker`; assert `card-t1` and `card-t3` outer styles have `opacity: 0.25`, `card-t2` is not dimmed, and `Nothing matches` is absent. Backspace leaves `worke`; Enter commits (`filtering` false, filter `worke`, footer `/ worke`); `Esc` clears the filter and all three cards visible. On `empty`, `/` + `x` shows `Nothing matches "x".`, footer `filter: x`, and `Esc` restores `No agents yet.`.
- **Filter → selection → close on one instance.** Select `t1` with `clickCard("card-t1")`; `/` + `worker` keeps `open-t1` visible; `Esc` clears only the active filter (no close); `/` + `worker` + Enter commits the filter with `open-t1` still visible; `Esc` clears the committed filter (no close); next `Esc` clears selection (no close); final `Esc` adds exactly one `closeOverlay {id:"fleet"}` and no `run()` commands. Assert the Fleet instance never changed between those actions.
- **Selection, actions and Enter focus.** On fresh `overview`, `n` visibly selects only `t2` (`open-t2`, cards `t1` and `t3`); `Tab` shows only `t3`; `Shift-Tab` returns to `t2`; `right` shows `t3`, `left` shows `t1`, `j` shows `t2`, `k` shows `t1`; `n` shows `t2`. `p` adds exactly `terminal.peek {terminal:"t2"}` and `Shift-K` adds exactly `terminal.keep {terminal:"t2"}` with no close; `Enter` adds exactly `agent.focus {terminal:"t2"}` and exactly one `closeOverlay {id:"fleet"}`. Reopen a fresh Fleet and assert no visible selection and all three cards.
- **Urgent wrap across blocked and error.** On the urgent fixture, assert `t2` is `blocked` and `t3` is `error`. Repeated `n` shows exactly `t2`, then `t3`, then wraps to `t2`, then `t3` again, with the selected card replaced by its dossier each time.
- **Pan, threshold, drag, reload and reset coordinates.** Record initial plane origin (home) and card origins for `t1` and `t3`, and assert no stored `pan`/`moved`. `wheel(40, 30)` moves the rendered plane by exactly `(+40, +30)` and stores the same `pan`; `wheelLines(2, -1)` fires `scroll_wheel` with only `delta_lines {x:2, y:-1}` and moves it by exactly `(+48, -24)` while storing the new `pan` (fallback is 24px per line). `dragCanvas(2, 2)` below the 3px threshold leaves plane and stored `pan` unchanged; `dragCanvas(30, 20)` moves them by exactly `(+30, +20)`. `0` returns the unscoped rendered plane to home while stored `pan` stays unchanged. `drag("card-t3", 2, 2)` below threshold stores no `moved` offset and acts as a click (selects `t3`); `Esc` restores `card-t3` at its original origin. `drag("card-t1", 50, 20)` moves rendered `card-t1` by exactly `(+50, +20)`, stores `moved {t1:{dx:50,dy:20}}`, and leaves the plane at home. `reload()` resets host call history, keeps rendered `card-t1` at the moved origin, keeps stored `moved` and `pan`, and re-centres the unscoped overview plane at home. `r` returns `card-t1` to its original origin, stores `moved {}`, and leaves the plane unchanged.
- **Toggles.** `s` makes `card-t9` appear, sets storage `shells` to `true` and footer `shells on`; `s` again hides it and stores `false`; `f` sets storage `finished` to `true` and footer `finished on`; pressing `s` once more makes `card-t9` reappear with storage `shells` `true` and footer `shells on` and `finished on`. Call `coldReopen()`: `card-t9` is still visible, the footer still says `shells on` and `finished on`, and storage `shells` and `finished` remain `"true"`. A fresh Fleet whose `init()` ignores stored `shells`/`finished` fails the cold-reopen card and footer assertions.
- **Folding.** `n` selects `t2`; `Space` adds `t2` to storage `folded`; clicking `card-t1` shows `open-t1`, and `Space` folds `t1`, adding it to storage `folded` and hiding `card-t2`.
- **Mouse and close.** Double-click `card-t3` adds exactly `agent.focus {terminal:"t3"}` and exactly one `closeOverlay {id:"fleet"}`; on a fresh Fleet, selecting `t1` then `clickCanvas()` clears selection with no commands or close; clicking `fleet-close` adds exactly one `closeOverlay {id:"fleet"}` and no commands.
- **Proof.** Artifacts in `artifacts/verify-herdr-fleet/nav-1/` (`assertions.txt`, `steps.json` with ordered actions, per-action deltas, rendered coordinate assertions, and snapshots). Mutation proof (scratch copy only): making `init()` set `showShells` and `showFinished` to `false` instead of loading stored `shells`/`finished` fails the cold-reopen toggle assertions; the unmodified Fleet passes.

## Gotchas

- On a populated fleet, filtering dims only currently laid-out cards (unmatched closed cards to opacity 0.25); it does not remove them or reveal folded children. Folded children are excluded before the canvas filter runs: folding `t1` then filtering `worker` leaves `card-t2` absent, dims `card-t1` and `card-t3`, and shows no `Nothing matches`. Only a layout with zero nodes shows `Nothing matches`. (`tree.js` `flatten()`'s filter mode, matching agents plus ancestors with folds ignored, is not the canvas path.)
- Filtering shows the filter in the footer after Enter; while typing the footer says `filter: <text>▏  ↵ keep · esc clear`. While filtering, `Esc` clears only the active query; outside filtering, `Esc` clears a committed filter, then selection, then closes Fleet.
- The selected agent is visible as `open-<addr>` replacing `card-<addr>`; assert both the exact open id and the visible card set, not only `run.fleet.sel`.
- `n` visits blocked and errored agents in tree order and wraps; it does not stop at the end or skip error status.
- `Space` only folds when an agent is selected; `Shift-K` only applies to live headless agents; `Enter`/double-click focus only live agents and then close Fleet.
- The harness does not unmount the root after focus/close; start a fresh instance (`startWith`/`reload`/`coldReopen`) or account for the recorded per-action `closeOverlay` call.
- Drag movement starts at 3px (`Math.hypot(dx, dy)`); below that a canvas press/release clears selection and a card press/release acts as a click. `r` resets moved offsets, not `pan`; `0` resets the view home, not moved offsets. Unscoped `0` clears `panned` (and leaves stored `pan` untouched), and warm `reload()` also starts unscoped with `panned=false`, so the overview re-centres at its automatic origin even though stored `pan` remains; moved offsets are reloaded from storage.
- The driver's `wheel(dx, dy)` sends `delta`; `wheelLines(dx, dy)` sends `delta_lines` to cover the legacy fallback (24px per line when `delta.x`/`delta.y` is falsy). Use `wheelLines`, not direct handler invocation, to drive that path.
- Dragging the Fleet window header and dragging files are GPUI/other-mod behavior, not covered; real pointer hit-testing geometry is not covered either.
