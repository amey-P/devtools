# Quizzes and flashcards

Quizzes and flashcards are the retrieval spine of the course. They are not decoration or optional extras:
every lesson ships with both, every session opens with a mixed drill of due cards and due quiz items, and
graduation has a retrieval requirement alongside the evidence portfolio.

The two jobs are different:
- **Flashcards** build fast, durable recall of atomic facts, terms, relationships, procedures and cues.
- **Quizzes** test integration, explanation, discrimination between close options, and transfer to a new
  case. They are graded against a source-linked key.
- **Authentic tasks/evidence** test application in the learner's world and are what the learner produces.

A learner can be good at cards and still fail a quiz or the evidence; each result feeds the other.

## Quizzes

### Kinds and sizes

| Kind | When | Size / shape |
|---|---|---|
| Diagnostic | Optional, at intake when priors are unclear | 3–6 choice items across planned outcomes |
| Lesson quiz | Every lesson | 3–6 items: retrieval, at least one transfer or application item, some open prompts |
| Module cumulative | End of each module, or milestone | Interleaved items from every KC in the module + a couple of earlier KCs |
| Final cumulative | End of course, for graduation | Interleaved items across all outcomes, at least one transfer item per outcome |
| Spot quiz | Learner asks | 3–6 items on named KCs; fresh or due items |

### Item rules

- Write the quiz **before** the lesson prose; the lesson exists to make the quiz and task passable from the
  reading.
- Every item maps to one KC (or clearly names its KC in the key). One item, one right answer where possible.
- Source binding: the answer must be derivable from the assigned reading (plus mastered prerequisites); the
  key cites the passage and locator. If it needs a fact not in the reading, fix the reading packet or add a
  source.
- Multiple-choice items: 3–5 plausible options; distractors are real mistakes/misconceptions (wrong formula,
  swapped direction, wrong base, step omitted, tempting association). Record the misconception in the key's
  `## Distractors` section. Never write the misconception in the visible option description; options are
  neutral and parallel. Vary the correct position; no "all of the above" or trick technically-right options.
- At least one **transfer** item per lesson: a new case, not a surface copy of the example. Use a short open
  prompt or a novel-scenario choice item.
- Open prompts: ask for an explanation, prediction, computation with work, or self-explanation ("why does
  step 3 follow?"). Give a rubric in the key (0/1/2 etc.) naming what earns credit. Do not ask for an essay
  where a short answer tests the KC.
- No recall item whose answer is just the lesson's wording, and no item that can be answered by test-taking
  cues or elimination alone.
- IDs: `Q<lesson>.<n>` (e.g. `Q3.2`), unique within the course and never reused. Learner-written review
  prompts use `R<lesson>.<n>` in `reviews.md`.
- Every ID in the lesson appears once in `key/NN-slug.md`; nothing else does. Run `check-lesson.mjs`.

### Grading and schedules

- Grade lesson/cumulative quizzes against the key, with partial credit for open prompts as the rubric
  specifies. Cite the reading locator; say what a wrong choice implies about the learner's model, why it
  fails, and the correct reasoning briefly.
- Mastery default: ≥ 80% of quiz items for a KC, at least two items, including a transfer item. The learner
  may set another bar in `contract.md`; record it.
- Add missed items and new learner prompts to `reviews.md`: `+1 → +3 → +7 → milestone`, interleaved by KC.
  On a miss, reset interval to 1 and due next session. A pass advances one interval step. Once at
  `milestone`, items return at module and course ends.
- A quiz miss is diagnostic. If the same KC misses twice, or the same item misses twice: give a different
  source passage/representation or a new worked example, then **fresh items** (never the same question
  louder), and schedule a remedial lesson if the gap blocks later material. A correct, fast KC can skip
  redundant practice and retire its easiest cards.

## Flashcards

### Card authoring

- Every lesson creates **4–10 starter cards** (designer sets the target by KC and difficulty; more only when
  the reading has many facts that must be recalled). At least one recall card and one application/why card per
  KC in the lesson.
- Atomic: one fact, relationship, decision or step per card. A back should be short enough to check in one
  glance (typically one phrase or sentence, at most about two short sentences). If the answer is an essay,
  it is a quiz open prompt, not a card.
- **Types** (mix):
  - **Recall/definition**: term → meaning, fact → value.
  - **Cloze**: a source sentence with the key element hidden; don't over-cloze or hide trivia.
  - **Why/how**: cause → effect, "why does X happen?", step → next step.
  - **Procedure**: prompt → ordered steps or decision rule.
  - **Application/transfer**: a mini new case → which principle applies / what follows. At least one per KC.
- **Source-bound**: each card cites `S<n>` and a locator (page/section/timestamp). Fronts must be answerable
  from the reading, not from lesson-only phrasing. Backs cite the source locator too.
- Fronts give one unambiguous prompt. No card whose front leaks the answer, no true/false trickery, no cards
  that duplicate another card's front, and no cards generated from an unverified claim.
- Cards are not copies of quiz items. Quiz items test integration/transfer; cards break out the pieces needed
  for fluent recall.
- Use the template in `references/state-format.md`; append to `cards.md` and run `check-cards.mjs`.

### Deck ownership and curation

The learner owns the deck. The author's cards are starter drafts (`Author: agent`). The learner may:

- approve, edit, rewrite, add, suspend or retire any card;
- change fronts/backs or add personal cues;
- mark a card `suspended` (kept for history, not drilled).

Keep learner text verbatim. Do not silently rewrite a learner card. After a quiz or card miss you may
**suggest** a specific rewrite (e.g. a clozed version of the missed relation) and, if the learner agrees, add
it as a new card or edit with their approval. A learner-authored card has `Author: learner`. Never delete a
card from the file; suspend it if it is no longer wanted.

### Card review protocol and schedule

- First study: after reading the lesson, the learner works the new cards once (front → recall → check back),
  edits the deck, then takes the quiz. Cards due next session get `Due: s<n+1>`, `Interval: 1`, `State: new`
  or `learning`.
- Drill: show **fronts only** in a generated `sessions/YYYY-MM-DD-drill.md`; the learner states/writes the
  answer from memory, checks the back in `cards.md`, and self-marks **Pass** or **Miss** via the choice.
  Backs must never be embedded in the drill document.
- Schedule: Pass moves 1 → 3 → 7 → `milestone`; Miss resets to 1 and state to `learning`; a card becomes
  `mature` after at least three spaced passes across three distinct sessions and reaching interval 7 or
  beyond. `milestone` cards return at module/course reviews.
- Default card bar for graduation: at least 80% of core cards `mature`; the learner may set a different bar.
- Suspended cards are skipped. A card that misses repeatedly despite a rewrite goes back to source: rewrite
  the card, add the source passage, or change the reading.

## The mixed drill

Every study session begins with 5–10 minutes of interleaved due cards and due quiz items:

1. Gather cards due at this session (`State` not `suspended`, `Due` = `s<n>` ≤ current `n`, plus `milestone`
   at a milestone) and due rows from `reviews.md`.
2. Interleave by KC so two consecutive prompts are not from the same KC when another KC is available.
   `make-drill.mjs` does this.
3. Render cards as front-only blocks with Pass/Miss self-mark choices; render due quiz items as open prompts
   with their ID (the learner answers in their own words; if the original was multiple-choice, answer the
   label/working without seeing options). Include a one-line banner.
4. Open `sessions/YYYY-MM-DD-drill.md` non-blocking in Herdr (or run in chat). After Send, parse self-marks
   and answers, update `cards.md` (schedule/history/state), `reviews.md` (intervals/history), `progress.md`
   (card stats, mastery), and grade quiz answers against the key. Misses get a source-linked correction and
   influence the next lesson; repeated misses trigger remediation.

## Error-driven remediation

- **Card miss**: reset interval; next session it returns. Suggest a card edit if the front is ambiguous; if
  it keeps missing, check the source and add a clearer passage.
- **Quiz miss on a KC**: give elaborated feedback with the source passage; schedule the item +1. If mastery
  stays below the bar, run a different representation/example and fresh items. Do not count the same item as
  fresh evidence.
- **Quiz correct but card misses**: the learner can reason slowly but lacks automatic recall; keep the cards,
  do not add harder quizzes.
- **Cards mature but quiz misses**: recall is fluent but integration/transfer is weak; add a transfer item,
  a worked example, or a new source comparison rather than more definition cards.
- **Fast mastery**: retire the easiest cards, fade worked steps earlier, offer optional transfer tasks.

## Scripts and formats

- `cards.md` format and fields: `references/state-format.md`.
- `reviews.md` table: `references/state-format.md`.
- `node scripts/check-cards.mjs <cards.md>` — validates fields, unique IDs/fronts, source binding, states and
  basic length warnings.
- `node scripts/make-drill.mjs <cards.md> --reviews <reviews.md> --session <n> --out <file>` — builds the
  interleaved drill from due cards and quiz rows; fronts only, no backs.
- `node scripts/export-cards.mjs <cards.md> [out.tsv]` — optional Anki-compatible TSV (Front, Back, Tags).
  The markdown deck remains the source of truth; export is one-way convenience.
