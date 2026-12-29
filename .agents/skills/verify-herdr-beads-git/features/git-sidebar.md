# Git sidebar

The Git section of the minimal layout's sidebar shows one exact checkout. Closed, its strip gives the branch, state (`1 changed`, conflicts, operation or clean), repo/base line and latest subject with age, plus a chevron toggle. Opened, its body adds the worktrees shortcut, the status card with changed files and +/- counts, focusable agents, three recent commits with Show more (up to six), and remote details when an upstream exists. Under 160px it collapses to a 44px rail showing the branch glyph, a status mark and a hover card with the same summary.

## Sub-features

- `git-strip-closed`: the closed strip shows `main`, `1 changed`, the repo/base/subject line (`shop · Base main · Round prices to the penny · 3h`) and does not show the body (`Recent` absent).
- `git-strip-toggle`: clicking `[data-id="git-strip"]` opens the body (`Recent` present) and clicking it again closes it (`Recent` absent).
- `git-sidebar-body`: the opened 248px section shows `3 worktrees · 1 blocked · 2 dirty`, `1 file changed` with `+1`, a `Changes 1` group with `M a.txt +1`, the agent row `Claude Claude Code working`, `Recent` with `Round prices to the penny`, `Merge branch 'cart'`, `Add the cart`, `Show more`, and `Remote details ›`.
- `git-rail`: at 44px the rail shows the branch icon and status mark `1`; hovering reveals the hover card with the strip and `3 worktrees · 1 blocked · 2 dirty ›`.
- `git-sidebar-open-window`: clicking the worktrees shortcut asks to open the git window; in the preview it moves to the `git-window` scene.

## How to get to it (user POV)

- Look at the minimal layout's sidebar with the Git section shown for the focused repo.
- Click the strip (or press Enter/Space on the rail button when focused) to open or close the body.
- Hover or focus the 44px rail cell to see the popover; click the worktrees row to open the Git window.

## Driving it with preview-verify

Preconditions:

- A fresh run launched on `--scene git-sidebar` (or switch with `browser open git-sidebar`), `doctor` passes.

- **Closed strip.** `browser open git-sidebar-closed`; `browser wait --text "1 changed"` and `browser wait --text "Recent" --absent`. `browser text` includes `main`, `shop · Base main · Round prices to the penny · 3h`. Capture `browser snapshot --path "artifacts/verify-herdr-beads-git/evidence/$RUN_ID/git-sidebar-closed.aria.txt"` and `browser screenshot --path "artifacts/verify-herdr-beads-git/evidence/$RUN_ID/git-sidebar-closed.png"`.
- **Open/close toggle.** With `git-sidebar-closed` open, `browser click --selector '[data-id="git-strip"]'`; `browser wait --text "Recent"`. Click `[data-id="git-strip"]` again; `browser wait --text "Recent" --absent`. Capture the opened snapshot/screenshot and the closed state after the second click.
- **Opened body.** `browser open git-sidebar`; `browser wait --text "Remote details"`. `browser text` shows `3 worktrees · 1 blocked · 2 dirty`, `1 file changed`, `+1`, `Changes 1`, `a.txt`, `Claude Code`, `working`, `Recent`, `Round prices to the penny`, `Merge branch 'cart'`, `Add the cart`, `Show more`, `Remote details ›`. Capture `browser snapshot --path ".../git-sidebar.aria.txt"` and `browser screenshot --path ".../git-sidebar.png"`.
- **Show more.** With `git-sidebar` open, `browser click --role button --name "Show more"`; `browser text` shows the six recent commits (including `Open the shop`) and `Show less`. Capture the state after the click.
- **Rail hover card.** `browser open git-sidebar-rail`; `browser wait --text "3 worktrees · 1 blocked · 2 dirty" --absent` (the hover card is hidden). Run `browser hover --selector '[data-id="git-rail"]'`; `browser wait --text "3 worktrees · 1 blocked · 2 dirty"` and `browser text` includes the strip summary (`main`, `1 changed`, `shop · Base main · Round prices to the penny · 3h`). Capture snapshot/screenshot while hovering.
- **Open the git window.** From `git-sidebar`, `browser click --selector '[data-id="worktrees"]'`; `browser wait --text "All 3"` and `browser url` shows `scene=git-window`. Capture the URL and screenshot after the move; save `inspect --out` for the resulting preview `/state`.

## Gotchas

- The opened body is toggled by the mod's `open` localStorage value; the `git-sidebar` scene simulates the opened state by clicking the strip once during mount. `git-sidebar-closed` starts closed. Re-opening a scene remounts it fresh.
- The 44px rail's hover card is only `display`-visible while the pointer is over `[data-id="git-rail"]`; `browser text`/`wait` cannot see its text before `browser hover`. The preview has no hover-leave, so re-open the scene for the hidden baseline.
- `Show more` changes the recent list from three to six commits and the button text to `Show less`; the fixture has more than three recent commits (`Round prices to the penny`, `Merge branch 'cart'`, `Add the cart`, `Index the shelves (shop-2)`, `Checkout the basket (shop-1)`, `Open the shop`).
- The preview's move to `git-window` after the worktrees shortcut is a stand-in for `run("mod.open", { name: "git" })`; it does not prove Herdr's real window-open path.
- `Remote details ›` is present because the fixture pushes `main` to a local bare origin; a repo with no upstream omits it.
