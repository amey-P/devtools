# herdr-mod-apis.md: review r1 (G3, cold implementer)

What I checked: every repo file, line number and function the plan names; `install.mjs` and `herdr-peruse/install.mjs`; `scripts/typecheck.mjs`; the `herdr-app` 0.1.20 CLI (`--help`, `commands`); and AGENTS.md, herdr.d.ts and gpui-kit.d.ts at the cited lines. I also ran these:

- `node --test 'herdr-*/**/test/*.test.mjs'`: 24 pass, 1 skipped, which matches the plan.
- `npm run typecheck -- <each filter>`: the only error is `blocks.js(208,10) TS7053`, which matches the plan.
- Bare `node --test`: it fails.
- `herdr-app check` on a throwaway mod in a temp `HERDR_APP_HOME`.

## 🔴 Blockers

1. **Environment l.34, Phase 2 SC3 (l.92), Phase 3 SC3 (l.120), Phase 4 SC3 (l.134), Verification 2 (l.254): `./install.sh install <t1> <t2> …` is not supported.** `install.mjs` l.421–428 reads one target, and any extra words make it die with `unexpected 'peruse' after minimal`. Every multi-target command in the plan exits 1. Either list one command per target, or add multi-target support as an explicit task.

2. **Phase 6, Goal, SC2 and Notes (l.165, l.172, l.180): the expanded tree has no "agent row" with status text.** `space-tree/main.js` `tabRow` (l.187–210) draws agents only as dots (`dot()`, tooltip at l.105). The status text at l.303 is in `tabCard`, which is the rail's hover card (`tabCard(` is called at l.264, inside the rail cluster). So SC2 ("the agent row (~l.303) shows `<status> · <age>`") points at the rail. The Notes say "the collapsed rail is unchanged", which contradicts SC2. "Working and idle rows are unchanged" cannot be measured either. Before writing anything I would have to ask:
   - Where does `blocked · 4m` go in the expanded sidebar: a new label beside the dot, the tab row's trailing text, or only the tooltip?
   - Does the hover card change?

3. **Phase 9, Goal, Slice and SC5 (l.229–241): the git window has no "graph" view.** `herdr-git/main.js` l.94 types `this.view` as `"overview" | "detail"`. The Key files line (l.47) also says it is `"overview" | "graph" | "detail"`, and that is wrong. The commit graph is part of `detail`. The human check "overview → graph → select A → select B, back three times" cannot be carried out as written. The history model also needs rework:
   - Detail is reached through `drill(w)`, which sets `this.target` (l.145–157).
   - An entry `{view, sel}` without `target` cannot restore which worktree you were in.
   - Specify the entry as `{view, target, sel}` (or similar), and rewrite SC5 around overview → drill → select A → select B.

## 🟡 Major

4. **Phase 8 SC2 (l.218) and Key files (l.47): `herdr-git/sidebar.js ~l.629` does not exist.** The file has 596 lines. The working-tree file rows are built in `main.js` `statusCard` (l.582–647; rows at ~l.628–640, which already have `.id(\`f-${g.id}-${f.path}\`)`). `sidebar.js` l.562 only calls `g.statusCard`. Point to `main.js` `statusCard`.

5. **Phase 8 Notes (l.225): "Rows are clickable today… confirm click-to-open still works" is false.** Neither the `statusCard` file rows nor `fileRow` (main.js l.851) has an `on_click`, so there is nothing to keep working. Delete the note, or say which click is meant.

6. **Phase 8 SC1 (l.213–217): the path-helper tests describe inputs the code does not have.**
   - "Renamed entries use the new path": git status runs with `--no-renames` (load.js l.176–178, l.337–338), so no rename entry shape exists.
   - "Deleted files give null": working-tree entries have `code: "D"`, but commit-detail entries (`NumStat & {path}`) have no status at all.
   - "Only files present in the working tree" (SC2) needs a filesystem or `exec` check, possibly on a remote machine, so it is not pure.

   Before starting I would ask: what is the helper's input type, where does the deleted or exists signal come from for commit files, and does the existence check run locally or through `hc exec --on`?

7. **Phase 8 SC2 (l.218): the location of the "peruse header's file path" is not given.** No line or function is named in `herdr-peruse/mod/main.js`, and the header renders in several modes (file, doc, reply, spool request). Name the element and which kinds get the drag source.

8. **Phase 1 SC6 vs Notes (l.69 vs l.78): the plan contradicts itself.** SC6 says "with no note open it starts one quoting the selection". The Notes say a copy-only selection must not start a note, and leave the trigger to the implementer. SC6 can't be written as a test until the planner picks one rule: quote/replace mode only, a "Note on selection" affordance, or auto-start. Also unspecified: a selection made in block B while a note on block A is being edited. Does it narrow, move the note, or get ignored?

9. **Phase 1 SC1 (l.61): the quote function's inputs are under-specified.**
   - "Block source" is ambiguous. The TextView is fed `b.markdown ?? b.src` (main.js l.1325), and `range` and `highlight_range` offsets are into that string (gpui-kit.d.ts l.20761–20785), not necessarily `b.src`.
   - "Outside the block" has no meaning, because each TextView reports only its own selection. Perhaps this means a `range` past the source length?
   - If `range` is preferred, the stored quote includes markup (`**x**`), while `text` gives the plain form. Say which one is stored, because the feedback output and `setContent`'s re-anchoring both read it.
   - Say which range to highlight when the quote occurs more than once (SC2).

10. **Phase 1 SC5 (l.65–68): the live check can't be reproduced as written.** The draft is read once, in `load()` (main.js l.378). Writing `draft.json` into an already-open view shows nothing until it reopens. The plan also doesn't give the spool dir for `peruse.mjs open`. A person launch uses `data/peruse/pane-<pane>` (l.121) or `data/peruse/<id>`. Give the exact path and the order of steps: write, then open or reload. Also note that `peruse.mjs` exits 3 outside a Herdr terminal (bin/peruse.mjs l.66), so the step needs `HC_TERMINAL_ID`.

11. **Phase 2 SC2 (l.91) and Phase 3 SC3 (l.120): `herdr-app check` does not report what these criteria rely on.** On 0.1.20, with a temp `HERDR_APP_HOME`, all three of these returned "check passed", exit 0:
   - a mod with `link_handlers` and no `link.js`
   - the same mod with a `link.js` that does not export `handleLink`
   - a mod whose palette had an empty title, an unknown command and a duplicate entry

   So "it verifies `link.js`" and "no skipped or malformed palette entries" can't fail. Swap them for checks that can fail: the Phase 3 unit test for palette shape, a grep for `export async function handleLink` or `export function handleLink`, and a file listing of the installed `mods/peruse/link.js`.

12. **Phases 2 and 7 (l.92, l.100, l.187–200) vs `install.mjs` `syncFile` (l.243–254): the layout file may be adopted back into the repo.**
   - If the installed `layouts/minimal.json` is newer than the repo copy, `install minimal` copies Herdr's version over the repo file and saves the repo version as `.bak`. The `minimal.json.bak` already in the repo shows this has happened before.
   - Herdr writes into personal layouts: it adds a link-rule mod the first time it sees one (AGENTS.md l.1186), and the theme picker writes there too.
   - So installing peruse in Phase 2 can make the live layout newer, and the next `install minimal` then throws away the repo's Phase 2 and Phase 7 edits.

   The note "make sure minimal.json stays the source of truth" doesn't say how. Specify the order (install minimal first, then peruse), or require a check that `git diff` shows no adopted changes after install.

13. **Phase 5 SC4 (l.154) is contradictory and can't be measured.**
   - The Notes keep `watchFolder` loops running (l.159), and git's watch triggers `refresh` (`git status`) on file events. So "a file touched while hidden" produces a git status run while hidden, and that run fails the `pgrep` half of the criterion.
   - The file would also already show as changed before the restore.
   - "Within 2 s of restore" is impossible for a timer-tick helper whose fastest git timer is 10 s. Only a `render`-driven resume, as herdr.d.ts l.334 recommends, can meet it.

   Decide whether watch-driven refreshes also pause while hidden, and make SC1's helper model a render-time resume, not only per-tick transitions.

14. **Phase 5 SC1 (l.148): bare `node --test` fails.** It picks up `herdr-gleam/space-icons/parity/*.test.js` and `shell/*.test.ts`, which fail. Use the Environment glob. Also give the helper's test location, since the helper is copied into three mods (Decision 10). Should a test assert the copies are identical, as `space-tree/test/geo.test.mjs` does for geo.js?

15. **Phase 5 SC2 (l.149): "each timer callback" is too broad.** Taken literally, it includes `pill.js` l.51 (a 400 ms animation tick), `inbox.js` l.81 and `main.js` l.182 (60 s re-renders for relative times). The goal is "timer-driven work". List exactly which `timer.every` call sites must be gated.

16. **Phase 5 SC3 (l.150–153): the usage "scan cache" is not named, and the restore step is missing.**
   - `data/agent-usage/` holds only `config.json*` and `store.json`. The scan result goes to `localStorage`, which appears to be `store.json` (main.js l.292), and that file can churn for other reasons.
   - "2× the usage cadence" could mean `CHECK_MS` (30 s) or `scan.everyMinutes` (default 1).
   - There is no `window.restore` command, so say how to un-minimize: osascript, or running `herdr-app` with no arguments.

17. **Phase 4 SC2 (l.133): the check-isolation test can pass without the guard.**
   - With a fresh `HERDR_APP_HOME`, the mods' own paths, such as `${appHome()}/mods/agent-usage/scan.mjs` (usage main.js l.283) and the peruse `.float` queue, don't exist. The side effects fail or do nothing whether or not `checking()` is present.
   - `<stamp>` is never created. In a fresh temp dir `-newer` adds nothing.
   - `herdr-app check` writes `jsconfig.json` and `gpui-kit.d.ts` into the checked folder, not into `$H`. I measured the trivial-mod baseline in `$H` as empty.

   Install copies into `$H/mods/` first (`HERDR_APP_HOME=$H ./install.sh install …`, one target at a time), check those folders, and diff `$H` before and after.

18. **Phase 7 SC4 (l.200): "looks identical" in a before/after shot can't be measured.** The frame contains the usage numbers, the clock and pulsing agent dots. Say what counts as identical: a pixel diff of a cropped pane-corner region, or a visual comparison by the validator.

19. **Phase 2 Notes (l.98): opening peruse from `link.js` is under-specified.**
   - `openReviewWindow(id, req, cfg)` (ui.js l.303) takes a spool id and request, not a file, so it doesn't fit `{kind:"file", file}`.
   - `ui.js` imports `gpui-kit` and `gpui-base`. AGENTS.md says only that a handler can import the usual functions from `"herdr"`, so it is unclear whether `link.js` may import `ui.js`.
   - Give the call: likely `openOverlay({kind:"window", mod:"peruse", props:{kind:"file", file}})`, or `tab.new`/`pane.split` per `window.place`.
   - Say which `pane` and `tab` to pass. main.js l.119 falls back to `focused()`, but the click's `source.pane` is the right one.

20. **Phase 3 SC1 (l.110): "`mod.open` names are mod folders this repo installs" has no source of truth a test can import.** The names live in `install.mjs` `SPEC` and in `herdr-peruse/install.mjs` `MODS`, and both files run `main()` when imported. Say whether the test hard-codes the list, globs for every repo folder with a `mod.json`, or whether the planner exports the lists.

## 🟢 Nits

21. **Key files l.43:** `openOverlay` is imported from `"herdr"` (ui.js l.7), not a ui.js helper. `readReview` is at l.331.
22. **Phase 1 Notes l.76:** there is no `reanchor`. The re-anchoring logic is `setContent` (main.js l.402–425).
23. **Phase 6 SC4 (l.174):** `hc run --bg --name age-test <agent> "say hi"` leaves `<agent>` as a placeholder. A child `hc` terminal also ends when its parent's program ends unless `--outlive-parent` is given. The plan doesn't say whether an `hc run` terminal outside any layout tab shows in `agents()` and space-tree at all.
24. **Phase 6 Notes (l.179):** "If Phase 5's visibility helper is in this mod" can't apply, because Phase 5 doesn't put it in space-tree. Say "don't add it".
25. **Peruse and usage installers copy `test/` folders.** `herdr-peruse/install.mjs` copies everything except the files in `HERDR_OWNED`, and usage's `ModSpec` has no `test` exclude, unlike git, minimal and sidebar. New `herdr-peruse/mod/test/` and `herdr-usage/agent-usage/test/` folders would ship into `mods/`. Add the excludes, or put the tests elsewhere.
26. **Environment l.32:** `npm run typecheck` runs `herdr-app check` on each repo mod folder against the live home. Until Phase 4 lands, that runs the mods' `init()` side effects (scans, the peruse launcher) on the live app. Worth a warning.
27. **Phase 3 Goal (l.104):** the "Git: commit graph" title describes a view that doesn't exist (see 3). `mod.open {name:"git"}` lands on the overview.
28. **Phase 4 SC1 (l.132):** the grep list leaves out both `geocache.js` copies, although the Notes require them to skip the write timer.
29. **Phase 9 SC2 (l.238):** say whether a toggling `select()` (clicking the selected commit again clears it, l.448) and `j`/`k` stepping (`move` → `select`) each push an entry.
