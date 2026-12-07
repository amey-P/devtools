# Review r2 / G3: herdr-mod-apis.md (can each phase be built cold?)

Checked against the repo working tree (peruse WIP not yet committed; its line numbers match the plan), herdr-app 0.1.20, `~/.config/herdr-app/{AGENTS.md,herdr.d.ts,gpui-kit.d.ts}`. I ran the test glob (24 pass, 1 skip, as the plan says), every typecheck filter (only the known `blocks.js(208,10) TS7053` baseline shows), `herdr-app commands` / `ls` / `status`, and `herdr-app check` against throwaway mods in a temp HERDR_APP_HOME.

## 🔴 Blockers

1. **🔴 Every `herdr-app do <cmd> --args '<json>'` in the plan fails.** (Environment l.46 and l.48; Phase 1 crit 4 `app.theme`; Phase 8 crit 4 `tab.new` / `tab.close`; Phase 9 crit 3 `pane.split`.) `do` takes `--key value` pairs or one positional JSON object. Unknown argument names are rejected. Verified: `herdr-app do space.move --args '{"id":"zzz","index":1}'` → `"space.move: unknown argument(s): args; valid arguments: id, index"`. An implementer who copies these lines gets an error at every live check. Fix: `herdr-app do tab.new '{"mod":"peruse","props":{"id":"<id>"},"focus":false}'` (or `--mod peruse --props '{…}' --focus false`).

2. **🔴 Phase 8 / Decision 8 replace an "agent count" that the tab row doesn't have.** The plan places `tabRow` at ~l.187–210 with "its trailing agent count at ~l.290". In `herdr-sidebar/space-tree/main.js`, `tabRow` (l.187–210) draws no count. It ends with up to `MAX_DOTS` agent dots and a `+N` overflow (l.207–209). The `String(list.length)` count at l.291 is in `spaceCard`, the rail hover card for a *space*. So Phase 8 crit 2 ("shows the age … in place of the agent count. Other tab rows still show the count") can't be built or tested as written. Before starting I'd have to ask:
   - Does the age replace the dots, the `+N`, or neither (appended after the dots)?
   - Should `spaceCard`'s per-tab count (l.291) also become an age?
   - What happens in the rail's `tabCluster` pill (l.243–265), which is also a "tab row"?

## 🟡 Major

3. **🟡 Decision 17 is wrong about `link.js`.** `herdr-app check` 0.1.20 does validate link rules and the `handleLink` export. In a temp home I saw:
   - `link.js` without `handleLink` → `Could not find export 'handleLink'`, rc=1
   - a bad regex → `regex parse error`, rc=1
   - `link_handlers` with no `link.js` → `declares link_handlers but link.js is missing`, rc=1

   AGENTS.md "Check before you finish" (l.1210–1220) says the same. Only the palette part holds: a malformed palette entry passed. Phase 3 crit 2/3 could use `herdr-app check` as a real failing check, and the decision table states something false as "verified".

4. **🟡 The Phase 6 isolation check (crit 2) can't be shown to fail, and its `scan.json` part is flaky.**
   - (a) I ran `herdr-app check` on unguarded copies of `git` and `space-tree` in a temp home, with the same `find -newer` as the plan. It printed nothing. Check reports `a reload stranded script tasks … 3 cx.timer.every`: timers and spawned async work never run under check. So the geocache SVG writes, and most likely the usage scan (it is `cx.spawn` after `reloadConfig`), never fire. "First show the check fails without the guard" will fail for most targets, and the phase degrades to "report says so". Give a falsifiable alternative. AGENTS.md l.1222 says `exec`/`writeTextFile` "still run during checks and warn when called", so assert that check's stderr has no such warnings, or add a synchronous probe.
   - (b) `~/.cache/herdr-agent-usage/scan.json` is written by the *live* app's agent-usage every minute (`saveCache` runs on every scan; its mtime was 25 s old when I checked). An unchanged mtime across the loop then depends on timing, not on the guard. Pin `XDG_CACHE_HOME` (scan.mjs l.67 honours it), or say to compare mtimes within one cadence window.

5. **🟡 Phase 7 crit 4 (no git while hidden) isn't reliable as specified.**
   - Mod `exec` may not be a direct child of `Herdr`. `Herdr` (pid 39710) has a `herdr-core` child (40236), so "parent pids" needs a defined rule: child, or any descendant?
   - `git status` runs take milliseconds. A 2 s `pgrep` sample will usually miss them, both while hidden and in the "one appears within 5 s" check, so the positive half will flake.
   - The git mod follows the focused terminal's repo. That repo is the implementer's own working repo, where the agent is writing files, and the `watchFolder` loop (deliberately not gated) will legitimately spawn git.

   Suggest instead: temporary instrumentation (a counter or log in the mod), or `fs_usage`/`dtrace`-free tracing via a `git` wrapper on PATH that logs calls, with focus on a quiet scratch repo.

6. **🟡 Phase 4 crit 6 doesn't say where a file view's draft lives.** For props `{kind:"file", file}` with no `pane`, `this.dir` is `data/peruse/pane-<safe(p.pane ?? focused()?.pane)>` (main.js l.119–122). With `tab.new … focus:false`, that is whatever pane the user had focused at open time, so the reopen can read a different dir. Tell the implementer to pass an explicit `pane` prop (e.g. `{"kind":"file","file":…,"pane":"test-p4"}` → `data/peruse/pane-test-p4/draft.json`). Also unstated: how to get "the send preview (or the saved feedback file)" without a human click. A mod tab has no agent, so it's Save notes → `a.md.notes.md`. Is `herdr-app do peruse.submit` / `peruse.send` expected to work for this?

7. **🟡 Phase 4 assumes what `on_link_click` passes for relative links.** gpui-kit.d.ts l.20773 says only "reports the resolved URL". TextView has no base path, so a relative `b.md` may arrive as `b.md`, as a `file://` URL against some cwd, or otherwise. The `resolveDocLink` tests assume the raw relative string. Also unspecified: `resolveDocLink(url, null)`. Plan / ask / doc-from-stdin reviews have no `this.file`, so where do relative links go then: null (open externally) or ignored?

8. **🟡 Phase 1 doesn't say whether whole-block notes get tinted.** The hover toolbar's Comment / Delete / Replace create notes with `quote = b.src` (main.js l.597, `startEdit`). So under Phase 1 as written, every toolbar note tints its entire block, which may not be what Decision 4 means by "quoted span". Also undecided:
   - Should an in-progress *new* note's quote (`this.editing.quote`, no ann id yet) be tinted or "strong"? `focusId` can't express it.
   - Phase 2 lets a no-`range` selection return `selection.text` when it is only in `plain(src)`, but Phase 1 matches verbatim only. Such notes silently get no tint, which contradicts Phase 2 crit 6's "the words are tinted after saving" for text with inline markup.

9. **🟡 Phase 10 drag sources sit inside `window_drag` regions.** In `minimal.json`, the `sidebar` column and the `git` block both have `"window_drag": true`. The peruse header is the floating window's drag handle (main.js l.21, l.967, l.1025). Neither the plan nor gpui-kit's `drag_paths` doc (l.818) says which wins. Add a note to verify, or a fallback (e.g. a drag grip icon) if a press starts a window drag instead.

10. **🟡 Phase 7's peruse half is mostly unobservable.**
    - `inbox.js` l.79, `pill.js` l.48 and `main.js` l.512 run only when `watchFolder` throws.
    - `main.js` l.507 runs only for remote files (`this.launch?.on`). It is a remote poll, not a "3 s fallback timer" as Environment l.62 says.

    On macOS none of these start in normal use, and no criterion exercises them, so gating them is untested. Either say how to force the fallback (e.g. a remote `on`) or state that the peruse part is code-read only.

## 🟢 Nits

11. 🟢 Phase 1 crit 4: `overlay.close` with no id closes "the top dialog or popup" (`herdr-app commands`), not a `kind:"window"` overlay. That is what `peruse.mjs open` makes by default. Get the id from `herdr-app status` `overlays`/`floats`, or use `--place tab`.
12. 🟢 Phase 1 crit 4: "a light theme" / "then restore" gives no theme names and no way to read the current one. It is `theme` in settings.json.
13. 🟢 Phase 6 crit 1: `grep -L "checking()" … space-tree/main.js or geocache.js` can't be expressed with `grep -L`, which lists every file lacking it. Also, if the guard goes in `geocache.js`, the existing `geo.test.mjs` byte-identity test forces the same edit in `herdr-minimal/space-icons/geocache.js`. That's fine but worth saying.
14. 🟢 Phase 8 crit 4: `tab.close` has a `confirmed` arg and may prompt for a tab with a live agent. Pass `"confirmed": true`.
15. 🟢 Phase 8 crit 1 leaves `ageLabel` boundaries open (59 s, 60 min, 24 h) and `tabWait`'s handling of `since: null` among blocked/done agents. Tests can only pin the listed points.
16. 🟢 Phase 9 crit 3 / Open Questions: AGENTS.md l.942 already documents the settings.json key (`layouts.<layout name>.<option key>`), so no diffing is needed. Also, AGENTS l.411 says "A switch uses `"on"` and may also give `"off"` an entry". Whether a switch whose `set` has only `"off"` is valid isn't confirmed. If it's a layout error, crit 2 catches it late.
17. 🟢 Phase 9: agent-usage reading `layoutOptions().show_usage` in non-minimal layouts gets `undefined`. Say it means "show".
18. 🟢 Phase 10 crit 1: "`C:\r\a\b.js` (or with forward slashes…)" leaves the expected value to the test writer. `paths.js` `join` normalises to `/` (`join("C:/a","b/","c")` → `C:/a/b/c`), so pick `C:/r/a/b.js`.
19. 🟢 Decision 18: `herdr-minimal/layouts/minimal.json.bak` already exists and `*.bak` is gitignored, so `git status` never shows a new `.bak`. Say "the `.bak` mtime is unchanged".
20. 🟢 Phase 3 crit 2: `link.js` imports `"herdr"`, so tests can't load it. The "throwing opener stub → pass" test only works if the try/catch lives in a pure module that takes the opener as a parameter. Say so explicitly.
21. 🟢 Environment l.53: "constructor props" is `init()` (main.js l.85). Environment l.70: `this.view` is at l.95, not l.94.
22. 🟢 Environment l.47 lists `herdr-app do app.hide` nowhere. It exists and could replace the osascript hide, though its un-hide counterpart is unclear, so osascript is a reasonable choice.

## Things that checked out

- Test glob, pass count and typecheck filters.
- `herdr-app ls` / `status` / `shot` / `commands`, and all named commands (`app.palette`, `mod.open`, `tab.new`, `tab.close`, `overlay.close`, `window.minimize`, `app.settings`, `app.theme`, `pane.split`).
- Install targets and `install.mjs` line refs (SPEC l.190, one target l.428, `syncFile` l.251).
- The peruse installer copying everything, which is why Decision 14 is correct.
- Props `{id}` and `{kind:"file", file}`.
- The `herdr.d.ts` / `gpui-kit.d.ts` / AGENTS.md line refs.
- Git timers l.113/114/116, `drill` l.148, `back` l.163, `layout.resize` l.91.
- minimal.json block ids and `radius: 10`.
