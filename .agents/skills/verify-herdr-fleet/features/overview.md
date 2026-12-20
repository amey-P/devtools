# Overview canvas

Fleet opens on one canvas showing every agent and sub-agent as a card, its spaces as faint washed areas, and solid arrows from each parent to its children, with a header of counts, a separate legend row below the canvas, and an empty state when there are no agents. When the fleet does not fit the window, Fleet switches to one space at a time instead of squeezing the overview.

## Sub-features

- `overview-empty` shows `No agents yet. They show up here when they report their status.` when there are no agents; on an empty fleet `fleet-mode` and `z` are no-ops and the footer stays `Overview` and `Auto` without writing `mode`; `fleet-next` is disabled (no click handler or tab stop, tooltip `No blocked or errored agents`) whenever no agent is blocked or errored. When no cards render only because shells or finished terminals are hidden it shows `No agents shown · N shell hidden` / `No agents shown · N finished hidden` with clickable `empty-show-shells` and `empty-show-finished` controls (key hints `(s)`/`(f)`, 28px buttons with role/label/tab stop); a filter with no matches shows `Nothing matches "<query>".` constrained to the canvas width (`max_w <= canvasW - 48`, wrapping text whose tooltip carries the full copy) and hides tiles; a whitespace-only query is treated as no filter (neutral empty copy, no `Nothing matches`, no committed pill).
- `overview-cards` shows state, name and address, task, tags and last-hour activity with status and duration. A focused agent has a short bar. A selected tile opens its dossier.
- `overview-counts` shows Fleet, blocked, working and done in priority order. The secondary run includes live, idle, unknown, headless, messages in 30 minutes and ended counts. Check the overflow tooltip for omitted counts.
- `overview-spaces` shows the space name, total count, blocked count and branch. Machine prefixes distinguish remote spaces. Empty space names appear in the info row.
- `overview-arrows` paints a solid parent-to-child path with an arrowhead at the child edge for each parent/child link: a cubic curve normally, or wrapped down/across a column trunk/down/right elbows when a dense fan exceeds four children; message and cross-space stub paths are dashed `[4,3]` curves. In a scoped space the block layout wraps dense fans and wide rows into fewer columns (down to one) so the fan fits the scoped canvas width at 620/520 without overlaps and with valid trunked parent links (`denseFan` at 870×610 resolves to a 684px scoped canvas (`870 - 184` rail), 620×320 to 434px and 520×300 to 334px, and all place every card inside the canvas).
- `overview-autoscope` uses the closed layout for strict fit. At 870×610 denseFan scopes, while the small overview at 1100×700 fits. Opening an agent does not flip the mode. Click All spaces to pin the overview.
- `overview-resize` reacts to `on_size_change` in both directions: a smaller window switches from overview to one space, and growing back to fit returns to the unscoped overview without writing view storage.

## How to get to it (user POV)

- Press `ctrl-shift-a` in Herdr, or run the palette entry "Fleet: agents, sub-agents and their messages".
- Run `herdr-app do mod.open '{"name":"fleet"}'` (toggles the window).
- Resize the Herdr window or zoom the app while Fleet is open.
- Use the footer controls (`fleet-filter`, `fleet-next`, `fleet-shells`, `fleet-finished`, `fleet-home`, `fleet-relayout`, `fleet-mode`, `fleet-help`) or the keys listed in `?` help.

## Driving it with the Fleet driver

Preconditions:

- `doctor` passes.
- Fixtures: `empty` for the empty state, `overview` for cards/spaces/arrows (contains `t1` working in `web`, headless blocked `t2` under `t1`, idle `t3` in `docs`, shell `t9` hidden by default, empty space `scratch`). The hidden-shells/finished empty copy uses `overview` with only hidden terminals in `filterAndNavigation`.
- Run from the repo root.

- **Empty state.** Start the `empty` fixture. Run `node .agents/skills/verify-herdr-fleet/drive.mjs run overview --run-id <id>`. `steps.json` step 1 asserts the `No agents yet…` text, no `card-t1`, and after `/` then typing `x`, `Nothing matches "x".`. It also asserts `fleet-mode` and `z` leave `mode: "auto"`, no stored `mode`, and footer `Overview` and `Auto` (never `Pinned`), and `fleet-next` carries `disabled: true`, no click handler and tooltip `No blocked or errored agents`.
- **Cards and tags.** At 1100×700 on `overview`, find `card-t1`, `card-t2` and `card-t3`. The shell `card-t9` is hidden. Check `opus` and the blocked child’s `Permission · sonnet · +1 more` with tooltip `More tags: Headless`.
- **Card footer and address fit.** Use a full hour of activity. Fold and unfold t1. Check that the spark adapts to the hidden count and duration, returning to 16 cells when unfolded. The 222px content width must accommodate the status and tooltip. A long remote address truncates with its full tooltip and leaves at least 48px for the name.
- **Header counts.** At 1100×700 assert `Fleet 1 blocked 1 working 0 done`, `3 live` and `1 headless`. Check `header-overflow` for the full breakdown when the secondary run collapses.
- **Spaces and arrows.** Check both area labels, `web 2 1 main`, SVG branch and blocked marks, a cubic parent stroke and the accessible note `Empty spaces: scratch` in `fleet-legend`.
- **Exact topology and arrow geometry (dossier scenario).** Run the `dossier` scenario for `remoteUnplaced` (1400×900 overview and 640×360 scoped rail) and `denseFan` (1400×900). Assert qualified ids (`card-pi/t7`, `card-pi/t8`, `go-pi/t8-pi/t7`), exact area/rail counts and membership for local, remote and unplaced spaces with SVG-icon-only labels (`web 1 main`, `pi · box 2 1 remote-main`), machine-prefixed rail rows (`pi · box`, tooltip `pi · box / remote-main`, accessible label `Space pi · box, 2 agents, 1 blocked`), solid width-1.25 parent cubics and wrapped elbows with exact endpoints and arrowhead triangles, and dashed `[4,3]` inbound/outbound stub curves with arrowheads at the local card or chip end. See `features/dossier.md` for the exact steps and mutation proof.
- **Strict fit boundary.** `denseFan` at 870×610 (once scoped its canvas is 684px wide after the 184px rail) must not stay in the unscoped auto overview: `graph.test.mjs` asserts `layoutCanvas(...).fits === false` at the closed view height and that closed areas exceed the view; a small `overview` at 1100×700 still reports `fits:true`, and opening a card keeps `fits` from the closed layout. `graph.test.mjs` also asserts `layoutSpace` places every card of `denseFan` inside widths 684, 434 and 334 with no overlaps and valid trunked parent links (two columns at 684, one column at 434/334).
- **Automatic scoping.** Resize to 520×300. Check `fleet-rail`, both space rows, and the mode tooltip for one space with Auto. Grow back to 1100×700. Expect both areas and all three agents, Overview and Auto, with no view storage changes.
- **Proof.** Run `node .agents/skills/verify-herdr-fleet/drive.mjs run overview --run-id overview-1`; exit `0`, `artifacts/verify-herdr-fleet/overview-1/assertions.txt` all `PASS`, `steps.json` holds the actions and snapshots.

## Gotchas

- The shell card `t9` is intentionally hidden until `s` turns shells on; its absence is not a failure. When every terminal is hidden this way, Fleet shows `No agents shown · … hidden` with `empty-show-shells` / `empty-show-finished` show controls instead of `No agents yet…`.
- SVG icons contribute no text. The mode and Auto or Pinned indicator are separate elements. Below 640px the mode button reads `z` and its tooltip names the view.
- A matching filter leaves all tiles interactive. Readable text retains contrast while the nonmatching state mark, picture, spark and tag treatment fade.
- The 28px info row sits below the canvas and above the footer. It contains edge keys, the focus marker, empty spaces and capture status.
- The `+N more` status includes a full accessible breakdown. The header drops the clock before machine names. The machine summary `+M` lists every machine and state in its tooltip.
- The selected open card tile uses `group` role instead of `button` so its dossier controls are not nested in a button; closed and fading previous tiles use `button` role with `aria_selected: false`, and a closed card has both press/release and click activation. Inactive opacity-0 dossier controls are disabled with no button role, label, tab stop or click handler. Card tiles declare a 2px tile border with an inset summary so their focus border is drawable; every tab stop declares exactly one `tab_index` and a visible `focus` style, with tab order header -> canvas -> footer in the unscoped overview and header -> rail -> canvas -> footer when scoped (asserted in `filterAndNavigation`).
- The harness proves Fleet's tree/handler behavior and the route/fill ops handed to `paint_path`, not GPUI's final rasterization; pixel placement, font rendering and clipping are not covered. Exact endpoints, arrowheads, trunks and dash patterns are asserted by the `dossier` scenario from frame-scoped paint ops.
- At 400, 420 and 440 logical pixels, the rail narrows to leave 274px for a closed card and parent connector. Verify the plane offset and card width together. The scoped dossier uses the same canvas width minus 24px.
