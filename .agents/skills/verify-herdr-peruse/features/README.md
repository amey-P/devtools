# herdr-peruse verification map

This directory is the maintained source for verifying the user-facing behavior of herdr-peruse's primary isolated surface: the browser review page served by Peruse (`peruse web`), its review inbox, and the CLI/hook entry points that publish plans, documents, files and quick decisions. Read this index and the matching feature file before driving the app. The native Herdr pane/pill/window are not driven here (see the skill scope).

## Baseline preconditions

- Work from the repo root (`herdr-peruse/` is a subdirectory). Export a unique `RUN_ID` and launch the isolated instance:
  ```sh
  export RUN_ID="peruse-verify-$(date +%Y%m%d-%H%M%S)-$$"
  node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" launch
  node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" doctor
  ```
  Require `doctor: ok` before driving anything. Never reuse a live `RUN_ID`; never point `HERDR_APP_HOME` at the user's real `~/.config/herdr-app`.
- `launch` creates an isolated `HERDR_APP_HOME`, a fake Herdr terminal boundary (`t-verify`, default app `pi`, idle), a free web port, and the evidence directory `artifacts/verify-herdr-peruse/evidence/$RUN_ID/`. Use `url` for the origin, `fixture <name>` for disposable copies of fixtures, and `state` for isolated paths.
- Fixtures live in `.agents/skills/verify-herdr-peruse/fixtures/`: `release-plan.md` (plan with heading, intro paragraph, list, a `choice` fence and closing paragraph), `doc.md` (document with intro paragraph, list and closing paragraph), `doc.html` (HTML document with `pre.choice`), `notes-target.md` (file-view target), `ask-spec.json` (two questions, one single-select and one multi-select, with descriptions).
- Each feature recipe assumes a freshly launched/doctor-passed run with no reviews unless its preconditions say otherwise. Where a journey publishes a review, publish a fresh one for that journey; when a feature's check depends on an empty inbox, run it first on the fresh run.
- `publish` uses only production entry points: `publish plan` runs the real Claude plan hook (`plugins/peruse/bin/claude-plan.mjs`), `publish doc` and `publish open` run installed `peruse.mjs`, `publish ask` runs installed `ask.mjs`, and `publish ask-hook` runs the real Claude ask hook (`plugins/peruse/bin/claude-ask.mjs`). The only fake is the external Herdr app boundary (`herdr-app` on `PATH`) and `hc send` logging.
- Restore `set-agent pi` after any journey that sets `set-agent none`; clean up only what this run started; never remove evidence.

## Driving conventions

- Start every recipe from the baseline state unless its preconditions say otherwise.
- Treat every command as literal. Keep quoted names, flags, paths, and placeholders unchanged.
- Prefer accessible roles/names over CSS; use CSS selectors only for stable handles the page exposes to pointer users (`.block`, `.opt`, `.choice button`).
- Hover a `.block` before choosing `Comment`, `Delete`, or `Replace` with the mouse: the block toolbar is hidden (`visibility: hidden`) until hover, keyboard focus, or opening the block (`Enter`/`Space` on the focused block), so a click on an un-hovered hidden button is not a user action. Hidden toolbar buttons are also absent from the ARIA snapshot until revealed; each visible toolbar button names its block snippet.
- Block indices in `release-plan.md` are 0-based as split by `mod/blocks.js`: `0` heading `Release verification plan`, `1` intro paragraph, `2` heading `Steps`, `3` first list item, `4` second item, `5` third item, `6` heading `Storage choice`, `7` the `choice` fence, `8` heading `Notes`, `9` closing paragraph. In `doc.md`: `0` heading, `1` intro paragraph, `2` first list item, `3` second item, `4` third item, `5` closing paragraph.
- After a click that starts an async decision/send, use `browser wait --text ...` rather than sleeping. For CLI/hook results, use `client-result <key>`. For `sendLater` (approve with notes), use `wait-hc --text ...`.
- Capture evidence at the end of each journey with `browser snapshot` and `browser screenshot` under `artifacts/verify-herdr-peruse/evidence/$RUN_ID/`, and `inspect --out`/`client-result --out` for the stored side effects.
- The documented browser helper targets 1280×900; narrow/touch assertions (320×700, 768×900 and 1024×768) need CDP device-metrics emulation on the run's own isolated headless Chrome. Keep proof of: 320 action-bar clearance (`main` padding ≥ actions height + 12, last note/general button above `#actions`, `elementFromPoint` hit and pointer click opens the editor), 320 bottom editor reveal on open (`textarea` focused and every `.editor .bar button` fully above `#actions`, editor top on-screen, no extra scroll), 320 inbox row metadata wrapping whole units inside each row in both themes (no clipped age or `row.scrollWidth > row.clientWidth`; a resolved/version row with the long tag `Replaced by a newer version` keeps its title unclipped and every `.meta-item` inside `.what`, with the tag inside the row content box at 320 while 1280 stays one line), 320 long option descriptions in choice-fence `.chip` and quick-decision `.opt` rows wrapping inside the `.choice` card in both themes (no `.chip`/`.chip .d`/`.opt`/`.opt .d` rect past the card content right and no `.opt` horizontal overflow; 768/1280 unchanged), hovered primary/ok filled actions (`Send notes`, `Approve with notes`, `Submit answers`) keeping ≥4.5:1 in both themes with no opacity dimming and a visibly different hover background, annotated-block links (`.content a` and `.local-link`) ≥4.5:1 on comment 10%, delete 9% and replace 9% tints in both themes at 320/1280 with deleted/replaced text dimmed by color not subtree opacity, selected-chip hover description (`.chip.on:hover .d`) ≥4.5:1 in both themes while staying distinct from unselected hover, 320 table scroll without cell collapse or page overflow, 44px targets through 1024px (1024×768 actions/tools/editor/chips/brand and the 404 `.banner.error a` `All reviews` recovery link ≥44px at 1024×768 and 320×700; 1280 compact ~31px actions/~22px tools), selected-chip hover/alignment, heading H3/H4 step, metadata wrap (no dangling separator/split unit, including `.sub` long-path `.meta-sep` staying with `.meta-path-text`), focus-visible toolbar reveal (mouse save/cancel leaves no stale toolbar and hovering another block shows one; mouse general-note save/cancel focuses the visible `.general .outline` button never the hover-hidden note Edit button; keyboard Tab/Enter/Space reveals and restores focus with a visible ring), dirty-draft guard keeping only the editing block's editor/toolbar (no second `.block.open` toolbar; warning `Save or cancel this note first.`, draft kept, Escape still cancels and restores focus to the editing block), and inert local-link title/style. Desktop-only recipes remain literal at 1280×900.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- UI proof includes an ARIA snapshot and a PNG screenshot with Peruse identity, the review kind/title, and the result state visible.
- CLI proof includes the command, stdout, stderr, and exit code (`client-result --out`).
- Side-effect proof includes a read-only second view of stored state (`inspect`, `hc-log`, and the saved `.notes.md` where applicable).
- Record the feature ID and entry point used with every artifact (use descriptive evidence filenames such as `plan-request-changes.json`).
- Report an unreachable path with the attempted command and the unmet precondition. Do not report a skipped entry point as verified through a different path.
- Never drive Peruse's HTTP API directly to decide/send/answer; use the browser UI. Read-only `curl` checks are allowed for health and the host/origin guard.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order:

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with peruse-verify` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, commands, and observable proof.

## Features

- [Review inbox](./inbox.md) covers the browser inbox (`/`), empty/needs-you/resolved groups, opening a review, and state updates.
- [Review decisions and annotations](./review-decisions.md) covers plan and decision reviews: comment/delete/replace/general notes, choice-fence picks, request changes, approve, approve with notes, dismiss, and `doc --wait`.
- [Document notes and file views](./document-notes.md) covers send-mode documents, HTML documents, person-opened file views, sending notes to an agent, saving notes beside a file with no agent, and Done reading.
- [Quick decisions](./quick-decisions.md) covers `ask.mjs`, the Claude AskUserQuestion hook, single/multi-select options, Other, per-question notes, submit answers, and dismiss.
- [Settings and web access](./settings-web.md) covers the settings CLI (`config`), config validation/reset/minimal file, `peruse web` URL, health, and host/origin guard.
