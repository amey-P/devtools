# herdr-mod-apis plan: review r3 (G2)

No blockers found. Most phases are real vertical slices with checkable criteria. The findings below are the gaps where a criterion doesn't prove its goal, or the design leans on an API that doesn't exist.

## 🟡 Major

### M1. Phase 4: "Back restores the scroll position" has no API to do it (crit 4, 7; Slice)
`gpui-kit.d.ts` ~l.21402: `ScrollHandle` only offers `scroll_to_item(index)`, which reveals a child "with the smallest scroll needed". You can read `offset()` but there is no way to set an offset. If the hop replaces the contents of `pr-doc` (main.js l.1167, a single `docScroll`), Back cannot return to the exact y offset. The plan needs to name the mechanism. One option: give each stack page its own scroll area and `ScrollHandle`, and keep the main page's area mounted but hidden while hopped (AGENTS.md: positions are "kept while the area is hidden"). Another option is to relax the goal to "the first block that was visible is on screen again". As written, an implementer can find out mid-phase that criterion 4/7 can't be met.

### M2. Phase 4: overriding `on_link_click` takes over every link, but criterion 3 gives no way to open the others or check them (crit 3)
`on_link_click` "Overrides TextView's default URL opening" (gpui-kit l.20773). Once the handler is attached, the mod has to open http(s), non-markdown and anchor links itself. The plan doesn't say which API does that (a `Link`-style open, `exec("open")` with `on`, or an app command), and criterion 3 has no command or observation behind it. Name the API and add the `https://` and `x.png` clicks to the Phase 4 human check.

### M3. Phase 4: the hopped page is "read-only for now", yet Phase 1/2 wiring already lives on every block TextView (Slice, crit 4)
If hopped blocks go through the same block renderer, the Phase 2 "Note on selection" button and same-block narrowing show up on the hop. They would create notes with no `file`, keyed to hopped block indices, so the notes land on the wrong main-page blocks. Phase 5 is what adds `file`. Phase 4 needs a criterion that selection notes and note markers are disabled on hopped pages (or that hops render with a separate renderer), otherwise the intermediate state corrupts drafts.

### M4. Phase 3 crit 5: the draft check is circular
"Create one by writing `draft.json` directly into the dir that `fileDraftDir` names", then `ls` shows two dirs. The test agent writes both dirs itself. Nothing exercises main.js, so the check passes even if `main.js` still uses the pane-keyed dir (Decision 8 is not proven live). Fix: write a draft with one distinct note into each file's `fileDraftDir`, open each file view, and confirm with `herdr-app shot` that each shows only its own note. Or create the drafts through the UI/`saveDraft` and then `ls`.

### M5. Phase 8 crit 4: the git live check doesn't prove the timers pause
main.js l.112 comment: "The watch covers local repos; this timer covers remote ones". `watchFolder` is deliberately not gated, so in a local scratch repo the probe commit shows up on unhide whether or not the gate exists. The implementer notes even admit "criterion 4 still holds" either way. That makes it a resume check at best and says nothing about skipping the 10/30/8 s timers while hidden. Add an observable signal: for example a refresh counter or `console.log` per timer tick that appears in Herdr's log or `herdr-app status`, or `fs_usage`/`dtrace` counts of `git` execs over 60 s hidden versus visible. Or point the check at a case only the timer covers (the overview's 8 s poll of other worktrees' file edits).

### M6. Phase 3: missing local files go to peruse (Slice 2–3, crit 1)
AGENTS.md (Terminal link handlers): Herdr offers "recognized paths that are missing". `decideLink` opens any `.md` path, so Cmd-clicking a stale or missing `foo.md` opens an empty or broken peruse file view instead of falling through to Herdr's normal behaviour. Decision 10's "missing target → toast" covers hops only. Add a `decideLink` case: missing file → either `"pass"` or a toast with no view (the plan already allows `fs/promises` in `link.js`, so `stat` is available), plus a test.

### M7. Phase 3 / Decision 8: the hash's runtime isn't pinned
`fileDraftDir` needs an "8-hex hash of the absolute path" and must run inside Herdr (main.js) as well as under `node --test`. Nothing stops an implementer from using `node:crypto`: the tests pass and the mod then fails to load, because AGENTS.md documents `fs/promises` and Herdr modules, not Node's crypto. Name a pure hash (e.g. FNV-1a 32-bit over UTF-16 code units) and add a fixed-vector test (`fileDraftDir("/h", "/x/a.md") === "/h/data/peruse/file-a.md-<hex>"`), so the format can't drift later and orphan drafts again.

## 🟢 Nit

### N1. Phase 5 / Decision 10: "first-visit order" can't be computed by `toMarkdown(anns, …)`
Visit order isn't stored on annotations and is gone after a reopen. Either persist the visit order in `draft.json`, or redefine it as "order of each file's earliest `created` note" and test that. Also say where `general` notes go relative to the "From" groups (today they're last).

### N2. Phase 5: hopped-file notes are never re-anchored
Their `block` indices point into a file that can change between sessions (a hop is a snapshot each time, but it's re-read on the next hop). Specify that hopped notes re-anchor against their own file on hop load, using the same rule as `setContent`, and that an out-of-range `block` doesn't throw.

### N3. Phase 10 / Decision 13 (on/off: planner)
AGENTS.md: "Show, hide, toggle, and resize commands reject changes to fields currently set by an option", and "Affected dividers cannot be dragged". Explicit `"on"` entries mean Settings/`layout.toggle` Show/Hide on `git`/`usage`, and any divider affected by those blocks, are permanently locked. That may be intended, but the plan should state it in the README and confirm with a shot that the sidebar dividers still drag.

### N4. Phase 2: the button-position note skips zoom and the coordinate space
`selection.position` is in window px. AGENTS.md says to divide by `settings().zoom` before mixing window px with layout px, and the button must be placed relative to the doc container (floating window, sidebar offset). "Hide on scroll" also has no general hook: `on_scroll_wheel` misses scrollbar drags. Comparing `docScroll.offset()` in render would cover both.

### N5. Phase 2: Decision 5's edge case isn't fully specified or checked
The case is a button click in another block while a note is open. Nothing says whether the open edit is saved, kept open, or discarded, and none of the three human checks covers it.

### N6. Phase 8: the peruse gate timer is too eager
Every peruse view gets a 2 s gate timer to guard fallback timers that run only when `watchFolder` fails. Start the gate only when the fallback starts, or the plan adds a timer to every view in order to save one.

### N7. Phase 8: why the space-tree `geocache.js` 150 ms timer is left out isn't stated
It's a no-op while the queue is empty, so leaving it out is probably right. Add it to the "Not gated" list so the "read each `timer.every` call site" check has an answer for it.

### N8. Phase 11: `dragPath` tests skip renamed and untracked-dir status entries
Status entries `R old -> new` and `?? dir/` aren't covered. Add a test that a rename yields the new path.

### N9. Phase 3: only the tab place is checked live
The float default (`openOverlay` from a view-less link handler) is the default config and only gets the human check. Add a live `handleLink`-equivalent check for float, or state which `window.place` the human check runs under.
