# Review r2-G1: docs/plan/herdr-mod-apis.md

Reviewer had no prior context. Checked against the working tree (WIP state, Decision 1), `install.mjs`, `scripts/typecheck.mjs`, and `~/.config/herdr-app/{AGENTS.md,herdr.d.ts,gpui-kit.d.ts}`. Also ran `herdr-app commands`, `herdr-app --help` / `--skill`, the test command, and one harmless `herdr-app do` probe (below).

Line references checked and accurate (within a line or two): peruse `main.js` l.118, 378, 404, 507, 512, 547, 643, 975/1006, 1042, 1325, 1408; `inbox.js` l.79; `pill.js` l.48/51; `types.d.ts` Annotation; `herdr-git/main.js` l.91, 94, 113/114/116, 148, 163, 318, 447, 458, 582, 854; usage l.40/160/283; `config.js` l.12; `install.mjs` SPEC/syncFile; herdr.d.ts and gpui-kit.d.ts line refs. Test baseline of 24 pass and 1 skipped confirmed.

## Findings

### 🔴 Blocker

**B1. `herdr-app do <cmd> --args '<json>'` is not valid syntax (Environment l.46–48; Phases 1, 3, 4, 8, 9 live checks; Phase 9 `pane.split`; Phase 8 `tab.new`/`tab.close`).**
`herdr-app do` takes either `--<name> <value>` flags or one positional JSON object (`herdr-app --skill`: `herdr-app do pane.split '{"direction":"right","pane":"p12"}'`). I ran `herdr-app do layout.resize --args '{"id":"zz"}'` and got `"layout.resize: unknown argument(s): args; valid arguments: id, px, weight"`. Every live check that uses `--args` as written fails before it tests anything. The form should be `herdr-app do tab.new '{"mod":"peruse",...}'`.

### 🟡 Major

**M1. Phase 8 / Decision 8 / Environment l.82: `tabRow` has no "agent count" to replace.**
`tabRow` (space-tree `main.js` l.187–210) shows up to `MAX_DOTS` agent dots plus a `+N` overflow label. There's no count. The `String(list.length)` at ~l.291 is in `spaceCard` (the rail hover card for a space, listing its tabs), not in `tabRow`. "Shows the longest wait … in place of the agent count" (Decision 8, Phase 8 criterion 2: "Other tab rows still show the count") can be read three ways: replace the dots, replace `+N`, or change `spaceCard`'s per-tab count. The plan needs to say which element changes.

**M2. Phase 7: `visible.js` is said to be both testable in Node and to read `window()` (Slice l.244, criterion 1).**
Environment l.39 says tests can't import anything that imports `"herdr"`. The slice puts the 2 s timer that reads `window()?.visible` inside `visible.js`, and its pure `step()` is tested from `herdr-git/test/`. Either `visible.js` imports `"herdr"`, which can't load under `node --test`, or `window`/the timer are injected. The plan doesn't say which. The byte-identical test also requires a single file to hold both parts.

**M3. Phase 7 criterion 4: the git live check can't tell which `git` processes our mod started.**
"No `git` started by Herdr appears" while hidden. But Herdr core computes each space's branch, ahead/behind and uncommitted changes (AGENTS.md, default sidebar/worktree spaces), and `hc` runs terminals that may spawn git. Sampling by Herdr's parent pid may catch core work that this phase doesn't gate, so the check can fail when the gating is correct. It can also pass wrongly if mod `exec` children aren't direct children of the `Herdr` process. The criterion needs a mod-specific signal, such as a marker env or argument, or a log line.

**M4. Phase 4 criterion 6: where a file view's draft lives is unspecified, and "reopen" probably changes it.**
For `{kind:"file"}` views the draft dir is `data/peruse/pane-<pane>` (main.js l.121–122), with `pane = p.pane ?? focused()?.pane`. The live check opens `a.md` with `tab.new` (no `pane` prop), writes a draft somewhere, then "reopen"s. A second `tab.new` gets a different focused or new pane id, so it reads a different `draft.json` and the hop note isn't there. The plan should say which dir to write to and pass a fixed `pane` prop on both opens. Phase 1's check has no such problem: it uses a spool `id`.

**M5. Phase 10 vs Phase 4: what the peruse title drags on a hopped page.**
Phase 4 (criterion 3, notes) shows the hopped file's name in the header but keeps `this.file` as the main page. Phase 10 criterion 2 puts `drag_paths([this.file])` on the header title. On a hopped page, dragging a title that reads `b.md` would type `a.md`'s path. Two readings: drag the shown page's file, or always drag the main file.

**M6. Phase 11: does the history start with an entry for the initial page? The human check depends on it (criterion 2 vs criterion 5).**
Criterion 2: entries are recorded on "user-driven" changes, and restoring doesn't record one. Criterion 5: overview → drill → A → B, then Back ×3 reaches the overview. That needs an entry for the overview before the first `drill`. But opening the window isn't user-driven, and `this.view` is only "decided on the first load" (main.js l.94–96). The plan doesn't say whether the first entry is pushed on first load or whether `drill` records the pre-change state. Restore order ("target first, then refresh, then selection") is also underspecified: `refresh` is async, so selection has to wait for `this.commits` to load.

**M7. Phase 9 criterion 1: "only `"off"` has a `set` entry" may conflict with AGENTS.md l.416.**
AGENTS.md: "A switch uses `"on"` and may also give `"off"` an entry." That can be read as `"on"` being the primary or required key, with `"off"` optional. A switch with only `"off"` could be a layout error ("A malformed declaration … is a layout error"). The plan says criterion 2 will catch layout errors but doesn't say what to do if this form is rejected. Options: invert the switch (`hide_git`), or add an empty `"on": {}`.

**M8. Phase 9 criterion 3: finding where settings.json stores option values requires a UI click (Open Questions l.365).**
"Toggle one in Settings › Look (`herdr-app do app.settings`) and diff settings.json." `herdr-app do` can open Settings but can't click a switch, and AGENTS.md doesn't name the settings.json key. So an autonomous implementer can't settle the only open question, and criterion 3's later steps ("set each option … by editing settings.json (live)") depend on it. Either this is a human step and belongs in Verification, or the key needs finding another way. It's also a guess that Herdr re-reads settings.json edits live.

**M9. Decision 17 contradicts AGENTS.md "Check before you finish" (l.1222–1226).**
Decision 17 says `herdr-app check` 0.1.20 "does not validate `link.js`… (verified)". AGENTS.md says check "validates link rules … verifies that `link.js` exports `handleLink` without running the module". One of them is wrong, or the decision means "doesn't run `handleLink`". An implementer who trusts AGENTS.md may drop the grep and unit-test criteria in Phase 3. One who trusts the decision may not expect check to fail on a bad `link_handlers` rule.

**M10. Phase 2: where the button goes when `selection.position` is absent (Decision 5; Phase 2 notes l.145).**
gpui-kit.d.ts l.20768: `position` is "Absent for select-all". Decision 5 says every settled selection shows the button "at the selection's end". The plan doesn't say what happens with no position: no button, a fallback spot, or quote-narrowing only.

**M11. Phase 3 criterion 2: which code holds the try/catch, given that tests can't import `link.js`.**
"`link.js` … wraps its work in try/catch, returning `"pass"` on any error. A unit test drives the pure decision with a throwing opener stub and gets `"pass"`." `link.js` imports `"herdr"`, so tests can't load it. For the test to prove anything, the try/catch has to live in a pure function that takes an injected opener, such as `decideLink(click, opener)`, with `link.js` as a thin wrapper. As written, it reads as both "link.js wraps" and "a pure module wraps". Also, "imports only `"herdr"` and pure local modules" rules out `fs/promises`. The peruse config reader (via `ui.js`) uses `fs`, so the inlined config read must use `readTextFile`. The plan doesn't say so.

### 🟢 Nit

**N1. Phase 1 criterion 4: the review the live check reopens.** "`herdr-app do overlay.close` (or close its tab)": `overlay.close` takes an optional `id`. Which overlay closes without one is a guess. "A light theme" and "then restore" need the current theme name, and the plan doesn't say how to read it (settings.json `theme`?).

**N2. Phases 1/2: quotes matched only via `plain()` aren't tinted.** Phase 2's text fallback accepts `selection.text` found in the `plain()` form, and re-anchoring (criterion 3) accepts `plain()`. Phase 1's `quoteRanges` searches only the render source verbatim, so such notes save but never tint. The Phase 2 human check expects "the words are tinted after saving". It's unclear whether that's accepted, like the HTML case in Phase 1's notes.

**N3. Phase 4: details of hop notes left open.** Does the notes side list on the main page show hop notes? Are hop notes re-anchored when the hopped file changes? What's the base for `resolveDocLink` when the review has no file (`ask` from stdin)? Labels use the file's name, so two different `README.md` files would collide. Also, gpui-kit says `on_link_click` reports "the resolved URL". The tests assume a raw relative `other.md` arrives, but TextView may hand over something already resolved, base unknown.

**N4. Phase 4 notes l.189: the `exec("open", [url])` at l.1042 is the HTML "Open in browser" button, not TextView's link opening.** "Open as before" for `https://` links probably means TextView's default (system browser via open_url), not `exec("open")`.

**N5. Phase 5: two choices left open.** It doesn't say which `mod.json` each entry goes in (criterion 2 doesn't say; notes say "exactly one"), or what `group` values to use (criterion 1 requires `group`, but AGENTS defaults it to "Mod").

**N6. Phase 6 criterion 1: `herdr-usage/agent-usage/settings.js` has no `init()`.** Its side effects (watchFolder at l.79, `exec node --version` at l.87) are in a constructor-like method. Fine, but "at the start of each mod's init / constructor" doesn't fit this file literally. The isolation `find` excludes only `jsconfig.json` and `*.d.ts`. Whether `herdr-app check` writes other files itself (e.g. `tsconfig.json`, `.installed.json`) is a guess that could make the check fail even with the guard.

**N7. Phase 7 criterion 3: "if a scan was due" is always true here.** With the default 1-minute cadence and 150 s hidden, a scan is always due. The conditional only matters if the cadence was changed, and then the criterion can pass without testing the resume.

**N8. Phase 9: `show_usage` when the active layout isn't minimal.** `layoutOptions()` returns `{}`, so `show_usage` is undefined. "Skips scans while it's false" works only with a strict `=== false`. Worth stating.

**N9. Context l.4 vs Phase 9: Context lists "pane corners" as an adopted API, but Phase 9's `rounded` option uses `content.pane.radius: 0`.** The `corners` API isn't used anywhere. AGENTS also notes that pane `corners` are ignored when the frame has `radius`.

**N10. Phase 10: three gaps.** It doesn't say how `dragPath(root, entry, present?)` knows working-tree from commit-detail entries (presumably by whether `present` is passed). For remote peruse files (`launch.on`), `drag_paths` needs `{on}`, but the plan mentions `on` only for git. `git ls-files` lists the index, so a file deleted from disk but still staged counts as "present".

**N11. Typecheck wording varies.** Phases 8 and 11 say "reports no errors", the others "no new errors" (Decision 16).

**N12. Verification 2: "`git status` is clean"** assumes every phase's work is committed and `docs/` is tracked. The plan never says when phases commit.

**N13. Phase 3 / Decision 18.** AGENTS: "The first time a mod has link rules on a personal layout, Herdr adds it to that layout." If Herdr rewrites `minimal.json` on first sight, even with `peruse` already listed, the installed copy gets newer and the next `install minimal` adopts it back into the repo with a `.bak`. The install order in criterion 4 reduces this, but the plan doesn't say what to do if it happens.

## Phase paraphrases

**Phase 1: quote highlights.** Afterwards: a pure `quoteRanges` module with Node tests, and peruse Markdown blocks paint each note's quote with `highlight_range`, stronger for the focused note. You see it by writing a draft with one comment note into a spool review and reopening it: the quoted words are tinted in a shot, in light and dark themes. Depends on nothing, only the user's WIP commit.
- Guesses and ambiguities: N1, N2; B1 (reopen command syntax).

**Phase 2: select to quote.** Afterwards: `on_selection_change` drives a "Note on selection" button, or narrows the open note's quote. The ⌘C/`pbpaste` "Use copied text" path is removed, and re-anchoring also searches `b.markdown`. You see it by grepping for the removed strings and by the human check: select, click, and the note is tinted. Depends on Phase 1's tinting.
- Guesses and ambiguities: M10, N2.

**Phase 3: Cmd-click a markdown path in a terminal.** Afterwards: a `link.js` handler plus a `link_handlers` rule in `mod.json`, and `minimal.json` lists peruse as a link handler. Cmd-clicking a `.md` path opens a plain peruse file view in the configured place, and anything else passes. You see it via unit tests on `peruse_link_target`, install checks, and a human Cmd-click. Depends on Phase 2 only because of the linear order. It needs `install minimal` before `install peruse`.
- Guesses and ambiguities: M9, M11, N13; B1.

**Phase 4: follow links inside peruse.** Afterwards: link clicks to local markdown open that page in the same view with a Back control and a page stack. Notes there carry `file` and are labelled with it in the feedback, and `Annotation.file` round-trips through `draft.json`. You see it via tests for `resolveDocLink` and `toMarkdown`, a draft-based live check, and a human click, note, Back and send. Depends on Phase 3 (and in practice on Phases 1–2 working on hopped pages).
- Guesses and ambiguities: M4, N3, N4; B1.

**Phase 5: palette entries.** Afterwards: `"palette"` arrays in the git, usage and peruse `mod.json` files, and a `palette.test.mjs` that checks their shape, uniqueness, known mod names and real commands. You see it by opening `app.palette` in a shot and by a human typing "usage". Depends on nothing real, only the linear order.
- Guesses and ambiguities: N5.

**Phase 6: `checking()` guards.** Afterwards: every listed mod file calls `checking()` and skips scans, git, watchers, overlays and file writes under `herdr-app check`, but still renders. You see it with an isolated `HERDR_APP_HOME` install and a `find -newer` check that prints nothing, with `scan.json` unchanged. A negative control shows the check fails without the guard. Depends on nothing real.
- Guesses and ambiguities: N6.

**Phase 7: pause while hidden.** Afterwards: one `visible.js` gate copied byte-identically into git, usage and peruse, gating exactly the listed periodic timers, with one resume refresh on hidden→visible. You see it via pure gate tests, `scan.json` mtime unchanged while hidden for 150 s, and no git processes while hidden. Depends on Phase 6 so the gate timer doesn't start under check.
- Guesses and ambiguities: M2, M3, N7.

**Phase 8: agent wait age in space-tree.** Afterwards: pure `ageLabel`/`tabWait`, and blocked or done tabs show a status-tinted age on their row. Tooltips and the rail card read `<status> · <age>`, refreshed by a 30 s notify timer. You see it by starting a background claude task, waiting for it to finish unfocused, and seeing the age in a shot advance after 2 minutes. Depends on nothing real (`AgentInfo.since` only).
- Guesses and ambiguities: M1, N11; B1.

**Phase 9: minimal layout options.** Afterwards: `minimal.json` declares four options (show git, show usage, fade unfocused panes via `veil`, rounded panes via `radius`), and agent-usage skips scans while `show_usage` is false. You see it by setting each option in settings.json and comparing shots, and by `scan.json` mtime staying still with usage off. Depends on knowing where settings.json stores option values, which this phase itself discovers.
- Guesses and ambiguities: M7, M8, N8, N9; B1.

**Phase 10: drag files into a terminal.** Afterwards: a pure `dragPath` in `herdr-git/paths.js`. `drag_paths` goes on git status rows, on commit-detail rows still present in the worktree (via one `git ls-files`), and on the peruse header title. You see it via `dragPath` tests and a human drag into a shell. Depends on nothing real. Peruse's title shares the header with Phase 4.
- Guesses and ambiguities: M5, N10.

**Phase 11: git window mouse back and forward.** Afterwards: a pure `nav.js` history (capped at 50). `drill`/`back`/`select`/Esc record entries, and the window root's back/forward mouse buttons restore them; the sidebar copy ignores them. You see it via `nav` tests and a human walk through overview → worktree → commits and back. Depends on nothing real.
- Guesses and ambiguities: M6, N11.
