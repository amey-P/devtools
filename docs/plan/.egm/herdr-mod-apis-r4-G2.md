# herdr-mod-apis plan: review r4 (G2)

No blockers. Two majors, both in the peruse hop work (Phases 4 and 5). The rest are nits.

## 🟡 Major

### M1. Phase 5: the existing note code reads `this.blocks` by index, and the plan never says how hop notes get through it
Phase 5 Slice ("Phase 4 hops gain note affordances (Phases 1–2)") and criterion 3 ("The notes sidebar lists every note").
Every note path in main.js indexes the main page's blocks:
- `startEdit` (l.588): `this.blocks[block]` sets the editor's quote and the replace prefill.
- the sidebar card (l.1468): falls back to `this.blocks[a.block]?.src` for its text.
- the sidebar card's click (l.1474): `startEdit(a.block, a.type, cx, a)`.
- the inline note rings/markers (l.1294, 1363, 1393).

Phase 4 rightly keeps hopped blocks apart from `this.blocks`. Without more, Phase 5 then goes wrong in two ways:
- **Toolbar on a hopped page.** It calls `startEdit(i)` with a hopped-page index, so the editor quotes the main page's block `i`.
- **Sidebar click on a hop note while on the main page.** It opens the editor inline on main-page block `a.block`, quoting the wrong text. Saving can then lose or misattribute `file`.

The plan has to say:
- that `startEdit`/`saveEdit`/the editor resolve blocks from the page that is shown;
- what clicking a hop note in the sidebar does: hop to its file, open it read-only, or something else;
- that `saveEdit` keeps `file`.

Add a check for each of these: a live check with a seeded hop note in the sidebar, or a human step. As written, Phase 5 can pass every listed criterion and still corrupt notes.

### M2. Phase 4: several criteria can't be checked, and the hop-stack logic isn't in a pure module
Phase 4 criterion 4, against Decision 17.
- The parts of criterion 4 that need a mouse have no check: Back and the file name in the header, hidden affordances, the missing-target toast, and the depth-20 cap with the 21st hop replacing the top. Criterion 7 and Verification P4 only cover "click b, press Back".
- The cap and the "replace the top" rule are pure logic, but they would live in main.js, where no test reaches them.

Fixes:
- Put `pushHop(stack, entry, cap)` / `popHop` in `links.js`, with tests for the cap and replace rule.
- Add "click a link to a missing .md → toast, page unchanged" and "on b.md, hovering a block shows no toolbar" to the human check.

## 🟢 Nit

- **Phase 2, criterion 2: the re-anchoring change has no unit test.** The new `setContent` rule (find the quote in `b.src`, `plain(b.src)` or `b.markdown`, and clear `range` when a note moves) is pure. It could go in `quotes.js` with tests. As written, it is only checked by reading the code.
- **Phase 2 is the biggest and riskiest phase.**
  - It adds a whole popup view mode to peruse: the `noteButton` props, the owner handshake and closing on scroll.
  - It also adds narrowing, the other-block save, re-anchoring, removing `useCopied`, and README work.
  - The popup copy's `init` must branch before the "Nothing to review" error (l.150) and before the no-props launcher behaviour. The notes don't say so.
  - Consider splitting it: button/popup first, then narrowing and the `useCopied` removal.
  - The human check also omits two Decision 5 rules: select-all placing the button at the block's top-right, and a replace textarea taking the new quote.
- **Phase 3: `safe` is "copied from main.js" into `links.js`.** That leaves two copies in one mod, and they can drift. main.js should import it from `links.js`. Decision 19's copy-and-test rule is for helpers shared across mods, not within one.
- **Phase 3: two views of one file now share a `draft.json`.** File views were pane-keyed. Under Decision 8, two views of the same file write one `draft.json`, and the last write wins. Example: Herdr's markdown Review button plus a Cmd-click view. The float `key: "peruse-file"` also replaces an open file window when a second file is Cmd-clicked. Both may be acceptable, but the README should say so.
- **Phase 4: hopped pages reuse block TextView ids.** Hopped blocks drawn with the same ids (`b-${i}`, l.1325) can inherit the main page's selection and TextView state across a hop. Use a per-page prefix.
- **Phase 4: `scroll_to_item` index.** It takes the index of a direct child of the `docScroll` area. Say whether blocks are its only children, or whether an offset applies.
- **Phase 6, criterion 4: the shot doesn't show the entries.** A shot of the open palette proves only that the palette opens, not that the new entries are listed. Only the human check (criterion 6) proves the goal. Either label criterion 4 a smoke check, or type into the palette, if `herdr-app` can do that.
- **Phase 8, Decision 12 / criterion 3: tooltip wording.** The literal "read `<status> · <age>`" would drop the program name and title from today's `dot()` tooltip (`<program> · <status> · <title>`, l.106). Say "the status part becomes `<status> · <age>`".
- **Phase 8, criterion 4: the live check uses a real `claude`.** It costs an API call, needs auth, and may stop at a trust prompt. That ends in "blocked", which still qualifies, but make that explicit. A fake agent reporting state would be deterministic.
- **Phase 9, `veil` patch.**
  - AGENTS.md's list of patchable fields (~l.425) doesn't name `veil`. It only says "look fields of its existing `content.pane`". Criterion 2 would catch a rejection, but there's no fallback. Add "CONSULT if rejected".
  - The `off` value 0 assumes Herdr's default veil is 0. `null` (clear the field) matches "looks as before" more safely. Criterion 4 compares shots with no split, so it can't catch a nonzero default.
- **Phase 10: staged files deleted in the working tree.** A staged row whose file is deleted in the working tree (porcelain XY `MD`) has staged code `M`. `dragPath` returns a path that no longer exists. Also, `git ls-files -- <paths>` for a commit touching thousands of files can exceed the argument limit. Chunk it, or use `--stdin`-style input.
- **Decision 18: `herdr-usage/test/` is never used.** No phase adds usage tests. The decision is harmless but unused.
