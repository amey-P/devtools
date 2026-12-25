# Beads board: settled look

A sidebar section and a floating board for the focused repo's beads (`bd`), with the git facts needed next to them.
Approved as a first cut on 2026-12-23. The git window stays the drill-down view; the two mods may merge later.

## Surfaces
- **Rail (44px).** Icon and count for In progress, Ready, Blocked; red `P0` under a group that has one; `!` when stale. Hover lists the group, click opens the board there.
- **Sidebar (248px).** `Beads 23/36` and an open button, then the groups. In progress and Blocked rows are 46px (title, then ID and time or what it waits on). Ready rows are 28px. Header and Blocked stay pinned, the middle scrolls. Blocked folds. Under 220px of height: three group links only. Without beads: one 28px line. Clicking a bead opens it on the board.
- **Board (`ctrl-shift-b`).** 80% of the window. Two 28px git rows, a filter row, four columns, a detail panel on the right, a footer.
- **Narrow board (under 1200px).** Four pinned count buttons above one grouped list, detail beside it.

Order everywhere: In progress, Ready, Blocked, Closed. Keys 1 to 4 follow it.

## Git on the board
Row 1: repo, branch, files changed, ahead/behind base, latest subject and its age. Buttons: git window, refresh, close.
Row 2: worktree totals, then trouble named by worktree, with its operation, conflicts and blocked agent together. Agents menu on the right.

## Counting
- A bead with children is a filter with progress, never a card. A childless epic is a card.
- Every other bead is in exactly one column; the four counts add up to the total.
- Closed: `closed`. In progress: `in_progress`. Ready: what `bd ready` returns. Blocked: everything else, with its reason.
- `Unblocks N` counts only dependents whose last open blocker is this bead. Detail says `Dependents 2 · Unblocks 1`.

## Sizes
| Part | Size |
|---|---|
| Card, one-line title / two-line | 62 / 78px, 6px apart, radius 5, padding 10 |
| Closed row | 32px; four at first, then `Show N more` |
| Column heading | 36px; board padding 12, column gap 12 |
| Detail panel | 440px wide; list beside it when narrow 372px |
| Buttons, filters | 28px (24px for small ones) |
| Text | 14px, line 20. IDs, counts and ages in mono |

Mods cannot clamp or measure text. Titles are split by a glyph-width table with kerning pairs, one element per line.

## Colour
`roles()` from the git mod. Amber: blocked and waits. Red: errors, conflicts, P0, unread failures. Accent: selection and the main button only. Cards linked to the selection get a foreground border. No other colour carries meaning.

## Motion, all ease-out
| Surface | Property | Time |
|---|---|---|
| List slots, board and sidebar | Height to and from 0 | 140ms |
| Blocked fold, reason field | Height | 150ms |
| Epic bars | Width | 160ms |

More than four moves at once, or off-screen moves, snap. Nothing flies between columns. An arriving slot mounts at 0 and opens after its first layout.

## States
Loading, no repo, no beads, `bd` not found, failed, stale (marked with its age, read-only, `Retry`), empty column, no matches, writing (other writes locked).

## Actions
- Claim, priority 0 to 4, close, reopen, copy ID, paste into the focused agent. All writes go through `bd`.
- Close needs a nonblank reason, then `Confirm close`. A refusal keeps the draft and shows bd's text. `--force` is never used.
- One write at a time. A bead moves only after bd confirms and the data is read again.
- Paste puts the ID and title into the prompt without sending. It replaces the clipboard, and its tooltip says so. The button names the terminal, with its title when names repeat.

## Keys
`h j k l` and arrows move, `1`-`4` columns, `/` search, `Tab` detail, `Enter` open, `y` copy ID, `c` claim, `x` close, `i` paste, `p` then `0`-`4` priority, `r` refresh, `?` keys, `Esc` back or close.
No board key acts while a popup, menu or text field has the focus. `p` belongs to the bead it was pressed on, and any click or change of selection, filter or focus cancels it.

## Reading bd
- Read with `bd`, not `bv`: `issues.jsonl` is often missing. All reads pass `--readonly`.
- Never `bd show`: it changes `.beads/last-touched`. Use `bd list --all --id <id> --json`.
- Watch `.beads`, but react only to `last-touched`; every read rewrites Dolt's own files. It changes on claim, priority and close, not on reopen, dependencies, labels or comments. A 30s poll while visible covers those.
