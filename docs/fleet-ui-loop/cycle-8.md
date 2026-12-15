# Fleet UI loop - cycle 8

- Worktree: `/Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui` (branch `fleet-ui/loop-2026-12-15`)
- Reviewed SHA / cycle baseline: `742fe47` (cycle 7)
- Goal: overall feel - typography/font roles, SVG iconography, motion language and feedback

## Review (fresh read-only reviewer `fleet-review-8`, deepseek-v4.1-flash on opencode-go)

Review file: `/tmp/fleet-ui-loop/cycle-8/review.md`
Screenshots: `/tmp/fleet-ui-loop/cycle-8/` (`before-catppuccin.png`, `before-zoom16.png`,
`before-zoom19.png`, `before-atom-one-dark.png`, `before-scoped-10.png`; after set
`after-catppuccin.png`, `after-zoom16.png`, `after-zoom19.png`, `after-atom-one-dark.png`,
`after-scoped-10.png`). Live state snapshot: `/tmp/fleet-ui-loop/cycle-8/live-state.md`.

Live state reviewed: catppuccin, zoom 1.0, Fleet overlay closed, 3 spaces, 7 live agents (0 blocked,
no error/finished visible), atom-one-dark zoom 1.0, auto-scoped rail at zoom 1.0/1.6/1.9 with scratch
`fleet-loop-*` sub-agents (cleaned up). Open dossier and hover/press/blocked states are static-inferred.

### Findings

| # | Severity | Title | Status |
|---|---|---|---|
| 1 | high | One terminal monospace family carried every role; names/prose read like terminal output | **fixed** |
| 2 | high | Mixed Unicode glyphs + a borrowed external spinner instead of a Fleet icon set; branch/legend/close affordances weak | **fixed** |
| 3 | medium | Motion had only one geometry spring + a 160ms fade; no pressed states; status/rail/scope changes snapped | **fixed** |

Previous cycle checked: cycles 6-7 fixes still held (persistent tiles, open rect/reveal, dossier model
and Task/System/Activity IA, tests) with no regressions. Settled before/after shots confirm the
overview/scoped layouts; transient springs after zoom were re-captured after settle.

## Changes (parallel contract-first packets)

- **Packet `8-assets`** — new `herdr-fleet/fleet/icons/` (24 SVGs, no other files):
  - Fixed 24x24, 1.5px stroke, round caps/joins, `currentColor` set: status-working/blocked/done/
    idle/error/unknown/ended; close, chevron-left/right, branch; pane, headless, focus, peek, pin,
    fold, filter; arrow-left/right, note; edge-parent/message/stub swatches (solid vs dashed).
    Program icons from `icon()`/`programs.json` untouched.
- **Packet `8-ui`** — `herdr-fleet/fleet/ui.js`, `herdr-fleet/fleet/main.js`:
  - **Typography roles** in `ui.js`: `FONT = { ui: "Geist", mono: "Geist Mono" }`, `term()` for the
    terminal family, and motion tokens. Root is Geist (names/prose/dossier text/rail names/empty
    copy); Geist Mono is explicit on ids, durations/state words, header wordmark/counts/clock/
    machines, area/rail labels+counts+branches, tags/tracked labels, dossier metrics/message
    time+who, edge/stub counts, footer/legend/button labels; terminal mono stays explicit on braille
    sparklines, braille meter, filter caret and fixed-column cells (labels, message time/who, rail
    marker). Scale 10/11/12/13/15 and weights unchanged; header `msgs 30m` no longer tracked as one
    phrase; the hair-space tracking helper was preserved.
  - **Icons**: `glyph()` uses the Fleet status SVGs (working spinner, blocked/error pulse, done/idle/
    unknown/ended), no Unicode status glyphs or `workspace-chrome` spinner. Header close is a 24x24
    hit box with `close` icon + tooltip `close (esc)`; rail chevrons, branch/blocked icons, dossier
    message arrow/note icons, session pane/headless prefix, footer filter icon, legend edge swatches,
    and focus/peek/pin/fold button icons all come from the fixed set.
  - **Motion**: shared `FAST` 120ms, `SOFT` 200ms, `SETTLE` 320/1 spring, `PULSE` 1800ms blocked/error
    only. Geometry uses SETTLE (cards/areas/edge badges/stubs/dossier); crossfades/dim/opacity use
    SOFT; buttons/cards/rail rows/close/area label/edge badges got immediate `.active(...)` press
    states (opacity/FAST where tweened). Working keeps its 900ms spin; no new timers or per-frame
    loops; dragged-card 1:1 behavior preserved.
  - **Large-fleet render fix (integration)**: the earlier approach mounted a full dossier for every
    tile; with 30 scratch sub-agents plus icons that interrupted rendering. The dossier is now
    mounted only for the selected tile (inactive cards keep their summary layer). A selected dossier
    starts at opacity 0 and fades in natively when its first `on_size_change` layout event marks it
    shown; closing fades the summary back in. This keeps the summary/dossier crossfade without a
    timer and keeps 30+ agent fleets renderable. No layout/packing or dossier content changed.

## Verification (orchestrator)

- `node --test herdr-fleet/test/*.test.mjs` -> **53 pass, 0 fail**.
- `node --test 'herdr-*/**/test/*.test.mjs'` -> **204 pass, 0 fail, 1 skipped** (`HERDR_GIT_FIXTURES`).
- `herdr-app check herdr-fleet/fleet` -> `check passed` (all 24 referenced icons load; only pre-existing
  `hc`/reload warnings).
- `./install.sh install fleet` -> synced `mods/fleet` including `icons/` (24 files), check passed.
- `herdr-app status` -> `errors: []` throughout and after restore.
- **Live-confirmed reachable states:** closed overview at catppuccin zoom 1.0/1.6/1.9 and
  atom-one-dark zoom 1.0, plus auto-scoped rail at zoom 1.0 with 30 scratch `fleet-loop-*` sleep
  sub-agents. Shots show proportional Geist names/prose vs Geist Mono metadata, distinct status SVG
  glyphs, branch/chevron/close icons, monospace-aligned sparklines/meters/counts, legend edge swatches
  (solid vs dashed), and the 24px close hit box; no missing icons or font fallback artefacts seen.
  The scoped large-fleet state now renders instead of interrupting, confirming the render fix.
- **Static-inferred / needs-hands-on:** hover/press `.active` feedback, blocked/error pulse, working
  spin timing, dossier open/close fade+morph, filter dim, rail/scope opacity, icon crispness at 10px
  and weight feel of Geist/Geist Mono at zoom 1.0-1.9 in both themes; no pointer/key automation for
  mods. Hands-on checks are listed in `README.md`.
- **Live-state note:** the person changed their active space/agent and ran their own agents during the
  cycle (final active state `qwen`/`t1v2` at one point, later markets/new agents); their state was left
  intact instead of fighting it. Fleet overlay closed, theme catppuccin, zoom 1.0, `errors: []`;
  scratch `fleet-loop-*` agents were killed and removed; helper agents cleaned up.

## Commit summary

`fleet-ui: cycle 8 - Geist/Geist Mono type roles, Fleet SVG icon set, native motion tokens and press feedback`
