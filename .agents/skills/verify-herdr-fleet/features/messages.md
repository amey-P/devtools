# Messages and activity

Fleet discovers messages and notes by reading an agent's screen (`hc read --lines 600`) when its turn counter moves, keeps the `<hc>` blocks it finds, and draws dashed arrows with a `×n` count between agents that message each other. Selecting a count jumps between the two agents; a dossier lists the messages sent and received.

## Sub-features

- `msg-discover` calls `hc read <addr> --lines 600` for agents whose turn changed and parses `<hc from="…">` messages and `<hc>…</hc>` notes from their screens.
- `msg-edge` draws a dashed message path and an `edge-<from>-<to>` count badge (`×n`) with a tooltip naming the agents, count and last text.
- `msg-jump` clicks the count badge to select one endpoint, and again to select the other.
- `msg-log` shows a `messages · N` section in the dossier with sent (`→`), received (`←`) and hc note (`•`) lines, newest first; `N` counts all stored lines involving the agent while only the newest 8 rows render (documented truncation with no hidden-count indicator).
- `msg-link` clicks a recipient link (`msgto-<addr>-<msg>`) to select the other agent.
- `msg-persist` keeps the message log in storage across a cold reopen on the same storage with blank screens; normal reopen screen reads still run but do not replace the stored log.
- `msg-none` shows `no messages seen yet` in the legend when the log is empty.
- `activity-spark` draws a last-hour braille strip on cards and dossiers from recorded state changes and `status_ms`.

## How to get to it (user POV)

- Agents message each other with `hc send` (Herdr types `<hc>` tags into the receiver's screen); Fleet picks them up while its window is open and a turn moves.
- Click the `×n` count on a dashed arrow to jump to the other agent.
- Open an agent's dossier to read its messages; click a recipient name to select that agent.

## Driving it with the Fleet driver

Preconditions:

- `doctor` passes.
- Fixture `messages`: `overview` plus a parsed message on `t2`'s screen (`<hc from="t1 Claude Code" …>Please check the login flow</hc>`) and a note on `t1`'s screen about `t2`; `t2` has `turn: 2`.
- `hc` returns the fixture's screen text for `read` and an empty finished list for `ls`.

- **Empty-log legend.** Start the no-log `overview` fixture at 1100×700 and assert the legend shows `no messages seen yet` and no `edge-*` ids exist. Start `messages` and assert `no messages seen yet` is absent while both `edge-t1-t2` and `edge-t2-t1` ids exist.
- **Discovery and edge.** Run `node .agents/skills/verify-herdr-fleet/drive.mjs run messages --run-id msgs-1`. On start at 1100×700, assert an `edge-t1-t2` (or `edge-t2-t1`) badge with text `×1`, tooltip containing `t1`, `t2` and `Please check the login flow`, the last recorded action's frame-scoped `delta.paint.paths` (the `resize` action) containing a path with a `dash` operation with its frame matching `host.paintFrame` and the matched path/frame recorded in the assertion details, and an `["read","t2","--lines","600"]` call in the start action's `hcCalls` delta.
- **Jump.** Click the edge badge; one endpoint's dossier opens (`open-t1` or `open-t2`). Click it again; the other endpoint is selected (`fleet.sel` changes).
- **Dossier log and link.** Open `t2` with `clickCard("card-t2")`; assert `M E S S A G E S · 2` (normalized), `Please check the login flow`, and dossier message rows in exact newest-first order with exact ids and arrow text: `msg-t2-734d3739` / `msgto-t2-734d3739` reads `← t1 Claude Code` with the message body, then `msg-t2-0e3c09cc` / `msgto-t2-0e3c09cc` reads `•→ t1 Claude Code` with the note body. Click the `msgto-*` link and assert `open-t1`, then assert `t1`'s rows in the same exact order and arrow text: `msg-t1-734d3739` reads `→ t2 pi`, then `msg-t1-0e3c09cc` reads `• t2 pi`.
- **Dossier 8-row message cap.** Start fresh on `overview` with ten `<hc from="t1 Claude Code">Message number 0..9</hc>` blocks on `t2`'s screen and `t2`'s turn advanced, at 1100×700. Assert the stored `log` has all 10 entries addressed to `t2`. Open `t2` with `clickCard("card-t2")`: assert the heading counts all stored entries (`M E S S A G E S · 1 0`), and the dossier renders exactly the newest 8 rows in order with exact ids, arrow text `← t1 Claude Code`, and bodies `Message number 9` down to `Message number 2`: `msg-t2-707326ee` (`9`), `msg-t2-738cdb89` (`8`), `msg-t2-25768c9c` (`7`), `msg-t2-c88faa17` (`6`), `msg-t2-8343c0d2` (`5`), `msg-t2-265cde4d` (`4`), `msg-t2-e9db5ab0` (`3`), `msg-t2-8cf4782b` (`2`). There is no row or body for `Message number 0` or `Message number 1`, and no hidden-count/`more`/`+N` indicator (documented truncation).
- **Cold persistence.** Call `coldReopen()` (same storage file and fixture data, blank `screens: {}`, fresh host call log), re-render at 1100×700, and assert the reopen action used blank screens and still issued its normal reads for live agents `t1`, `t2`, `t3`. Independently assert the rendered message edge `edge-t1-t2` has exact badge text `×1` and exact tooltip, the note edge `edge-t2-t1` is also present with `×1`, and the serialized `storageData.log` read independently from the storage file parses to both stored entries with the original text. Open `card-t2` then `card-t1` and re-assert the same exact dossier row ids, newest-first order and arrow text for `t2` and `t1` after the cold reopen.
- **Exact read deltas.** Restore the same message/note screens with unchanged turns and render: the action records zero `hc`/`read` calls, does not rewrite storage `log`, keeps the parsed `log` length 2, and keeps the `×1` count and tooltip. Then advance only `t2`'s turn and render: the action records exactly one read, `["read","t2","--lines","600"]`, and none for unchanged `t1`; re-reading the same block adds no storage write, no duplicate log entry, and no count increase (`×1` stays).
- **New message growth.** With `t1`'s dossier open, record one `run.act("hostAppendMessageFromT2ToT1AndAdvanceTurn", { terminal: "t1", turn: 2 }, ...)` action that appends `<hc from="t2 pi">Follow-up on the login flow</hc>` to `t1`'s screen, advances only `t1.turn` to `2`, and renders. Assert the action's `fixtureChanges` records the changed screens and terminals, its `storageChanges` includes `log`, and its `hcCalls` contain exactly one read, `["read","t1","--lines","600"]`. Assert the storage log now has 3 entries including the new message from `t2` to `t1`; `edge-t2-t1` reads `×2` with exact tooltip `t2 → t1 · 2 messages · last: Follow-up on the login flow`; `edge-t1-t2` stays `×1` with its original tooltip; and `t1`'s dossier shows `M E S S A G E S · 3` with rows in exact newest-first order: new `msg-t1-66ae0f5f` / `msgto-t1-66ae0f5f` reading `← t2 pi` with the new body, then the original sent message and note rows. Then call `coldReopen()` with blank screens, re-render at 1100×700, and assert the reopen action still reads live agents `t1`, `t2`, `t3`, both edges keep the same badges and exact tooltips, the storage log keeps all 3 entries including the new message fields and original note, and opening `card-t1` shows `M E S S A G E S · 3` with the same exact rows.
- **Proof.** Artifacts in `artifacts/verify-herdr-fleet/msgs-1/` contain the step snapshots, per-action `hcCalls`/`storageChanges` deltas and assertions.
- **Mutation proof.** In scratch copies of the mod under `$TMPDIR` (never committed), driven through `drive.mjs run messages --mod <copy>` where the shipped scenario must exit `1`: removing `.reverse()` from `involving()` in `messages.js` fails `dossier: t2 dossier message rows in exact newest-first order with arrow text` (and again after cold reopen); replacing `e.count++;` with `e.count = 1;` in `edges()` in `messages.js` fails `edge t2->t1 grows to x2` (observed `×1`); removing the `.when(this.log.length === 0, ... "· no messages seen yet")` branch from `legend()` in `main.js` fails `empty log legend shows no messages seen yet`; removing the `[4,3]` dash from the message pen fails `message path dashed` with the matched path/frame still present in the assertion details; removing the `.slice(0, 8)` cap (`const msgs = all.slice(0, 8);` -> `const msgs = all;`) fails the ten-message cap row assertion with 10 rendered rows instead of the expected 8. The unmodified Fleet passes all messages assertions.

## Gotchas

- No `<hc>` tags exist when hc's `notes = false`; content that scrolled away or was collapsed by the agent's UI before Fleet read it is missed. A fixture must put the block on a screen line that starts the line (after optional prompt/frame marks).
- `messages · N` counts every stored message and hc note involving the agent (for example `messages · 2` for the message and note about `t2`), while only the newest 8 rows render; when more than 8 entries are stored the heading total exceeds the rendered row count and there is no hidden-count or `more` indicator (documented truncation). Each edge badge counts its own direction (`×1`).
- Message reads happen when a turn counter changes; re-rendering with the same turn counters issues no reads even if the screen text changes.
- Persistence requires `coldReopen()` with blank screens: a warm `reload()` keeps fixture screens and its reads can mask an ignored stored log. Reopen reads on a cold instance are expected and are not evidence against persistence.
- The time shown is when Fleet first saw the block, not when it was sent.
- The sparkline only fills while Fleet is open; history is dated back by `status_ms` at most. Do not assert old sparkline buckets that were never observed.
- Harness effects prove `hc` calls and log storage, not real herdr-core screen contents or live agent messaging.
