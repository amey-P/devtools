# Fleet UI loop - cycle 6

- Worktree: `/Volumes/amey/Users/amey/workspace/devtools/agentctl-fleet-ui` (branch `fleet-ui/loop-2026-12-15`)
- Reviewed SHA / cycle baseline: `a89c301fc6c7bf60e429589923353a86e8d3e819`
- Goal: open/close/switch tile choreography + surrounding reflow

## Review (fresh read-only reviewer `fleet-review-6`, deepseek-v4.1-flash on opencode-go)

Review file: `/tmp/fleet-ui-loop/cycle-6/review.md`
Screenshots: `/tmp/fleet-ui-loop/cycle-6/` (`before-catppuccin.png`, `before-zoom16.png`,
`before-zoom19.png`, `before-atom-one-dark.png`, `before-scoped-10.png`, after set
`after-catppuccin.png`, `after-zoom16.png`, `after-zoom19.png`, `after-atom-one-dark.png`,
`after-scoped-10.png`). Live state snapshot: `/tmp/fleet-ui-loop/cycle-6/live-state.md`.

Live state reviewed (snapshot at cycle start): catppuccin, zoom 1.0, Fleet overlay closed, active
space `markets` / tab `1` / terminal `t12t`, 3 spaces (`markets`, `qwen`, `~`), 6 live agents (incl.
headless sub-agents; no blocked agents present, shells/finished off). Scratch `fleet-loop-*` sleep
sub-agents under the orchestrator's headless session were used to force auto-scoped mode at zoom 1.0
for the scoped before/after shots and were all killed/removed before the cycle ended. During the
cycle the person added/ended some of their own agents in `markets`/`qwen`; that new live state was
left intact and is noted under Verification.

### Findings

| # | Severity | Title | Status |
|---|---|---|---|
| 1 | high | Open dossier drew at a fixed 460px rect on top of the closed layout; siblings, areas and edges made no room | **fixed** |
| 2 | high | Open/close/switch snapped with no persistent tile identity or native motion; no area ids or edge motion hooks | **fixed** |
| 3 | medium | Open rect computed three inconsistent ways; reveal could pan against raw x / 360 fallback and stayed panned after close | **fixed** |
| 4 | medium | Double-click-to-focus bypassed after the first click replaced the closed card; pointer selection bypassed `select()` | **fixed** |

Previous cycle checked: cycles 4-5 fixes still held (no regressions); carried low minors unchanged and
not promoted. Coverage: closed overview/scoped shots reviewed live at both themes/zooms; open/close/
switch motion, dossier-open layout, pan restore and double-click timing are static-inferred from code,
geometry and pure tests (pointer/key automation is unavailable for mods).

## Changes (parallel contract-first packets)

Both packets ran concurrently with disjoint file ownership and a fixed open-footprint contract.

- **Packet `6-layout`** — `herdr-fleet/fleet/graph.js`, `herdr-fleet/fleet/types.d.ts`, new
  `herdr-fleet/test/open-footprint.test.mjs`:
  - Added pure open-footprint option `open?: OpenFootprint` (`id`, optional `w`, measured `h`,
    `minH`, `maxH`) to `layoutCanvas` and `layoutSpace`, plus exported `OPEN_W=460`,
    `OPEN_MIN_H=360`, `OPEN_PAD=8`, `openRectFor(card, open, maxX)` (min/measured height, cap, x
    clamp) and `OpenFootprint`/`OpenRect` types.
  - With a matching open id, the selected tile's block footprint expands to the dossier size before
    tree/row/skyline packing: its children sit `VGAP` below the expanded footprint, sibling blocks
    reflow around it, rows and areas grow/reposition, and no card/area overlaps the open rect. Both
    layout functions return the shared `open: OpenRect | null`; the selected `CanvasNode` carries
    the expanded rect geometry so edges/nearest/stubs use final geometry. Bounds include the open
    rect and expanded areas; `fits` is computed from the closed layout so opening never flips
    auto-scope. Omitted or unmatched `open` output is deeply identical to before.
- **Packet `6-ui`** — `herdr-fleet/fleet/main.js`:
  - Passes the measured open option (`dossierH` cache + `openH` + `cap = vh-16`) to both layouts and
    uses the returned shared `g.open` for the dossier draw target and `reveal()`; removed the
    raw-card-x / 360px fallback and local `OPEN_W`.
  - **Persistent tile identity + native motion:** every visible card (including the selected open
    one) renders through one stable root id `card-<id>` with native `.spring` on `left/top/width/
    height` (`{response:300, damping:1}`, no overshoot; left/top springs skipped for the actively
    dragged card so drag stays 1:1) and `.transition("opacity", ...)`. Closed summary
    (`card-summary-<id>`) and dossier (`card-dossier-<id>`) layers live inside the same tile and
    crossfade by opacity; inactive layer handlers/scroll/hover/buttons are gated off so it never
    intercepts input. Dossier content is unchanged (cycle 7 owns content), keeps fixed header/actions,
    capped scrolling body with wheel stop + scrollbar, natural short-dossier height, and measures
    its natural height for layout/openH.
  - **Areas/edges/counts/stubs:** area roots get `area-box-<id>` with native springs on geometry +
    opacity transition (label id `area-<id>` kept); message count badges (`edge-...`) and stub chips
    (`stub-...`) get native springs on left/top; painted edges/stubs are re-anchored to final node
    geometry (no path timers). Counts are drawn before tiles so the open tile stays on top.
  - **Shared rect reveal + pan restore:** `reveal()` uses the shared open rect (or card rect when
    closed), viewport `width - (scoped ? RAIL_W : 0)` by `height - HEADER - FOOTER`, 12px padding
    only when outside; automatic reveal pans snapshot prior pan/panned (overview) or spacePan
    (scoped) and restore on close/switch/Esc/header/outside unless the user panned in between;
    user pan persistence and `0`/`r` behavior preserved.
  - **Double-click + selection:** pointer open/close/switch routes through `select(id)`/`select(null)`;
    first click opens; double click on the open tile (`click_count === 2` in the tile press handler)
    focuses the agent before header/body click handlers; header single click closes; drag threshold,
    card drag offsets + persistence, Esc ladder, arrows/hjkl/Tab, Enter/p/Shift-K/Space/n/filter/
    toggles/space/zoom/0 keys preserved.

Parallelism note: the two packets had disjoint file ownership (`graph.js`+`types.d.ts`+tests vs
`main.js` only) and a fixed contract, so both ran concurrently; no contract mismatch was found at
integration.

## Verification (orchestrator)

- `node --test herdr-fleet/test/*.test.mjs` -> **40 pass, 0 fail** (new pure tests cover omitted-open
  identity, open overview/space no-overlap & inside-area & bounds & stable order, open children
  spacing, measured/min/maxH cap, `openRectFor` x clamp, stub geometry, and `fits` near/at threshold).
- `node --test 'herdr-*/**/test/*.test.mjs'` -> **191 pass, 0 fail, 1 skipped** (`HERDR_GIT_FIXTURES`).
- `herdr-app check herdr-fleet/fleet` -> `check passed: herdr-fleet/fleet` (pre-existing `hc` +
  reload warnings only).
- `./install.sh install fleet` from the worktree -> synced `mods/fleet`, check passed.
- `herdr-app status` -> `errors: []` at every step and after final restore.
- **Live-confirmed reachable states:** closed overview at catppuccin zoom 1.0, 1.6, 1.9; closed
  overview at atom-one-dark zoom 1.0; auto-scoped rail at zoom 1.0 (catppuccin) with scratch
  `fleet-loop-*` sleep sub-agents (3 spaces in rail, `◂ overview` row, selected `markets`; scratch
  cleaned up). After shots match the pre-cycle closed layout/centered overview, header/footer zoom
  safety, and rail presentation at both themes; no layout regression observed live.
- **Static-inferred / needs-hands-on:** open/close/switch tile morph (persistent `card-<id>` spring
  geometry + summary/dossier crossfade), open-rect layout reflow of siblings/areas/edges, dossier
  natural height/cap/wheel/actions/links, reveal auto-pan and restore-on-close, double-click focus,
  pointer drag vs click threshold, area/edge badge springs and hover/press feedback. These are
  unreachable via `herdr-app` without mod pointer/key automation and are verified by code review,
  geometry, and pure tests; hands-on checks are listed in `README.md`.
- **Live-state note:** the person added/ended their own agents in `markets`/`qwen` during the cycle
  (e.g. new cards in markets/qwen and an updated branch); their changes were not reverted. The
  recorded snapshot was restored for controllable state: Fleet overlay closed, theme catppuccin,
  zoom 1.0, active space `markets` / tab `1` / terminal `t12t`. Scratch `fleet-loop-*` children were
  all killed and removed; no helper agents remain.

## Commit summary

`fleet-ui: cycle 6 - open-footprint layout, persistent animated tiles, shared open rect and reveal pan restore`
