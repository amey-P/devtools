# Document notes and file views

Send-mode reviews let the person read a markdown document, an HTML document, or a file the person opened, annotate it, and then **Send notes** to the agent (or save notes beside the file when no agent is listening in the tab) or mark it **Done reading**. The review stays open for another round until marked read.

## Sub-features

- `doc-send-agent`: `peruse.mjs <file>` publishes a document in send mode; Send notes types the feedback into the tab's agent (`hc send`) and records `sent.json`.
- `doc-read`: Done reading marks a send-mode review read (`decision: "read"`) once there are no unsent notes.
- `doc-html`: an `.html` file opens as a document with headings, paragraphs, list items and `<pre class="choice">` blocks.
- `file-save-beside`: `peruse.mjs open <file>` with no agent in the tab saves notes by appending to `<file>.notes.md`.
- `file-send-agent`: `peruse.mjs open <file>` with an agent in the tab sends notes to that agent instead of writing a notes file.
- `doc-choice-fence`: a ` ```choice ` fence inside a send-mode document can be picked and sent; HTML uses `<pre class="choice">`. Chips expose `aria-pressed="true"` when selected and `"false"` otherwise, without a `✓` glyph in their accessible names.

## How to get to it (user POV)

- An agent publishes a document with `peruse.mjs <file>` (without `--wait`) or pi's `peruse` tool; drive with `publish doc <file>`.
- The person opens any markdown/text/HTML file with `peruse.mjs open <file>` or Herdr's markdown viewer Review button; drive with `publish open <file>`.
- Open the review from the browser inbox row (`To read` / `Unsent notes`) or at `/r/<review-id>`.
- Native Herdr pane, drag/drop, link hopping and live reload are surface features of the native pane, not driven here.

## Driving it with peruse-verify

Preconditions:

- A freshly launched run with `doctor: ok`; fake terminal defaults to `app: pi`, `status: idle`.
- Fixtures `.agents/skills/verify-herdr-peruse/fixtures/doc.md`, `doc.html`, `notes-target.md` exist. Use `fixture <name>` for files that `Send notes` may write beside; never open the repo fixture in place for a save-beside-file journey.
- `doc.md` blocks: `1` is the intro paragraph; `doc.html` blocks: `1` is the first paragraph, `4` is the choice fence (`Blue`/`Green`).

- **Send document notes to the agent.** Publish and open:
  - Run `publish doc .agents/skills/verify-herdr-peruse/fixtures/doc.md`; it prints `review=<id>`. Run `browser open /r/<id>`; the page shows `For you to read`, `doc.md`, `No notes`, `Done reading`, and `Send notes` (disabled while there are no notes).
  - Comment on the intro paragraph. Run `browser hover --selector ".block" --index 1`, `browser click --role button --name "Comment"`, `browser fill --placeholder "Your comment" --value "Clarify this block"`, `browser click --role button --name "Add note"`. The action count reads `1 note`.
  - Send. Run `browser click --role button --name "Send notes"` and `browser wait --text "Sent 1 note to the agent."`. The page message says the note was sent and the note list clears (`No notes` / `Sent just now`).
  - Verify side effects. Run `wait-hc --text "Clarify this block" --timeout 5000` (entry `to: "t-verify"`, text starts `# Notes on doc.md`, contains `I've reviewed` and `Clarify this block`) and `inspect <id> --out "artifacts/verify-herdr-peruse/evidence/$RUN_ID/doc-send.json"`. `sent.to` is `"t-verify"`, `sent.count` is `1`, `sent.via` is `"web"`, `sent.md` has the heading, intro, quote and note, and its `files` list contains `sent.json` with no `decision.json`.
  - Mark it read. Run `browser click --role button --name "Done reading"` and `browser wait --text "Marked as read."`. The page shows the `Read` banner and the action bar shows `Read` / `All reviews`. `inspect <id> --out ".../doc-read.json"` shows `decision: {"decision":"read","at":...}`.
  - Capture UI proof with `browser snapshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/doc-send.aria.txt"` and `browser screenshot --path "artifacts/verify-herdr-peruse/evidence/$RUN_ID/doc-send.png"` (run these before or after Done reading; the snapshot shows Peruse, the title, and the state/result).
- **HTML document with a choice fence.** Run `publish doc .agents/skills/verify-herdr-peruse/fixtures/doc.html`; `browser open /r/<id>`. `browser text` shows `HTML document`, `This paragraph is a block in the HTML view.`, `First HTML item`, `Second HTML item`, and the `Pick a color` chips `Blue` and `Green` (with `pick one`). Run `browser click --role button --name "Blue"`, `browser hover --selector ".block" --index 1`, `browser click --role button --name "Comment"`, `browser fill --placeholder "Your comment" --value "HTML paragraph comment"`, `browser click --role button --name "Add note"`, `browser click --role button --name "Send notes"`, `browser wait --text "Sent 2 notes to the agent."`. `inspect <id> --out "artifacts/verify-herdr-peruse/evidence/$RUN_ID/doc-html.json"` shows `sent.count` `2`, and `sent.md` contains `# Notes on doc.html`, `## 1. Feedback on: "This paragraph is a block in the HTML view."` with the HTML source quote `<p>...`, and `## 2. Decision: "Pick a color"` with `**Picked:** Blue`. Save `browser snapshot` and `browser screenshot` for the HTML view.
- **Save notes beside a file with no agent.** Run `set-agent none`; verify the line prints `app=none`. Run `FILE=$(node .agents/skills/verify-herdr-peruse/scripts/peruse-verify.mjs --run-id "$RUN_ID" fixture notes-target.md)`; run `publish open "$FILE"` (prints `review=<id>`). Run `browser open /r/<id>`; the page shows `File` and `notes-target.md`. Run `browser hover --selector ".block" --index 1`, `browser click --role button --name "Comment"`, `browser fill --placeholder "Your comment" --value "Saved beside the file"`, `browser click --role button --name "Add note"`, `browser click --role button --name "Send notes"`, `browser wait --text "Notes saved to"`. `inspect <id> --out "artifacts/verify-herdr-peruse/evidence/$RUN_ID/file-save-beside.json"` shows `request.kind` `"file"`, `request.mode` `"send"`, `request.target` `null`, `sent.to` `null`, `sent.savedTo` equal to `"$FILE.notes.md"`, and `notesFile.content` contains `# Notes on notes-target.md`, `# Feedback on notes-target.md`, a `## <timestamp>` heading, the quote and `Saved beside the file`. Confirm the file exists on disk with `cat "$FILE.notes.md"`. Restore the fake terminal with `set-agent pi`.
- **File view with an agent in the tab.** With `set-agent pi` active, run `FILE=$(node ... fixture notes-target.md)` (this also removes an old `.notes.md` beside it) and `publish open "$FILE"`. Open `/r/<id>`, add a comment `Go to agent` on block `1`, click `Send notes`, and `browser wait --text "Sent 1 note to the agent."`. `inspect <id> --out ".../file-send-agent.json"` shows `sent.to` `"t-verify"`, `sent.savedTo` `null`, and `notesFile` `null`; `test ! -e "$FILE.notes.md"` succeeds. `wait-hc --text "Go to agent"` shows the delivered text.

## Gotchas

- `set-agent none` must be active when a person-opened file is sent with no agent; `sendNotes` resolves the tab's agent at send time via `herdr-app ls`. If `app: pi` is set, notes go to `t-verify` and no `.notes.md` is written.
- A file-view request has `target: null`; a document published by `peruse.mjs <file>` has `target` equal to the asking terminal (`t-verify`). Both are send mode, but only `target: null` falls back to saving beside the file when no agent is present.
- `Done reading` is disabled while unsent notes exist (and the server rejects `read` with notes: `"Send or delete your notes first, then mark it read."`). Send notes first, or delete notes, then mark read.
- A send-mode review stays open after `Send notes`; you can add another round, and the transient `Sent ...` message is shown on the open round. `Send notes` requires at least one note; the server rejects empty sends. Once marked `Done reading`, only the result card (`Marked as read.`) is shown, with no duplicate banner.
- `publish doc` is synchronous and exits after opening; `publish open` is synchronous too. Their evidence is in `inspect` and the `publish-<id>.txt` file, not a waiting client. `publish doc --wait` is a decision review covered in [Review decisions and annotations](./review-decisions.md).
- For a file-backed document (`doc.md`, `doc.html`, `open file.md`) the request title is the file basename, even when the HTML has a `<title>` or the markdown has a heading; plans get the first heading as title. Do not assert the HTML `<title>` as the review title.
- HTML quotes use the element's own source (`<p>...</p>`), and `<head>`, `<script>`, `<style>`, comments and wrappers are skipped by `splitHtmlBlocks`; headings, paragraphs, list items, `<pre>`, tables, quotes, rules and `<pre class="choice">`/`data-choice` become blocks. `doc.html`'s `pre.choice` renders chips; check `aria-pressed` for the picked chip rather than relying on the decorative check mark (which is `aria-hidden`).
- If the fake terminal is `status: blocked`, `Send notes` returns HTTP 409 and the page shows `The agent is waiting on a prompt. Answer it first, then send.`; reset status with `set-agent pi --status idle`. This is a send-mode rejection path, not proof of a successful send.
- Local markdown links in HTML/markdown are not hopped in the browser page; link hopping, live reload, drag-to-terminal and notes saved to the pane draft are native-pane behavior and remain unverified here.
- Cleanup removes the runtime directory including `$FILE` and `$FILE.notes.md`; keep the proof by copying contents into evidence via `inspect`/`cat > "artifacts/verify-herdr-peruse/evidence/$RUN_ID/..."` before cleanup.
