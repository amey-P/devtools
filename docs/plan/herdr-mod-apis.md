# Adopt Herdr 0.1.16–0.1.20 mod APIs in our mods

Epic: agentctl-f38

## Context
Herdr 0.1.16–0.1.20 added mod APIs that our mods don't use yet:
- TextView selection and highlights
- terminal link handlers
- `mod.json` palette entries
- `window().visible`
- `AgentInfo.since`
- layout `options` with `veil`
- `drag_paths`
- the mouse's back and forward buttons

Some of these replace workarounds we carry today, such as peruse's ⌘C + `pbpaste` quoting. Some stop wasted work, such as polling while the window isn't visible. The rest add small, visible features to mods we already ship.

This plan adopts them one phase at a time, implemented strictly in order (user request). Release notes are in `~/.config/herdr-app/update-notes-cache.md`. The API reference is `~/.config/herdr-app/herdr.d.ts`, `gpui-kit.d.ts` and `AGENTS.md`.

## Goals / Non-goals
- Goal: the eleven phases below, each installed and working in the live Herdr app with the `minimal` layout.
- Goal: READMEs updated wherever user-visible behaviour changes.
- Non-goal: a Dock badge (`setBadge`). Dropped because no peruse copy stays alive to keep a count current.
- Non-goal: `checking()` guards. Dropped after verification: `herdr-app check` 0.1.20 runs no timers or spawned async work, and our unguarded mods print no side-effect warnings under check.
- Non-goal: `terminalRows` / `terminal.send_key` in peruse, and editor Markdown coloring or soft wrap.
- Non-goal: anything under `herdr-gleam/`.
- Non-goal: retiring the shim mods (`usage-settings`, `peruse-inbox`, `peruse-settings`, `review`) or changing existing keys.json bindings.
- Non-goal: mouse back/forward in peruse. Peruse gets its own Back button for link hops in Phase 4.
- Non-goal: multi-target `install.sh`. Install one target per command.

## Decisions
| # | Decision | Why | Decided by |
|---|----------|-----|-----------|
| 1 | The user commits the uncommitted peruse WIP to `main` before handoff. The epic branch starts from that HEAD, and line numbers below match the WIP. | Phases 1–5 and 10 edit `herdr-peruse/mod/main.js` | user |
| 2 | Agents may install into the live Herdr (`./install.sh install <target>`) and drive it with `herdr-app status / shot / do`. | Only real verification of UI behaviour | user |
| 3 | No Dock badge | No always-alive peruse copy | user |
| 4 | Peruse tints the quoted span of each block note, and the note being edited or selected is drawn stronger. Limits (planner): a note whose quote equals the whole block (`b.src` or the render source, after trim) tints nothing. A quote that can't be located in the render source, such as older ⌘C-era rendered-text quotes, tints nothing. | Uses `highlight_range` | user (limits: planner) |
| 5 | *(Revised by Decision 24.)* While a block has a settled selection, its hover toolbar gains a "Note on selection" button, and pressing `n` does the same. No overlay is used. Clicking it (or `n`) starts a comment note quoting the selection. If a note is open on **another** block, that note is saved first (as `saveEdit` does), then the new one starts. While a note on the **same** block is being edited, a selection narrows its quote directly, with no button. Plain selections otherwise do nothing, so copying still works. | Copying must keep working | user (another-block rule: planner) |
| 6 | New selection notes store the selection's source range (`range: [start, end]`, UTF-16) as well as the quote text. A tint uses the stored range when the source still matches there, else the first verbatim occurrence. | Repeated phrases tint where they were selected | planner |
| 7 | Cmd/Ctrl-click on an existing local `.md`/`.markdown`/`.mdx` path (case-insensitive) in a terminal opens it in a **plain peruse file view**: props `{kind:"file", file}`, no spool request, nothing in the inbox. Missing files and everything else pass to Herdr. "Exists" means `readTextFile(path)` returns non-null. `fs/promises` is limited to paths in home. | user choice | user |
| 8 | A **person-launched** file view (`!this.id && this.launch?.kind === "file"`) keeps its draft in a folder keyed by the file alone: `data/peruse/file-<safe(basename)>-<fnv1a32 hex of the absolute path>`. Two files opened from one shell no longer share a draft, and two views of one file do share one, which is intended. Spool-backed reviews (`this.id` set, including `peruse.mjs open`) keep `data/peruse/<id>`. Reply views keep their pane-keyed folder. The float key is per file (`peruse-file-<fnv1a32>`), so a new file doesn't replace another open float. | Otherwise notes from file A land on file B | planner |
| 9 | Inside peruse, clicking a link to a local markdown file opens it in the same view, with a Back button. Notes made on a linked page belong to the review of the page you started from, and are labelled with their file. | user choice | user |
| 10 | Link hops (planner details):<br>• A missing or unreadable target shows a toast and the view stays.<br>• Relative links resolve against the current page's file, else the review's `cwd`, else they aren't followed.<br>• A hopped page is a snapshot, with no live reload.<br>• Back pops **one** level: from the second hop it returns to the first hop, and from the first hop to the main page. The page you return to opens at its top. Scroll restore is dropped: `ScrollHandle` can't set an offset, and `scroll_to_item` only reaches direct children of the scroll area, while the blocks are nested.<br>• Hops stack to depth 20. A 21st hop replaces the top entry.<br>• While hopped, `this.blocks` holds the **shown** page's blocks, and the main page's blocks are saved in the stack. Every index-based path then works on the shown page: `startEdit`, the toolbar, markers and sidebar cards for that page. Back restores the saved blocks.<br>• A live reload of the main file while hopped (`watchFile` → `reloadContent` → `setContent`) updates the **saved** main blocks in the stack (re-anchoring main notes there), never `this.blocks`. The new content shows on Back.<br>• HTML versus markdown is decided per **shown** page, from its file's extension. The current `isHtml` (l.336) reads `this.file`, so make it a function of the shown page.<br>• Same-page `#anchor` links do nothing. Relative non-markdown links are resolved to absolute paths against the current page before `open`.<br>• Remove the Phase 4 probe code once its result is recorded.<br>• `https:`/`http:`/`mailto:` and non-markdown local links open externally with `exec("open", [url])` on macOS and `exec("xdg-open", [url])` elsewhere (as main.js ~l.1042 already does). | Edge cases | planner |
| 11 | Hop notes (planner details):<br>• The document view tints only the shown page's notes.<br>• The notes sidebar lists **all** of the review's notes, grouped by file and labelled.<br>• In feedback, main-page notes come first in block order, then one group per hopped file. Groups are ordered by each file's earliest note `created`.<br>• Each group's heading is `From <path relative to the main file's folder>`. When the review has no main file (e.g. an ask on stdin), the label is the absolute path with home shown as `~`.<br>• The group heading uses the same Markdown heading level as `toMarkdown`'s existing top-level sections, and note numbering continues across groups.<br>• A general note made on a hopped page goes in that file's group.<br>• A sidebar click on a hop note whose file is now unreadable shows a toast and doesn't navigate.<br>• Hop notes keep the block index of their own file and are never re-anchored.<br>• `startEdit`/`saveEdit` stamp a new note with `file` = the shown page's file, or no `file` on the main page. Editing keeps the note's `file`.<br>• Clicking a hop note in the sidebar first navigates to its file: from the main page it pushes a hop, and from another page it replaces the stack with that one hop. Then it opens the editor. Clicking a main-page note while hopped returns to the main page first. | Order recoverable from saved notes; distinct labels; index paths stay correct | planner |
| 12 | space-tree: a tab row with a blocked or done agent shows the longest wait (e.g. `4m`) as trailing text after its dots and any `+N`, tinted with that status's color. For blocked or done agents, the `dot()` tooltip becomes `<program> · <status> · <age>[ · <title>]`, adding the age after the status and keeping the rest, and the rail `tabCard` status text becomes `<status> · <age>`. Other tabs look the same as today. `spaceCard`'s per-tab count and the rail pills are unchanged. | user choice ("tab row trailing text") | user (placement: planner) |
| 13 | Pausing covers periodic timers only. They pause whenever `window().visible` is false (minimized, hidden, covered, or on another Space). `watchFolder` refreshes keep running. Within ~2 s of the window becoming visible again, each mod instance runs **one** refresh:
- git: `this.refresh(cx)` (full)
- usage: its due check
- the peruse inbox and pill: `load()`
- a peruse doc view: `reloadContent(cx, false)`

The peruse inbox, pill and doc-view 3 s timers are fallbacks that run only when `watchFolder` fails. Their gate timer starts only together with the fallback. space-tree's 30 s age re-render (Phase 8) is exempt: it only calls `notify()`. | user choice | user (refresh choice: planner) |
| 14 | Minimal layout options: show git, show usage, fade unfocused panes, rounded panes. Each switch has explicit `"on"` and `"off"` `set` entries. Consequence, documented in the README: show/hide/toggle commands for the `git` and `usage` blocks are always rejected, because one of the two entries always sets `hidden`. Use the options instead. `veil` isn't named in AGENTS.md's list of fields an option can patch. If install reports a layout error for it, CONSULT, and the fallback is dropping the fade option. | user choice; AGENTS.md "A switch uses `on`" | user (on/off: planner) |
| 15 | Mouse back/forward work in the git window only. The history is seeded after the window's first load has chosen its view (main.js l.408). A restored selection is applied after the commits it needs have loaded. | user choice | user (seed timing: planner) |
| 16 | Phases run strictly in order, each depending on the previous one. | user request | user |
| 17 | Pure logic lives in small modules with no `"herdr"` / `"gpui-*"` / `node:` imports, so the same code loads in Herdr and in `node --test`. The modules and signatures are listed under each phase. UI wiring is checked live. Interaction that needs a mouse is a human check in Verification. | Mods run only inside Herdr | planner |
| 18 | Peruse tests live in `herdr-peruse/test/` and usage tests in `herdr-usage/test/` (outside the installed mod folders). Git and space-tree keep `test/` in the mod folder, which `install.mjs` excludes. | The peruse and usage installers copy every file | planner |
| 19 | A helper used by several mods is copied into each mod folder (like `geo.js`), and a test asserts the copies are byte-identical (like `herdr-sidebar/space-tree/test/geo.test.mjs`). | Mods install as separate folders | planner |
| 20 | Type errors that predate this plan are not fixed. New ones are not allowed. | Scope | planner |
| 21 | `herdr-app check` validates link rules and the `handleLink` export, but not `palette` entries (verified). Palette correctness is unit-tested. | Checks must be able to fail | planner |
| 22 | `herdr-minimal/layouts/minimal.json` is edited in the repo, then installed. After every `./install.sh install minimal`:<br>• `git diff --stat herdr-minimal/layouts` shows only this phase's edits.<br>• The mtime of `herdr-minimal/layouts/minimal.json.bak` (gitignored) is unchanged. | `install.mjs` `syncFile` adopts a newer installed layout back into the repo | planner |
| 23 | Live checks open peruse **as a tab** (`--place tab`, or `tab.new` with `mod`) and close it with `tab.close {"id":…, "confirmed":true}`. | `overlay.close` doesn't close `kind:"window"` overlays | planner |
| 24 | Overlay probe (Phase 2) failed twice: both a `kind:"popup"` and a frameless `kind:"window"` button broke drag-select (only double-click still selected) and the click didn't work. So no overlay: the selection button lives in the block's own hover toolbar (shown while that block has a selection, even when not hovered) and the `n` key does the same when no editor has focus. If `n` never reaches `onKey` while the TextView has a selection, use `cmd-shift-m` and say so in the phase report. | Probe result | user |
| 25 | **Phase 2 dropped.** Even the no-overlay toolbar build broke drag-select (probe round 3), so the cause is wiring `on_selection_change` into peruse's blocks, not the overlay. The user dropped the feature as low value. Decisions 5, 6 (selection part) and 24 no longer apply. The ⌘C / "Use copied text" flow stays. Phase 3 now depends on Phase 1. | Probe result | user |

## Environment
- **Test command:** `node --test 'herdr-*/**/test/*.test.mjs'`.
  - Never run bare `node --test`: it picks up failing gleam tests.
  - Today the command gives 24 pass and 1 skipped.
  - Tests are ESM `*.test.mjs` and import only the pure modules (Decision 17).
- **Type check:** `npm run typecheck -- <filter>`, where filter is one of `herdr-git`, `peruse`, `herdr-usage`, `space-tree`, `minimal`.
  - Never run it unfiltered or with `node`: `herdr-gleam/.../build/` has errors from before this plan.
  - Known baseline error: `herdr-peruse/mod/blocks.js(208,10) TS7053`. The user's WIP commit may remove it.
  - "No new errors" means nothing beyond that baseline appears in a touched project.
- **Install and observe** (live Herdr, macOS). Install **one target per command**; the targets are `git`, `minimal`, `sidebar`, `usage`, `peruse`.
  - `./install.sh install <target>` copies into `~/.config/herdr-app/mods/` and runs `herdr-app check`. Mods reload live.
  - `./install.sh status`: ● means current.
  - `herdr-app status`: JSON whose `errors` must be `[]`.
  - `herdr-app shot <file.png>`: read it with the Read tool.
  - `herdr-app ls` lists spaces, tabs and terminals. `herdr-app commands` lists commands and their arguments.
  - `herdr-app do <command> '<one JSON object>'`, or `herdr-app do <command> --<arg> <value> …`. There is **no** `--args`. Examples:
    - `herdr-app do tab.new '{"mod":"peruse","props":{"id":"<id>"},"focus":false}'`
    - `herdr-app do tab.close '{"id":"<tab id>","confirmed":true}'`
    - `herdr-app do pane.split '{"direction":"right"}'`
    - `herdr-app do app.palette` opens the palette; running it again closes it.
  - Hide and show the window:
    - `osascript -e 'tell application "System Events" to set visible of process "Herdr" to false'`, then `true` to show it again.
    - If the process name differs, find it with `osascript -e 'tell application "System Events" to name of every process'`.
  - `node herdr-peruse/mod/bin/peruse.mjs open <file> --place tab` creates a spool request under `~/.config/herdr-app/data/peruse/<id>/`.
    - It needs `HC_TERMINAL_ID`.
    - Get the id with `ls -td ~/.config/herdr-app/data/peruse/rv-*/ | head -1`. Review ids match `^(rv|pr)-`; `replies/` is not a review.
  - READMEs: only the root `README.md` (sections for git, usage, the sidebar and minimal) and `herdr-peruse/README.md` exist. "The README" for git, usage, space-tree or minimal means that project's section of the root `README.md`.
  - Layout option values live in `~/.config/herdr-app/settings.json` at `layouts.<layout name>.<option key>` (AGENTS.md ~l.940). Edits apply live.
- **Key files**
  - `herdr-peruse/mod/main.js`:
    - header comments: l.1–40
    - `init()`: l.85; props become `this.launch` / `this.dir` at l.118–121, and `safe()` is used there
    - `load()` reads `draft.json`: ~l.378
    - `setContent` re-anchors notes: l.402–425
    - `saveDraft`: l.547
    - `startEdit`: ~l.590
    - `saveEdit`: ~l.605
    - `useCopied`: ~l.643
    - external open with `exec("open")`: ~l.1042
    - block TextViews `TextView.markdown(b.markdown ?? b.src)` / `TextView.html`: ~l.1325
    - "Use copied text" button: ~l.1408
    - `renderHeader`: l.975, with the title at ~l.1006
    - `docScroll` ScrollHandle: l.114
    - 3 s fallback timers: l.507 and l.512. They run only when `watchFolder` fails or the file is remote.
  - `herdr-peruse/mod/feedback.js`: `toMarkdown(anns, framing)`.
  - `herdr-peruse/mod/types.d.ts`: `Annotation` at l.32–44, and `Block`.
  - `herdr-peruse/mod/inbox.js`: 3 s poll at l.79.
  - `herdr-peruse/mod/pill.js`: 3 s poll at l.48. The 400 ms tick at l.51 is not a poll.
  - `herdr-peruse/install.mjs`: copies every file of each mod folder except `HERDR_OWNED`, so a new `link.js` is installed automatically.
  - `herdr-git/main.js`:
    - `layout.resize`: l.91
    - `this.view: "overview" | "detail"`: l.95. Detail is one worktree plus its commit graph.
    - timers: l.113, 114, 116
    - `drill(w)` (sets `this.target`): l.148
    - `back()`: l.163
    - `watchFolder` loop: ~l.318
    - first-load view choice: l.408
    - `select()`: ~l.448
    - commit files loaded with `--no-renames`: ~l.461
    - `statusCard`: l.582–647, with working-tree rows at ~l.628–640. It is drawn in the window, and in the sidebar via `sidebar.js` l.562.
    - `fileRow`: ~l.851
  - `herdr-git/paths.js`: `join` normalises separators to `/`. Tests are in `herdr-git/test/`.
  - `herdr-usage/agent-usage/main.js`:
    - `CHECK_MS` 30 s: l.40, with the timer at l.160
    - scan exec: ~l.283–285
    - The scan cache is `$XDG_CACHE_HOME/herdr-agent-usage/scan.json`, by default `~/.cache/…` (`scan.mjs` l.67).
    - Cadence is `scan.everyMinutes`, default 1 (`config.js` l.12).
  - `herdr-sidebar/space-tree/main.js`:
    - `dot()` and its tooltip: l.93–108
    - `tabRow`: l.187–210; its dots then `+N` are at l.207–209
    - rail `tabCard`: ~l.296–310
    - `geocache.js` holds the icon-SVG write timer, which is out of scope for Phase 7.
  - `herdr-minimal/layouts/minimal.json`:
    - block ids: `sidebar`, `spaces-tree`, `git`, `usage`, `main`
    - `main` is the tab block; its `content.pane` has `radius: 10`
    - `sidebar` and `git` have `window_drag: true`
  - `install.mjs`: `SPEC` at l.184–210, single target at l.421–428, `syncFile` at l.243–254.
- **API references**
  - `~/.config/herdr-app/AGENTS.md`:
    - "Layout options" ~l.378–460, and pane `veil` ~l.567
    - `window_drag` l.316
    - "Mods" / `"palette"` ~l.1110–1135
    - "Terminal link handlers" ~l.1170–1225: a handler has no view and imports from `"herdr"`; a load or handler error stops the click
    - mouse buttons ~l.1317
    - `drag_paths` ~l.1342: "Ordinary clicks still work"
    - `OverlaySpec.at` takes window-relative pixels, "such as a TextView selection's position"
    - settings.json `layouts` ~l.940
  - `herdr.d.ts`: `window()` l.330–350, `AgentInfo.since` l.191, `openOverlay`/`OverlaySpec`, `LinkClick`/`HandleLink`, `readTextFile`.
  - `gpui-kit.d.ts`:
    - `TextViewSelection` / `on_selection_change` / `highlight_range` / `on_link_click`: ~l.20757–20790
    - `ScrollHandle.scroll_to_item`: l.21407
    - `MouseButton`: l.280

## Phases

### Phase 1 - Peruse: notes' quotes are highlighted in the document
Bead: agentctl-0xu
- **Goal:** After this phase, every markdown block in a peruse document shows the exact text each note quotes, tinted. The note you're editing or have selected is stronger.
- **Slice:** `this.anns` plus the edit state → `quoteRanges` in the new `herdr-peruse/mod/quotes.js` → `highlight_range` on the block's TextView at render.
- **Module:** `herdr-peruse/mod/quotes.js` exports `quoteRanges(renderSource: string, blockSrc: string, notes: {id: string, type: string, quote?: string, range?: [number, number]}[], focusId?: string | null): {start: number, end: number, strong: boolean}[]`.
- **Success criteria:**
  1. `node --test 'herdr-peruse/test/*.test.mjs'` passes, including `quoteRanges` tests:
     - A verbatim quote gives its **first** occurrence.
     - A stored `range` whose slice equals the quote is used, even when an earlier occurrence exists.
     - A stale `range` falls back to the first occurrence.
     - An emoji before the quote still gives correct UTF-16 offsets.
     - A quote that isn't found gives nothing and doesn't throw.
     - `general` and `choice` notes give nothing.
     - A quote equal (after trim) to `blockSrc` or `renderSource` gives nothing.
     - The focused note has `strong: true`.
  2. `main.js` calls `quoteRanges` with `b.markdown ?? b.src` and `b.src`, then chains `highlight_range` on Markdown TextViews only.
     - It includes the note currently being written when that note has a quote.
     - HTML TextViews are unchanged.
  3. `npm run typecheck -- peruse` reports no new errors.
  4. Live check:
     1. `./install.sh install peruse`.
     2. `node herdr-peruse/mod/bin/peruse.mjs open README.md --place tab`. Note the id, and the tab id from `herdr-app ls`. Close it with `tab.close` (confirmed).
     3. Write `draft.json` into that spool dir, in `saveDraft`'s format, with one `comment` note quoting a few words of a paragraph block.
     4. Reopen it with `herdr-app do tab.new '{"mod":"peruse","props":{"id":"<id>"}}'`.

     `herdr-app shot` shows those words tinted, and `herdr-app status` errors are `[]`. Close the tab.
  5. `ls ~/.config/herdr-app/mods/peruse` has no `test` entry.
- **Depends on:** none
- **Notes for implementers:**
  - Choose tint colors from `theme()` keys that read in both light and dark themes. A human checks the light appearance (Verification).

### Phase 2 - Peruse: quote by selecting text (DROPPED, Decision 25)

> Dropped: do not build. Kept below for the record.

Bead: agentctl-63p
- **Goal:** After this phase you can select text in a block and click "Note on selection" in that block's toolbar (or press `n`) to start a note quoting exactly that text. While you edit a note on a block, selecting text in that block narrows its quote. The ⌘C/`pbpaste` flow is gone.
- **Slice:** block TextView `on_selection_change` → `selectionQuote` → one of:
  - the open note's quote and range, when it is on the same block
  - otherwise a "Note on selection" button in that block's hover toolbar (Decision 24), also reachable with `n`; clicking it saves any open note on another block, then calls `startEdit(block, "comment")` with the quote and range

  Then `saveDraft` stores it, and Phase 1 tints it.
- **Module:** `herdr-peruse/mod/quotes.js` also exports `selectionQuote(renderSource: string, selection: {text: string, range?: {start: number, end: number}} | null, plain: (s: string) => string): {quote: string, range: [number, number] | null} | null`. `plain` is passed in, so the module stays pure.
- **Success criteria:**
  1. `node --test 'herdr-peruse/test/*.test.mjs'` passes, including `selectionQuote` tests:
     - `range` inside the source → `{quote: source.slice(start, end), range: [start, end]}`, with raw markup kept.
     - No `range`, and the text is found verbatim → that text, with its first-occurrence range.
     - No `range`, and the text is found only in `plain(source)` → `{quote: text, range: null}`.
     - Anything else → null.
     - A null or whitespace-only selection → null.
     - A `range` past the source length, or with `start >= end` → handled by the no-`range` rules.
  2. `Annotation` in `types.d.ts` gains `range?: [number, number]`, and `saveDraft`/`load` round-trip it.
     - `setContent` re-anchoring finds a quote in `b.src`, `plain(b.src)` **or** `b.markdown`.
     - It clears `range` when a note moves.
  3. `grep -n "pbpaste\|useCopied\|Use copied text" herdr-peruse/mod/main.js` prints nothing.
     - The header comment and the "Read and annotate" section of `herdr-peruse/README.md` describe the selection flow, including Decision 5's rules.
  4. `npm run typecheck -- peruse` reports no new errors. After `./install.sh install peruse`, `herdr-app status` errors are `[]`.
  5. Human check (Verification):
     - Select words in a paragraph: that block's toolbar shows "Note on selection" (also with the pointer elsewhere). Click it, and a note opens quoting them. After saving, the words are tinted. Drag-selecting keeps working across several tries.
     - Select words and press `n`: the same note opens. If `n` never reaches `onKey` with a selection, use `cmd-shift-m`. Record that in the phase report, and make the README and header comment name the key actually used.
     - With a note open on that block, select narrower words: the quote updates.
     - With a note open on block A, select in block B and click the button: A's note is saved and a new note on B opens.
     - With no note open, select text and press ⌘C: the text is copied and no note is created.
     - Select-all (⌘A in a block) also shows the toolbar button.
- **Depends on:** Phase 1
- **Probe result:** done; overlays break selection (Decision 24). Remove the probe code.
- **Notes for implementers:**
  - Signatures: `startEdit(block, type, cx, ann = null, sel = null)`, where `sel` is `{quote, range}` from `selectionQuote`. When `sel` is given, `editing.quote = sel.quote` and `editing.range = sel.range`. `saveEdit` writes `range` onto the annotation along with `text` and `quote`. Narrowing while editing (same block) sets both `editing.quote` and `editing.range` and calls `cx.notify()`. Phase 1's `quoteTint` (main.js ~l.1394) already tints the note being written via its `"\0editing"` id, so it needs no change.
  - Selection state: `this.selection = {block: i, text, range} | null`, set from each markdown block's `TextView.markdown(...).on_selection_change(sel => ...)`. The type is `TextViewSelection` in `gpui-kit.d.ts` ~l.20758, with `text` and an optional `range` of UTF-16 offsets into the markdown source. HTML blocks and choice blocks get no handler.
  - Button mechanism (Decision 24): the block toolbar (main.js ~l.1305) gets a fourth item, "Note on selection", rendered while `this.selection?.block === i`. In that case the toolbar is shown for that block even when it is not hovered, unless `this.editing?.block === i`. When a note on the same block is open, the toolbar stays hidden, as it is today, and the selection narrows that note instead (Decision 5). When the open note is on another block, the button shows. No overlay, no `noteButton` props, no `viewId`.
  - `onKey` handles `n` (fallback `cmd-shift-m`) when `!this.editing` and a selection exists: same action as the button. It must not fire while a textarea has focus.
  - Clear `this.selection` when `on_selection_change` reports `null`, when an edit starts, or when content reloads.
  - The probe can't tell whether the overlay or the re-render broke drag-select. Re-rendering a block's TextView mid-drag may reset its selection. So `on_selection_change` only calls `cx.notify()` when whether this block has a selection changes, not on every change. Before building the rest, install a build with only that wiring and the toolbar button, and check by hand that drag-select still works (a human step relayed through the planner). If it still breaks, CONSULT.
  - Narrowing a replace edit: if `e.state.value()` still equals the previous quote, `set_value(newQuote)`.

### Phase 3 - Peruse: Cmd/Ctrl-click a markdown path in a terminal opens a file view
Bead: agentctl-jtq
- **Goal:** After this phase, Cmd/Ctrl-clicking an existing local `.md`, `.markdown` or `.mdx` path printed in any terminal opens it in a peruse file view: plain, with no inbox entry. Every other link behaves as before, and each file keeps its own draft.
- **Slice:** the `herdr-peruse/mod/mod.json` `link_handlers` rule → `herdr-peruse/mod/link.js` `handleLink` → `decideLink` from `links.js`. An `open` callback calls `openOverlay` or `run` with props `{kind:"file", file, pane: source.pane, tab: source.tab}`, following the peruse config's `window.place`. `main.js` keys file-view drafts with `fileDraftDir`. `minimal.json` gets root `"link_handlers": ["peruse"]`.
- **Module:** `herdr-peruse/mod/links.js` exports:
  - `isMarkdownPath(path: string): boolean`
  - `decideLink(click: LinkClick, deps: {exists: (p: string) => Promise<boolean>, open: (p: string) => void | Promise<void>}): Promise<"handled" | "pass">`
  - `fnv1a32(s: string): string`, 8 lowercase hex digits
  - `safe(s: string): string`, moved from `ui.js` l.17. Both `ui.js` and `main.js` then import it from `./links.js`, so there's one copy.
  - `fileDraftDir(appHome: string, file: string): string`
- **Success criteria:**
  1. `node --test 'herdr-peruse/test/*.test.mjs'` passes, including:
     - `decideLink`:
       - `/x/a.md`, `/x/B.MDX` and `/x/c.markdown` with `exists` → true call `open` with the path and return `"handled"`.
       - The same paths with `exists` → false return `"pass"` without calling `open`.
       - `kind:"url"`, `path: null` and `/x/a.txt` return `"pass"`.
       - `/x/a.md` with `line: 12` opens the path.
       - An `open` that throws synchronously, or returns a rejected promise, gives `"pass"`.
     - `fnv1a32("") === "811c9dc5"` and `fnv1a32("a") === "e40c292c"` (the standard FNV-1a 32-bit vectors).
     - `fileDraftDir("/h", "/p/A.md")` equals `` `/h/data/peruse/file-${safe("A.md")}-${fnv1a32("/p/A.md")}` ``. Two files give two different dirs.
  2. `herdr-app check herdr-peruse/mod` passes; it validates the rule and the `handleLink` export.
     - `link.js` imports only `"herdr"` and `./links.js`.
     - `exists` is `(await readTextFile(p)) !== null` (Decision 7).
     - `grep -n "fileDraftDir" herdr-peruse/mod/main.js` shows it used only on the person-launched file-view path (Decision 8). Spool-backed reviews still use `data/peruse/<id>`.
  3. `mod.json` has `"link_handlers":[{"kind":"file","pattern":"(?i)\\.(md|markdown|mdx)$"}]`.
  4. `herdr-minimal/layouts/minimal.json` has root `"link_handlers": ["peruse"]`. Run `./install.sh install minimal`, then `./install.sh install peruse`. Then:
     - `~/.config/herdr-app/mods/peruse/link.js` exists.
     - `./install.sh status` shows minimal as ● current.
     - Decision 22 holds.
     - `herdr-app status` errors are `[]`.
  5. Live check, not circular:
     1. Write a `draft.json` with one comment note into `fileDraftDir(appHome, <abs README.md>)` only.
     2. Open `README.md` as a file view tab (`tab.new` with props `{kind:"file", file:<abs>}`): `herdr-app shot` shows that note's quote tinted.
     3. Open `herdr-peruse/README.md` the same way: no note.

     Close both tabs.
  6. `npm run typecheck -- peruse` reports no new errors.
     - The README documents the feature, and notes that older pane-keyed file drafts are not migrated.
  7. Human check (Verification):
     - `echo "$PWD/README.md"` in a Herdr terminal, then Cmd-click it: a peruse file view opens (default float placement).
     - Cmd-clicking a `.js` path still opens Herdr's own handler.
- **Depends on:** Phase 1 (Phase 2 dropped, Decision 25)
- **Notes for implementers:**
  - Read `window.place`, `window.width` and `window.height` from the peruse config with a minimal JSON read in `link.js` (via `readTextFile`). Do not import `ui.js` or `config-core.js` if they pull in gpui. Default to float.
  - What `open` does for each place:
    - float: `openOverlay({kind:"window", mod:"peruse", props:{…, float:true}, key:`peruse-file-${fnv1a32(file)}`, width, height})`
    - tab: `run("tab.new", {mod:"peruse", props, name:"Peruse"})`
    - right or down: `run("pane.split", {direction, mod:"peruse", props})`

### Phase 4 - Peruse: follow links to other markdown files, with Back
Bead: agentctl-wct
- **Goal:** After this phase, clicking a link to a local markdown file inside a peruse document shows that file in the same view, read-only for now. A Back button goes back one page.
- **Slice:** block TextView `on_link_click` → `resolveDocLink` in `links.js`.
  - A markdown target: push `{file, savedBlocks}` onto the view's hop stack (`hopStack`), set `this.blocks` to the hopped page's blocks, and render them with no note affordances. Back pops one level and restores the saved blocks (Decision 10).
  - Any other target opens externally.
- **Module:** `links.js` also exports:
  - `resolveDocLink(url: string, baseFile: string | null, cwd: string | null): {kind: "doc", path: string} | {kind: "open", target: string} | {kind: "anchor"} | null`. Possible results:
    - `doc`: a local markdown file to hop to
    - `open`: an external URL, or a local non-markdown file **resolved to an absolute path**
    - `anchor`: a same-page `#x`, which does nothing
    - `null`: unresolvable, which does nothing
  - `hopStack(cap = 20)`, which returns `{push(entry), pop(): entry | null, top(): entry | null, depth: number, clear()}`. A push at the cap replaces the top entry.
- **Success criteria:**
  1. Probe first. This is a **human step**, relayed by the orchestrator, because `herdr-app` has no click command. Toast what `on_link_click` passes for `[b](b.md)`, `[c](../c.markdown#x)` and `[w](https://e.com)` in a doc at a known path, then record it in the phase report. `resolveDocLink` accepts relative paths, absolute paths and `file://` URLs either way. If the probe shows URLs resolved against an unexpected base, CONSULT.
  2. `node --test 'herdr-peruse/test/*.test.mjs'` passes, including `resolveDocLink` tests:
     - Relative `b.md` → `doc` with the sibling's absolute path. `../c.markdown#x` → `doc` with the parent's path and the anchor dropped.
     - `file:///abs/y.mdx` → `doc` `/abs/y.mdx`.
     - `https://…` and `mailto:` → `open` unchanged. A relative `x.png` → `open` with its absolute path.
     - `#intro` → `anchor`.
     - No `baseFile` → resolved against `cwd`. Neither → a relative link gives null.
     - Absolute paths pass through unchanged.

     `hopStack` tests:
     - push and pop return entries in LIFO order
     - pop on an empty stack returns null
     - the 21st push replaces the top, so depth stays 20
  3. With `on_link_click` attached, `open` results open externally with `exec("open"|"xdg-open", [target])`. `anchor` and null do nothing.
  3a. A main-file reload while hopped leaves the shown page unchanged, and Back shows the new main content (Decision 10). A `.md` hop from an HTML review renders as markdown.
  4. On a hopped page:
     - The header shows Back and the hopped file's name.
     - The selection button, block toolbar and note affordances are hidden or disabled.
     - Back pops one level.
     - A missing target shows a toast, and the page doesn't change.
  5. While hopped, `this.file`, `this.dir` and `this.id` are unchanged. Send, save and decision still act on the main review.
  6. Live check:
     1. Make a temp dir with `a.md` containing `[b](b.md)`, and `b.md`.
     2. Open `a.md` as a file view tab.

     `herdr-app shot` shows it rendered, `herdr-app status` errors are `[]`, and `npm run typecheck -- peruse` reports no new errors.
  7. Human check (Verification), using a temp dir with `a.md` → `[b](b.md)`, `b.md` → `[c](c.md)` and `[gone](gone.md)`, `c.md`, plus an https link:
     - Click through a → b → c. Back shows `b.md`, and Back again shows `a.md`.
     - `gone` shows a toast, and the page stays.
     - On `b.md`, no note controls show.
     - The https link opens the browser.
- **Depends on:** Phase 3
- **Notes for implementers:**
  - Read hopped files with `readTextFile(path, {on})`, using the main page's machine.
  - TextView ids include the page depth (e.g. `b-${depth}-${i}`), so a hopped page's views don't reuse the main page's state.
  - `this.anns` is untouched in this phase.

### Phase 5 - Peruse: notes on linked pages roll up into the main review
Bead: agentctl-6hq
- **Goal:** After this phase you can annotate a page you hopped to. Those notes become part of the main page's review, and the feedback labels them with their file.
- **Slice:** Phase 4 hops gain note affordances (Phases 1–2), so notes made there carry `file` (the hopped file's absolute path). They are stored in the main review's `this.anns` and `draft.json`. The sidebar groups them by file, and `toMarkdown` groups them per Decision 11. Send and save work as today.
- **Module:** `herdr-peruse/mod/feedback.js` `toMarkdown(anns, framing, opts?: {mainFile?: string | null})`. Notes with `file` are grouped, and labels are relative to `dirname(opts.mainFile)`. Without any `file` notes, the output is unchanged.
- **Success criteria:**
  1. `node --test 'herdr-peruse/test/*.test.mjs'` passes, including `toMarkdown` tests:
     - A fixture with no `file` notes is byte-identical to the pre-phase output. Snapshot it before changing anything.
     - Main-page notes come first, then `From b.md`, `From sub/b.md` and so on, ordered by each group's earliest `created`.
     - Two files with the same basename in different folders get distinct labels.
  2. `Annotation` gains `file?: string`, and `draft.json` round-trips it.
  3. The document view shows tints and markers only for the shown page's notes. The notes sidebar lists every note, grouped and labelled by file.
  4. `setContent` never re-anchors notes that have `file`.
  5. Index paths follow Decision 11:
     - A note started on a hopped page (toolbar or selection) quotes the hopped page's block and carries its `file`.
     - Editing a hop note keeps its `file`.
     - A sidebar click on a hop note navigates to its file, then opens the editor on the right block.

     A pure helper `notesForPage(anns, file | null)` (in `quotes.js`) has tests: main-page notes are those without `file`, and hop notes are matched by exact path.
  6. Live check:
     1. Open `a.md` from Phase 4's temp dir as a file view.
     2. Close it, then write its draft (`fileDraftDir`) with one main-page note and one note with `file` set to `b.md`'s absolute path.
     3. Reopen it.

     `herdr-app shot` shows both notes in the sidebar, the `b.md` one labelled. Only the main-page note is tinted in the document. `npm run typecheck -- peruse` reports no new errors, and `herdr-app status` errors are `[]`. The README documents notes on linked pages.
  7. Human check (Verification): hop to `b.md` and make a note. Press Back, click that note in the sidebar (it navigates to `b.md` and opens the editor), close the editor, press Back and send. The feedback contains the note under `From b.md`.
- **Depends on:** Phase 4

### Phase 6 - Command palette entries for git, usage and peruse
Bead: agentctl-192
- **Goal:** After this phase, the command palette finds "Git: worktrees and history", "Usage settings", "Peruse inbox" and "Peruse settings".
- **Slice:** `"palette"` arrays in four `mod.json` files → Herdr's palette → `mod.open` of mods we already ship.
- **Success criteria:**
  1. Entries, one per file:

     | File | Title | Command | Group | Words |
     |---|---|---|---|---|
     | `herdr-git/mod.json` | "Git: worktrees and history" | `mod.open {name:"git"}` | "Git" | "commit graph history worktree" |
     | `herdr-usage/usage-settings/mod.json` | "Usage settings" | `mod.open {name:"usage-settings"}` | "Usage" | |
     | `herdr-peruse/mod-inbox/mod.json` | "Peruse inbox" | `mod.open {name:"peruse-inbox"}` | "Peruse" | |
     | `herdr-peruse/mod-settings/mod.json` | "Peruse settings" | `mod.open {name:"peruse-settings"}` | "Peruse" | |
  2. `herdr-git/test/palette.test.mjs` passes under the test command. It reads every repo `mod.json` that has `"palette"` and checks:
     - Each entry has a nonempty `title`, a `command` and a `group`.
     - No command+args pair appears twice.
     - Every `mod.open` `args.name` is in a hard-coded list (`git`, `space-icons`, `space-tree`, `agent-usage`, `usage-settings`, `peruse`, `peruse-inbox`, `peruse-settings`, `review`). A comment points at `install.mjs` SPEC and `herdr-peruse/install.mjs` MODS.
     - When `herdr-app` is on PATH, every command appears in `herdr-app commands`.
  3. Run `./install.sh install git`, `./install.sh install usage` and `./install.sh install peruse`, one at a time. `herdr-app status` errors are `[]`.
  4. `herdr-app do app.palette`, then `herdr-app shot` shows the palette open. `herdr-app do app.palette` again closes it.
  5. Each project's README mentions its palette entry.
  6. Human check (Verification): typing "usage" in the palette lists "Usage settings", and Enter opens it.
- **Depends on:** Phase 5

### Phase 7 - Pause periodic polling while the window isn't visible
Bead: agentctl-515
- **Goal:** After this phase, git, usage and peruse stop their periodic timers while Herdr's window isn't visible, and do one refresh within ~2 s of it becoming visible again.
- **Slice:** a pure `visible.js` gate (copies in `herdr-git/`, `herdr-usage/agent-usage/` and `herdr-peruse/mod/`).
  - Each mod instance has one gate. A 2 s timer feeds it `window()?.visible ?? false`.
  - On `"resume"`, the instance runs the one refresh in Decision 13.
  - Periodic timers return early while `gate.paused`.
- **Module:** `visible.js` exports `createGate(): {step(visible: boolean | null): "run" | "skip" | "resume", readonly paused: boolean}`. Its step table:

  | Previous state | `visible` | Result | New state |
  |---|---|---|---|
  | visible | true | `"run"` | visible |
  | visible | false or null | `"skip"` | hidden |
  | hidden | false or null | `"skip"` | hidden |
  | hidden | true | `"resume"` | visible |

  The initial state is visible. `paused` is true exactly while the state is hidden.
- **Success criteria:**
  1. `node --test 'herdr-*/**/test/*.test.mjs'` passes, including gate tests in `herdr-git/test/` that cover the step table and one `resume` per hidden→visible edge. A test asserts the three copies are byte-identical.
  2. These timers check the gate:
     - `herdr-git/main.js` l.113, 114 and 116
     - `herdr-usage/agent-usage/main.js` l.160
     - `herdr-peruse/mod/inbox.js` l.79
     - `herdr-peruse/mod/pill.js` l.48
     - `herdr-peruse/mod/main.js` l.507 and l.512

     These are not gated: `watchFolder` loops, `timer.after` one-shots, the 400 ms pill tick, the 60 s relative-time re-renders, and both `geocache.js` timers. Confirm by reading each `timer.every` call site.
     - A peruse view, inbox or pill starts its gate timer only when its fallback timer starts (Decision 13). Git and usage always start one.
  3. Live check for usage. The live app is the only writer of `scan.json`.
     1. Note the mtime of `~/.cache/herdr-agent-usage/scan.json`.
     2. Hide Herdr for 150 s: the mtime doesn't change.
     3. Show it: the mtime updates within 10 s.
  4. Git pause is verified by unit tests plus reading the call sites. `watchFolder` updates the git row on its own whether or not the window is visible, so a live check can't tell whether the gate works. Live sanity check: hide for 40 s, then show; within 5 s `herdr-app shot` shows the git row present and current, and `herdr-app status` errors are `[]`.
  5. `npm run typecheck -- herdr-git`, `-- herdr-usage` and `-- peruse` report no new errors. Each affected README mentions the pause.
- **Depends on:** Phase 6
- **Notes for implementers:**
  - `herdr.d.ts` l.330–340: on Wayland `visible` often stays true.
  - In usage, a resume runs the existing due check right away. It doesn't force a scan.

### Phase 8 - space-tree: how long a blocked or done agent has waited
Bead: agentctl-ybd
- **Goal:** After this phase, a tab row in the sidebar with a blocked or done agent shows how long it has waited (e.g. `4m`) after its dots, tinted by status. The dot tooltip and the rail hover card read `<status> · <age>`.
- **Slice:**
  1. `AgentInfo.since` feeds `ageLabel` and `tabWait`.
  2. Their results drive three places: the `tabRow` trailing text, the `dot()` tooltip, and the `tabCard` status text.
  3. A 30 s timer started in `init` calls `cx.notify()` only while some agent is blocked or done.
- **Module:** `herdr-sidebar/space-tree/age.js` exports:
  - `ageLabel(status: string, since: number | null, now: number): string | null`
  - `tabWait(agents: {status: string, since: number | null}[], now: number): {status: "blocked" | "done", label: string} | null`
- **Success criteria:**
  1. `node --test 'herdr-sidebar/**/test/*.test.mjs'` passes, including these tests.

     `ageLabel`:
     - `working`, `idle` or `since: null` → null
     - under 60 s, or `since` in the future → `"now"`
     - 60 s → `"1m"`, 59 min → `"59m"`
     - 60 min → `"1h"`, 23 h 59 min → `"23h"`
     - 24 h → `"1d"`

     `tabWait`:
     - picks the oldest blocked agent, else the oldest done one
     - ignores `since: null`
     - returns null when no agent qualifies
  2. A tab row with a blocked or done agent ends with the label, after its dots and `+N`, in that status's theme color. Other rows are unchanged.
  3. For blocked or done agents, the `dot()` tooltip reads `<program> · <status> · <age>[ · <title>]` and the rail `tabCard` status text reads `<status> · <age>` (Decision 12). `<age>` comes from `ageLabel`.
  4. Live check:
     1. `./install.sh install sidebar`.
     2. `herdr-app do tab.new '{"name":"age-test","argv":["claude"],"task":"reply with the single word hi","focus":false}'`.
     3. Without focusing it, wait until `herdr-app ls` shows its agent done.

     `herdr-app shot` shows a label on the `age-test` row, and a shot 2 minutes later shows it advanced. Close the tab with `tab.close` (confirmed). `herdr-app status` errors are `[]`.
  5. `npm run typecheck -- space-tree` reports no new errors. The README mentions the age.
- **Depends on:** Phase 7
- **Notes for implementers:**
  - "done" turns "idle" once looked at, so never focus the test tab.
  - `render` must not start timers.

### Phase 9 - Minimal layout options in Settings › Look
Bead: agentctl-yt2
- **Goal:** After this phase, Settings › Look for the minimal layout has Show git, Show usage, Fade unfocused panes and Rounded panes, each taking effect at once. Hiding usage also stops its scans.
- **Slice:**
  1. `minimal.json` root `options`, with `set` patches on `git`, `usage` and `main`.
  2. Settings › Look writes the choices to settings.json `layouts.minimal.*`.
  3. `agent-usage` reads `layoutOptions().show_usage` in its cadence timer and in render. `false` skips scans; `undefined` (other layouts) counts as shown.
- **Success criteria:**
  1. `minimal.json` declares these options, in this order:

     | Option | Kind | Default | `set` |
     |---|---|---|---|
     | `show_git` | switch | true | `"on"`: `git` `hidden: false`; `"off"`: `hidden: true` |
     | `show_usage` | switch | true | the same, for `usage` |
     | `fade_unfocused` | choice `off`/`subtle`/`strong` | `off` | `main` `content.pane.veil`: 0 / 0.25 / 0.5 |
     | `rounded` | switch | true | `"on"`: `main` `content.pane.radius: 10`; `"off"`: `radius: 0` |
  2. After `./install.sh install minimal`, `herdr-app status` errors are `[]`, with no layout error. Decision 22 holds.
  3. Live check:
     1. Take a default shot.
     2. Set each option to a non-default value, one at a time, by editing `layouts.minimal.<key>` in settings.json, and take `herdr-app shot` each time:
        - `show_git` off: the git section is gone.
        - `show_usage` off: the usage widget is gone.
        - `fade_unfocused` `strong`, with a split (`herdr-app do pane.split '{"direction":"right"}'`): the unfocused pane is visibly dimmer.
        - `rounded` off: the pane corners are square.
     3. Restore the defaults and close the extra pane.
  4. With defaults, the sidebar and pane frames look as they did before the phase (compare before and after shots, ignoring live content).
  5. With `show_usage` false for 150 s, `scan.json`'s mtime is unchanged. Switched back to true, a scan runs within 40 s.
  6. `npm run typecheck -- herdr-usage` reports no new errors. The README lists the options and Decision 14's consequence.
- **Depends on:** Phase 8
- **Notes for implementers:**
  - Option keys match `^[a-z_][a-z0-9_]*$`. Options can't change the layout's structure.
  - Options never set `size`, so `herdr-git/main.js` l.91's `layout.resize` is unaffected.

### Phase 10 - Drag files from git and peruse into a terminal
Bead: agentctl-kex
- **Goal:** After this phase you can drag into a terminal any of the following, and its absolute path is typed there:
  - a changed file from git's status card (sidebar or window)
  - a still-present file from a commit's details
  - the title of the peruse page you're looking at
- **Slice:** `dragPath` in `herdr-git/paths.js` → `.id(…).drag_paths([abs], {on})` on status rows, commit-detail rows, and the peruse header title.
- **Module:** `herdr-git/paths.js` exports `dragPath(root: string, entry: {path: string, code?: string}, opts?: {present?: Set<string> | null, deleted?: Set<string> | null}): string | null`. `present` is only given for commit-detail entries. `deleted` holds the paths with any `D` status entry.
- **Success criteria:**
  1. Probe first, as a human step relayed via the orchestrator. Put `drag_paths` on one `statusCard` row in the sidebar (a `window_drag: true` region) and drag it. Record whether the file drags or the window moves.
     - If the window moves, the row stops mouse-down propagation (`cx.stop_propagation()`). Re-check that the rest of the sidebar still drags the window.
     - Apply the same rule to the peruse title, which sits in the floating window's drag header.
  2. `node --test 'herdr-git/test/*.test.mjs'` passes, including `dragPath` tests:
     - `/r` + `a/b.js` → `/r/a/b.js`
     - `/r/` + `a.js` → `/r/a.js`
     - `C:/r` + `a/b.js` → `C:/r/a/b.js`
     - code `D` → null
     - a staged `M` entry whose path is in `deleted` → null
     - a path not in a given `present` set → null
     - `present` and `deleted` null or undefined → no filtering
  3. Where `drag_paths` goes:
     - `statusCard` rows carry `drag_paths`.
     - After `select()` loads a commit's files, one `git ls-files -- <paths>` runs in that worktree (with `on`, at most 500 paths; beyond that, skip dragging for that commit). `present` is its output minus every path that has **any** status entry with code `D`. `load.js` l.36–37 splits staged and unstaged into separate one-letter entries, so a staged-`M` file deleted on disk has an unstaged `D` entry. `fileRow` rows carry `drag_paths` only for present files.
     - Status rows: a row's path gets null when any status entry for that path has code `D`, the row's own entry included. So `dragPath` gets a `deleted: Set<string>` of such paths. The tests cover a staged `M` row whose path is in `deleted` → null.
     - The peruse title carries the **shown** page's file: the hopped file while hopped, else `this.file`, and nothing when there is no file.
     - Every draggable element has a stable `.id`.
  4. `./install.sh install git`, then `./install.sh install peruse`. `herdr-app status` errors are `[]`. `npm run typecheck -- herdr-git` and `-- peruse` report no new errors. The READMEs mention dragging.
  5. Human check (Verification): drag a changed file from the git sidebar into a shell, and its absolute path is typed. Do the same with the peruse title.
- **Depends on:** Phase 9

### Phase 11 - Git window: mouse back and forward
Bead: agentctl-2dy
- **Goal:** After this phase, the mouse's back and forward side buttons in the git window step through where you've been: the overview, the worktree you drilled into, and the commits you selected.
- **Slice:**
  1. A `nav.js` history of `{view, target, sel}`, seeded after the first load chooses the view (l.408).
  2. `drill()`, `back()`, `select()` and Esc/close each record an entry.
  3. `on_mouse_down("back"|"forward")` on the window root restores an entry: set `view` and `target`, `refresh`, then apply `sel` once the commits have loaded.
- **Module:** `herdr-git/nav.js` exports `createNav(seed, {cap = 50} = {}): {push(entry): void, back(): entry | null, forward(): entry | null, current(): entry}`. Entries are compared field by field: `view`, `target?.path`, `sel`.
- **Success criteria:**
  1. `node --test 'herdr-git/test/*.test.mjs'` passes, including `nav` tests:
     - `current()` of a new nav is its seed.
     - `push`, `back` and `forward` return the right entries.
     - A push after `back` drops the forward entries.
     - Pushing an entry equal to `current()` does nothing.
     - `back` at the seed and `forward` at the end return null.
     - The cap of 50 drops the oldest entry, even the seed.
  2. Every user-driven change records an entry: `drill`, `back`, `select` (including toggling off and j/k moves), and Esc/close clearing the selection.
     - Restoring an entry records nothing.
     - A restored `sel` that isn't in the loaded commits lands with nothing selected.
     - A restored `target` whose worktree is gone lands on the overview.
  3. Only the window handles the buttons. The sidebar block (`inSidebar()`) doesn't.
  4. After `./install.sh install git`, `herdr-app status` errors are `[]`. `npm run typecheck -- herdr-git` reports no new errors. The README mentions back and forward.
  5. Human check (Verification): in a repo with 2+ worktrees, open the git window (ctrl-shift-g). It opens on the overview. Drill into a worktree, select commit A, then select commit B.
     - Back ×3 goes to A, then the worktree with nothing selected, then the overview.
     - Forward retraces.
     - In a single-worktree repo, back and forward step through selections.
- **Depends on:** Phase 10

## Open Questions
- None blocking.

## Verification
1. Tests and types: `node --test 'herdr-*/**/test/*.test.mjs'` passes. `npm run typecheck --` with each of `herdr-git`, `peruse`, `herdr-usage`, `space-tree` and `minimal` reports no new errors.
2. Install: run `for t in minimal git sidebar usage peruse; do ./install.sh install $t; done; ./install.sh status`. Every target is ● current, Decision 22 holds, and `herdr-app status` errors are `[]`.
3. Human pass in the live app, about 10 minutes:
   - P1: make a note quoting a few words (⌘C + "Use copied text") and check the tint, also in a light theme.
   - P3: Cmd-click a `.md` path in a terminal; a file view opens.
   - P4/P5: follow a link, then open an https link (the browser opens). Make a note on the linked page, press Back, and send. The note arrives under `From <file>`.
   - P6: the palette entries are found.
   - P7: cover Herdr for a minute, then uncover it. git and usage refresh within seconds.
   - P8: a finished agent's tab shows its age.
   - P9: toggle the four Look options.
   - P10: drag a changed file into a shell. The probe result is recorded.
   - P11: mouse back and forward in the git window.
