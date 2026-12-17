# Fleet UI loop - cycle 1

- Worktree: `/Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui` (branch `fleet-ui/loop-2026-12-15`)
- Baseline / reviewed SHA: `c69051244e4080b90fc6c09b489ebbf54eb0884b`
- Open decision for the person: none blocking; findings 1 and 4 were deferred (see below).

## Review (fresh read-only reviewer `fleet-review-1`, deepseek-v4.1-flash on opencode-go)

Review file: `/tmp/fleet-ui-loop/cycle-1/review.md`
Screenshots: `/tmp/fleet-ui-loop/cycle-1/` (`before-catppuccin-final.png`, `before-atom-one-dark.png`,
`zo_09.png`, `zi_11.png`, `scratch-empty.png`, `crops/*`, `after.png`, `after-*.png`).

Live state reviewed: theme catppuccin (also atom-one-dark), 2560x1440, zoom 1.0, Fleet overlay 0.8x0.8
(2048x1152), 7 live agents in 2 spaces (`markets`, `qwen`), overview auto (fits), default toggles
(shells off, finished off), 0 blocked. `win98` theme could not be applied live (`app.theme` returned ok
but the window stayed on the previous theme; its theme file looks invalid - not a Fleet issue).
Compact window width and pointer/keyboard states are not scriptable via `herdr-app`.

### Findings

| # | Severity | Title | Status |
|---|---|---|---|
| 1 | medium | A sub-agent with its own pane is drawn and counted in its parent's space, not its pane's space | deferred |
| 2 | medium | Header omits done/idle counts, and done cards are styled as loudly as working cards | **fixed (2a header, 2b card)** |
| 3 | medium | Card tag row clips long tags mid-word with no ellipsis or tooltip | **fixed** |
| 4 | low | Overview is pinned to the top of a large canvas; more than half the canvas is empty | deferred |
| 5 | low | Zero-blocked header count uses the dim token (~3.2:1 contrast on catppuccin/atom-one-dark) | **fixed** |

- **Chosen for cycle 1:** findings 2a, 2b, 3, 5 - coherent overview-legibility changes (header truth +
  contrast, card hierarchy, predictable tag truncation), all small and live-confirmed.
- **Deferred:** finding 1 (cross-space child placement needs a design choice about parent arrows/stubs;
  best handled in a focused cycle) and finding 4 (vertical centering of a fitting overview is a layout
  preference change; also a good candidate for a later cycle). Both remain open for the next reviewer.

## Changes

- `herdr-fleet/fleet/main.js`
  - `header()`: renders `NN DONE` in `t.muted` when `census.done > 0`; renders `HEADLESS` only when
    `census.headless > 0`; zero blocked count now uses `t.muted` instead of `t.dim` (non-zero still
    `t.blocked`).
  - `card()`: done cards (live status `done`) get a quieter treatment: title weight 700 only for
    working/blocked/error (600 for done/idle/unknown), and the done card's `now` line uses `t.muted`
    instead of foreground at 0.82 opacity. Identity, address, sparkline, duration legibility unchanged.
  - `tags()` / card tag row: card tags are rendered in `compact` mode - model tag shows the model name
    after the provider slash (full `provider/model` kept in tooltip), all card tags are shrinkable with
    `min_w(0)` + ellipsis so borders stay inside the card, and each tag has a tooltip with the full
    original value. The dossier keeps non-compact tags (full text, wrapped, untruncated).
- `herdr-fleet/fleet/ui.js`
  - `tag()` accepts optional `{ shrink, tip }`: shrinkable/ellipsis mode with tooltip; default behavior
    for non-compact callers unchanged apart from the tooltip.
- `herdr-fleet/test/tree.test.mjs`
  - Added a pure census test for done/idle/headless counts (31 fleet tests total).

## Verification (orchestrator)

- `node --test herdr-fleet/test/*.test.mjs` -> 31 pass, 0 fail.
- `node --test 'herdr-*/**/test/*.test.mjs'` -> 182 pass, 0 fail, 1 skipped (HERDR_GIT_FIXTURES).
- `herdr-app check herdr-fleet/fleet` -> `check passed: herdr-fleet/fleet` (only pre-existing hc/timer
  reload warnings).
- `./install.sh install fleet` from the worktree -> synced `mods/fleet`, check passed.
- `herdr-app status` -> `errors: []` before and after the live check; overlay closed afterwards.
- Live after shot: `/tmp/fleet-ui-loop/cycle-1/after.png` (plus 2x crops `after-header-2x.png`,
  `after-qwen-2x.png`, `after-markets-2x.png`). Confirmed: header shows `07 LIVE  00 BLOCKED  01 WORKING
  03 DONE  03 HEADLESS  00 MSGS 30M` with a legible 00 BLOCKED; done cards' `now` lines are muted vs
  the bright working card; `HEADLESS` + long model tag renders as `HEADLESS | DEEPSEEK-V4.1-FLASH` with
  a clean closing border (no mid-glyph clipping).
- Interaction findings: all chosen findings were live-confirmed visual/code issues; no pointer or
  keyboard behavior was changed. Deferred findings 1 and 4 are live-confirmed visual/layout observations
  (finding 1 also has code references in `tree.js`).

## Commit summary

`fleet-ui: cycle 1 - header DONE count, quieter done cards, predictable tag truncation, contrast fix`
