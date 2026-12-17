# Messages and activity

Fleet discovers messages and notes by reading an agent's screen (`hc read --lines 600`) when its turn counter moves, keeps the `<hc>` blocks it finds, and draws dashed arrows with a `×n` count between agents that message each other. Selecting a count jumps between the two agents; a dossier lists the messages sent and received.

## Sub-features

- `msg-discover` calls `hc read <addr> --lines 600` for agents whose turn changed and parses `<hc from="…">` messages and `<hc>…</hc>` notes from their screens.
- `msg-edge` draws a dashed message path and an `edge-<from>-<to>` count badge (`×n`) with a tooltip naming the agents, count and last text.
- `msg-jump` clicks the count badge to select one endpoint, and again to select the other.
- `msg-log` shows a `messages · N` section in the dossier with sent (`→`), received (`←`) and hc note (`•`) lines, newest first.
- `msg-link` clicks a recipient link (`msgto-<addr>-<msg>`) to select the other agent.
- `msg-persist` keeps the message log in storage across a fresh Fleet instance.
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

- **Discovery and edge.** Run `node .agents/skills/verify-herdr-fleet/drive.mjs run messages --run-id msgs-1`. On start at 1100×700, assert an `edge-t1-t2` (or `edge-t2-t1`) badge with text `×1`, tooltip containing `t1`, `t2` and `Please check the login flow`, a painted path containing a `dash` operation, and an `hc read` call for `t2` in `effects.hcCalls`.
- **Jump.** Click the edge badge; one endpoint's dossier opens (`open-t1` or `open-t2`). Click it again; the other endpoint is selected (`fleet.sel` changes).
- **Dossier log and link.** Open `t2` with `clickCard("card-t2")`; assert `M E S S A G E S · 2` (normalized), `Please check the login flow`, and a `msgto-*` link; click the link and assert `open-t1`.
- **Persistence.** Reload a fresh Fleet on the same storage (`reload()`), re-render at 1100×700, and assert the edge is still present and storage `log` contains `Please check the login flow` without needing a fresh screen read for the message.
- **Proof.** Artifacts in `artifacts/verify-herdr-fleet/msgs-1/` contain the step snapshots, recorded `hc` calls and assertions.

## Gotchas

- No `<hc>` tags exist when hc's `notes = false`; content that scrolled away or was collapsed by the agent's UI before Fleet read it is missed. A fixture must put the block on a screen line that starts the line (after optional prompt/frame marks).
- `messages · 2` counts the message and the hc note about the agent; the edge badge counts only the message edge (`×1`).
- Message reads happen when a turn counter changes; if the fixture sets no turn difference and the log is empty, no read is queued.
- The time shown is when Fleet first saw the block, not when it was sent.
- The sparkline only fills while Fleet is open; history is dated back by `status_ms` at most. Do not assert old sparkline buckets that were never observed.
- Harness effects prove `hc` calls and log storage, not real herdr-core screen contents or live agent messaging.
