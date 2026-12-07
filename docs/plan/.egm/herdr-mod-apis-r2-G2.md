# Review r2 G2: herdr-mod-apis.md

Reviewer with no prior context. I checked the plan against the repo (WIP line numbers match: main.js l.507/512/643/1325/1408, git l.113–116), `~/.config/herdr-app/AGENTS.md`, `herdr.d.ts`, `gpui-kit.d.ts` (herdr-app 0.1.20), and ran the test baseline (24 pass, 1 skipped, as the plan says).

## 🔴 Blockers

### B1. Phase 3: every markdown file Cmd-clicked from one terminal shares one draft
Phase 3 Slice / Notes ("props `{kind:"file", file, pane: source.pane, tab: source.tab}`").
`main.js` l.120–121 puts the draft of a person-launched file view in `data/peruse/pane-<this.pane>`. The key is the pane only, not the file. That works for Herdr's markdown viewer (one file per viewer pane). With the link handler, `pane` is the *terminal's* pane, so `a.md` and then `b.md` clicked from the same shell load the same `draft.json`. `a.md`'s notes then get re-anchored onto `b.md` (`setContent` moves them, or marks them stale and saves), which silently corrupts the first draft. No criterion catches it. Fix: key the draft dir on pane + file (for example a hash of the path), or leave `pane` out of the props and key on the file. Add a criterion: open two files from one terminal, add a note in each, reopen both, and each keeps only its own note.

## 🟡 Major

### M1. Phases 1 and 2: the quote has no position, so highlights can land on the wrong text and older quotes get no tint
Phase 1 criterion 1 ("**first** occurrence", "not found verbatim gives no range"); Decisions 4 and 5.
- `Annotation` stores only `quote`. A phrase that appears twice in a block (common: "the", a variable name, a repeated clause) is selected at its second occurrence in Phase 2, then tinted at its first in Phase 1. That doesn't deliver Decision 5's "quoting exactly that text" together with Decision 4's tint. Phase 2's `selectionQuote` has `selection.range` in hand and throws it away. Store the offset (for example `at?: number` into the render source, with the quote kept as fallback) and have `quoteRanges` prefer it. Test the repeated-phrase case.
- Quotes made with today's ⌘C flow are *rendered* text. `useCopied` accepts them when they match `plain(src)`. Those quotes usually aren't verbatim in the Markdown source (any `**`, backtick or link inside them breaks the match), so Phase 1 tints nothing for most existing notes. Phase 2's text fallback has the same gap. Decision 4 says "every block note". Either map plain-form quotes back to source offsets, or state the gap as accepted and test it. Today the plan only accepts it for the HTML→Markdown case.

### M2. Phase 4 is too big for one slice and leaves error paths out
Phase 4 as a whole.
It adds a page stack, rendering another file's blocks, scroll restore, `on_link_click` routing that keeps external opening, a new `file` field threaded through drafts, re-anchoring and the edit state, per-page filtering of highlights and selection, and feedback grouping. Almost every `this.blocks` / `this.anns` / `e.block` use in a 1,510-line `main.js` is touched. That is likely more than 400 lines and more than one session. Split it:
- 4a: follow links read-only, with Back and scroll restore.
- 4b: notes on hopped pages, the `file` field and feedback labels.

Paths the plan leaves out:
- A link to a markdown file that doesn't exist, or can't be read (including on a remote `on`): what does the reader see?
- Reviews with no file (agent `doc`/`plan`/`reply` reviews whose content is inline): `resolveDocLink(url, null)` with a relative link is unspecified.
- The hopped file changes on disk. It isn't watched, so it goes stale. Say whether that's acceptable.
- `toMarkdown` sorts by `block` index (`feedback.js` l.24). Hop notes' indices refer to another file, so "labels" alone interleaves notes from two files in block order. The criterion should require grouping by file (main page first), not "groups or labels".

### M3. Phase 7 git live check can't tell the mod's git calls from Herdr core's
Phase 7 criterion 4.
"No `git` started by Herdr appears while hidden" will fail for reasons that have nothing to do with the mod. Herdr core itself shows each space's repo, branch, ahead/behind and uncommitted changes (AGENTS.md), so the app process runs git too. The mod's own `watchFolder` loop is deliberately not gated and also fires on any `.git` touch. The criterion can't separate gated from ungated work, so it neither reliably passes nor proves the goal. Use a signal that belongs to the mod: a debug counter or log line written by the gated refresh path, or a `herdr-app status`-visible field, and check that it doesn't advance while hidden and advances once after showing.

### M4. Phase 6 isolation check is flaky against the live app's own scans
Phase 6 criterion 2 (`stat -f %m ~/.cache/herdr-agent-usage/scan.json`).
The live Herdr's `agent-usage` keeps scanning every minute during the check loop, so `scan.json`'s mtime can change without any guard failing. `scan.mjs` honours `XDG_CACHE_HOME` (l.67). Run the loop with `XDG_CACHE_HOME=$H/cache` and check that `$H/cache` stays empty. That makes the check isolated and able to fail for the right reason.

### M5. Phase 10: dragging from the sidebar may compete with `window_drag`
Phase 10 slice / criterion 5.
In `minimal.json`, both the `sidebar` column and the `git` block have `"window_drag": true`. Whether `drag_paths` on a child wins over a window drag of its region isn't stated in AGENTS.md. If it doesn't, dragging a status row moves the window and the sidebar half of the phase fails, and only the human check at the very end finds out. Add an early spike or a note: verify precedence first, and if needed drop `window_drag` on the git block (that is a layout change, so Decision 18 applies).

### M6. Phase 9: switches with only an `"off"` patch may not be allowed
Phase 9 criterion 1 ("only `"off"` has a `set` entry").
AGENTS.md: "A switch uses `"on"` and may also give `"off"` an entry", which reads as `"on"` being the required key. Three of the four switches give a `set` entry only to `"off"`. If Herdr rejects or ignores that, criterion 2 fails late, or the option silently does nothing. Either verify with `herdr-app check` / `herdr-app status` on a scratch layout before Phase 9 is written, or invert the options (`hide_git` default false, with an `"on"` patch). Inverting changes the labels, so confirm the wording against Decision 10.

## 🟢 Nits

- **Decision 17 vs AGENTS.md.** AGENTS.md "Check before you finish" says `herdr-app check` "validates link rules" and "verifies that `link.js` exports `handleLink`". Decision 17 says 0.1.20 does neither. If the doc is right, Phase 3 criterion 2/3 should also require `herdr-app check ~/.config/herdr-app/mods/peruse` to exit 0, which is a stronger check than grep. If the doc is wrong, note the version tested.
- **Phase 3 criterion 2.** "A unit test drives the pure decision with a throwing opener stub" mixes two things: the try/catch lives in `link.js`, which tests can't import. Name the injectable function (for example `decideLink(click, open) → "handled" | "pass"` in a pure module) so the test exercises the real catch.
- **Phase 2.** Not covered: `selection.position` absent (select-all), and what to do then (no button?); selections inside the replace preview TextViews (`r-${i}`, l.1338); converting window-relative px when peruse is a pane rather than a floating window.
- **Phase 4 criterion 6.** "Write a draft" for a `{kind:"file"}` view doesn't say where. The dir is `data/peruse/pane-<focused pane>`, which depends on which pane had focus when `tab.new` ran. Spell out how to find it.
- **Phase 5 criterion 4.** Opening the palette with nothing in it doesn't prove the entries exist. Only the human check does. If the palette accepts a query via `app.palette` args, type "usage" and take a shot.
- **Phase 5.** A test that reads usage's and peruse's `mod.json` from `herdr-git/test/` couples git to other projects. A root-level `test/` covered by the glob, or a note, would be clearer.
- **Phase 6 order.** Every typecheck and install in Phases 1–5 runs init side effects under `herdr-app check`, including the shims' `openOverlay`. Running Phase 6 first would remove that noise from all later live checks. Decision 12 makes the chain linear but doesn't fix which phase comes first. If the order is the user's, ignore this.
- **Phase 7 criterion 3.** After 150 s hidden with a 1-minute cadence a scan is always due, so drop the "if a scan was due" hedge and make the update required.
- **Phase 9.** Agent-usage should treat `layoutOptions().show_usage === undefined` (any other layout) as on. Say so explicitly. Criterion 5's "scans resume" needs a time bound. Criterion 4's before/after comparison needs a baseline shot taken *before* the phase's edits; add that as step 0. Hiding git doesn't stop git's polling, unlike usage. That may be fine, but say so.
- **Decision 18 check.** `*.bak` is gitignored (`.gitignore:2`), and `minimal.json.bak` already exists. `git status` can't show "no new `.bak`". Use `ls -l herdr-minimal/layouts/*.bak` (mtime) instead.
- **Phase 10.** `git ls-files` lists the index, not the working tree. A file deleted but not staged counts as "present" and drags a missing path. Use `-z` (paths with spaces or non-ASCII get quoted otherwise), or check existence with `fs` / `test -e` on `on`. The peruse title should pass `{ on: this.launch?.on }` for remote file views.
- **Phase 11.** Recording every j/k move fills the 50-entry history with single steps, and back then walks commit by commit. Consider coalescing consecutive `select` entries, or accept this explicitly.
- **Phase 3 docs.** It edits `minimal.json` (`link_handlers`), but only the peruse README is named. If the minimal layout has a README or section, mention it there too.
