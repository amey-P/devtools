# Beads sidebar

The Beads section in the minimal layout's sidebar shows the focused repo's beads (`Beads 3/8` and an open button, then In progress, Ready and Blocked groups). At 248px it shows rows and a foldable Blocked group; under 160px it becomes a 44px icon rail with group counts, a red P0 mark and hover cards; under 220px of height it shows three group links. A repo without beads shows one line, and clicking a bead opens it on the board.

## Sub-features

- `beads-sidebar-groups`: 248px section shows `Beads`, closed/total (`3/8`), In progress/Ready/Blocked headings with counts, bead titles and metadata (`for 12m`, `Waits on 1, in progress`, `P0`, `P1`, `P2`).
- `beads-sidebar-fold`: the Blocked heading toggles its body height between its natural height and 0.
- `beads-sidebar-rail`: 44px rail shows the three group cells with counts, a `P0` mark under a group that has one, and a hover card listing that group's beads.
- `beads-sidebar-short`: height under 220px shows the three group links (`In progress`, `Ready`, `Blocked`) with counts and no bead rows.
- `beads-sidebar-empty`: a repo with no beads shows `No beads here`.
- `beads-sidebar-open`: clicking a bead row asks to open the board; in the preview this moves to the `beads-board` scene.

## How to get to it (user POV)

- Look at the minimal layout's sidebar with a repo that has `.beads` (sidebar width 248, 420 or 44; height may be short).
- Click the Blocked heading to fold or unfold it; click a rail cell on hover to see its list; click a bead row or the open button to open the board.
- Select a repo without `.beads` to see the one-line empty state.

## Driving it with preview-verify

Preconditions:

- A fresh run launched on `--scene beads-sidebar` (or switch with `browser open beads-sidebar`), `doctor` passes.

- **Full sidebar.** `browser open beads-sidebar`; `browser wait --text "Beads"`. `browser text` shows `3/8`, `In progress`, `Ready`, `Blocked`, `Checkout the basket`, `Index the shelves`, `Announce the opening`, `Fix the checkout total`, `Write the returns policy`, `for 12m`, `Waits on 1, in progress`, `P0`. Capture `browser snapshot --path "artifacts/verify-herdr-beads-git/evidence/$RUN_ID/beads-sidebar.aria.txt"` and `browser screenshot --path "artifacts/verify-herdr-beads-git/evidence/$RUN_ID/beads-sidebar.png"`.
- **Folding Blocked.** With `beads-sidebar` open, `browser eval 'getComputedStyle(document.querySelector("[data-id=fold-body]")).height'` returns `"92px"`. Run `browser click --selector '[data-id="fold"]'`; the same eval returns `"0px"`. Click `[data-id="fold"]` again; the height returns to `"92px"`. Capture the folded screenshot and eval output with `--path`.
- **Rail and hover card.** `browser open beads-sidebar-rail`; `browser wait --text "Index the shelves" --absent` (the hover card is hidden). Run `browser hover --role button --name "Ready"`; `browser wait --text "Index the shelves"` and a `browser text` now lists the Ready beads in the hover card. The rail also shows counts `1`, `2`, `2` and `P0` under Blocked. Capture snapshot/screenshot/eval proof.
- **Short form.** `browser open beads-sidebar-short`; `browser wait --text "Blocked"` and `browser wait --text "Checkout the basket" --absent`. The text has the three group links with counts and a chevron (`In progress 1`, `Ready 2`, `Blocked 2`).
- **No beads.** `browser open beads-sidebar-empty`; `browser wait --text "No beads here"`. Snapshot and screenshot for the one-line state.
- **Open the board from a bead.** `browser open beads-sidebar`; `browser click --selector '[data-id="side-ready-shop-2"]'`; `browser wait --text "Launch the shop"` and `browser url` shows `scene=beads-board`. Capture the board screenshot and `inspect --out` after the click.

## Gotchas

- The sidebar's Blocked fold keeps its rows in the DOM inside a height-0 overflow-hidden body; `browser wait --text ... --absent` cannot see a folded row. Assert the folded geometry with `browser eval` on `[data-id=fold-body]` (`getComputedStyle(...).height === "0px"`), and use `browser snapshot`/screenshot for the visual proof.
- The rail's HoverCard content is `display:none` until the trigger is hovered (`browser hover`), so `browser text`/`wait` see the group's bead titles only while hovering. Move the pointer away only if you need the hidden baseline; the preview sends no hover-leave, so re-open the scene for a fresh baseline.
- The 248px sidebar starts with Blocked unfolded (`folded` false) and natural height 92px for two blocked rows; row text order in `browser text` is DOM order.
- In the preview, clicking a bead row or the open button runs the real `mod.open` request and the preview moves to `beads-board` (fresh mount with the default selection `shop-1`, not the bead clicked). That scene move is a preview convenience, not proof of Herdr's own window-opening behavior.
- The sidebar shows no git facts; do not claim the git rows from the board appear here.
