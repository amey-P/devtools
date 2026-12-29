# Bead + git verification map

This directory is the maintained source for previewing and verifying the bead+git view: `herdr-beads` (sidebar section and board window) and `herdr-git` (sidebar section and graph window). The surface is the live browser preview (`scripts/harness/preview.mjs`) rendered from the real mods through `scripts/harness/host.mjs`, driven by `.agents/skills/verify-herdr-beads-git/scripts/preview-verify.mjs`. Read this index and the matching feature file before driving anything.

## Baseline preconditions

- Work from the repo root (`agentctl/`). Export a unique `RUN_ID` and launch an isolated preview:
  ```sh
  export RUN_ID="beads-git-verify-$(date +%Y%m%d-%H%M%S)-$$"
  node .agents/skills/verify-herdr-beads-git/scripts/preview-verify.mjs --run-id "$RUN_ID" launch --scene beads-board
  node .agents/skills/verify-herdr-beads-git/scripts/preview-verify.mjs --run-id "$RUN_ID" doctor
  ```
  Require `doctor: ok (12 checks)` before driving anything. Never reuse a live `RUN_ID`.
- `launch` starts `scripts/harness/preview.mjs` on its own free `127.0.0.1` port with the invented fixture `.agents/skills/verify-herdr-beads-git/fixtures/beads-git.mjs`; runtime scratch is `$TMPDIR/verify-herdr-beads-git-$RUN_ID`, evidence is `artifacts/verify-herdr-beads-git/evidence/$RUN_ID/`, and `launch.txt` records the origin, PID, scene, theme and commit.
- Fixture data is invented: a `shop` repo with three worktrees (`shop` on `main` with a dirty file, `search` on `search` with a dirty file and a blocked Codex agent, `docs` clean), an unlanded `bead/shop-1` branch with a linked commit, a stash, a bare origin, and two agents. Beads: `shop-e`/`shop-p` goals; `shop-1` (in progress, P1, linked commit), `shop-2` and `shop-9` ready, `shop-3` (P0) and `shop-4` blocked, `shop-5`/`shop-6`/`shop-p.1` closed.
- Scenes (`scenes` lists them from the running server):

  | Scene | Size | Shows |
  |---|---|---|
  | `beads-sidebar` | 248×620 | Beads sidebar section, full groups |
  | `beads-sidebar-rail` | 44×260 | Beads icon rail with counts, P0 and hover cards |
  | `beads-sidebar-short` | 248×180 | Beads short form (three group links) |
  | `beads-sidebar-empty` | 248×180 | Beads with no `.beads` in the repo |
  | `beads-board` | 1400×900 | Beads board, four columns, detail panel |
  | `beads-board-narrow` | 1000×900 | Beads board under 1200px: count buttons over one list |
  | `beads-board-error` | 1400×900 | Beads board with `bd` refusing (`database is locked`) |
  | `git-sidebar` | 248×620 | Git sidebar section opened (body visible) |
  | `git-sidebar-closed` | 248×160 | Git sidebar strip closed |
  | `git-sidebar-rail` | 44×260 | Git 44px rail with hover card |
  | `git-window` | 1200×800 | Git window worktree overview |
  | `git-window-detail` | 1200×800 | Git window drilled into the `search` checkout |

- Each recipe assumes a fresh `launch` for stateful journeys (Claim/Close/priority/reopen mutate the in-memory fake `bd` for that mounted scene). Re-open the scene (`browser open <scene>`) to get a fresh mount of the fixture; the server remounts on navigation.

## Driving conventions

- Start every recipe from the baseline state unless its preconditions say otherwise.
- Treat every command as literal. Keep quoted names, flags, paths and placeholders unchanged.
- Prefer visible role/name clicks (`--role button --name "Claim"`) for controls with accessible names, and stable `data-id` selectors for rows/cards (`[data-id="card-shop-2"]`, `[data-id="fold"]`, `[data-id="git-strip"]`, `[data-id="worktrees"]`, `[data-id="search"] input`, `[data-id^="row-"]`, `[data-id^="c-"]`). The preview exposes every mod `.id(...)` as `data-id` and every element as `data-p` (for the driver only).
- Use `browser key` for mod keys: `/` opens Search in the board, `3` jumps the board to Blocked, `p` then `1` sets priority, `j`/`k` move the git overview/commits, `space` expands an overview row, `enter` drills or opens, `a` toggles All branches/Current in the git detail, `escape` backs out or clears the detail. In the git window the mod only receives keys after it has focus; click a row/commit first (which calls the mod's focus path), then press keys.
- After a click/key/fill that can change state, `browser wait --text` (or `--absent`) verifies the result; `browser eval` is for read-only geometry/state assertions (folded height, detail text, selected style), never to drive actions.
- Capture evidence at the end of each journey under `artifacts/verify-herdr-beads-git/evidence/$RUN_ID/`: `browser snapshot --path ...` (ARIA), `browser screenshot --path ...` (PNG), `browser text --path ...` / `browser eval ... --path ...`, and `inspect --out ...` for the live `/state` text and server log.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof includes an ARIA snapshot and a PNG screenshot showing the scene identity (toolbar/scene title), the fixture content and the resulting state (selection, detail panel, banner/footer result, filter counts, folded/clipped geometry, menu or error line).
- State proof includes the rendered text or a read-only `browser eval` result, and `inspect --out` (`/state` JSON) showing the same scene/size/text after the actions.
- Report an unreachable path with the attempted command and the unmet precondition. Do not report a skipped entry point as verified through a different path.
- The preview renders the real mod element tree to HTML/CSS; it proves the mods' data/state/handlers and an approximate layout, not GPUI's exact paint/layout. Real-window screenshots need `scripts/harness/lab.mjs` / `herdr-app check` on a disposable copy; say so when a claim depends on real GPUI rendering.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with preview-verify` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Beads sidebar](./beads-sidebar.md) covers the 248px section, short form, no-beads line, 44px rail and hover cards, folding Blocked, and opening the board from a bead.
- [Beads board](./beads-board.md) covers wide columns, the narrow stacked form, selection and detail, Claim/Close/priority/reopen, keys, search, error state, and git rows.
- [Git sidebar](./git-sidebar.md) covers the closed strip, opened body, status card, agents, Recent/Show more, Remote details, the 44px rail hover card, and opening the git window.
- [Git window](./git-window.md) covers the worktree overview, expand/drill/back, commit graph and commit detail panel, changes card, modes, filter, refresh and keyboard navigation.
