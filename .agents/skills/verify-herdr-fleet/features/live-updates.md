# Live updates and finished agents

Fleet polls finished terminals from the host (`hc ls --all --json`), keeps recently ended agents visible for a short time, expires them, lets `f` show all finished terminals, and updates cards and dossiers from delayed screen reads, activity history and status changes. Ended dossiers show why the agent stopped and disable actions that need a live terminal.

## Sub-features

- `live-poll` polls `hc ls --all --json` on start and every ten seconds, tolerates a failing poll, and recovers on a later successful poll.
- `live-ended` moves a live agent to ended when it leaves the live set and its finished summary arrives, keeping the recent card visible with its reason tag and the header ended count.
- `live-ended-details` shows the ended state plus reason and exit code in the dossier, and records when the agent was seen ending in storage.
- `live-ended-actions` disables focus/peek on an ended dossier (strict click refuses them) and omits pin/give-pane actions.
- `live-expiry` hides a recently ended card after fifteen minutes and sweeps its stored ended timestamp after a day.
- `live-finished-toggle` toggles all finished terminals with `f`, persisting the flag and footer state and restoring older or expired cards.
- `live-delayed-read` keeps a delayed `hc read` pending without drawing its message edge or writing storage until the response resolves, then notifies and stores the parsed message.
- `live-read-queue` reads screens at most three at a time, starts the next queued agent when one completes, and reads every live agent once.
- `live-spark` records state changes into activity history and redraws the card sparkline as time and status change, coloring blocked time with the blocked theme color.

## How to get to it (user POV)

- Leave Fleet open while agents change state, end, or finish; Fleet updates its view from the ten-second finished poll and screen reads.
- Press `f` to show or hide all finished terminals; recently ended agents show automatically for fifteen minutes.
- Open an ended agent's card to read its ended details; unusable actions are disabled.
- Watch a card's last-hour sparkline change as an agent blocks or time passes.

## Driving it with the Fleet driver

Preconditions:

- `doctor` passes.
- Fixture `liveUpdates`: live `t1` working, headless child `t2` blocked, docs `t3` idle, plus older finished `t8` returned by `ls --all --json`; fixture screens are empty. Fixture `wide` supplies six live agents for queue concurrency.
- Wrap the run's Fleet class with `instrumentRun(run)` from `driver/fakes/herdr.mjs` so `cx.timer` timers are callable with `fireTimers(ms)`. The same module exposes `clock.set/advance` (`Date.now` is the fake clock), `setHcHook(kind, fn)` / `clearHcHook(kind)` for controllable `ls`/`read` replies, and `fireTimers(ms)` to invoke registered timers once. Start each independent group with `startFresh(...)` (clears this run's storage via `storage.api.clear()`, then starts the fixture) so it cannot inherit `history`, `log`, `finished` or `ended` from an earlier group.
- Use fresh run ids and cleanup as in `features/README.md`.

- **Poll failure and recovery, `f` on older cards.** Run `node .agents/skills/verify-herdr-fleet/drive.mjs run liveUpdates --run-id live-1`. With an `ls` hook returning `{code:1}`, start `liveUpdates()`: the start delta records one `["ls","--all","--json"]` call, `fleet.extra` stays empty, and `card-t8` is absent. Clear the hook and fire the 10s timer (`fireTimers(10000)` plus `render()`): the timer action's `hcCalls` delta is exactly the one `ls` call, it notifies, and `fleet.extra` contains `t8` while `card-t8` remains hidden. Press `f`: `card-t8` appears with `Old runner`, `storageData.finished` is `"true"`, the footer says `finished on`, and the action's storage delta changes only `finished`; a second `f` hides it and stores `"false"`.
- **Live → ended, details, disabled actions.** Start `liveUpdates()` with the default `ls` reply (contains `t8`), remove `t2` from `terminals`, append a finished summary for `t2` (`parent:"t1"`, `agent:"pi"`, `reason:"exited"`, `exit_code:0`), and fire the 10s timer and render in one action. Assert the action's `hcCalls` includes `ls`, the storage `ended` delta parses to `{t2: <clock now>}`, `card-t2` is still visible with text `EXITED`, and the header reads `01 E N D E D`. Open `card-t2`: the action delta has zero runs and zero closes; `open-t2` text contains `E N D E D` and `exited · exit 0`; `act-focus-t2` and `act-peek-t2` exist with zero click handlers and `click()` on each rejects with `no click handler`; `act-keep-t2` and `act-pin-t2` are absent. Click `open-head-t2`: it clears the dossier with zero runs/closes.
- **Recent expiry and daily sweep.** Advance the clock 15 minutes + 1 ms and render: `card-t2` disappears while stored `ended.t2` remains. Press `f`: both `card-t2` and older `card-t8` reappear with `finished on` and stored `"true"`; press `f` again to hide both. Advance 24 hours and render: stored `ended` no longer has `t2`.
- **Delayed reads.** With a `read` hook returning pending promises, start `liveUpdates()`: the start action's `hc` delta has three reads, all three remain pending, and there is no message edge and no stored `log`. Resolve the `t1` pending read with a screen containing `<hc from="t2 Claude Code">Delayed hello</hc>` and render in one action: the action notifies at least once, `edge-t2-t1` (or `edge-t1-t2`) appears with a `Delayed hello` tooltip, the action's storage delta has `log`, and `storageData.log` contains the `t2 → t1` message.
- **Queue concurrency.** With a pending `read` hook, start `wide()`: exactly three reads are issued in order `t10`, `t11`, `t12` with three active and the rest waiting. Resolve `t10` and render: a fourth read for `t13` starts, active stays three, and max concurrent never exceeds three. Drain all pending reads: all six agents `t10`–`t15` are read exactly once in order, with max concurrency three.
- **Activity spark.** At a fixed clock, start `liveUpdates()`: `card-t1` has braille spark text and `storageData.history.t1` is one `working` span dated `status_ms`. Advance five minutes, set `t1.status` to `blocked` with `status_ms` and render in one action: the storage delta appends `[clock, "blocked"]`, and the spark text changes. Advance another five minutes and render: the spark text changes again, includes a run colored with the theme `blocked` color, and history spans are unchanged.
- **Proof.** Artifacts in `artifacts/verify-herdr-fleet/live-1/` contain per-action deltas (`hcCalls`, `fixtureChanges`, `storageChanges`, `notify`), step snapshots and assertions. Run cleanup after each run.

## Gotchas

- `hc ls --all --json` supplies finished terminals; `terminals()` only lists live ones. A live agent must leave `terminals()` before it is stamped in `ended`, and its finished summary must arrive from a successful poll.
- Recent finished visibility lasts 15 minutes from the stamped end time; `f` shows all finished terminals regardless. The stored `ended` map is swept only after 24 hours.
- Ended cards have no pane/headless flag, so keep/pin controls are absent; `button(..., false)` attaches no click handler, and strict `click()` throws instead of invoking a disabled no-op.
- Screen reads use a three-at-a-time queue; resolving one pending read lets the next queued agent start. Without `instrumentRun(run)` the driver's registered timers are not callable from the host fake.
- Fake clock time moves only via `clock.set/advance`; fixtures created after setting the clock use that time for `status_ms` and seeded durations.
- Harness evidence proves Fleet's `hc` calls, dispatches and storage, not that a real herdr-core returned those replies or that Herdr applied an action.
