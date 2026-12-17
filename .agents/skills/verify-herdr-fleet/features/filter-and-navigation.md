# Filter and navigation

Fleet is keyboard- and mouse-drivable: `/` filters the fleet by dimming unmatched cards, `s`/`f` toggle shell and finished terminals, `n` jumps to the next blocked agent, arrows/Tab move selection, Enter focuses, `Space` folds, `p` peeks, `Shift-K` gives a headless agent a pane, and the canvas pans, drags cards, resets layout and closes.

## Sub-features

- `nav-filter` opens the filter with `/`, appends typed characters and removes them with Backspace; unmatched closed cards dim to opacity 0.25 while remaining in a populated layout; `Nothing matches "<query>".` appears only when the layout has zero nodes.
- `nav-filter-commit` commits the filter with Enter (footer shows `/ <query>`), clears it with `Esc`, and treats `Esc` as a ladder (filter → selection → close).
- `nav-toggles` toggles shells with `s` and every finished terminal with `f`; both persist in storage and update the footer hint.
- `nav-blocked` jumps to the next blocked or errored agent with `n`.
- `nav-keys` selects with arrows/`h`/`j`/`k`/`l`, cycles with `Tab`/`Shift-Tab`, focuses with `Enter` or a double-click, peeks with `p`, keeps a headless agent with `Shift-K`, and folds/unfolds with `Space`.
- `nav-mouse` clears selection on an empty-canvas click, pans with the wheel or empty-canvas drag, drags cards to move them, and resets moved cards with `r` and the view home with `0`.
- `nav-close` closes Fleet with the header close button (`fleet-close`) or `Esc` with nothing else open.
- `nav-empty` keeps the canvas empty state and filter no-match message accurate on an empty fleet.

## How to get to it (user POV)

- Open Fleet (`ctrl-shift-a` or palette "Fleet: agents, sub-agents and their messages").
- Use keys on the Fleet canvas: `/`, `s`, `f`, `n`, arrows/`h j k l`, `Tab`/`Shift-Tab`, `Enter`, `p`, `Shift-K`, `Space`, `z`, `[`/`]`, `r`, `0`, `Esc`.
- Use the mouse: click cards, double-click a card to focus, drag cards or empty canvas, scroll to pan, click the close `✕`.

## Driving it with the Fleet driver

Preconditions:

- `doctor` passes.
- Fixture `overview` at 1100×700 (has `t1` working, `t2` blocked headless, `t3` idle, shell `t9`, space `scratch`).
- Fresh Fleet per group unless persisted state is the subject.

- **Filter.** Run `node .agents/skills/verify-herdr-fleet/drive.mjs run filterAndNavigation --run-id nav-1`. Press `/`, type `worker`; assert `card-t1` and `card-t3` outer styles have `opacity: 0.25`, `card-t2` is not dimmed, and `Nothing matches` is absent. Backspace leaves `worke`; Enter commits (`filtering` false, filter `worke`, footer `/ worke`); `Esc` clears the filter. On the `empty` fixture, `/` + type shows `Nothing matches "x".`.
- **Toggles.** `s` makes `card-t9` appear, sets storage `shells` to `true` and footer `shells on`; `s` again hides it; `f` sets storage `finished` to `true` and footer `finished on`.
- **Blocked jump and selection.** `n` selects `t2`; `Tab` moves to another agent; `Shift-Tab` returns to `t2`; `p` dispatches `terminal.peek {terminal:"t2"}`; `Shift-K` dispatches `terminal.keep {terminal:"t2"}`; `Space` adds `t2` to storage `folded`; selecting `t1` and pressing `Space` folds `t1` (`t1` in storage `folded`).
- **Mouse and close.** Double-click `card-t3` dispatches `agent.focus {terminal:"t3"}` and closes Fleet; clicking `fleet-close` adds another `closeOverlay` call; clicking the empty canvas clears selection; `wheel(40, 30)` persists `pan`; dragging `card-t1` persists its `moved` offset; `r` resets `moved` to `{}`.
- **Proof.** Artifacts in `artifacts/verify-herdr-fleet/nav-1/` (`assertions.txt`, `steps.json` with actions/effects/snapshots).

## Gotchas

- On a populated fleet, filtering dims unmatched closed cards; it does not remove them. Only an empty layout shows `Nothing matches`.
- Filtering ignores folds and shows the filter in the footer after Enter; while typing the footer says `filter: <text>▏  ↵ keep · esc clear`.
- `Space` only folds when an agent is selected; `Shift-K` only applies to live headless agents; `Enter`/double-click focus only live agents and then close Fleet.
- The harness does not unmount the root after focus/close; start a fresh instance or account for the recorded `closeOverlay` call.
- `r` resets moved offsets, not `pan`; `0` resets the view (pan/home), not moved offsets.
- Dragging the Fleet window header and dragging files are GPUI/other-mod behavior, not covered; real pointer hit-testing geometry is not covered either.
