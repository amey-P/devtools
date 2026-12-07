# Review r3 (G3): herdr-mod-apis.md

Reviewer with no prior context. What I checked (read-only):
- `node --test 'herdr-*/**/test/*.test.mjs'`: 24 pass, 1 skipped. Matches the plan.
- All five typecheck filters: the only error is the stated `blocks.js(208,10) TS7053`.
- `herdr-app commands` (0.1.20): every command and argument the plan names exists (`tab.new` mod/props/focus/argv/task, `tab.close` id/confirmed, `pane.split` direction/mod/props, `app.theme` name, `app.palette`, `mod.open` name, `overlay.close` id).
- Line references in main.js, herdr-git/main.js, space-tree, agent-usage, inbox.js, pill.js, install.mjs, AGENTS.md, herdr.d.ts and gpui-kit.d.ts. All are within a few lines; the drift is listed under Nits.
- `herdr-app check` on the git, peruse and usage-settings mods in a temp `HERDR_APP_HOME`.

## 🔴 Blockers

None.

## 🟡 Major

1. **Cross-cutting (Decision 16 and every phase with pure logic): test-first is impossible without module paths and signatures.** The gate flow has the test writer go before the implementer, so the tests need an import path and an API to call. The plan leaves them out for:
   - `quoteRanges` (P1: "a new module beside main.js")
   - `selectionQuote` (P2)
   - `decideLink` and `fileDraftDir` (P3: "a pure module")
   - `resolveDocLink` (P4)
   - `ageLabel` and `tabWait` (P9)
   - the `nav.js` API (P12): constructor, method names, what `back()` returns, how the seed is passed
   - the grouping input to `toMarkdown` (P5, see 2)

   Only `visible.js` (`createGate`, `step`, `paused`) and `paths.js dragPath` are pinned. Name the file and export for each.

2. **P5 SC1 and Decision 10, "first-visit order": nothing defines where it comes from.** `toMarkdown(anns, framing)` is pure, and notes reload from `draft.json` with no visit history. So it is unclear whether order is derived from note `created`, from a stored `visits` array, or passed as a new argument. The test "a From `b.md` group in first-visit order" can't be written until that is settled. A related gap: is the label the basename, or something else? Two hopped files with the same basename in different folders would produce two identical "From `README.md`" headings.

3. **P5 SC3 against the SC5 live check.**
   - SC3 says the main page shows only notes without `file`.
   - SC5 then expects "the note list or sidebar shows both", while opened on the main page.

   Either the sidebar list is exempt from the SC3 filter (say so), or SC5 is wrong.

4. **P5 SC5 can't be driven without a mouse.**
   - The preview needs `this.sideTab = "preview"`, which is set only by a click (main.js l.1427).
   - Copy feedback is also a button.
   - No `peruse.*` command switches the tab (main.js l.167–177).

   An agent can't produce the "From `b.md`" evidence with `herdr-app do` or `shot`. Add a way to drive it (for example a command, or `node` running `toMarkdown` on the draft), or move this item to the human check.

5. **P4 SC3: Herdr gives no way to reopen external links.** `on_link_click` "Overrides TextView's default URL opening" (gpui-kit.d.ts l.20772). Once it is attached, https and non-markdown links no longer open by themselves, and `herdr` has no open-URL function. The plan says these links still open "the way they do today" but not how. Options are `exec("open", …)`, which is macOS-only, or a `run` command. Name it.

6. **P1 SC4: the light/dark theme step won't work as written.**
   - Every theme the plan names (`catppuccin`, `atom-one-dark`) is dark. The only light theme is the built-in `paper`, plus `win98`.
   - AGENTS.md l.478: `app.theme {name}` "sets the half of the name's lightness". On a dark-appearance Mac, `app.theme paper` sets only the light half, and the shot stays dark.
   - Restoring is unclear too: settings.json holds the string `"catppuccin"`. After `app.theme paper` it may have become a `{light, dark}` object.

   Say how to force the light appearance (settings `appearance`) and how to restore settings.json exactly.

7. **P3 SC5: the draft-folder check proves itself.** It says to "create one by writing `draft.json` directly into the dir that `fileDraftDir` names". That folder exists because the checker wrote it, not because main.js uses `fileDraftDir`. `load()` already runs `fs.mkdir(this.dir)` for launched views (main.js l.376). The honest check is: open both files as tabs, then `ls` shows two `file-…` folders without writing anything, plus the absence of a new `pane-…` folder.

8. **P7 SC2/SC3: the check probably can't fail, and the temp-home command is unsafe.**
   - I ran `herdr-app check` with no guards in a temp home on git, peruse and usage-settings. It printed no `exec`/`hc`/`writeTextFile` warnings. Git printed only "stranded … 3 cx.timer.every", and the shims' `openOverlay` printed nothing.
   - Under check, `props()` is null, so git's `inSidebar()` is false and `run("layout.resize")` never runs.
   - SC3 therefore passes trivially, and the only enforcement is the grep in SC1. That conflicts with the plan's own rule that checks must be able to fail (Decision 20's rationale).
   - SC2's `herdr-app check <installed folder>` also lacks `HERDR_APP_HOME=$H`. Without it, the check loads the temp copy against the live home (`appHome()`), so any side effects land in `~/.config/herdr-app`.

   Fix: put `HERDR_APP_HOME=$H` on the check command. Then either name a real observable, such as the "stranded timers" line disappearing for git, or admit that this phase is verified by code reading.

9. **P2 slice and notes: how the "Note on selection" button is built is undecided.**
   - `selection.position` is in logical **window** pixels.
   - AGENTS.md l.1374 recommends `openOverlay({kind:"popup", at: s.position})`.
   - The plan instead implies an inline absolutely-positioned button. That needs a conversion from window pixels to the doc's scrolled coordinates, which differ between float, tab and split, and which `settings().zoom` affects (AGENTS.md l.1330).
   - Pick one approach, and with it the dismissal rules. A popup closes when you click beside it; an inline button needs a scroll handler.

10. **Decision 5 / P2: clicking the button while another note is open is unspecified.** "A selection in another block while you are editing shows the button and does not move the open note". But clicking it: does it save the open edit, discard it, or refuse with a toast? `startEdit` replaces `this.editing`. A test or human check needs the answer.

11. **P12 SC1/SC2: when the seed is taken.** Git's `init` sets `view = "detail"` and decides overview or detail only on the first load (main.js l.94–96, `viewChosen`). A seed taken in `init` records the wrong view. Say "seed after the first load settles the view". Also, `select` after a restore must wait for the async refresh to fill `this.commits`. Say whether the restore awaits the refresh, or relies on the existing clean-up at l.418.

12. **P6 slice: which `mod.json` gets each entry.** The plan says "put each entry in exactly one" but doesn't say which:
    - `herdr-git/mod.json` for git, presumably
    - `herdr-usage/usage-settings` or `agent-usage` for Usage settings
    - `mod`, `mod-inbox` or `mod-settings` for the two peruse entries

    The `group` values are also unspecified. Spell out the four entries in full (title, command, args, group, words, file).

## 🟢 Nits

1. **P6 SC4:** `overlay.close` with no id may not close the command palette. `herdr-app status` lists `overlays` separately, and Decision 22 already shows `overlay.close` doesn't cover every kind. Check that the palette appears in `overlays` before relying on this, or close it with Esc via the human pass.
2. **P3 notes, "`herdr-peruse/install.mjs` must copy `link.js`":** the peruse installer already copies every file (`walk(MOD_SRC)`, l.207). This note will send someone looking for a change that isn't needed. Say "no change needed; verify the file is present after install".
3. **P3 / Decision 8:**
   - `safe()` and `base()` live in `ui.js`, which imports gpui, so the pure `fileDraftDir` has to duplicate them.
   - The "8-hex hash" algorithm isn't named, and QuickJS has no `crypto`.
   - Name the algorithm (for example FNV-1a 32-bit) and say that `safe` is copied, so tests can check exact output rather than a regex.
4. **P3 notes, the config read:** `link.js` reading `data/peruse/config.json` can't see `$HERDR_PERUSE_PLACE`, so its precedence differs from `bin/config.mjs`. `config-core.js` is already pure and exports `PLACES`/`merge`; point at it.
5. **P2 SC1 / Decision 6:** the shapes don't match. `TextViewSelection.range` is `{start, end}`, while the stored note `range` is `[start, end]`. Say which one `selectionQuote` returns.
6. **P4 SC4:** "Hops stack up to a depth of 20" doesn't say what the 21st hop does: drop the oldest, or refuse with a toast.
7. **P8 SC1:** "gives run/skip/resume as specified": the `step` table is not fully specified. What does the first step return while hidden? Does each visible step return `run`, or only the first? Add the table.
8. **P9 SC3:** the dot tooltip is currently `<program> · <status> · <title>` (space-tree l.105). It's unclear whether `<status> · <age>` replaces the whole tooltip or only the status part.
9. **P9:** `tabWait(agents, now)` doesn't use `now` in any listed case.
10. **P9 SC4:** the live check spends a real `claude` run and needs claude to be logged in. Say so, or allow any cheap agent.
11. **P11 SC2:** the `dragPath` entry shape is unclear: a string or `{path, code}`? The examples use bare paths but the `D` case needs `code`.
12. **P11 notes:** "apply the same rule to the title" is vague. It presumably means the same stop-propagation outcome as the SC1 probe; say so.
13. **Environment, line drift:**
    - herdr.d.ts `AgentInfo.since` is at l.194, not l.191.
    - main.js `init` is at l.84 and `runLauncher` at l.187.
    - herdr-git `fileRow` is at l.854.
    - Harmless, but the plan claims exact numbers.
14. **Baseline install state:** `./install.sh status` shows `space-icons`, `space-tree` and `agent-usage` "◐ differs" today. The installed copies are stale, and the live `space-tree/overrides.json` has extra `color` keys. The first `install sidebar`/`minimal`/`usage` will therefore change more than the phase did, and will overwrite the live overrides. Note it, so "before" shots (P7 SC4, P10 SC4) are taken after a baseline install.
15. **Decision 1:** at review time the peruse WIP is still uncommitted (`git status`). The line numbers match the working tree, so this is fine only if the commit happens exactly as stated.
