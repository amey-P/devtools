# Review r5 / G1: herdr-mod-apis.md

Reviewer with no prior context. I checked the plan against the repo's working tree, which holds the uncommitted WIP that Decision 1 refers to, and against `~/.config/herdr-app/{AGENTS.md,herdr.d.ts,gpui-kit.d.ts}`. Baselines confirmed: the test command gives 24 pass and 1 skipped, and `npm run typecheck -- peruse` shows only `blocks.js(208,10) TS7053`. Most line references match within a few lines.

Totals: 0 🔴, 3 🟡, 9 🟢.

## Findings

### 🟡 F1: Phase 10 (l.490–491), the dragPath/`present` rules assume compound status codes that the data never has
`herdr-git/load.js` l.36–37 splits porcelain `XY` into two entries: `staged.push({path, code: xy[0]})` and `modified.push({path, code: xy[1]})`. So `f.code` is always one character (`M`, `A`, `D`, `?`, `U`). It is never `MD` or `AD`. Two consequences:
- "Status rows likewise give null for codes containing `D`, and the `dragPath` tests include `MD`" tests a value that cannot occur.
- Take a file that is staged as modified and deleted in the work tree (`MD`). Its **Staged** row has code `M`, so `dragPath` returns a path to a file that is not on disk. The rule the plan intends, "don't drag files missing from the work tree", is therefore not met.

For commit-detail entries, subtracting `modified` entries with code `D` happens to work. The implementer still has to guess whether "working-tree entry" means the `modified` group only, or any group. The plan should say that status rows look at the path's entry in `status.modified`, or something equivalent, and should drop `MD`/`AD` from the examples and tests.

### 🟡 F2: Phases 4–5 (Decision 10 l.41, Phase 4 slice l.272), what a live reload of the main file does while hopped is unspecified
While hopped, `this.blocks` holds the shown page's blocks. But the main page keeps its `watchFolder` and fallback reload (`main.js` l.506–513 → `reloadContent` → `setContent`). `setContent` (l.404–425) overwrites `this.blocks` and `this.text`, and it re-anchors and saves notes against whatever it just split. If the main file changes while you're on `b.md`, the main page's blocks replace the hopped page under a Back header. The saved blocks in the stack also go stale.

Decision 10 only says the *hopped* page is a snapshot. The implementer has to invent a policy: defer the reload until Back, write into the stack's saved entry, or pop to the main page. Criterion 4/5 can't catch any of these choices.

### 🟡 F3: Phase 3 (l.228), `safe()` is not in main.js
"`safe(s)`, moved from main.js. main.js then imports it from `./links.js`, so there's one copy." In fact `safe` is defined in `herdr-peruse/mod/ui.js` l.17. main.js imports it from there (l.49), and ui.js uses it itself (l.305, `openReviewWindow`). ui.js imports gpui, so links.js can't import from it. "One copy" therefore needs ui.js to import or re-export `safe` from links.js, and main.js's import list from ui.js to change.

An implementer who follows the text literally either finds nothing to move, or ends up with two definitions. The grep-style check doesn't cover this.

### 🟢 F4: Phase 7 (criterion 2 l.389, Environment l.102–103, Decision 13), the inbox and pill timers are fallbacks too
`inbox.js` l.79 and `pill.js` l.48 run only after their `watchFolder(spool())` loop breaks. That is the same pattern as the main.js fallback timers. Yet the Environment section calls them "3 s poll", and criterion 2 says peruse views start a gate timer only when their fallback is active while "the inbox and pill always do". With a working watcher, the inbox and pill then run a 2 s gate timer and a resume `load()` with no poll to pause. This is harmless, but the asymmetry rests on a wrong premise and an implementer may wonder which is intended.

### 🟢 F5: Phase 1 (signature l.154, Decision 4), the strong highlight for an unsaved note needs an id
Criterion 2 includes "the note currently being written". A new note has no id (`this.editing.ann === null`), but `quoteRanges` matches `focusId` against `notes[].id`. The implementer must invent a synthetic id for the in-progress note to make it strong, as Decision 4 asks. "Selected" in Decision 4 presumably means `this.selected` (the sidebar pick, main.js l.138), but the plan never names it.

### 🟢 F6: Phase 2 slice (l.185), `startEdit` takes no quote or range
`startEdit(block, type, cx, ann)` (l.585) sets `quote` to `b.src`. "calls `startEdit(block, "comment")` with the quote and range" implies a signature change that isn't listed. `saveEdit` (l.605–616) also needs to carry `range`. This is implied by criterion 2 but not stated.

### 🟢 F7: Phase 5 (Module l.316, Decision 11), labels when there is no main file
Labels are "relative to `dirname(opts.mainFile)`", but agent-published reviews (`kind` plan/ask) have no file. Their links resolve against `cwd` (Decision 10), and `mainFile` is then null. The label format for that case (absolute path, or relative to `cwd`) is a guess.

### 🟢 F8: Phase 5 (Decision 11), a sidebar click on a hop note whose file is now missing or unreadable
Decision 10's toast rule covers link clicks. The plan doesn't say whether it also applies when the sidebar navigates to a hop note's file. I'd assume it does, but it's unstated.

### 🟢 F9: Phase 8 (Decision 12 l.43 vs `tabWait` l.409/421), "longest wait" vs blocked first
Decision 12 says the row shows "the longest wait". `tabWait` picks the oldest *blocked* agent first, and falls back to done only if none is blocked. A done agent that has waited longer than a blocked one is not shown. The tests make the blocked-first rule clear, so this is wording only.

### 🟢 F10: Phase 8 (l.406), the new 30 s timer and Phase 7's pause rule
Phase 8 adds a periodic `timer.every` in space-tree after Phase 7 has made "periodic timers pause while hidden" a rule. The plan doesn't say whether this timer is exempt; it only calls `cx.notify()`, so presumably it is. The same applies to Phase 7's "Confirm by reading each `timer.every` call site".

### 🟢 F11: Phase 3 live check (criterion 5), path form must match exactly
`fileDraftDir` hashes the absolute path as given. The repo lives under `/Volumes/amey/Users/amey/...`, which may also be reachable as `~/...` or through a symlink. If the draft is written using one form of the path and the tab is opened with another, the dirs differ and the check fails falsely. Say "use the same absolute string for both".

### 🟢 F12: Phase 4 criterion 1, probe code
The toast probe is temporary instrumentation. Nothing says to remove it before the phase is accepted.

## Phase paraphrases

**Phase 1.** Afterwards, quoted text in peruse's markdown blocks is tinted, and the note being edited or selected is tinted more strongly. The work is a pure `quotes.js` `quoteRanges` plus `highlight_range` wiring. It is visible by seeding a `draft.json` into a spool review, reopening it as a tab and checking with `herdr-app shot`; unit tests cover offsets and fallbacks. Depends on nothing (beyond the committed WIP).

**Phase 2.** Afterwards, selecting text in a block offers a "Note on selection" button, which opens on a popup overlay. Clicking it starts a comment that quotes the selection and stores its source range. While a note on that block is open, a selection narrows that note's quote instead. The ⌘C/`pbpaste` path is removed. Verified by `selectionQuote` unit tests, a grep, typecheck and a human mouse check. Depends on Phase 1's tinting.

**Phase 3.** Afterwards, Cmd-clicking an existing `.md`/`.markdown`/`.mdx` path in a terminal opens a plain peruse file view, through `link.js`/`links.js` and a `link_handlers` entry in minimal.json. Each file has its own draft folder, keyed by an FNV hash. Verified by `decideLink`/`fnv1a32`/`fileDraftDir` tests, `herdr-app check`, a live check where a seeded draft appears on one file and not on another, and a human Cmd-click. Depends on Phase 2.

**Phase 4.** Afterwards, clicking a link to a local markdown file inside peruse shows that page in the same view, read-only, with a Back button and a hop stack of up to 20. Other links open externally. Verified by a human probe of what `on_link_click` passes, `resolveDocLink`/`hopStack` tests, a render shot, and a human a→b→c walk-through. Depends on Phase 3's file views.

**Phase 5.** Afterwards, hopped pages accept notes. They carry `file`, live in the main review's draft, appear grouped in the sidebar, and come out under `From <path>` in the feedback. Verified by `toMarkdown` snapshot and grouping tests, a `notesForPage` test, a live shot of a seeded two-file draft, and a human send. Depends on Phase 4.

**Phase 6.** Afterwards, four palette entries (git, usage settings, peruse inbox, peruse settings) appear in Herdr's command palette. Verified by a cross-repo `palette.test.mjs`, installs, a palette shot and a human search. Depends on Phase 5 only because the phases run in order.

**Phase 7.** Afterwards, the periodic timers in git, usage and peruse pause while the window isn't visible, and each instance runs one refresh on becoming visible again. This goes through a byte-identical pure `visible.js` gate in three folders. Verified by gate tests, reading the call sites, and a live check of `scan.json`'s mtime while hidden and after showing. Depends on Phase 6.

**Phase 8.** Afterwards, space-tree tab rows with a blocked or done agent show its age (e.g. `4m`), and the dot tooltip and rail card include the age. A 30 s re-render keeps it current. Verified by `ageLabel`/`tabWait` tests and two shots of an unfocused finished agent tab two minutes apart. Depends on Phase 7.

**Phase 9.** Afterwards, Settings › Look for minimal has four options: show git, show usage, fade unfocused (veil) and rounded. Hiding usage also stops its scans. Verified by install with no layout error, shots per option after editing settings.json, an unchanged default look, and a check of `scan.json`'s mtime. Depends on Phase 8. Fallback: if `veil` is rejected, CONSULT.

**Phase 10.** Afterwards, git status rows, commit-detail files that are still present, and the peruse title can be dragged into a terminal to type an absolute path. Verified by `dragPath` tests, a human probe of whether `window_drag` regions steal the drag, installs, and a human drag. Depends on Phase 9.

**Phase 11.** Afterwards, the mouse's back and forward buttons in the git window step through overview, drill and selection history, using a pure `nav.js`. Verified by `nav` unit tests, install and typecheck, and a human walk-through in multi- and single-worktree repos. Depends on Phase 10.
