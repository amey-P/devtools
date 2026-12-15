# Review r5 G2: herdr-mod-apis.md

Checked against: herdr-peruse/mod/main.js (WIP tree), herdr-git/main.js, herdr-usage/agent-usage/{main.js,scan.mjs}, herdr-sidebar/space-tree/main.js, herdr-peruse/mod/config-core.js + config.defaults.json, install.mjs syncFile, and ~/.config/herdr-app/{herdr.d.ts,gpui-kit.d.ts,AGENTS.md}. Line references I spot-checked (git l.91/95/113/114/116/148/163/408/448, peruse l.91/114/118–122/378/402–425/507/512/547/605/643/975/1042/1325/1408, timer call sites, API line numbers) match.

## 🟡 Major

### M1. Phase 4/5: the main file's live reload overwrites a hopped page (Decision 10, Phase 4 Slice/SC5)
Decision 10 says that while hopped, `this.blocks` holds the shown page and the main page's blocks wait on the hop stack. But `watchFile` (main.js l.505–515) keeps calling `reloadContent(cx, false)` → `setContent(text)` while hopped. That sets `this.blocks = split(main text)` (l.408), and only `this.newer` stops it, and only when notes already exist (l.448). The "newer" banner's manual reload does the same. So if the main file changes while you are hopped (an agent still writing it is the normal case), the view shows the main page's blocks under the hopped header. Every index path (startEdit, toolbar, tints, and Phase 5's `file` stamping) then points at the wrong page, and Back restores stale saved blocks. The plan never says what reload does while hopped. Fix: while `hopStack.depth > 0`, `setContent` should update the saved bottom entry (or set `this.newer`) and leave `this.blocks` alone. Add this to Phase 4 SC5, with a check such as: edit `a.md` while on `b.md`, and the page stays `b.md`.

### M2. Phase 4: a hopped markdown page is split and drawn as HTML when the main review is HTML (Phase 4 Slice, SC5)
`isHtml` is a getter on `this.file` (l.336). Splitting (l.408: `splitHtmlBlocks` vs `splitBlocks(asMarkdown(text, this.file))`) and block rendering (l.1325: `this.isHtml && !b.markdown ? TextView.html(...)`) both branch on it. SC5 requires `this.file` to stay unchanged while hopped. So a `.md` link followed from an HTML review is shown with `TextView.html(b.src)` as raw text, gets no `highlight_range` (Markdown only), and in Phase 5 gets no tints or selection ranges. Fix: give each page its own format flag and render with it. Add an HTML→md hop to the Phase 4 human check.

### M3. Phase 4: `resolveDocLink` returning null mixes up "external" and "local non-markdown", and same-page anchors are not handled (Decision 10 last bullet, Phase 4 SC1–SC3)
SC3 sends every null result to `exec("open", [url])`. But `resolveDocLink` returns null for `x.png` and for any relative link when there is no base. So a relative non-markdown link (`./diagram.png`, `../script.sh`) reaches `open` unresolved. `open` then resolves it against Herdr's process cwd, not the document's folder, which contradicts Decision 10 ("non-markdown local links open externally"). Same-page anchors (`[Setup](#setup)`, which every TOC has) are in neither the probe list nor the tests. Depending on what `on_link_click` passes, they either run `open "#setup"` (error or no-op) or resolve to the current file and push a duplicate hop. Fix: return a tagged result (`{hop: path} | {external: resolvedUrlOrPath} | {ignore}`). Add `#x` and `x.png` cases to the probe (SC1) and the tests (SC2).

### M4. Phase 2: the preferred `kind:"popup"` mechanism can break user Decision 5 ("copying must keep working"), and the risk is only found in the end-of-plan human pass (Phase 2 Notes, SC5)
The popup opens on **every** settled selection when no note is open on that block. AGENTS.md/herdr.d.ts say only `kind:"window"` "doesn't take the keyboard when it opens". Popups and dialogs are Esc-closed overlays that presumably do take the keyboard. If the popup takes focus, ⌘C goes to the popup and copying breaks. The focus change may also clear the TextView selection, firing `on_selection_change(null)`, which the plan's own close rule turns into the popup closing before it can be clicked. The CONSULT fallback is triggered only by "neither mechanism works", not by "it works but steals ⌘C". Fix: make an early probe step in Phase 2 (like Phase 4 SC1 and Phase 10 SC1): open the popup on a selection, then confirm ⌘C still copies and the selection survives. Name `kind:"window", frame:"none", at` as the alternative to try before degrading.

## 🟢 Nit

### N1. Phase 5 sidebar cards index the wrong page for notes from other pages (Decision 11 vs Decision 10)
Sidebar cards use `this.blocks[a.block]` (l.1363 `partial`, l.1468 quote fallback). Decision 11 lists all notes in the sidebar, but Decision 10 makes `this.blocks` the shown page. So main-page cards while hopped, and hop cards on the main page, compute `partial` and the fallback text from the wrong page. State that off-page cards use only `a.quote`.

### N2. Phase 3: `link.js` config read ignores legacy keys and validation
config-core.js says it has "No imports, so both runtimes can load it". The Note's condition "if they pull in gpui" is false for that file, yet the plan prescribes a hand-rolled minimal read. That read ignores LEGACY flat keys (`place`, `width`, `height`) and invalid values. Either reuse config-core.js or state the gap.

### N3. Phase 7 SC3 / Phase 9 SC5 can flake
A scan already running (exec timeout 60 s) or started in the ≤2 s before the gate notices can rewrite `scan.json` after you hide. Record the mtime about 5 s after hiding (or after `busy` clears), not before.

### N4. Phase 8 adds an ungated 30 s timer right after Phase 7 ("stop wasted work")
It is cheap (notify only while some agent is blocked or done), but it is inconsistent with Decision 13's intent. Either gate it with the same `visible.js` or record why not.

### N5. Phase 9 SC4 is a by-eye comparison ("look as they did before")
Fine as an observation, but name the regions to compare (sidebar width, pane radius, gap) so a validator can't wave it through.

### N6. Phase 10 SC5 wording
AGENTS.md says terminals receive **quoted** paths without Enter. Write "its quoted absolute path is typed" so a validator doesn't fail it on the quotes.

### N7. Phase 2: popup close-on-scroll depends on a re-render
Scrolling a `track_scroll` area may not call the mod's `render`, so "check `docScroll`'s offset on the next render" may never fire. Add an `on_scroll_wheel` on the doc area as the trigger.

### N8. Phase 5 is likely more than one session
It covers sidebar grouping, `toMarkdown` grouping and snapshot, sidebar-click navigation (push vs replace stack), file stamping in startEdit/saveEdit, the setContent guard, and `notesForPage`. Consider splitting it: (a) storage plus feedback grouping, (b) sidebar navigation.

### N9. Phase 2: HTML blocks are unspecified
Selection in HTML has no `range`, and `plain()` is markdown-oriented. Say whether HTML blocks get the "Note on selection" button at all.

No 🔴 blockers found. Phase slicing, ordering (strict per Decision 16), the install-order guard for Herdr's link-handler auto-add (minimal before peruse), and the gate and age modules look coherent with the user decisions.
