# Review decisions and annotations

A decision review (an agent plan from plan mode, or `peruse.mjs <file> --wait`) lets the person annotate blocks with comments, deletions, replacements and general notes, pick options in a `choice` fence, then request changes, approve, approve with notes, or dismiss. The decision is written once and handed back to the asking hook/CLI.

## Sub-features

- `decision-comment`: comment on a block; the quote and note go into feedback.
- `decision-delete`: mark a block for removal (note optional).
- `decision-replace`: replace a block's text with new text.
- `decision-general`: add a note on the whole plan/document.
- `decision-choice-fence`: pick an option in a ` ```choice ` fence chip; the pick is sent as a decision annotation.
- `decision-request-changes`: request changes with one or more notes; deny feedback goes back to the caller.
- `decision-approve`: approve with no notes; the caller gets an allow/approval.
- `decision-approve-with-notes`: approve carrying notes; notes are delivered to the terminal (via `sendLater`, observed in the fake `hc send` log).
- `decision-dismiss`: dismiss with confirmation; the caller stops waiting without approve/deny.
- `decision-doc-wait`: the same decision UI for `peruse.mjs <file> --wait` (kind `doc`, CLI prints raw feedback).

## How to get to it (user POV)

- An agent in Herdr plan mode opens its plan (Claude `ExitPlanMode` hook or pi `submit_plan`); in this skill drive it with `publish plan <file>` through the real Claude hook.
- Run `peruse.mjs <file> --wait` in a terminal inside Herdr (drive with `publish doc <file> --wait`).
- Open the pending review from the browser inbox row or directly at `/r/<review-id>`; the native Herdr pane shows the same review when the app is installed (native surface, not driven here).

## Driving it with peruse-verify

Preconditions:

- A freshly launched run with `doctor: ok` and no reviews.
- `.agents/skills/verify-herdr-peruse/fixtures/release-plan.md` and `doc.md` exist; fake terminal has `app: pi`, `status: idle` (the default).
- Block indices in `release-plan.md`: `1` intro paragraph, `3` first list item, `7` choice fence; see `features/README.md` for the full list.

- **Request changes with every annotation type.** Publish a plan and open it:
  - Run `publish plan .agents/skills/verify-herdr-peruse/fixtures/release-plan.md`; it prints `review=<id> client=plan-1`. Keep `<id>` and `<key>`.
  - Run `browser open /r/<id>`; the page shows `Implementation plan`, `Release verification plan`, and the blocks.
  - Pick the choice chip. Run `browser click --role button --name "SQLite"`. The chip selects: the action count becomes `1 note`, `browser snapshot` shows the SQLite chip with `[pressed]` and the Postgres chip without it, neither accessible name contains `✓`, and the screenshot shows the selected chip checkmark/tint (an inline decorative SVG check mark is hidden from assistive tech).
  - Delete the first list item. Run `browser hover --selector ".block" --index 3` then `browser click --role button --name "Delete"` then `browser click --role button --name "Add note"`. The deleted item is struck through and the action count becomes `2 notes` (delete notes need no text).
  - Replace the intro paragraph. Run `browser hover --selector ".block" --index 1`, `browser click --role button --name "Replace"`, `browser fill --placeholder "What it should say instead" --value "A tighter release plan."`, `browser click --role button --name "Add note"`. The paragraph shows as replaced and the count becomes `3 notes`.
  - Add a general note. Run `browser click --role button --name "Add a note on the whole plan"`, `browser fill --placeholder "Feedback on the plan as a whole" --value "Overall direction is sound."`, `browser click --role button --name "Add note"`. The action count reads `4 notes` and `Request changes` is enabled.
  - Send it back. Run `browser click --role button --name "Request changes"` and `browser wait --text "Sent back with your notes."`.
  - Verify the caller and stored decision. Run `client-result <key> --timeout 10000 --out "artifacts/verify-herdr-peruse/evidence/$RUN_ID/plan-request-changes-client.json"` (exit `0`, stdout JSON `hookSpecificOutput.decision.behavior` is `"deny"`, message starts with the default `YOUR PLAN WAS NOT APPROVED.` prefix and contains the feedback) and `inspect <id> --out "artifacts/verify-herdr-peruse/evidence/$RUN_ID/plan-request-changes.json"`. `decision.decision` is `"deny"`; `decision.feedback` starts `# Plan Feedback` and contains `## 1. Change this` with `**From:**` / `**To:**` and `A tighter release plan.`, `## 2. Remove this` with the first list item, `## 3. Decision: "Which storage backend should the verification fixture use?"` with `**Picked:** SQLite`, and `## General feedback` with `Overall direction is sound.`.
  - Capture UI proof. Run `browser snapshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/plan-request-changes.aria.txt"` and `browser screenshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/plan-request-changes.png"`. Both show `Peruse`, the title, `Changes requested` / `Sent back with your notes.`, and the result card.
- **Approve with no notes.** Publish a fresh plan (`publish plan .agents/skills/verify-herdr-peruse/fixtures/release-plan.md`), run `browser open /r/<id>`, then `browser click --role button --name "Approve"` and `browser wait --text "Approved: the agent carries on."`. `client-result <key> --out "artifacts/verify-herdr-peruse/evidence/$RUN_ID/plan-approve-client.json"` exits `0` with stdout JSON `behavior: "allow"` and `updatedPermissions` containing `setMode` `auto`; `inspect <id> --out ".../plan-approve.json"` shows `decision.decision` `"approve"` with no `notes` key. `hc-log` still has no new `hc send` entry for this plan.
- **Dismiss.** Publish a fresh plan, `browser open /r/<id>`, `browser click --role button --name "Dismiss"` (the browser helper auto-accepts the confirmation) and `browser wait --text "Dismissed."`. `client-result <key> --out ".../plan-dismiss-client.json"` exits `0` with empty stdout; `inspect <id> --out ".../plan-dismiss.json"` shows `decision: {"decision":"dismissed","at":...}` and no cancelled marker. The page action bar shows `Dismissed` and `All reviews`.
- **Approve with notes.** Publish a fresh plan, `browser open /r/<id>`, `browser hover --selector ".block" --index 1`, `browser click --role button --name "Comment"`, `browser fill --placeholder "Your comment" --value "Make this concrete"`, `browser click --role button --name "Add note"`, then `browser click --role button --name "Approve with notes"` and `browser wait --text "Approved: the agent carries on."`. Run `client-result <key> --timeout 10000 --out ".../plan-approve-notes-client.json"` (exit `0`, `behavior: "allow"`). Wait for the delayed delivery: `wait-hc --text "Make this concrete" --timeout 5000`; it prints an entry with `"to": "t-verify"` whose `text` starts `Plan approved, with these notes to follow while implementing:` and contains `# Implementation notes`, the quote and `Make this concrete`. `inspect <id> --out ".../plan-approve-notes.json"` shows `decision.decision: "approve"`, `decision.notes` matching, and the same entry in `hcSent`. Capture `browser snapshot` and `browser screenshot` for this state.
- **Document decision with `--wait`.** Publish `publish doc .agents/skills/verify-herdr-peruse/fixtures/doc.md --wait` (prints `review=<id> client=doc-1`), `browser open /r/<id>`, `browser click --role button --name "Add a general note"`, `browser fill --placeholder "Your note" --value "Please tighten this."`, `browser click --role button --name "Add note"`, `browser click --role button --name "Request changes"`, `browser wait --text "Sent back with your notes."`. Run `client-result <key> --out ".../doc-wait-client.json"`: exit `0` and stdout is raw feedback markdown starting `# Notes on doc.md` with `## Feedback` and `Please tighten this.` (the CLI does not add the Claude hook's deny prefix). `inspect <id> --out ".../doc-wait.json"` shows `decision.decision: "deny"` with the same `feedback`.

## Gotchas

- Block toolbar buttons (`Comment`, `Delete`, `Replace`) exist in the DOM for open/actionable blocks but are hidden (`visibility: hidden`, `opacity: 0`, `pointer-events: none`) and absent from the ARIA snapshot and tab order until the block is hovered, focused (`:focus-within`), or opened with `Enter`/`Space` on the focused block (`tabindex="0"`). Each visible toolbar button has a block-qualified accessible name (`Comment on: <snippet>`, etc.). Always `browser hover --selector ".block" --index N` before clicking a toolbar button with the mouse; `click` ignores non-visible candidates. Read-only reviews render no block toolbar actions.
- After the first note is added, the decision buttons change: `Request changes` leads, `Approve` becomes `Approve with notes`, and `Approve, drop notes` appears. With no notes, the primary button is exactly `Approve`. `Request changes` is disabled without notes, and `Approve with notes` is only rendered once notes exist (before that the primary button is `Approve`); `Delete` accepts empty text, while `Replace` needs text different from the original quote. The editor's primary `Add note`/`Save` button is disabled until valid and shows an inline hint naming the problem (empty comment, or unchanged replacement); invalid submits never close/discard silently, while `Escape` cancels and Cmd/Ctrl+Enter saves when valid.
- A closed review shows one confirmation: the result card (its status line matches the state, e.g. `Approved: the agent carries on.`, `Sent back with your notes.`, `Marked as read.`, `Dismissed.`). No separate transient banner is stacked above it; send-mode rounds that stay open still show their transient `Sent ...` message.
- Delete/replace/comment take the block's source text as the quote (`# Release verification plan` includes the `#`); quotes are clipped in headings but the full quote appears in the response body. General notes are ordered last, and `toMarkdown` numbers sections across file groups.
- The plan hook adds the configured `YOUR PLAN WAS NOT APPROVED.` prefix only for `deny`; `peruse.mjs --wait` prints raw feedback and exits `0` for both approve and deny. `ask.mjs` exits `2` on dismiss while the plan hook exits `0` with empty stdout on dismiss.
- Approve-with-notes uses `bridge.sendLater` (a detached `sleep 1.5` then `hc send`), so the hook exits before the message is delivered. Use `wait-hc --text ...`, not an immediate `hc-log`, and note the fake `HOME` keeps `sendLater` on the verification `hc` shim rather than the user's real `~/.local/bin/hc`.
- Dismiss and `Approve, drop notes` trigger `window.confirm`; the driver auto-accepts it. Do not add a second click expecting to cancel the dialog.
- Unsent notes live in browser `localStorage` per review id and are not synced live with another client. Clearing the browser profile or using a new run gives a clean draft.
- Publishing another plan from the same fake terminal and session replaces an undecided earlier one and bumps the version; always use the new `<id>` printed by `publish`.
- Link hopping and HTML reload behavior described in the README's native pane section are native-pane features; on this browser surface local markdown links are rendered as links with `target="_blank"`, not hopped in place. Do not mark link hopping verified from this browser recipe.
