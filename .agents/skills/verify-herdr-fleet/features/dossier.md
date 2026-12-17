# Agent dossier

Clicking an agent's card opens that card in place as a dossier: its current state, what it is doing, task, agent flags, parent and children links, folder, running command, times, ended details, flags, last hour, message log, and action buttons for focusing, peeking, pinning, folding and giving a headless agent a pane.

## Sub-features

- `dossier-open` opens `open-<addr>` in place when a card is clicked; the clicked card is replaced by the dossier.
- `dossier-content` shows state, now/status message, progress, title, task, agent model/effort/permissions, parent, children, cwd (home shortened to `~`), running command, time/turn, ended details, flags, last-hour sparkline.
- `dossier-links` follows parent/child links (`go-<addr>-<addr>`) and message recipients (`msgto-<addr>-<msg>`) to select the other agent.
- `dossier-actions` dispatches `agent.focus` (then closes Fleet), `terminal.peek`, `terminal.pin` with the flipped pinned value, `terminal.keep` (headless only), and folds/unfolds sub-agents (`␣`/fold button).
- `dossier-close` closes on a header click, an empty-canvas click, `Esc` (clears selection before closing Fleet), or the close button when no card is open.
- `dossier-persist` keeps folded state in storage across a fresh Fleet instance on the same storage.

## How to get to it (user POV)

- Click an agent card on the Fleet canvas.
- With a card selected: click its header, click empty canvas, or press `Esc` (twice when nothing else is open: first clears the card, then closes Fleet).
- In the dossier: use the `focus`, `peek`, `pin`/`unpin`, `fold`/`unfold`, or `give pane` buttons, or click a parent/child/message link.

## Driving it with the Fleet driver

Preconditions:

- `doctor` passes.
- Fixture `overview` at 1200×800 (`t1` pane agent, working, with headless blocked child `t2`; `t3` idle in docs).
- A fresh Fleet (`startWith(overview())`) or a known persisted state before each group of steps.

- **Open a card.** Press and release on `card-t1` (`clickCard("card-t1")`). Assert `open-t1`, `open-head-t1`, and text `W O R K I N G` (normalized), `model opus`, `effort high`, `Implement the verification skill carefully`, `~/app`.
- **Buttons by precondition.** With `t1` open assert `act-focus-t1`, `act-peek-t1`, `act-pin-t1` (has a pane), `act-fold-t1` (has children), no `act-keep-t1` (not headless). Click `go-t1-t2`; assert `open-t2`, `act-keep-t2`, and no `act-pin-t2`.
- **Headless keep.** Click `act-keep-t2`. Host effects contain `{cmd:"terminal.keep", args:{terminal:"t2"}}` in `steps.json` (`effects.runs`).
- **Peek, pin, focus.** On `t1`, click `act-peek-t1` → `terminal.peek {terminal:"t1"}`; click `act-pin-t1` → `terminal.pin {terminal:"t1", pinned:true}`; click `act-focus-t1` → `agent.focus {terminal:"t1"}` and a recorded `closeOverlay` call.
- **Close paths.** Click `open-head-t1` → `open-t1` gone. Reopen, press `Esc` → selection cleared, Fleet not closed yet; press `Esc` again → `closeOverlay` called.
- **Fold persists.** Open `t1`, click `act-fold-t1`: storage `folded` contains `t1`, `card-t2` disappears, card text includes `+1`. Reload a fresh Fleet on the same storage (same fixture, same storage file) → `card-t2` is still hidden and `+1` remains.
- **Proof.** Run `node .agents/skills/verify-herdr-fleet/drive.mjs run dossier --run-id dossier-1`; exit `0`, artifacts in `artifacts/verify-herdr-fleet/dossier-1/` (`assertions.txt` all `PASS`, `steps.json` has actions, effects, snapshots).

## Gotchas

- Pin needs a pane agent and give-pane needs a headless agent; a fixture missing one makes the corresponding button legitimately absent. Use `t1` for pin/fold, `t2` for keep.
- `agent.focus` and `terminal.peek`/`pin`/`keep` are recorded dispatches: the harness proves Fleet called the host command, not that Herdr applied it.
- A focused agent closes Fleet in Herdr; the harness does not unmount the harness root, so start a fresh instance (`startWith(...)`) before steps that assume Fleet is open again.
- `Esc` is a ladder: first it clears a committed filter, then the open card, then Fleet. With no filter, two presses are needed to close Fleet from an open card.
- The dossier is capped and scrollable in the real window; scrolling inside the dossier body and hover/cursor behavior are GPUI-host behavior and are not covered here.
- Live-window rendering and header/window dragging are unverified.
