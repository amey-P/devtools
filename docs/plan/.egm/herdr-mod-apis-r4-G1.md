# Review r4 (G1): herdr-mod-apis.md

Reviewer with no prior context. I checked the line references against the working tree (WIP, per Decision 1) and against `~/.config/herdr-app/{AGENTS.md,herdr.d.ts,gpui-kit.d.ts}` and `herdr-app commands`. The test command gives 24 pass and 1 skipped, as the plan says. Most line refs are accurate to within a few lines.

## Findings

### 🟡 Major

1. **Phase 4 Slice, Decision 10 ("Back ... `ScrollHandle.scroll_to_item`"): `docScroll.scroll_to_item(<block index>)` can't reach a block.** AGENTS.md ~l.1325 says `scroll_to_item(index)` reveals "a zero-based **direct child**" of the tracked area. In `main.js` l.1167 the direct children of `pr-doc` (`track_scroll(this.docScroll)`) are an absolute wash div (0) and one content `v_flex` (1). The blocks sit several levels deeper, inside the page card. Built as written, Back scrolls to child 0 or 1, or does nothing. Criterion 4 ("Back returns ... with the link's block scrolled into view") and the Phase 4 human check then fail. Either the plan has to say the blocks must become direct children of a tracked scroll area (a restructure, which affects the Phase 2 scroll detection too), or it has to name a different mechanism.

2. **Phase 2 Notes ("Preferred button mechanism: `openOverlay({kind:"popup", ... props:{noteButton:true, owner}})`"): this popup would start as the launcher.** `main.js` l.91 treats any copy with `p.overlay && !p.id && !p.kind && !p.float && !p.pill` as the launcher. That copy runs `runLauncher`, which takes queued reviews from `.float/`, opens a reply review when the queue is empty, and closes itself. A `{noteButton, owner}` popup matches that test. The plan doesn't say `init` needs a `noteButton` branch ahead of the launcher check. An implementer who follows the note literally gets a button that vanishes and may pull reviews off the queue. Only the human check would catch it.

3. **Phase 3 criterion 2 ("`fileDraftDir` used for `kind:"file"` views"), Decision 8: "file view" can be read two ways.** In `main.js` the `kind` getter (l.331) returns `this.req?.kind ?? this.launch?.kind`. Reviews opened with `peruse.mjs open <file>` are bridge requests with `kind: "file"` and an `id`, and their drafts live in the spool dir. Decision 7 means props `{kind:"file", file}` with no id (`this.launch`). Both readings pass a grep for "`fileDraftDir` used for `kind:"file"` views". If the implementer keys on `this.kind === "file"`, id-based file reviews lose their spool draft. Phase 1's live check depends on writing `draft.json` into that spool dir. The plan should say "props-launched file views (`this.launch?.kind === "file"`, no `id`)".

4. **Phases 6.5, 7.5, 8.5, 9.6, 10.4, 11.4, and Goal l.20 ("READMEs updated"): most of the READMEs these criteria name don't exist.** The repo has only `README.md` (root, with "Git in the sidebar" and "Agent usage widget" sections) and `herdr-peruse/README.md`. There's no README in `herdr-git/`, `herdr-usage/`, `herdr-sidebar/` or `herdr-minimal/`. "Each project's README", "The README mentions the age" (space-tree) and "The README lists the options" (minimal) leave the implementer guessing whether to create new files or edit sections of the root README. The root README has no space-tree or minimal section. A validator can't tell which file was meant.

5. **Phase 4 Goal, criterion 4 and Decision 10 vs Phase 4 Slice: does Back return to the main page or go back one level?** The Goal, Decision 10 and criterion 4 say "Back returns to the **main page**". The Slice says "Back **pops the stack**", and Decision 10 allows a stack 20 deep. After two hops (a → b → c), Back from c goes to a under one reading and to b under the other. The plan also doesn't say where an intermediate hopped page is scrolled when you return to it. The tests and the human check only cover one hop, so the difference won't show up in verification.

6. **Phase 8 criterion 3, Decision 12: "the `dot()` tooltip ... reads `<status> · <age>`" can mean replace or insert.** Today the tooltip is `${program} · ${status}[ · ${title}]` (space-tree `main.js` l.104). Read literally, the agent name and title are dropped. Read as a fragment, the age goes after the status and everything else stays. The rail `tabCard` status cell (l.302) is just `a.status`, so the literal reading fits there. The plan should give the full tooltip string.

### 🟢 Nit

7. **Phase 2 Slice ("calls `startEdit(block, "comment")` with the quote and range"):** `startEdit(block, type, cx, ann = null)` (l.585) has no quote or range parameter and always sets `quote` to `b.src`. `saveEdit` (l.605–616) builds new notes without `range`. The signature change and saveEdit's range pass-through are implied but not stated.
8. **Phase 1 Module (`focusId?: string | null`), criterion 2 ("includes the note currently being written"):** a new note being written has no id until `saveEdit` runs. The plan doesn't say how it gets `strong: true`, or what id it carries in `notes`. The caller's filtering of notes by `block`, and by `file` from Phase 5 on, is also left implicit.
9. **Phase 5 Module/criterion 1:** the plan doesn't say where general notes go relative to the `From <file>` groups (today they come last), whether the `## n.` numbering runs on across groups, or what heading level a group uses. It also doesn't define the label when `mainFile` is null (plan, ask or reply reviews, which still have `req.cwd`).
10. **Phase 3 Notes ("right or down: `run("pane.split", {direction, mod, props})`"):** `pane.split` takes an optional `pane`. Without it, Herdr splits the focused pane rather than `source.pane`. The plan doesn't say which one it wants.
11. **Phase 3 Module (`safe(s)`, "copied from main.js"), and Key files l.86 ("`safe()` is used there"):** `safe` is defined in `herdr-peruse/mod/ui.js` l.17, not main.js.
12. **Phase 3 Goal ("in any terminal") vs Slice:** only layouts that list `peruse` in `link_handlers` (minimal, or personal layouts Herdr auto-adds to) route the click. Decision 7 says the props are `{kind:"file", file}`, but the Slice adds `pane` and `tab`.
13. **Phase 3 criterion 7 ("default float placement"):** this only holds if the tester's peruse `config.json` leaves `window.place` at float.
14. **Phase 4 criterion 3, Decision 10 ("non-markdown local links open externally with `exec("open", [url])`"):** if the probe shows relative URLs (`x.png`), passing the raw `url` opens it against Herdr's cwd, not the page's folder. The plan doesn't say to resolve it first.
15. **Phase 2 / Decision 5:** the plan doesn't cover a selection made while a **general** note (block null) is open, or whether HTML blocks get the selection button. Their selections have no `range`, and their `src` holds tags.
16. **Environment, API references l.140:** "`OverlaySpec.at` takes window-relative pixels" is listed under AGENTS.md, but it's in `herdr.d.ts` l.469. Key files l.130 says "`sidebar` and `git` have `window_drag: true`", but `spaces-tree` has it too.
17. **Phase 11 criterion 2 ("A restored `target` whose worktree is gone lands on the overview"):** this doesn't cover a repo with one worktree left, where `hasOverview()` is false.

## Phase paraphrases

**Phase 1:** Adds a pure `quoteRanges` in `herdr-peruse/mod/quotes.js`, with tests, and markdown blocks paint each note's quote with `highlight_range`. The focused note is drawn stronger. You see it by writing a `draft.json` with a quoting comment into a spool dir, reopening the review as a tab, and checking `herdr-app shot` for the tint. It depends on nothing except the committed WIP (Decision 1).
Guessed or ambiguous: findings 8.

**Phase 2:** Selecting text in a block shows a "Note on selection" popup, which starts a comment quoting the selection and its source range. While a note on the same block is open, a selection narrows its quote, and the ⌘C/`pbpaste` path is removed. It's verified by `selectionQuote` unit tests, a range round-trip through `draft.json`, a grep that `useCopied` is gone, and a human check. It depends on Phase 1's tinting.
Guessed or ambiguous: findings 2, 7, 15.

**Phase 3:** Peruse declares a file link rule, and its `link.js` makes a Cmd/Ctrl-click on an existing `.md`/`.markdown`/`.mdx` path open a plain file view. Each file view gets its own draft dir (`fileDraftDir`), and minimal lists `peruse` in `link_handlers`. It's checked by `decideLink`/FNV unit tests, `herdr-app check`, a live check that a draft for README.md doesn't show up on another file, and a human Cmd-click. It depends on Phase 2 only through the strict ordering.
Guessed or ambiguous: findings 3, 10, 11, 12, 13.

**Phase 4:** Clicking a local markdown link in a peruse doc shows that file read-only in the same view, with a Back button and a hop stack. Other links open externally. It's checked by a probe of what `on_link_click` passes, `resolveDocLink` tests, a live render shot, and a human click-and-Back. It depends on Phase 3's file views.
Guessed or ambiguous: findings 1, 5, 14.

**Phase 5:** Hopped pages get note affordances. Notes there carry `file`, are stored in the main review's draft, are grouped in the sidebar, and appear in feedback under `From <relative path>`. It's checked by `toMarkdown` tests (including a byte-identical snapshot), a live shot with a hand-written two-note draft, and a human send. It depends on Phase 4's hops and Phases 1–2's note UI.
Guessed or ambiguous: finding 9.

**Phase 6:** Four `mod.json` files gain `palette` entries that open git, usage settings, the peruse inbox and peruse settings. A git-side test validates every repo palette entry. It's checked by the test, by opening the palette in a shot, and by a human search for "usage". It depends only on the ordering.
Guessed or ambiguous: finding 4 (READMEs).

**Phase 7:** A pure `visible.js` gate, copied into git, usage and peruse, pauses the listed periodic timers while `window().visible` is false. It runs one refresh within ~2 s of the window showing again. It's checked by gate tests and a byte-identical test, by `scan.json`'s mtime staying put across a 150 s hide and updating within 10 s of showing, and by a git sanity shot. It depends only on the ordering.
Guessed or ambiguous: finding 4.

**Phase 8:** space-tree adds a pure `age.js`. Tab rows with a blocked or done agent show a tinted wait label after their dots, and the tooltip and rail card show `<status> · <age>`, refreshed by a 30 s timer. It's checked by unit tests and by spawning an unfocused `claude` tab, then taking shots 2 minutes apart. It depends only on the ordering.
Guessed or ambiguous: findings 4, 6.

**Phase 9:** `minimal.json` gains four Look options (show git, show usage, fade, rounded), and agent-usage skips scans while `show_usage` is false. It's checked by editing `layouts.minimal.*` in settings.json and taking shots, by the `scan.json` mtime, and by Decision 22. It depends only on the ordering, though it uses `show_usage` alongside Phase 7's gate.
Guessed or ambiguous: finding 4.

**Phase 10:** Git status rows, present commit-detail files and the peruse title become `drag_paths` sources that type absolute paths into a terminal. A pure `dragPath` decides each path. It's checked by a human probe of drag vs window-drag, unit tests and a human drag. It depends on Phase 4/5 for which page the title shows.
Guessed or ambiguous: finding 4.

**Phase 11:** A pure `nav.js` history lets the mouse side buttons in the git window step through overview, worktree and commit selections. It's checked by nav unit tests and a human back/forward walk. It depends only on the ordering.
Guessed or ambiguous: findings 4, 17.
