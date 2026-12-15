# Peruse backlog: plan mode, arrivals and pills

Created 2026-12-15 from the follow-up to the 2026-12-11 UX assessment.
Goal: minor plans stay a review, not a heavy workflow; nothing uninspected is appended after approval; arrivals are
loud only where the user is already working, and waiting pills are easy to pick from and route correctly.

## 1. Plan mode: quieter and no late injection

- [x] **Remove post-approval instruction injection.** Approving a plan must not add requirements the user never
  vetted (beads setup/tracking, branch/commit rules, handoff, demo pane, etc.).
  - [x] `plugins/peruse/pi/index.ts` (`submit_plan` approve branch): return only the approval + notes (and
    plan-mode-off state). Stop using the `APPROVED` / `prompts.pi.approved` block as a second implementation brief.
  - [x] `plugins/peruse/bin/claude-plan.mjs` (approve branch): stop queueing `prompts.claude.approved` through
    `sendLater`; still queue `approvedWithNotes` + notes when there are notes. Keep `updatedInput` /
    `updatedPermissions` (mode after approval) unchanged.
  - [x] Empty the heavy post-approval defaults in `herdr-peruse/mod/config.defaults.json`
    (`prompts.pi.approved`, `prompts.claude.approved`), or turn them into an explicit opt-in setting; keep notes
    delivery. Update `scripts/config-schema.mjs`, generated `config.schema.json`, `mod/settings.js`, and
    `plugins/peruse/test/claude-plan.test.mjs`.
- [x] **Split light plan review from the heavy plan workflow.**
  - [x] `plugins/peruse/pi/index.ts` currently injects the full `FRAMING` / `prompts.pi.planMode` once per planning
    phase (mandatory sizing, scouts, reviewers, full template, `.plans/` layout). Make this opt-in/appropriate for
    heavy features: e.g. a `plan.prompting` / workflow holding (`minimal` default vs `full`), or a per-session/plan
    choice. Minor plans need only the read-only tool gate + "write the plan file, call `submit_plan`".
  - [x] Keep tool narrowing (`plan-tools.mjs`), `submit_plan`, footer status, and resume behavior unchanged.
  - [x] Any workflow guidance that should survive approval (beads, branch, handoff, demo) must be requested while
    planning or be an explicit opt-in, so the user sees it in the plan they approve. Never append it after approval.
  - [x] Update pi/Claude docs (`herdr-peruse/README.md` §Plan mode / §Plans and beads, `plugins/peruse/README.md`)
    and bump the plugin when the hooks/prompts change (`./install.sh bump peruse patch`).

## 2. Arrival routing: window here, quiet pill elsewhere

- [x] **Open the review window when the user is in that project's workspace.** Match the review's workspace/project
  against the user's active workspace (`focused()` space, focused terminal `cwd` / space folder vs `req.space`,
  `req.cwd`, `req.parent`). In the same workspace, open the review window as the attention-getting surface where
  the user can answer immediately.
- [x] **In another workspace, quietly hover on top.** Keep the review in the top-centre pill over the current
  workspace without switching spaces, stealing focus, or covering work.
- [x] **Make this the default arrival behavior.** Today `window.arrive` defaults to `pill`
  (`config.defaults.json`), so the window never opens on same-workspace arrival; `open` only opens when
  `req.space === focused().space` and still auto-opens when switching into a workspace (`pill.js` 400 ms poll).
  Either make a new default (e.g. `auto`: here → window, elsewhere → pill) or refine `open`, and stop the
  auto-open-on-workspace-switch unless explicitly opted in.
- [x] Decide/record whether the here-window is gentle (no keyboard; message obvious) or takes keyboard focus
  (`window.focus`), and whether same-folder spaces/project match across different space ids.
- [x] Update `mod/main.js` `runLauncher`, `mod/pill.js`, `config-core.js`, `config.defaults.json`,
  `scripts/config-schema.mjs`, `mod/settings.js`, and both READMEs.

## 3. Multiple pending pills: unstack on click

- [x] Keep the collapsed state as one pill with its count (`+N`), but make **a click on the pill / `+N` unstack all
  pending items in place** as a vertical list of pills so the user can pick the correct one. Do not send them to the
  inbox by default (`pill.js` currently opens `openInboxAction` on `+N`).
- [x] Each unstacked row names the item (agent + kind, plus `space › tab`) and is individually clickable; newest
  first (current `onPill()` order) unless decided otherwise.
- [x] Support collapsing again (click outside/Esc/toggle), and keep the list live via the existing spool watcher;
  resolved/cancelled items disappear, and the pill closes when empty.
- [x] Resize/position the pill overlay for the expanded list: `PILL` is currently fixed at 340×40 (`main.js`
  `openPill`), so the unstacked list needs dynamic height or a larger/transparent overlay without clipping.
- [x] Keep the inbox (`ctrl-shift-i`) as the complete history/management view; the pill list is for the waiting
  items only.

## 4. Pill click: go to the item's workspace and window; secondary click opens here

- [x] **Left click on a pill/row navigates to the item.** Select the review's `req.space`, its `req.tab` /
  terminal pane (`space.select`, `tab.select`, `pane.focus` / `agent.focus`), then open or focus the review there
  (reuse an already open review pane/window from `meta.json` instead of duplicating). Confirm what "correct window"
  means for the current single-window Herdr app (space/tab/pane + review surface), and keep the metadata needed if
  multiple app windows are added later.
- [x] **Right click (or an equivalent secondary motion, e.g. middle click / modifier) opens it in the current
  space.** This is "I want to continue working here, but let me take a look to unblock you": open the review in the
  user's current workspace/window (position and existing view stay intact) and leave them where they were.
  Implement with `on_mouse_down("right", …)` (`"right"` is in gpui-kit's `MouseButton`) and add a tooltip/hint.
- [x] Extend `openReviewPlaced` / `Pill.open` with an explicit target mode (`origin` vs `here`) instead of
  reusing `gentle`: for `origin`, navigate as above for float/split/tab; for `here`, never call `agent.focus` and
  open in the current space/window (float on top or split beside the current pane).
- [x] Decide single-item click behavior with the same rule (left = go to item, right = open here); make
  `ctrl-shift-r` and the inbox rows consistent where practical.
- [x] Stop event propagation on pill/row presses so the floating pill window is not dragged; keep `✕` = later.

## 5. Verification and housekeeping

- [x] Add unit tests for new pure helpers: same-workspace/project matching, arrival decision, pill ordering and
  open-target mode (`origin` vs `here`).
- [x] Update `plugins/peruse/test/claude-plan.test.mjs` (no post-approval steps by default; notes still sent);
  add/adjust prompt/plan-mode tests if a light/heavy setting is added.
- [x] Run `npm run typecheck`, `node --test herdr-peruse/test plugins/peruse/test`, regenerate
  `node herdr-peruse/scripts/config-schema.mjs`, and `herdr-app check` on the changed mod.
- [ ] Hands-on matrix in Herdr: same workspace vs other workspace arrival, multiple pending items unstack/pick,
  left-click workspace navigation, right-click open-here, float/split/tab placements, and reopen of an existing
  review. Verify with the user's real multi-space setup before calling it done. **Awaits user verification** in the
  real multi-space setup (automated pure-helper/hook tests pass; the live behavior is not yet checked by hand).
  Note: restart Claude sessions to load the reinstalled plugin hooks (0.7.3); pi sessions reload from the folder on
  restart.
- [x] Sync/install (`node herdr-peruse/install.mjs sync`, install updated plugin) and bump versions for changed
  published pieces.

## Open decisions to confirm before implementing

- Exact "same workspace" rule: `focused().space === req.space` only, or same project folder/`cwd` across spaces?
- Does a here-window take the keyboard, or open gently (and is that controlled by `window.focus`)?
- Secondary gesture: right click, middle click, or modifier-click? (Right click is the suggested default.)
- Arrival setting shape: add `auto` as default, or repurpose `open` and change its default?
- Light vs heavy plan mode: a setting (`minimal` default / `full`), or a plan-size choice made per task?
- What counts as the "correct window" if Herdr gains multiple OS windows (store window id alongside space/tab)?

## Follow-ups from Phase 6 verification

- Hands-on matrix still to run with the real multi-space setup (above). Specific things to confirm:
  - Same-key `openOverlay` reopen for pill height changes and for an already-open floating review (does it replace in
    place and bring it forward? If not, close + reopen as noted in the plan's Risks).
  - `window().active` inside the pill overlay: does it track the overlay or the app window? If it tracks the app,
    decide whether the 750 ms focus-loss collapse is desirable or should be dropped (Esc/toggle/outside click remain).
  - Whether `on_mouse_down_out` fires for clicks elsewhere in the app or only inside the pill overlay window. If
    cross-window clicks do not collapse it, say so in the README (Esc and the header toggle still collapse).
  - Cross-space origin navigation ordering (`space.select` -> `tab.select` -> `pane.focus`/`agent.focus`) and
    right-click/reuse behavior in a split or tab.
