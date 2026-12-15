# Review r1 (G1): docs/plan/herdr-mod-apis.md

I checked the plan against the repo at HEAD 7e5aeba plus the uncommitted peruse WIP, and against `~/.config/herdr-app/{AGENTS.md,herdr.d.ts,gpui-kit.d.ts}`. I ran the test command and got 25 tests: 24 pass and 1 is skipped, which matches the plan.

## Phase paraphrases

**Phase 1: Peruse quote by selection.** Afterwards, selecting text in a peruse block sets or narrows a note's quote, and ⌘C/`pbpaste`/"Use copied text" are gone. Every block note's quote is tinted, and the active note's tint is stronger. You see it in a `herdr-app shot` of a draft with a quoted span, and a human drag-selects to check. It depends on the TextView `on_selection_change`/`highlight_range` APIs and on the user's WIP commit.

**Phase 2: Cmd-click .md opens peruse.** Afterwards, peruse's `mod.json` has a `link_handlers` file rule, and a new `link.js` opens `.md`/`.markdown`/`.mdx` paths in peruse and passes everything else. `minimal.json` lists `peruse` under its root `link_handlers`. A human Cmd-clicks an echoed README path, and `herdr-app check` validates `link.js`. It depends on Phase 1, though only for ordering.

**Phase 3: Palette entries.** Afterwards, the command palette lists entries for the git window, usage settings, peruse inbox and peruse settings, all via `mod.open`. A test lints every repo `mod.json` palette array, and a human types "usage" into the palette. It depends on Phase 2, though only for ordering.

**Phase 4: `checking()` guards.** Afterwards, six mod entry files skip exec, watchers, writing timers, overlays and file writes during `herdr-app check`. You see it by running check under a temp `HERDR_APP_HOME` and finding no mod-written files, while normal runs still populate the UI. It depends on Phase 3, though only for ordering.

**Phase 5: Pause timers while hidden.** Afterwards, a `visible.js` helper is copied into git, usage and peruse, and it gates their timers on `window()?.visible`, with one refresh on hidden→visible. You see it through unit tests of the transition logic, plus live checks: the usage cache mtime stays frozen and no `git status` runs while hidden. It depends on Phase 4, because `checking()` makes `window()` null.

**Phase 6: space-tree state age.** Afterwards, blocked and done agents show `<status> · <age>` from `AgentInfo.since`, refreshed by a timer that runs only while such agents exist. You see it in pure `ageLabel` tests and in a shot of a finished background agent. It depends on Phase 5, and reuses its visibility helper if present.

**Phase 7: Minimal layout options.** Afterwards, `minimal.json` declares four `options` (show git, show usage, fade unfocused, rounded) that patch blocks `git`, `usage` and `main`. You see them in Settings › Look, and in shots per option compared with a default shot. It depends on Phase 6, though only for ordering.

**Phase 8: Drag file paths.** Afterwards, git working-tree file rows, git commit-detail file rows and the peruse header file carry `drag_paths`, using a tested path-joining helper. A human drags a changed file into a shell. It depends on Phase 7, though only for ordering.

**Phase 9: Git mouse back/forward.** Afterwards, the git window keeps a 50-entry `{view, sel}` history in `nav.js` that the mouse side buttons step through. You see it in `nav` unit tests and a human click-through. It depends on Phase 8, though only for ordering.

## Findings

### 🔴 Blocker

1. **Phase 9 Goal, Slice, criterion 5, and Environment "Key files" (l.47): the git window has no "graph" view.** `herdr-git/main.js:94` types `this.view` as `"overview" | "detail"` only. The commit graph lives inside "detail". The plan's "overview ↔ graph ↔ the commits you selected" and the human check "overview → graph → select A → select B; back three times returns through A, the graph and the overview" describe a state that doesn't exist. As written, "back three times" from B has only overview/detail(no sel)/A to visit. The implementer has to guess whether "graph" means "detail with no selection" or a new view.

2. **Phase 6 criterion 2, criterion 4, and the note on l.180: the "agent row" doesn't exist in the expanded tree, and the only status text is in the rail.** `herdr-sidebar/space-tree/main.js` draws agents in the expanded tree as dots only (`tabRow` l.187–208, `dot` l.93). Their only text is the tooltip (l.105). The status text at ~l.303 is in `tabCard`, which is the HoverCard content of `tabCluster` (l.241–264). That is used only by `rail()` (l.359), the collapsed rail. So "the agent row (~l.303) shows `<status> · <age>`" contradicts "the collapsed rail (~l.311–335) is unchanged". The live check "`herdr-app shot` shows its age" can't pass in the default wide sidebar either: tooltips and hover cards don't appear in a shot unless hovered. It's unclear where the age should be visible.

3. **Phase 2 notes (l.98) and Slice (l.82): the opening mechanism contradicts itself.** The Slice says to open the file "the same way `peruse.mjs open` does". That path creates a spool request via `bridge.mjs openDoc` (`opener: "person"`), and the launcher then opens it by request id (`main.js:202–206`). The notes say to use "the same props the launcher uses for `opener: "person"` files". Then they offer `openReviewWindow` (`ui.js:303`), which takes a spool request `id` and `req`, not a file, or props `{kind:"file", file}`. Those props skip the spool entirely: the draft lives in `data/peruse/pane-…` (`main.js:117–121`), with no request for the bridge or inbox. "Do not shell out to node" rules out the only way `link.js` can create a spool request. The implementer must pick between two different behaviours: a spool-backed review, where notes go to the agent in the tab, or a pane-local file view.

### 🟡 Major

4. **Phase 1 criterion 6 vs the notes (l.78).** The criterion requires that "with no note open it starts one quoting the selection". The notes say "A selection made only to copy text must not start a note" and let the implementer choose quote-mode-only or a "Note on selection" affordance. With either choice, a plain selection with no note open doesn't start a note, so criterion 6 fails as written. The Slice (l.59) also says the selection goes straight into "a new note on that block".

5. **Phase 1 criteria 1–2: which source the offsets and quotes refer to.** "Block source" is ambiguous. Markdown blocks render `b.src`, but HTML blocks with `b.markdown` render that string as Markdown (`main.js:1325`, `types.d.ts:191`). For those, `range` and `highlight_range` refer to `b.markdown`, not `b.src`, yet the note says to skip HTML blocks entirely. It's also unclear whether the stored quote is `src.slice(range)` (which keeps markup) or `selection.text` (plain). That choice decides whether criterion 2's "plain-form only → no range" rule makes most quotes untinted. The plan also doesn't say which occurrence to tint when a quote appears more than once, or whether choice annotations (whose `quote` is the whole `b.src`, `main.js:668–669`) count as "block notes" for tinting.

6. **Phase 5 criterion 4 vs the notes (l.159): the git live check can't pass.** The notes keep `watchFolder` loops running while hidden. Git's local watch triggers `refresh(cx, "status")`, which runs `git status`. The check both touches a file while hidden and asserts that `pgrep` finds no Herdr-started `git status` while hidden. If the touch happens during the 30 s sample, the watch fires and the check fails. Either the check must avoid repo changes during sampling, or watch-triggered refreshes must also be gated. The plan says neither.

7. **Phase 5 criterion 4 ("within 2 s of restore") and criterion 3: resume detection.** The helper is described as transition logic fed by timer ticks. Git's fastest timer is 10 s and usage's `CHECK_MS` is 30 s, so a tick-driven `resume` can't promise 2 s. `herdr.d.ts:335` says to "use `render` to restart when true". Is the resume edge detected in `render()`? If so, `render` must not spawn or notify (`geocache.js:6`), so how is the refresh scheduled? The criterion also says "refresh once as soon as it's visible", but it's unclear whether usage's resume forces a scan or only re-runs the due check.

8. **Phase 5 criterion 3 and Phase 4 criterion 2: wrong location for the usage scan cache.** `scan.mjs:45,67` writes its cache to `~/.cache/herdr-agent-usage/scan.json`, not under `data/agent-usage/`. That folder holds `config.json` and `store.json` (`main.js:176` says store.json "churns every scan"). Phase 5 says to watch "the usage scan cache under `~/.config/herdr-app/data/agent-usage/`", so the implementer must guess `store.json`. Phase 4's temp-`HERDR_APP_HOME` measurement can't see `~/.cache` writes at all. Also, "2× the usage cadence" is ambiguous: `CHECK_MS` (30 s) or `scan.everyMinutes` (default 1 min, `config.js:12`).

9. **Phase 4 criterion 2: the measurement can pass without the guard.** It runs `herdr-app check <repo folder>` under an empty `HERDR_APP_HOME`. agent-usage execs `${appHome()}/mods/agent-usage/scan.mjs` (`main.js:283`), which doesn't exist in the temp home, so no scan output appears either way. `<stamp>` is never created in the command. The plan doesn't say whether to point check at the repo folder or an installed copy inside `$H`. The "geocache queue file" doesn't exist: the queue is in memory, and the timer writes icon SVGs into `${appHome()}/<rel>` (`geocache.js:17,41–50`).

10. **Phase 4 scope (Goal l.129 vs criterion 1 l.132).** The Goal says "our mods" load without "launchers … `openOverlay`". The shim mods `usage-settings`, `peruse-inbox`, `peruse-settings` and the `review` compat mod all call `openOverlay` in `init()` (e.g. `herdr-usage/usage-settings/main.js:9`), yet criterion 1 and criterion 2 don't list them. It's unclear whether they're in scope. Guarding them wouldn't retire them, so the l.12 non-goal doesn't settle it.

11. **Phase 4 criterion 1 and the Non-goal on l.11: `herdr-minimal/space-icons` isn't in the minimal layout.** `minimal.json` uses `space-tree` (from herdr-sidebar). No installed layout uses `space-icons`: the `si-*` layouts use `space-icons-base`/`space-icons-g`. "`herdr-minimal/space-icons` is the live mod" contradicts the layout. Phase 4 criterion 3's shot never exercises space-icons, and `npm run typecheck -- minimal` is the only check on it.

12. **Phase 8 criterion 2 and Environment l.47: wrong location for the working-tree file rows.** `herdr-git/sidebar.js` is 596 lines, so "~l.629" doesn't exist. The sidebar's working-tree file list comes from `g.statusCard(...)` (`sidebar.js:562`), which is defined in `herdr-git/main.js:582` and also drawn in the window (`main.js:919`). Adding `drag_paths` there affects both the sidebar and the window, which the plan doesn't acknowledge. It's unclear whether the window's status card should be draggable too.

13. **Phase 8 criterion 2: "only files present in the working tree" for commit details.** The plan doesn't say how to decide this. Render can't do I/O, so presence needs an async existence check per file after `select()` (with `on` for remote machines). Alternatively it could be inferred, for example from "not deleted in this commit". The helper's tests cover only "deleted files give null". Separately, "renamed entries use the new path" can't apply to commit details, because they're loaded with `--no-renames` (`main.js:461`).

14. **Phase 6 criterion 3: "doesn't add a timer when none is".** Starting a timer when an agent becomes blocked or done needs a trigger outside `render()`, because render must not spawn. Agent changes arrive only as re-renders. It's unclear whether a permanent timer that only notifies when needed meets the criterion, or whether a `Task` must be started and cancelled dynamically, and if so from where.

15. **Phase 3 criterion 3: check output for palette entries.** It requires that "`herdr-app check` … reports no skipped or malformed palette entries". AGENTS.md (Mods, "Check before you finish") says check validates link rules and loads the view. It doesn't say check validates `"palette"`. The criterion may be impossible to observe, and the plan gives no fallback.

16. **Phase 3 criterion 1: what "mod folders this repo installs" means.** Install names differ from source folders. `herdr-git` installs as `git`, `herdr-peruse/mod-inbox` as `peruse-inbox`, and the mapping is split across `install.mjs` SPEC and `herdr-peruse/install.mjs` MODS. The test has to hard-code or parse two installers, and the plan doesn't say which.

17. **Phase 5 criterion 2: which timers count.** "Each timer callback … goes through the helper." That would include peruse's 400 ms focus-follow check (`pill.js:51`), the 60 s notify timers (`inbox.js:81`, `main.js:182`), and git's one-shot `timer.after` calls. The Goal mentions only "timer-driven work", and the notes say "3 s fallbacks". It's unclear which timers are in scope.

### 🟢 Nit

18. **Phase 1 criterion 5: the live-check steps are underspecified.** The draft is read once at load (`main.js:378`), so writing `draft.json` after `peruse.mjs open` won't show until it reopens. The step order is ambiguous, and so is how to find the request's spool id: is it the newest `data/peruse/<id>`?

19. **Environment l.31 and Phase 1–2 tests: test folders get installed.** A test under `herdr-peruse/mod/test/` would be copied into `mods/peruse/` by `herdr-peruse/install.mjs`, which excludes only `HERDR_OWNED` names (l.61). Top-level `install.mjs` does exclude `test` for git, space-tree and space-icons. The plan doesn't say where peruse tests live or whether to exclude them.

20. **Phase 8 criterion 2: "the peruse header's file path".** The header shows a base name or title (`main.js:396,562`), not a path. It's unclear which element gets `drag_paths`.

21. **Decision 1: the WIP isn't committed yet.** The uncommitted peruse WIP is still in the working tree. The line numbers in Environment and Phase 1 (e.g. `useCopied` 643, TextView 1325) match the WIP, not HEAD. They'll hold only if the commit lands unchanged.

22. **Phase 7 criterion 1: what the `show_git` / `show_usage` "on" state writes.** "Default true; off sets hidden" doesn't say whether "on" has no `set` entry or sets `hidden: false`. Per AGENTS.md "Layout options", an "on" entry that sets `hidden` would make Show/Hide commands reject changes while on. The l.205 note implies "no on entry", but the criterion doesn't say so.
