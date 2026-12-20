# The interface: herdr-review and peruse

Two Herdr mods open markdown documents in the app's pane. The learner reads, clicks options in `choice`
fences, comments on any block, and presses Send. You get markdown back as the next user message.

- **review** (`review.mjs`): reading-first lessons, feedback docs, short quizzes.
- **peruse** (`peruse.mjs`): contracts, course maps, drills, milestone/graduation sheets.

```sh
NOTES="${NOTES:-$HOME/Documents/Notes}"
R="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/review/bin"
P="${HERDR_APP_HOME:-$HOME/.config/herdr-app}/mods/peruse/bin"

node "$R/review.mjs" "$NOTES/courses/<topic>/lessons/01-slug.md" --title "<Topic> · L01"   # opens, returns at once
node "$R/review.mjs" "$NOTES/courses/<topic>/feedback/01-slug.md" --title "<Topic> · L01 feedback"
node "$P/peruse.mjs" "$NOTES/courses/<topic>/sessions/2026-12-16-drill.md" --title "<Topic> · drill"
node "$P/peruse.mjs" "$NOTES/courses/<topic>/sessions/2026-12-16-map.md" --title "<Topic> · map"
```

**Use the non-blocking form for everything the learner works through.** It opens the pane and exits; when
the learner presses Send, the feedback is typed into this terminal as the user's next message. End your turn
after opening and wait for it.

`--wait` blocks until Send and prints the feedback, but **killing the waiting process cancels the review**
(the bridge treats SIGTERM/SIGINT as a dismissal). A Bash timeout (max 10 minutes) would throw away a lesson
in progress. Use `--wait` only for something answered in seconds or in the background with a harness-managed
job; otherwise stay non-blocking.

| Exit | Meaning | Do |
|---|---|---|
| 0 | opened (non-blocking) · or, with `--wait`, feedback on stdout or `LGTM` | wait for the message / parse it |
| 2 | (`--wait`) the learner dismissed the review | ask in chat whether to stop, skip, or reopen |
| 3 | not inside a Herdr terminal (`HC_TERMINAL_ID` unset) | run the loop in chat with AskUserQuestion |

- Closing the window only defers a review: it waits in the inbox (ctrl-shift-i), notes and picks kept.
  Dismiss is the learner saying no.
- In the non-blocking form, a message that is not review feedback (the learner just typed in chat) means the
  document is still open: answer it and remind them it is waiting in the inbox if they seem lost.
- Don't pass `--place` unless the user asks.

## Writing clickable checks (quizzes and self-marks)

````md
```choice
Q3.2 A firm's average share price is 100 and it has 10,000 warrants at a strike of 60. How many incremental shares go into diluted EPS?
- 4,000: treasury-stock method
- 10,000: every warrant counted
- 6,000: proceeds ÷ strike
- 0: warrants ignored
```
````

- **Every question starts with its ID**: lesson quiz items `Q<lesson>.<n>`; learner review prompts
  `R<lesson>.<n>`; cards `C<lesson>.<n>`. Feedback clips the question to 90 characters, so the ID comes
  first; it is how you match a pick to the key.
- The question is one line in Herdr (lines are joined with spaces). Put setup data in the question or in a
  table just above the fence.
- Options are `- label: description`. The label is what the learner compares, so the figure or distinguishing
  words go in the label. The first `: ` or spaced dash (` - `, ` – `, ` — `) ends the label, so a label cannot
  contain one. The description is visible beside the option: never put the misconception there ("ignores the
  warrants") — that gives the answer away. Use neutral method names, or leave the description out.
- Never write `[x]` or `[ ]` in an option: Herdr strips a leading one, so a leaked key is invisible in the
  pane but sits in the file. The checker rejects it.
- `choice multi` only when the key really has several correct options; say "pick all that apply" in the
  question.
- The learner can also pick **Other…** and type, and add a note; read those as answers too.
- **Card drills** use choices only for self-marking: `- Pass: recalled it` / `- Miss: did not recall`. The
  card front is an open prompt block (answered/recalled from memory) before the self-mark. Never put card
  backs or quiz answers in a drill document.

## Open prompts (quiz answers, card fronts, reflections)

An open prompt is a block starting with its ID and **Answer** (or **Answer by commenting here.**):

```md
> **Q3.5 Answer by commenting here.** In one or two sentences: why can't anti-dilutive warrants raise EPS?
```

For cards in a drill, show only the front:

```md
> **C03.2 Answer by commenting here.** Why does a frequent pair become a single token?

```choice
C03.2 After checking the back in cards.md, how did you do?
- Pass
- Miss
```
```

The learner comments on an ID'd block; it comes back as `## n. Feedback on: "Q3.5 Answer by ..."` followed
by their text. A banner at the top tells them how to work it, e.g.:

```md
> Click an option in each Q box · comment on a block to answer an open Q or ask a question · Send when done.
```

## Reading what comes back

```md
# <heading>
I've reviewed `…/lessons/03-dilution.md` and have 5 pieces of feedback:
## 1. Decision: "Q3.1 Which of these is a potential common share?"
**Picked:** Convertible bond
## 2. Feedback on: "Q3.5 Answer by commenting here. In one or two sentences…"
> **Q3.5 Answer by commenting here.** …
Because adding them would…
## 3. Feedback on: "The treasury-stock method assumes the proceeds…"
> …quoted block…
why would they buy back shares at the average price and not the year-end price?
## General feedback
…
---
```

- `Decision` → a choice/quiz item or a self-mark; match the leading ID; `Picked:` is the label (or their
  own text after Other). For drills, `Picked: Pass` / `Picked: Miss` updates the card schedule.
- `Feedback on` a Q block → an open-prompt answer. On a card front → the recalled answer; grade only after
  checking the self-mark against the back (the learner self-marks cards; do not substitute your judgment
  for theirs unless they ask you to check).
- `Feedback on` any other block → a question or confusion: answer it in the feedback document and log it in
  `questions.md`; if the answer is in the assigned reading, point to the passage rather than summarising.
- `Remove this` / `Change this` → the learner is editing the lesson/state; treat as a comment and apply only
  what they asked for. Never overwrite learner-authored text.
- A check with no `Decision` entry → not attempted.
- `LGTM` → sent with nothing: checks skipped; ask whether to do them now or move on.

## Rendering limits

Herdr renders headings, paragraphs, lists, tables, code blocks, quotes and inline formatting. It does **not**
render mermaid, SVG, math or Obsidian embeds/callouts: use tables, ASCII diagrams in code blocks, and plain
quotes. Don't put a `quiz` fence in a lesson: Herdr shows it as raw code with its `[x]`. Never put card backs
in a drill or lesson quiz key in a lesson.
