# Quick decisions

A quick decision asks one or more short questions with concrete options in the same review window: radio-style for pick-one, checkboxes for pick-any, an **Other** row for free text, and an optional note per question. Submitting returns the answers to the caller as structured JSON/hook output.

## Sub-features

- `ask-cli-question`: `ask.mjs "question" -o A -o B` asks one question; `--text` prints answers as markdown.
- `ask-cli-spec`: `ask.mjs spec.json` asks several questions, including `multiSelect` questions, from an AskUserQuestion-shaped spec.
- `ask-options`: picking a single option replaces the previous pick; multi-select toggles several and keeps them in option order.
- `ask-other`: **Other** accepts a free-text answer (and for single-select clears the picked option).
- `ask-option-note`: `+ Add a note` attaches a note to a specific question; notes are returned beside answers.
- `ask-submit`: `Submit answers` is enabled only when every question has an answer; the caller receives answers JSON (or the hook's `updatedInput`).
- `ask-dismiss`: Dismiss writes a dismissed decision; `ask.mjs` exits `2` and prints `dismissed`.
- `ask-hook`: Claude's `AskUserQuestion` PermissionRequest hook uses the same decision review and returns `updatedInput.answers` (pi's `ask_user` uses the same `askChoice` bridge).

## How to get to it (user POV)

- Run `node mod/bin/ask.mjs "Which database?" -o Postgres -o "SQLite:zero setup" [--multi] [--header DB] [--text]`, or `node mod/bin/ask.mjs spec.json` (documented CLI; drive with `publish ask ...` using the installed `ask.mjs`).
- An agent in Herdr calls Claude's `AskUserQuestion` (hook `plugins/peruse/bin/claude-ask.mjs`) or pi's `ask_user` tool; drive the Claude hook with `publish ask-hook <spec.json>`.
- Open the decision from the browser inbox row (`Decision`, state `Needs a decision`) or at `/r/<review-id>`; the native Herdr pane shows the same card (native surface, not driven here).

## Driving it with peruse-verify

Preconditions:

- A freshly launched run with `doctor: ok` and no pending reviews (or use the printed review id; multiple decisions can coexist in one run).
- `.agents/skills/verify-herdr-peruse/fixtures/ask-spec.json` contains: `Which database should the fixture use?` (pick one: `Postgres`, `SQLite`), and `Which checks should run?` (pick any: `Unit tests`, `Browser proof`, `Evidence check`).

- **Multi-question spec with Other and a note.** Publish and open:
  - Run `publish ask .agents/skills/verify-herdr-peruse/fixtures/ask-spec.json`; it prints `review=<id> client=<key>` (for example `ask-1` in a fresh run). Run `browser open /r/<id>`; the page shows `2 questions`, `Decision`, `Question 1 of 2 · Database · pick one`, `Question 2 of 2 · Checks · pick any`, `0 of 2 answered`, and `Submit answers` disabled. A `browser snapshot` marks `Submit answers` as `[disabled]` before all questions are answered.
  - Answer question 1 with Other. Run `browser click --role option --name "SQLite"`, then `browser click --role option --name "Other" --index 0`, then `browser fill --placeholder "Your answer" --value "DuckDB locally"`. The Other input appears and replaces the picked `SQLite` answer; the count reads `1 of 2 answered`.
  - Pick two checks and add a note to question 1. Run `browser click --role option --name "Unit tests"`, `browser click --role option --name "Evidence check"`, `browser click --selector ".choice button" --index 0` (the first question's `+ Add a note`), `browser fill --placeholder "A note for the agent" --value "Prefer zero setup"`. Both checkboxes show selected (the snapshot marks them `[checked]`) and the count reads `2 of 2 answered`.
  - Submit. Run `browser click --role button --name "Submit answers"` and `browser wait --text "Answers sent."`. The page reloads read-only with `Answers sent.` and the answer card.
  - Verify the caller and stored decision. Run `client-result <key> --timeout 10000 --out "artifacts/verify-herdr-peruse/evidence/$RUN_ID/ask-answer-client.json"`: `exit.code` `0` and stdout is JSON `{"Which database should the fixture use?":"DuckDB locally","Which checks should run?":"Unit tests, Evidence check","notes":{"Which database should the fixture use?":"Prefer zero setup"}}`. Run `inspect <id> --out "artifacts/verify-herdr-peruse/evidence/$RUN_ID/ask-answer.json"`: `decision.decision` `"answer"`, `decision.answers` matching the same map, and `decision.notes` matching the note map. Capture `browser snapshot --path ".../ask-answer.aria.txt"` and `browser screenshot --path ".../ask-answer.png"`; both show Peruse, the question cards, and `Answers sent.`/`Answered`, and the read-only result card shows the readable answers `Which database should the fixture use?\n→ DuckDB locally` with `Note: Prefer zero setup` and `Which checks should run?\n→ Unit tests, Evidence check`. Neither `browser text` nor the snapshot may contain `[object Object]`.
- **Single-question CLI form with `--text`.** Run `publish ask "Which port should it use?" -o "47391:default web port" -o "48000:alternate port" --text` (prints `review=<id> client=<key>`); `browser open /r/<id>`. The page shows `Question 1 of 1`, `Which port should it use?`, both options with their descriptions, and `0 of 1 answered`. Run `browser click --role option --name "48000"`, `browser click --role button --name "Submit answers"`, `browser wait --text "Answers sent."`. `client-result <key> --timeout 10000 --out ".../ask-single-client.json"` exits `0` with stdout `- Which port should it use?\n  → 48000\n`; `inspect <id> --out ".../ask-single.json"` shows `decision.answers["Which port should it use?"]` `"48000"`.
- **Dismiss.** Publish a single ask (`publish ask "Which port should it use?" -o "47391:default web port" -o "48000:alternate port"`), `browser open /r/<id>`, `browser click --role button --name "Dismiss"` (auto-accepts confirm), `browser wait --text "Dismissed."`. `client-result <key> --timeout 10000 --out ".../ask-dismiss-client.json"` exits `0` and its recorded JSON has `exit.code` `2` with stdout `dismissed\n`; the helper's own exit is `0` because the client finished (it exits `2` only when polling times out). `inspect <id> --out ".../ask-dismiss.json"` shows `decision: {"decision":"dismissed","at":...}`. The page shows `Dismissed` and `All reviews`.
- **Claude AskUserQuestion hook entry point.** Run `publish ask-hook .agents/skills/verify-herdr-peruse/fixtures/ask-spec.json` (prints `review=<id> client=<key>`), `browser open /r/<id>`. Run `browser click --role option --name "Postgres"`, `browser click --role option --name "Unit tests"`, `browser click --role option --name "Evidence check"`, `browser click --role button --name "Submit answers"`, `browser wait --text "Answers sent."`. Run `client-result <key> --out "artifacts/verify-herdr-peruse/evidence/$RUN_ID/ask-hook-client.json"`: exit `0` and stdout JSON `hookSpecificOutput.decision.behavior` is `"allow"`; `updatedInput.questions` echoes the two questions and `updatedInput.answers` is `{"Which database should the fixture use?":"Postgres","Which checks should run?":"Unit tests, Evidence check"}`. `inspect <id> --out ".../ask-hook.json"` matches the stored `answer` decision. Capture a snapshot/screenshot of the answered state.

## Gotchas

- The option rows are clickable `.opt` divs with radio/checkbox inputs inside, not `<button>` elements. Use `browser click --role option --name "<label>"` (the driver maps role `option` to `.opt`); using `--role button` will not match them.
- On a pick-one question, choosing `Other` and typing text replaces any picked label; picking an option again clears `Other`. On pick-any, `Other` adds its text alongside picked labels. Answers always list picked labels in the question's option order, then `Other`, joined by `", "` (clicking `Evidence check` before `Unit tests` still yields `"Unit tests, Evidence check"`).
- `Submit answers` stays disabled until every question has an answer; clicking a disabled button does nothing. The counter reads `N of M answered`; `browser snapshot` shows the button's `[disabled]` state and each checked/selected option's state.
- After an answer is submitted, the read-only result card shows each question with `→ answer` and any attached `Note: ...`; notes are keyed by question text. Verify the readable answers and note in the card (never `[object Object]`).
- The first question's `+ Add a note` button must be targeted with an index or a scoped selector (there is one per question). The note textarea appears with placeholder `A note for the agent (optional)…`; notes are only included when non-empty, under `notes` keyed by question text.
- `ask.mjs` prints answers as JSON by default and exits `0`; `--text` prints a markdown list with `→` and optional `Note:` lines; dismissing exits `2` with `dismissed` on stdout. Invalid/empty specs or missing options exit `1` before creating a review.
- Client keys are sequential per run (`ask-1`, `ask-2`, ...; `askhook-1`, ...). Use the exact `client=<key>` printed by each `publish` call; the example `ask-1`/`askhook-1` assumes a fresh run with no earlier client of that kind.
- `publish ask` passes all arguments after `ask` literally to `ask.mjs`; put `--run-id "$RUN_ID"` before `publish` so `ask.mjs`'s own `--multi`, `--header`, `--title`, `--place`, `--text` are not parsed by the driver.
- `ask-hook` sets `HERDR_PERUSE_ASK` as inherited; setting `HERDR_PERUSE_ASK=deny` makes Claude's hook return a `deny` message with the answers text instead of `updatedInput.answers` (not exercised by the default recipe; do not mix it into hook runs). pi's `ask_user` path uses the same `bridge.askChoice` but a live pi process is outside this isolated surface; do not claim pi's tool UI verified from the CLI/hook.
- The native Herdr pane's keyboard shortcuts (`1–9`, `0`, arrows, space/Enter, tab, ⌘↵) are native-pane behavior; the browser page uses mouse clicks and the `Submit answers` button.
