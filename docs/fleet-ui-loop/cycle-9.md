# Fleet UI loop - cycle 9

- Worktree: `/Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui` (branch `fleet-ui/loop-2026-12-15`)
- Reviewed SHA / cycle baseline: `10252f1` (cycle 8)
- Goal: packing physics for all agents + final verification

## Review (fresh read-only reviewer `fleet-review-9`, deepseek-v4.1-flash on opencode-go)

Review file: `/tmp/fleet-ui-loop/cycle-9/review.md`
Screenshots: `/tmp/fleet-ui-loop/cycle-9/` (`before-*` and `after-*` standard set; `before-scoped-30.png`
caught the interrupted large-fleet render that became finding 1, `after-scoped-30.png` is the settled
37-live/30-scratch-sub-agent scoped state). Live state snapshot:
`/tmp/fleet-ui-loop/cycle-9/live-state.md`.

### Findings

| # | Severity | Title | Status |
|---|---|---|---|
| 1 | high | 30-sub-agent auto-scoped state interrupted rendering, leaving a stale overview | **fixed** |
| 2 | high | Space areas swapped positions when a later space grew (skyline packed largest-area-first) | **fixed** |
| 3 | medium | Automatic pan/reveal jumped; plane had no stable id or native easing while drag must stay 1:1 | **fixed** |
| 4 | medium | Packing left avoidable dead space: height-blind equal-count rows and an always-reserved scoped stub column | **fixed** |
| 5 | medium | Closing/switching unmounted the dossier instead of fading it out (cycle-6 crossfade regression) | **fixed** |

Previous cycle checked: cycles 6-8 gains held (persistent tiles/open rect, dossier model/IA, Geist
type roles, 24 SVG icons, motion tokens/press states, no timer animation); no pack/dossier/content
regressions found beyond the findings above.

## Changes (parallel contract-first packets)

- **Packet `9-layout`** — `herdr-fleet/fleet/graph.js`, `herdr-fleet/test/graph.test.mjs`:
  - `skyline()` now preserves input/tree order (no area-size sort) while keeping lowest-y then
    leftmost gap placement; added optional vertical gap and a direct input-order test. Spaces keep
    their positions when a later space grows/opens; second-space open no longer swaps the first.
  - `interior()` uses height-aware skyline packing (HGAP x, VGAP y) for both overview `"shape"`
    (deterministic candidate widths scored by aspect/waste/overflow) and scoped `"fill"` (max width),
    preserving block order/items/links. Chain+two leaves now place the leaf beside the tall chain
    instead of below it; no overlaps/bounds regressions; omitted-open identity kept.
  - `layoutSpace()` reserves the 190px stub column only when a cross-space stub actually exists;
    stub-free spaces use the full width (3 roots stay one row at the narrow test width), while
    has-stub layouts keep chip anchors/bounds. Cycle-6 open footprint/closed-layout `fits` preserved.
- **Packet `9-ui`** — `herdr-fleet/fleet/main.js`:
  - `dossierModel` is computed only for the selected tile or the one previous tile, not every visible
    tile; fixes the interrupted 30-sub-agent render while keeping summary-only unselected cards.
  - Plane gets stable id `fleet-plane`; automatic pans (reveal, centered autoPan, home/reset) use
    native `transition` on left/top (`SOFT`), while user drag/wheel/pan (`panAuto=false`, active
    drag-pan) remain immediate 1:1. Reveal/restore/scoped pans/0/r preserved.
  - `prevSel` keeps at most one previously selected dossier mounted with full content/icons but
    inactive/pointer-inert; selected→prev keeps the same `card-dossier-<id>` element so its SOFT
    opacity transition fades out instead of unmounting. The selected-only mount for other tiles and
    the cycle-8 layout-measured fade-in remain; model cost is at most two tiles.

## Verification (orchestrator)

- `node --test herdr-fleet/test/*.test.mjs` -> **58 pass, 0 fail** (new skyline stability, denser
  packing, stub-free/has-stub layout tests; existing graph/open-footprint tests green).
- `node --test 'herdr-*/**/test/*.test.mjs'` -> **209 pass, 0 fail, 1 skipped** (`HERDR_GIT_FIXTURES`).
- `herdr-app check herdr-fleet/fleet` -> `check passed` (pre-existing `hc`/reload warnings only).
- `./install.sh install fleet` -> synced `mods/fleet`, check passed.
- `herdr-app status` -> `errors: []` throughout and after restore.
- **Live-confirmed reachable states:** closed overview at catppuccin zoom 1.0/1.6/1.9 and
  atom-one-dark zoom 1.0 after the packing changes (settled), plus the auto-scoped large-fleet state
  with 30 scratch `fleet-loop-*` sleep sub-agents: `after-scoped-30.png` renders (37 LIVE, rail
  `qwen 33`) instead of the interrupted stale overview in `before-scoped-30.png`. Stub-free packing
  and stable area order are additionally covered by pure tests.
- **Static-inferred / needs-hands-on:** open/close/switch/fold/filter/s-f/drag/pan motion, auto-pan
  easing feel, dossier fade-out, spring reflow at dynamic changes; unreachable via `herdr-app` mod
  pointer/key automation. Hands-on checks are listed in `README.md`.
- **Live-state note:** the person changed their active space/agent and agents throughout; final active
  state is their `markets` space / `t1z8` agent, left intact. Fleet overlay closed, theme catppuccin,
  zoom 1.0, `errors: []`; scratch `fleet-loop-*` agents were killed/removed; helper agents cleaned up.

## Commit summary

`fleet-ui: cycle 9 - stable dense packing, eased auto-pan, dossier fade-out and large-fleet render fix`
