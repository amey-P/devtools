# Overview canvas

Fleet opens on one canvas showing every agent and sub-agent as a card, its spaces as faint washed areas, and solid arrows from each parent to its children, with a header of counts and an empty state when there are no agents. When the fleet does not fit the window, Fleet switches to one space at a time instead of squeezing the overview.

## Sub-features

- `overview-empty` shows `No agents yet. They show up here when they report their status.` when there are no agents; when no cards render only because shells or finished terminals are hidden it shows `No agents shown · N shell hidden` / `No agents shown · N finished hidden` with clickable `empty-show-shells` and `empty-show-finished` controls (key hints `(s)`/`(f)`, 24px buttons with role/label/tab stop); a filter with no matches shows `Nothing matches "<query>".` and hides tiles.
- `overview-cards` draws a card per shown agent with its SVG state glyph, name, address, status line, tags (headless, role, model, tab, machine, ended) and a last-hour sparkline; truncating names, now lines, template tags and area branches carry full-text tooltips; cards expose button role, accessible name, `aria_selected` and a tab stop, and use the readable 11/12/13/14/16 type scale.
- `overview-counts` shows `FLEET` and the live, blocked, working, headless and messages-in-30m counts in the header, plus machine status and the clock. Below 760 logical px secondary counters (`DONE`, `IDLE`, `UNKNOWN`, `HEADLESS`, `MSGS`, `ENDED`) collapse into a `header-overflow` `+N` control whose tooltip lists them all and are omitted from the header text; at 520 and 620 the header still keeps `FLEET`, `LIVE`, `BLOCKED`, `WORKING`, machine status, clock and the 24px `fleet-close` button.
- `overview-spaces` draws each space as a washed area with its name, exact agent count, blocked count and branch; remote machines prefix their spaces and UNPLACED groups with the machine name, and empty spaces sit in the bottom-left `empty-spaces` tray as chips with stable id `empty-space:<space id>` (for example `empty-space:space:s3`). The blocked mark, branch mark, rollup glyph and selection chevron are SVG icons (`mods/fleet/icons/*.svg`), not text glyphs: normalized area text is only the tracked name, counts and branch word (for example `W E B 1 main`, `P I · B O X 2 1 remote-main`); the empty chip uses the 12px small type size.
- `overview-arrows` paints a solid parent-to-child path with an arrowhead at the child edge for each parent/child link: a cubic curve normally, or wrapped down/across a column trunk/down/right elbows when a dense fan exceeds four children; message and cross-space stub paths are dashed `[4,3]` curves.
- `overview-autoscope` shows a space rail instead of the whole overview when the fleet cannot fit the window. The rail starts with a `rail-overview` row (chevron-left SVG icon, text `overview`, tooltip `Show all spaces (z)`, 24px target, button role/label/tab stop): clicking it sets pinned `overview` mode and persists `mode: "overview"` even when the overview does not fit; `z` returns to automatic scoping.
- `overview-resize` reacts to `on_size_change` in both directions: a smaller window switches from overview to one space, and growing back to fit returns to the unscoped overview without writing view storage.

## How to get to it (user POV)

- Press `ctrl-shift-a` in Herdr, or run the palette entry "Fleet: agents, sub-agents and their messages".
- Run `herdr-app do mod.open '{"name":"fleet"}'` (toggles the window).
- Resize the Herdr window or zoom the app while Fleet is open.
- Use the footer controls (`fleet-home`, `fleet-mode`, `fleet-shells`, `fleet-finished`, `fleet-help`) or the keys listed in `?` help.

## Driving it with the Fleet driver

Preconditions:

- `doctor` passes.
- Fixtures: `empty` for the empty state, `overview` for cards/spaces/arrows (contains `t1` working in `web`, headless blocked `t2` under `t1`, idle `t3` in `docs`, shell `t9` hidden by default, empty space `scratch`). The hidden-shells/finished empty copy uses `overview` with only hidden terminals in `filterAndNavigation`.
- Run from the repo root.

- **Empty state.** Start the `empty` fixture. Run `node .agents/skills/verify-herdr-fleet/drive.mjs run overview --run-id <id>`. `steps.json` step 1 asserts the `No agents yet…` text, no `card-t1`, and after `/` then typing `x`, `Nothing matches "x".`.
- **Cards and tags.** With the `overview` fixture at 1100×700, assert `card-t1`, `card-t2`, `card-t3` exist and `card-t9` does not (shells off). The card text carries plain tags `HEADLESS` on `t2` and `OPUS` on `t1`. Typography stays on the readable scale (no explicit text size below 11; 11/12/13/14 present).
- **Header counts.** Assert normalized header text contains `F L E E T`, `03 L I V E`, `01 B L O C K E D`, `01 H E A D L E S S`. Narrow-header priority and the `+N` overflow tooltip are asserted in `filterAndNavigation`.
- **Spaces and arrows.** Assert `area-space:s1` and `area-space:s2` exist; the `s1` label text starts with `W E B `, ends with `main` and contains no text glyph markers (`▲`, `○`, `▸`, `◂`, `⎇`), and its branch/blocked marks are SVG icons (`branch.svg`, `status-blocked.svg`). Assert at least one painted stroke path includes a cubic Bezier (a parent curve). Assert the empty-space tray `empty-spaces` is positioned at `left: 14`, `bottom: 8`, `gap: 8` and contains the chip `empty-space:space:s3` as its child with exact text `scratch` and chip styles (`px: 7`, `h: 18`, `rounded: 9`, `border: 1`, `text_size: 12`, background/border/text colors).
- **Exact topology and arrow geometry (dossier scenario).** Run the `dossier` scenario for `remoteUnplaced` (1400×900 overview and 640×360 scoped rail) and `denseFan` (1400×900). Assert qualified ids (`card-pi/t7`, `card-pi/t8`, `go-pi/t8-pi/t7`), exact area/rail counts and membership for local, remote and unplaced spaces with SVG-icon-only labels (`W E B 1 main`, `P I · B O X 2 1 remote-main`), solid width-1.25 parent cubics and wrapped elbows with exact endpoints and arrowhead triangles, and dashed `[4,3]` inbound/outbound stub curves with arrowheads at the local card or chip end. See `features/dossier.md` for the exact steps and mutation proof.
- **Automatic scoping and resize back.** Resize to 520×300 with `resize(520, 300)`. `fleet-rail`, `rail-space:s1` and `rail-space:s2` appear and the footer shows `SPACE` (normalized). Then resize back with `resize(1100, 700)`: `fleet-rail` disappears, `area-space:s1`/`area-space:s2` and `card-t1`/`card-t2`/`card-t3` return, the footer shows `OVERVIEW · AUTO`, and no view storage (`space`, `mode`, `spacePans`, `pan`) is written by the resize-back action (only `history` may change). An `on_size_change` that ignores size increases fails this assertion.
- **Proof.** Run `node .agents/skills/verify-herdr-fleet/drive.mjs run overview --run-id overview-1`; exit `0`, `artifacts/verify-herdr-fleet/overview-1/assertions.txt` all `PASS`, `steps.json` holds the actions and snapshots.

## Gotchas

- The shell card `t9` is intentionally hidden until `s` turns shells on; its absence is not a failure. When every terminal is hidden this way, Fleet shows `No agents shown · … hidden` with `empty-show-shells` / `empty-show-finished` show controls instead of `No agents yet…`.
- Header/footer labels use tracking (hair spaces, U+200A); compare normalized text, not raw snapshots. SVG icons contribute no text, so normalized labels must not contain `⎇`, `▲`, `○`, `▸` or `◂`; the rail selection is shown by weight/bg/`aria_selected`, not a text marker.
- On a populated fleet with matches, filtering dims unmatched closed cards to opacity 0.25; when the query matches no agent in the search scope (the whole fleet in scoped view) Fleet hides tiles/areas/edges and shows `Nothing matches "<query>".`. Matching a hidden folded descendant auto-unfolds its ancestors at render level (stored `folded` is preserved) and clears when the filter clears. See `filter-and-navigation.md`.
- Narrow headers deliberately collapse secondary counters into `header-overflow` `+N` with the full list in its tooltip; the primary counts and right controls stay visible at 520/620.
- The harness proves Fleet's tree/handler behavior and the route/fill ops handed to `paint_path`, not GPUI's final rasterization; pixel placement, font rendering and clipping are not covered. Exact endpoints, arrowheads, trunks and dash patterns are asserted by the `dossier` scenario from frame-scoped paint ops.
- Live-window rendering and the global shortcut/palette binding are unverified by this harness. Dossier max-height/scroll declarations are covered in `dossier.md`; real GPUI scrolling and paint remain unverified.
