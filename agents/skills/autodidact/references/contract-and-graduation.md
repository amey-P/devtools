# Contract, criteria and graduation

This skill is self-directed: the learner owns the destination, the standard, the reading choices, the pace
and the final call. The agent owns research, curation, scaffolding, scheduling, quiz grading and formative
feedback. Never overwrite the learner's words; record changes under `## History`.

## Intake

Ask a few questions at a time, write each answer to `contract.md` as it arrives, and do not require the
learner to answer everything at once. If a question can be inferred from what they already said, infer it
and say what you inferred.

1. **Why** — what changes for you when you can do this? What is the need to know?
2. **Trigger** — what real problem, project or deadline makes this the right time?
3. **Priors** — what do you already know, can you do, and believe about this? Store verbatim under
   `## Priors`; initially do not comment on them. If prior knowledge is unclear, offer a short 3–6 item
   diagnostic quiz across the planned outcomes to set the starting lesson, not to label the learner.
4. **Outcomes** — what will you be able to *do* at the end? Keep asking "how would someone watching you
   know?" until the outcome is observable. Never write an outcome for them; after research you may propose a
   wording change and must get approval. Three to seven outcomes is plenty for a short course.
5. **Success criteria and evidence** — for each outcome, what would prove it, and how well? Write this
   before any studying. Prefer evidence that is authentic: a working artefact, an applied analysis, a
   performance, a real project, an explanation to a person. Multiple-choice items can supplement but never
   replace it.
6. **Graduation rule** — the learner's bar. If they don't set one, propose this default and let them edit it:
   evidence meets each outcome's criteria, at least one transfer task per outcome, a cumulative quiz at the
   mastery bar, core card deck at the maturity bar, and a short defence/explanation to the validator.
   Validator: a named person, or self using the written rubric.
7. **Cadence and constraints** — minutes per sitting, sittings per week, target date, language, access
   (library, subscriptions, hardware), sources they already have or want included.
8. **Reading and retrieval preferences** — book/article/video mix, core vs optional load, card count, Anki
   export. Offer researched alternatives later; the learner picks the route.

### Observable-outcome prompts

Use questions, never suggested outcomes:
- "How would someone watching you know you can do it?"
- "What would you be able to produce, or do, that you can't now?"
- "If you explained this to a colleague, what would you show or walk them through?"
- "What would you attempt on a new case without help?"

### Success-criteria prompts

- "What evidence would convince you, or your validator?"
- "What does 'good enough' look like for that evidence?"
- "What would be missing if you only understood it at the level of definitions?"
- "Which quiz/transfer performance would show you can use it, not just recall it?"

### Contract approval

Show the drafted contract once in Herdr (non-blocking peruse) or chat. Apply edits and save the final text
verbatim. Run **research → map → approval** before authoring lessons:
`contract.md` (learner-approved) → research → `course.md` (learner-approved) → lessons.

## Revisions and milestones

The learner may revise outcomes, criteria, graduation rule, cadence or sources at any time. Append the old
version under `## History` with a date, apply the new wording verbatim and confirm it. If a prerequisite KC is
below its bar, do not teach what depends on it: schedule remediation first.

At each milestone (module end, learner request, or every ~10 sessions):

1. Run a cumulative interleaved quiz across the module's KCs and a card maturity spot-check.
2. Check the evidence checkpoint against the criteria; feedback is formative and leaves the artefact alone.
3. Read the learner's priors back: "Which of these still hold? Which changed?" Log their answers verbatim.
4. Re-diagnose: "What's the gap now between where you are and where you said you'd be?"
5. Let them revise outcomes, pieces, criteria, cadence or bar; keep the old version in `## History`.
6. Schedule the next step and any due reviews.

## Graduation

Graduation is a review of evidence against the learner's criteria plus the agreed retrieval bars. It is not
the agent's score and not a feeling that the course is finished.

### Preconditions

The learner asks to graduate, or their evidence covers every outcome. Before the review, make sure:

- each outcome has a success criterion and at least one learner-produced artefact or performance in
  `evidence/`;
- the final cumulative quiz (and module cumulative quizzes) have been attempted and recorded;
- `cards.md` shows the agreed core-card maturity, and any exception the learner set is written down;
- open `questions.md` items that affect an outcome are either closed or listed as gaps.

### Dossier

The learner owns `evidence/INDEX.md`. For each outcome it records: criterion, artefact/performance path or
link, and the learner's self-assessment in their own words. The agent never creates or edits artefacts and
never fills in a missing self-assessment; it may point to what is missing.

### Audit table (agent writes `evidence/GRADUATION.md`)

```md
# Graduation review · <Topic>
Date: YYYY-MM-DD
Status: not ready / ready for review / graduated

## Criteria audit
| Outcome | Criterion | Evidence | Evidence present? | Meets criteria? (learner / validator) | Retrieval evidence |
|---|---|---|---|---|---|
| O1 | … | `evidence/E1-…` | yes/no | pending | final quiz F1–F3: 3/3; core cards 6/6 mature |

## Retrieval summary
- Final cumulative quiz: <score> / <total>; per KC: …
- Core card maturity: <mature>/<core>; shaky cards: …
- Transfer probes: …

## Gaps
- O2: no artefact yet (criterion asks for a working demo); needs …
- K4: below bar after 2 fresh items; remediation suggested.

## Learner self-assessment (verbatim)
«…»

## Final decision
- Decision: revise / graduated
- By: «learner or named validator»
- Date: YYYY-MM-DD
- Notes (verbatim): «…»
```

Rules for the audit:

- `Evidence present?` is a factual check: file/link exists and maps to the criterion. `Meets criteria?` is the
  learner's or validator's judgment; the agent may state observed gaps factually ("no measured result
  attached") but must not make the final call.
- Set `Status: ready for review` only if every criterion has evidence present and the retrieval bars are met.
  Otherwise write `not ready`, list the gaps, and offer the specific remediation.
- The agent must **never** write `Status: graduated` or record a decision on the learner's behalf. The
  learner or validator writes `graduated` or `revise`, and the agent copies that decision and its date into
  `evidence/GRADUATION.md`, `contract.md` and `progress.md` verbatim.
- If the learner is their own validator, they still write the decision in the first person in
  `## Final decision` (or confirm the exact wording in chat; record it verbatim).
- If the decision is `revise`, state the gap and resume the study loop. A later graduation review starts
  fresh; old decisions stay in the file's history.

### After graduation

Write a short summary in `progress.md`: what the learner can now do, what is still shaky, and optional
maintenance cards/review schedule. Keep the course and evidence; no further lessons unless asked.

## Adoption of legacy state

Do not mutate `learning/<topic>/` or old `courses/<topic>/` files automatically.

When the learner asks to adopt a topic:

1. Read the old `contract.md` or course `progress.md`/`course.md` and summarize what exists in three lines.
2. Copy the state into `courses/<topic>/` (same slug unless taken), preserving learner words verbatim.
3. Ask only for the missing contract fields: success criteria/evidence per outcome, graduation rule,
   validator, and reading/retrieval preferences.
4. Seed `cards.md` from existing lesson key material where sensible; mark `Author: agent`, `State: new`,
   `Due: s<N+1>`. Do not invent cards from unverified memory.
5. For old lesson files, either keep them for reference or re-author reading-first lessons with source
   packets before using them as active lessons. Record what was kept vs re-authored.
6. Leave the source files untouched until the learner confirms removal.

### From the old andragogy layout (`learning/<topic>/`)

That layout had no agent-written material: every prompt, note and reflection is the learner's.

| Old file | Becomes |
|---|---|
| `contract.md` Why, Trigger, Priors, Outcomes + Evidence, Cadence, Bar, Validator | the same sections of the new `contract.md`, verbatim |
| `contract.md` Pieces (with Needs order) | candidate KCs and prerequisites for the designer; the learner's order wins unless it breaks a prerequisite, which you point out |
| `contract.md` Resources, `sources.md` | seed sources for the researcher; verify each before it enters the new `sources.md` |
| `reviews.md` prompts | `cards.md` entries with `Author: learner` (Front verbatim, interval and due session kept) once the learner names the Back and a registered source with locator, which `check-cards.mjs` requires. Until then the prompt stays in `reviews.md` |
| `log.md`, `questions.md` | copied as is; session numbering continues |
| `notes/` | copied as is, never edited |
