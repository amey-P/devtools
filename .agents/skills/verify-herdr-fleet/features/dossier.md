# Agent dossier

Clicking an agent's card opens that card in place as a dossier: its current state, what it is doing, task, agent flags, parent and children links, folder, running command, times, ended details, flags, last hour, message log, and action buttons for focusing, peeking, pinning, folding and giving a headless agent a pane.

## Sub-features

- `dossier-open` opens `open-<addr>` in place when a card is clicked; the clicked card is replaced by the dossier, with no host command or close dispatched.
- `dossier-content` shows state, now/status message, progress, title, task, agent model/effort/permissions, parent, children, cwd (home shortened to `~`), running command, time/turn, ended details, flags, last-hour sparkline.
- `dossier-links` follows parent/child links (`go-<addr>-<addr>`) and message recipients (`msgto-<addr>-<msg>`) to select the other agent.
- `dossier-actions` dispatches `agent.focus` (then closes overlay `fleet` once), `terminal.peek`, `terminal.pin` with the flipped pinned value, `terminal.keep` (headless only), and folds/unfolds sub-agents (`␣`/fold button); each action is attributed through its own effect delta.
- `dossier-close` closes on a header click, an empty-canvas click, `Esc` (first clears selection with zero `closeOverlay`, second closes overlay `fleet` once), or the close button when no card is open.
- `dossier-persist` keeps folded state in storage across a cold reopen (fresh Fleet on the same storage file, blank screens, fresh host call log).

## How to get to it (user POV)

- Click an agent card on the Fleet canvas.
- With a card selected: click its header, click empty canvas, or press `Esc` (twice when nothing else is open: first clears the card without closing Fleet, then closes Fleet once).
- In the dossier: use the `focus`, `peek`, `pin`/`unpin`, `fold`/`unfold`, or `give pane` buttons, or click a parent/child/message link.

## Driving it with the Fleet driver

Preconditions:

- `doctor` passes.
- Fixture `overview` at 1200×800 (`t1` pane agent, working, with headless blocked child `t2`; `t3` idle in docs).
- Start from a fresh Fleet (`startWith(overview())`) or a known persisted state before each group of steps. Reopen with `startWith(overview())` after every close path before further interaction.

- **Open a card.** Press and release on `card-t1` (`clickCard("card-t1")`). Assert the action delta has no host runs and no `closeOverlay`, then assert `open-t1`, `open-head-t1`, and text `W O R K I N G` (normalized), `model opus`, `effort high`, `Implement the verification skill carefully`, `~/app`. Assert the enabled controls `open-head-t1`, `go-t1-t2`, `act-focus-t1`, `act-peek-t1`, `act-pin-t1`, and `act-fold-t1` have click handlers; strict `click()` refuses controls without a handler.
- **Buttons by precondition.** With `t1` open assert `act-focus-t1`, `act-peek-t1`, `act-pin-t1` (has a pane), `act-fold-t1` (has children), no `act-keep-t1` (not headless). Click `go-t1-t2`; assert its action delta has no host runs or close, then assert `open-t2`, `act-keep-t2`, and no `act-pin-t2`.
- **Header close.** Click `open-head-t1`; assert `open-t1` is gone and the action delta has zero host runs and zero `closeOverlay`. Reopen with `clickCard("card-t1")` before the next step.
- **Esc ladder.** With `t1` open, press `Esc`: selection clears and the action delta has zero `closeOverlay` and zero host runs. Press `Esc` again: the action delta records exactly one new `closeOverlay` with overlay id `fleet` (not a cumulative count) and zero host runs. Reopen a fresh Fleet (`startWith(overview())`) before further interaction.
- **Headless keep.** Open `t2` via `go-t1-t2`, then click `act-keep-t2`. Its action delta has exactly `[{"cmd":"terminal.keep","args":{"terminal":"t2"}}]` and zero `closeOverlay`.
- **Peek, pin, focus.** On `t1`, click `act-peek-t1` → action delta exactly `[{"cmd":"terminal.peek","args":{"terminal":"t1"}}]` and zero closes; click `act-pin-t1` → action delta exactly `[{"cmd":"terminal.pin","args":{"terminal":"t1","pinned":true}}]` and zero closes; click `act-focus-t1` → action delta exactly one `agent.focus {terminal:"t1"}` and exactly one new `closeOverlay` with overlay id `fleet`, distinct from the earlier Esc close because it is the focus action's own delta (not `closed.length >= 1`). Reopen a fresh Fleet before further interaction.
- **Fold persists.** Open `t1`, click `act-fold-t1`: the action delta has no host runs or close and changes stored `folded` to include `t1`; `storageData.folded` contains `t1`, `card-t2` disappears, card text includes `+1`. Call `coldReopen()` (fresh Fleet on the same storage file and fixture data, blank screens, fresh host call log) and assert the delta reset host logs, `card-t2` is still hidden, `+1` remains, and `storageData.folded` still contains `t1`. This is the cold storage proof; warm `reload()` keeps fixture screens and is not used for persistence proof.
- **Proof.** Run `node .agents/skills/verify-herdr-fleet/drive.mjs run dossier --run-id dossier-1`; exit `0`, artifacts in `artifacts/verify-herdr-fleet/dossier-1/` (`assertions.txt` all `PASS`, `steps.json` has ordered actions with per-action deltas and step snapshots).
- **Mutation proof.** In scratch copies of the mod under `$TMPDIR` (never committed): removing `this.close()` from `focusAgent` makes the focus assertion fail (`focus: exactly one closeOverlay`); making the first `Esc` on a selected card call `this.close()` makes the first-Esc assertion fail (`first Esc: no closeOverlay`). The unmodified Fleet passes all dossier assertions.

## Gotchas

- Pin needs a pane agent and give-pane needs a headless agent; a fixture missing one makes the corresponding button legitimately absent. Use `t1` for pin/fold, `t2` for keep.
- `agent.focus` and `terminal.peek`/`pin`/`keep` are recorded dispatches: the harness proves Fleet called the host command, not that Herdr applied it.
- A focused agent closes Fleet in Herdr; the harness does not unmount the harness root, so reopen a fresh instance (`startWith(...)`) before steps that assume Fleet is open again. Use per-action deltas, never cumulative `closed.length`, to attribute a close to its action.
- `Esc` is a ladder: first it clears a committed filter, then the open card, then Fleet. With no filter, two presses are needed to close Fleet from an open card; the first press must not call `closeOverlay`, and the second must close overlay `fleet` exactly once.
- Dossier scrolling/capping in the real window is unverified: the mod declares no cap or scroll container for the open card and nests it in the `overflow_hidden` canvas. Scrolling inside the dossier body and hover/cursor behavior are GPUI-host behavior and are not covered here.
- Live-window rendering and header/window dragging are unverified.
