# Beads board

`ctrl-shift-b` (or a sidebar bead click) opens the Beads board: two git rows, a filter row, four columns (In progress, Ready, Blocked, Closed) with cards and a detail panel on the right, and a footer with key hints and results. Under 1200px the four columns become four pinned count buttons above one grouped list. The detail panel shows the selected bead's relations, commits, epic progress and markdown text; edits (claim, priority, close with a reason, reopen) go through `bd` one at a time and change the board only after `bd` confirms and the beads are read again.

## Sub-features

- `board-wide`: 1400px board shows git row 1 (repo, branch, changed files, latest subject/age), git row 2 (worktrees, dirty, trouble, agents), filter chips with progress, four columns, cards with priorities/metadata, detail panel for `shop-1` including Description/Design/Acceptance and a linked commit, and the footer key hints.
- `board-narrow`: at 1000px the board shows its four count buttons above one grouped list, a detail panel on the right, and no columns.
- `board-select`: clicking a card selects it, moves the detail panel to it, and updates the action buttons (`Claim` for a ready bead, `Close…`, `Paste into Claude`, `Copy ID` as available).
- `board-claim`: claiming a ready bead writes through the fake `bd`, refreshes, shows `Claimed 2` in the footer and moves it into In progress.
- `board-priority`: pressing `p` then `1` sets priority and shows `2 is now P1` in the footer.
- `board-close-reopen`: `Close…` opens the reason field; `Enter confirm · Esc cancel, the text is kept`; confirming with a reason closes the bead (`Closed 1 · 3 ready`) and the detail shows `Closed because <reason>` and a `Reopen` button; `Reopen` shows `Reopened 1`.
- `board-keys`: `3` jumps the selection to the Blocked column; `Escape` clears a search/menu before closing.
- `board-search`: filling Search filters the columns with `N of M match` headings, shows `No matches` when nothing matches, and selecting a match moves the detail.
- `board-error`: with `bd` failing, the board shows `bd failed`, the error text `database is locked`, and a `Retry` button.
- `board-git-rows`: the board's git rows come from the shared git scanner; the `git` icon and worktree links ask to open the git window.

## How to get to it (user POV)

- Press `ctrl-shift-b`, choose "Beads: board" in the command palette, or click the sidebar's open button/a bead row.
- Click cards to select; use `1`–`4` (columns), `h j k l`/arrows, `/` search, `Tab`/`Enter` detail, `c` claim, `x` close, `p` then `0`–`4` priority, `y` copy, `i` paste, `r` refresh, `?` keys, `Esc` back/close.
- Click the git icon or a worktree link to open the Git window; click a commit row in the detail to open it in Git.

## Driving it with preview-verify

Preconditions:

- A fresh run launched on `--scene beads-board` (or `browser open beads-board` gives a fresh mount), `doctor` passes. Stateful actions mutate the fake `bd` only for the current mounted scene; re-open the scene for a clean fixture.

- **Wide board and detail.** `browser open beads-board`; `browser wait --text "Launch the shop"`. `browser text` shows `shop`, `main`, `1 file changed`, `3 worktrees · 2 dirty`, `search · Codex blocked`, `1 agent working`, `All work`, `3/8`, `Launch the shop`, `2/6`, `Polish the storefront`, `1/1`, `Close epic…`, `Ready only`, `Search`, the four column headings, `Checkout the basket`, `Uncommitted`/`Checkout the basket` detail fields and `Description`/`Design`/`Acceptance`. Capture `browser snapshot --path "artifacts/verify-herdr-beads-git/evidence/$RUN_ID/beads-board.aria.txt"` and `browser screenshot --path "artifacts/verify-herdr-beads-git/evidence/$RUN_ID/beads-board.png"`.
- **Select a ready bead.** With `beads-board` open, `browser click --selector '[data-id="card-shop-2"]'`; `browser wait --text "Index the shelves"` and a `browser eval` of `[data-id="detail"]` text includes `shop-2 Index the shelves`, `Ready`, `Claim`, `Close…`, `Commits 1` and `Search finds an aisle by name.` Capture snapshot/screenshot.
- **Claim.** While `shop-2` is selected, `browser click --role button --name "Claim"`; `browser wait --text "Claimed 2"` and `browser wait --text "In progress 2"`. A `browser eval` of footer `[data-id="result"]` is `Claimed 2` and the detail status reads `In progress for`; the block count in In progress is now 2. Capture snapshot/screenshot and `inspect --out` showing the updated `/state` text.
- **Priority.** From a fresh `beads-board`, click `[data-id="card-shop-2"]`, press `browser key p` then `browser key 1`; `browser eval` of `[data-id="result"]` returns `2 is now P1` and the detail priority cell P1 is selected. Capture the eval and screenshot.
- **Close with a reason, then reopen.** From a fresh `beads-board` (selected `shop-1`), `browser click --role button --name "Close…"`; `browser wait --text "Confirm close"` and the footer hint shows `Enter confirm · Esc cancel, the text is kept`. Run `browser fill --placeholder "What was done" --value "Ready in the shop"`, then `browser click --role button --name "Confirm close"`; `browser wait --text "Closed 1"`; `browser eval` of `[data-id="result"]` returns `Closed 1 · 3 ready`, and the detail now shows `Closed`, `Closed because`, `Ready in the shop` and a `Reopen` button. Click `browser click --role button --name "Reopen"`; `browser wait --text "Reopened 1"` and the detail shows `In progress` again. Capture snapshot/screenshot/eval and `inspect --out`.
- **Columns by key.** From a fresh `beads-board`, press `browser key 3`; the selection jumps to the first Blocked bead; `browser eval 'document.querySelector("[data-id=detail]").innerText.replace(/\\s+/g," ").slice(0,80)'` includes `shop-3 Fix the checkout total` and `Blocked`. Capture the snapshot and screenshot.
- **Search filters in place.** From a fresh `beads-board`, `browser fill --selector '[data-id="search"] input' --value "policy"`; `browser wait --text "1 of 2"`; `browser text` shows `In progress 0 of 1`, `0 of 1 match`, `Ready 0 of 2`, `0 of 2 match`, `Blocked 1 of 2`, `Write the returns policy`, `Closed 0 of 3`, `0 of 3 match`, and the detail panel moves to `shop-4 Write the returns policy`. Capture snapshot/screenshot/eval.
- **Narrow board.** `browser open beads-board-narrow`; `browser wait --text "Ready only"`. `browser text` shows the four count buttons with counts (no four column headings) and the stacked list includes `Checkout the basket`; `browser eval` confirms there is no `[data-id="list-run"]` (columns) and there is `[data-id="stack"]`. Capture snapshot/screenshot.
- **`bd` refusing.** `browser open beads-board-error`; `browser wait --text "database is locked"`. `browser text` shows `bd failed`, `database is locked`, and `Retry`. Capture snapshot/screenshot and `inspect --out`.
- **Git rows and links.** On `beads-board`, `browser click --selector '[data-id="worktrees"]'` or `browser click --role button --name "Open Git"` asks to open the git window; in the preview the `git` icon (`[data-id="git"]`) moves to the `git-window` scene (`browser wait --text "All 3"`). Capture the URL/screenshot after the move. A bead detail's linked commit row is `[data-id="commit-<hash>"]` and opens Git at that commit.

## Gotchas

- The fake `bd` is per mounted scene; Claim/Close/priority/reopen mutate it in memory. `browser open beads-board` remounts the fixture (fresh state), while clicking inside keeps the mutations. Never use an earlier scene's mutated counts as a baseline for a new journey unless intended.
- The footer result lives in `[data-id="result"]`; visible text can include the result from a prior action. Prefer `browser eval` on that element for exact result strings (`Claimed 2`, `2 is now P1`, `Closed 1 · 3 ready`, `Reopened 1`).
- Search keeps the board's columns and dims/filters them; counts read `N of M match` per column (including zeros). The selected bead can change to a matching bead (e.g. `shop-4` for `policy`), which moves the detail panel.
- The narrow form is chosen by `size.width < 1200`; use `beads-board-narrow` rather than trying to resize the preview page. The preview stage is a fixed scene size; the page's outer browser viewport does not change the mod's size.
- Closing the design board with its `✕` calls `closeBoard`/`closeOverlay`; in the preview the mounted view then reports it closed (`/state` `closed: true`) and the stage shows the closed notice; reload the scene to reopen. The preview's `openTargets` scene switch (sidebar → board, board git icon → git window) is a stand-in for Herdr's `mod.open`/`openOverlay`, not proof of the real host path.
- Diffs, hunk viewing and blame are out of scope for this mod; do not look for them.
