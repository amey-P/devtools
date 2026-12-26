# Lessons and drills in Herdr

Open every document the learner works through with the `herdr-peruse:peruse` skill, non-blocking: it owns the
command, the exit codes and the `choice` syntax. The learner's Send arrives as your next message. Outside
Herdr, run the same flow in chat.

## Writing checks the learner can click

- Every quiz item, card front and learner prompt starts with its ID (`Q3.2`, `C03.2`, `R3.1`). Returned
  feedback clips the question text, and the ID is how you match an answer to the key or the deck.
- Choice items are `choice` fences with the distinguishing words in the option label. Keep descriptions
  neutral: the description is visible, so naming the misconception there gives the answer away. Never write
  `[x]` or `[ ]` in an option: the renderer hides it but the key leaks into the file (`check-lesson.mjs`
  rejects it).
- Open prompts are blocks that start with the ID and ask the learner to answer by commenting on the block.
- In a drill, a card shows only its front as an open prompt, followed by a Pass/Miss `choice`; learner prompts
  get the same self-mark. No backs and no keys in any document the learner sees.

## Reading what comes back

Route each returned item by its type and leading ID:

| Returned | Means | Do |
|---|---|---|
| `Decision` on a `Q` choice | quiz answer | grade against the key |
| `Decision` on a `C` or `R` self-mark | the learner's own mark | apply it to the schedule as given |
| comment on a `Q` open prompt | quiz answer | grade against the rubric |
| comment on a `C` front | the learner's recall attempt | keep it for the record; their self-mark decides scheduling |
| comment on any other block | a question or confusion | handle it as fixed part 4 of the skill says; log it in `questions.md` |
| `Remove this` / `Change this` on state | an edit request | apply exactly what they asked to their text |
| an ID with neither decision nor comment | not attempted | leave it due |
| `LGTM` with nothing else | checks skipped | ask whether to do them now or move on |
