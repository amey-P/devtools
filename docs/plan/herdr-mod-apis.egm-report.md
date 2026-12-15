# EGM report: herdr-mod-apis

## Round 1 (G1, G2, G3 all ran)

Per-reviewer findings files were removed after the plan was built (in git history before this commit). Duplicates across the three Goldfish are merged below.

| ID | Sev | Summary | Resolution |
|---|---|---|---|
| G1-r1-4 / G2-r1-1 / G3-r1-8 | 🔴 | P1: "selection starts a note" contradicts "copy must not start one" | FIX: user chose the "Note on selection" button (Decision 5) |
| G2-r1-8 | 🟡 | P1 too big | FIX: split into P1 (highlights) and P2 (selection) |
| G1-r1-5 / G2-r1-7 / G3-r1-9 | 🟡 | P1: source string, quote form, duplicates, choice notes | FIX: render source = `b.markdown ?? b.src`, raw slice, first occurrence, choice excluded |
| G3-r1-10 / G1-r1-18 / G2-r1-16 | 🟡 | P1 live check: spool path, draft read at load | FIX: exact steps (open, close, write, reopen by id) |
| G1-r1-3 / G3-r1-19 | 🔴 | P2: how link.js opens peruse is contradictory | FIX: user chose a plain file view; props `{kind:"file"}`; exact calls |
| G2-r1-9 | 🟡 | link.js must not import gpui; errors must pass | FIX: criterion 2 of P3 |
| G2-r1-10 / G3-r1-12 | 🟡 | Install adopts a newer installed layout into the repo | FIX: Decision 18 plus criteria |
| (user) | — | User added link-hopping inside peruse | FIX: new P4 (Decision 7) |
| G3-r1-1 | 🔴 | Multi-target install unsupported | FIX: one target per command everywhere |
| G3-r1-11 / G1-r1-15 / G2-r1-17 | 🟡 | check doesn't validate link.js or palette | FIX: Decision 17; greps and unit tests |
| G3-r1-20 / G1-r1-16 | 🟡 | Palette test name source | FIX: hard-coded list with a pointer comment |
| G2-r1-3 / G1-r1-10 | 🟡 | P6 misses shim mods | FIX: shims added |
| G2-r1-4 / G3-r1-17 / G1-r1-9 | 🟡 | P6 measurement passes without guard | FIX: install into temp home, `.stamp`, scan.json mtime, prove-fail step |
| G1-r1-11 / G2-r1-21 | 🟡 | space-icons isn't used by minimal | FIX: wording corrected; kept in guard list |
| G2-r1-2 / G3-r1-13 / G1-r1-6,7 | 🔴 | P7: watchers break the git check; 2 s resume impossible | FIX: user chose timers only (Decision 9); 2 s gate timer; idle-repo check |
| G1-r1-8 / G3-r1-16 | 🟡 | Usage cache path and cadence wrong | FIX: `~/.cache/herdr-agent-usage/scan.json`, 150 s |
| G2-r1-14 / G3-r1-15 / G1-r1-17 | 🟡 | Timer scope unclear; burst on resume | FIX: exact timer list; one gate per instance |
| G2-r1-15 | 🟡 | macOS covered = hidden not decided | FIX: user decided (Decision 9) |
| G3-r1-14 | 🟡 | Bare `node --test` fails | FIX: glob used everywhere |
| G1-r1-2 / G3-r1-2 | 🔴 | P8: no agent row with status text in the wide sidebar | FIX: user chose tab-row trailing text (Decision 8) |
| G2-r1-13 / G1-r1-14 | 🟡 | "no timer when none" uncheckable | FIX: constant 30 s timer that notifies only when needed |
| G3-r1-23 / G2-r1-20 | 🟢 | Test agent placeholder and cleanup | FIX: `tab.new` with claude task, then `tab.close` |
| G1-r1-22 | 🟢 | Option "on" entry semantics | FIX: only "off" has a `set` |
| G2-r1-18 | 🟢 | Hidden usage still scans | FIX: P9 criterion 5 |
| G2-r1-19 / G3-r1-18 | 🟢 | "Identical shot" | FIX: read shots, ignore live content |
| G2-r1-5 / G3-r1-4,5 / G1-r1-12 | 🟡 | P10 wrong file; no click to preserve | FIX: `main.js` `statusCard`; note corrected |
| G2-r1-6 / G3-r1-6 / G1-r1-13 | 🟡 | P10 "present" design; renames N/A | FIX: `git ls-files` present set; rename case dropped |
| G3-r1-7 / G1-r1-20 | 🟡 | Peruse header element unnamed | FIX: `renderHeader` title |
| G1-r1-1 / G3-r1-3 | 🔴 | P11 "graph" view doesn't exist; target missing | FIX: entries `{view, target, sel}`; human check rewritten |
| G3-r1-29 | 🟢 | Toggle and j/k entries | FIX: all push |
| G2-r1-11 / G3-r1-25 / G1-r1-19 | 🟡 | Tests ship into peruse and usage mods | FIX: Decision 14, test dirs outside mod folders |
| G2-r1-12 | 🟡 | Artificial linear dependencies | CONTEST: user asked for linear (Decision 12) |
| G2-r1-22 | 🟢 | Verification 4 repeats the weak check | FIX: now refers to the strengthened P6 check |
| G3-r1-21,22,24,26,27,28 | 🟢 | Line and name nits | FIX |
| G1-r1-21 | 🟢 | WIP not committed yet | Settled: Decision 1, the user commits before handoff |

Round 1: not clean (blockers found). Next: round 2.

## Round 2 (G1, G2, G3 all ran)

| ID | Sev | Summary | Resolution |
|---|---|---|---|
| G1-r2-B1 / G3-r2-1 | 🔴 | `herdr-app do --args` is invalid | FIX: positional JSON everywhere; syntax documented |
| G3-r2-2 / G1-r2-M1 | 🔴 | Tab row has no agent count (dots and +N) | FIX: age appended after the dots (Decision 11) |
| G2-r2-B | 🔴 | File-view drafts keyed by pane are shared across files | FIX: Decision 8 `fileDraftDir`; criteria in P3 |
| G2-r2 / G3-r2 | 🟡 | P1 repeated phrases, whole-block notes, legacy quotes | FIX: store `range` (Decision 6); limits stated (Decision 4) |
| G2-r2 | 🟡 | P4 too big; edge cases | FIX: split into P4 (navigate) and P5 (notes); Decision 10 |
| G3-r2 / G1-r2-M4 | 🟡 | P4 draft location; link-click URL form | FIX: deterministic file draft dir; probe criterion |
| G1-r2-M5 | 🟡 | Drag title uses the main file while hopped | FIX: drag the shown page's file |
| G2-r2 / G3-r2-4 | 🟡 | P7 isolation check can't fail; scan.json flaky | FIX: use check's exec/writeTextFile warnings (AGENTS l.1221); prove-fail step |
| G2-r2 / G1-r2-M3 / G3-r2-5 | 🟡 | P8 git pgrep check unreliable | FIX: observational check (probe commit visible within 5 s of show) |
| G1-r2-M2 | 🟡 | visible.js can't import herdr and be tested | FIX: pure gate fed by the caller |
| G2-r2 / G3-r2 | 🟡 | Drag inside window_drag regions | FIX: probe criterion with stop_propagation fallback |
| G2-r2 / G1-r2-M7 | 🟡 | Switch with only "off" may be invalid | FIX: explicit on and off (Decision 13) |
| G1-r2-M8 / G3-r2-16 | 🟡 | Option storage unknown | FIX: `layouts.minimal.<key>` (AGENTS ~l.940) |
| G1-r2-M9 / G3-r2 | 🟡 | Decision 17 wrong about link.js | FIX: Decision 20 |
| G1-r2-M10 | 🟡 | Select-all has no position | FIX: block top-right |
| G1-r2-M11 / G3-r2-20 | 🟡 | link.js try/catch untestable | FIX: pure `decideLink(click, open)` |
| G1-r2-M6 | 🟡 | Nav history seed | FIX: seeded (Decision 14) |
| G3-r2 | 🟡 | Peruse fallback timers never start on macOS | FIX: verified by code reading (P8 c2) |
| G3-r2-11,14 | 🟢 | overlay.close and tab.close confirmed | FIX: Decision 22 |
| G3-r2-12,15,17,18,19,21 / G2-r2 / G1-r2 nits | 🟢 | Theme names, ageLabel bounds, undefined option, Windows path, .bak mtime, line refs | FIX |

Round 2: not clean. Next: round 3.

## Round 3 (G1, G2, G3 all ran; no blockers)

| ID | Sev | Summary | Resolution |
|---|---|---|---|
| G3-r3 | 🟡 | P7 (checking) can't show any effect; check runs no timers or async work | FIX: user dropped the phase (non-goal); phases renumbered (11 total) |
| G3-r3 | 🟡 | No module paths or signatures for test-first | FIX: a Module line per phase |
| G2-r3 / G1-r3 / G3-r3 | 🟡 | P4: external links once on_link_click is attached | FIX: Decision 10, exec open/xdg-open; criterion 3 |
| G2-r3 | 🟡 | P4 scroll restore impossible | FIX: scroll_to_item of the link's block (Decision 10) |
| G2-r3 | 🟡 | P4 hops not read-only | FIX: note affordances disabled on hops until P5 |
| G1-r3 / G3-r3 | 🟡 | P5 sidebar vs doc-view contradiction; preview needs a click | FIX: Decision 11 (sidebar shows all, doc tints per page); shot of the sidebar |
| G3-r3 / G2-r3 | 🟡/🟢 | First-visit order; labels | FIX: earliest `created`; path relative to main file |
| G2-r3 / G3-r3 | 🟡 | P3 draft check circular | FIX: write to fileDraftDir(A) only; A tinted, B not; grep main.js |
| G2-r3 | 🟡 | P3 missing files | FIX: `exists` dep, test (Decision 7) |
| G2-r3 / G1-r3 / G3-r3 | 🟡/🟢 | Hash unspecified | FIX: FNV-1a 32 with standard vectors |
| G1-r3 / G2-r3 | 🟡 | P7 git live check can't fail | FIX: git verified by unit tests and code reading; live sanity only |
| G1-r3 | 🟡 | Refresh per mod on resume | FIX: Decision 13 |
| G1-r3 | 🟡 | P1 whole-block compares only the render source | FIX: compare `b.src` too |
| G1-r3 / G3-r3 | 🟡 | P2 button while another note open; mechanism | FIX: save then start (Decision 5); popup overlay at selection.position preferred |
| G1-r3 / G3-r3 | 🟡 | P11 seed timing; selection restore before load | FIX: Decision 15 |
| G3-r3 | 🟡 | Palette entry placement and groups | FIX: table in P6 |
| G3-r3 | 🟡 | P1 light/dark live check impossible | FIX: human check in Verification |
| G1-r3 | 🟡 | Decision 8 wording | FIX: "keyed by the file alone" |
| G2-r3 | 🟢 | Explicit "on" locks show/hide | FIX: documented consequence (Decision 14) |
| rest of nits | 🟢 | geocache in neither list, palette close, gate table, hop overflow, dragPath signature, stale text | FIX |

Round 3: not clean (majors). Next: round 4.

## Round 4 (G1, G2, G3 all ran; no blockers)

| ID | Sev | Summary | Resolution |
|---|---|---|---|
| G2-r4-M1 | 🟡 | P5 index-based note paths use the main page's blocks | FIX: `this.blocks` = shown page while hopped; stamping and sidebar-click rules (Decisions 10, 11); P5 criterion 5 with `notesForPage` |
| G2-r4-M2 | 🟡 | P4 criterion 4 unverifiable; cap logic in main.js | FIX: pure `hopStack` with tests; expanded human check |
| G1-r4-1 / G3-r4-3 | 🟡 | scroll_to_item can't reach nested blocks | FIX: scroll restore dropped; return opens at top (Decision 10) |
| G1-r4-2 | 🟡 | Note-button popup props match the launcher | FIX: `p.noteButton` branch before l.91; `this.viewId` |
| G1-r4-3 | 🟡 | "File view" ambiguous (spool `kind:file`) | FIX: person-launched only (Decision 8) |
| G1-r4-4 | 🟡 | Project READMEs don't exist | FIX: root README sections (Environment) |
| G1-r4-5 | 🟡 | Back semantics inconsistent | FIX: pop one level everywhere |
| G1-r4-6 | 🟡 | Tooltip wording ambiguous | FIX: exact format (Decision 12) |
| G3-r4-1 | 🟡 | `ls -td */` picks `replies/` | FIX: `rv-*` |
| G3-r4-2 | 🟡 | on_link_click probe needs a human | FIX: marked as a human step; resolver accepts all forms; CONSULT fallback |
| nits | 🟢 | fs.stat limited to home → readTextFile; one `safe`; per-file float key; TextView id depth; MD deletes; ls-files cap; veil fallback; Decision 14 wording; select-all human check | FIX |
| G2-r4 nit | 🟢 | Palette shot doesn't show the entries | CONTEST: the human check covers it |

Round 4: not clean (majors fixed). Round 5 is the cap.

## Round 5 (G1, G2, G3 all ran; no blockers): cap reached

| ID | Sev | Summary | Resolution |
|---|---|---|---|
| G2-r5-M1 / G1-r5-F2 / G3-r5-2 | 🟡 | Main-file reload while hopped overwrites `this.blocks` | FIX: reload updates the saved main blocks (Decision 10); P4 criterion 3a |
| G2-r5-M2 | 🟡 | `isHtml` from `this.file` breaks markdown hops | FIX: decided per shown page |
| G2-r5-M3 | 🟡 | `resolveDocLink` null ambiguous; relative non-md; anchors | FIX: tagged result type and tests |
| G2-r5-M4 / G3-r5-1 | 🟡 | Popup may steal the keyboard and break ⌘C | FIX: probe first; frameless window fallback; CONSULT |
| G1-r5-F1 / G3-r5-3 | 🟡 | Git status codes are one letter per entry | FIX: `deleted` set of paths with any D entry |
| G1-r5-F3 | 🟡 | `safe` lives in ui.js | FIX: moved to links.js; ui.js and main.js import it |
| G3-r5-4 | 🟡 | Feedback format underspecified | FIX: Decision 11 (heading level, numbering, general notes, no-main-file labels) |
| nits | 🟢 | Fallback-only gate timers; space-tree timer exempt; editing sentinel; startEdit params; missing hop file; probe cleanup | FIX |
| nits | 🟢 | scan.json flake, by-eye compare, quoted drag paths, Phase 5 size | ACCEPTED RISK |

Round 5: majors found and fixed; not converged (two consecutive clean rounds were never reached). Cap reached → user decision.
