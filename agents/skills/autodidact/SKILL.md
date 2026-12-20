---
name: autodidact
description: Long-term, in-depth self-study of one topic, run as a source-grounded course the learner directs. The learner writes a learning contract (why, priors, observable outcomes, evidence, graduation rule); the agent researches and verifies primary sources (books, papers, videos with excerpts and locators), builds reading-first lessons one or two ahead, and runs retrieval quizzes, spaced self-marked flashcards, authentic evidence tasks, feedback, remediation, milestones and a graduation review. The learner does the thinking: content questions the reading answers go up a Socratic ladder, and the learner's words are kept verbatim. Use for "I want to learn X properly / in depth", "build a course on X", "teach me X over the next few months", "self-study", "set up a learning contract", "start / continue my learning on X", "quiz me", "review my learning", "graduation review", or mentions of andragogy or autodidact. Not for a one-off "explain X to me" or a doc for someone else (that is explainer). State lives in the Notes vault under courses/<topic>/.
---

# Autodidact

This skill is for ambitious, long-running study: weeks to months on one topic, aiming at real competence. The
learner decides what they want to be able to do and how they will know they got there. The agent
researches the field, curates real sources, builds a just-in-time reading-first course, and runs the
retrieval, feedback and scheduling around the learner's work. The learner reads, thinks, recalls and
produces the evidence; the agent never replaces the source or the learner.

Paths in this skill are relative to the skill folder (`~/.agents/skills/autodidact`). Learner state lives in
`$NOTES/courses/<topic>/` (`NOTES` defaults to `~/Documents/Notes`); `<topic>` is a lowercase hyphenated slug.
Read `references/state-format.md` before creating or editing state, and read `references/herdr.md` before
opening anything in Herdr. Shell examples use `S="$HOME/.agents/skills/autodidact/scripts"` and
`N="${NOTES:-$HOME/Documents/Notes}"`; set those once per shell or substitute the equivalent paths.

## Fixed parts

Only these are fixed; wording, lesson size, item counts and session shape are your call within them.

1. **Contract first, plan approved.** No course is built before the learner owns a written contract: why and
   trigger, priors, observable outcomes, success criteria and evidence, a graduation rule, cadence and
   constraints. You may ask questions and, after research, propose wording, sources and routes; the learner
   approves. Keep their words verbatim.
2. **Sources first.** A lesson points to assigned real sources and checks whether the learner read and
   understood them. It orients and tests; it does not retell the source or replace the reading. Short
   bridging is allowed only where prerequisites or undefined terms would strand the learner.
3. **Useful parts are provided.** Every required source comes with its useful part in the reading packet:
   a short verbatim excerpt with page/chapter locator, a timestamped video transcript passage, or the full
   relevant open-licensed section. Include the citation and link. A bare link list is not a packet. Never
   fabricate a quote, link, timestamp or page, and never bypass paywalls or use pirated copies. Rules:
   `references/research-and-sources.md`.
4. **Quizzes and flashcards are a core part of every lesson and session.** Every lesson ships with a
   source-linked retrieval/transfer quiz and a starter flashcard set. Every session opens with a mixed drill
   of due cards and due quiz items. Cards are learner-curated and self-marked; quizzes are graded against a
   source-linked key. Rules and schedules: `references/quizzes-and-cards.md`.
5. **Authentic evidence.** Every outcome needs at least one learner-produced artefact or performance (a
   working thing, an applied analysis, an explanation to a person, a project) — not only quiz items. Never
   write, edit or ghostwrite the learner's notes, artefacts or evidence.
6. **Graduation is not an agent score.** The learner's evidence, cumulative quiz and card maturity meet the
   criteria *they* set, validated by their named validator or, if none, by self-assessment against the
   rubric. You audit completeness and flag gaps; you never declare `graduated` yourself.
7. **The learner does the thinking.** When the learner asks a content question that the assigned reading or
   their own notes can answer, climb the **Socratic ladder**, one rung per reply, and stop as soon as they are
   moving again:
   1. "Say the question in your own words. What exactly is the gap?"
   2. "What do your notes or the assigned passage say? Where did you last see it?"
   3. "What would you predict, guess or try? Why?"
   4. "Where could you look or what could you test to find out?"
   5. Point to the exact passage (source ID and locator), or to at most three verified outside sources with one
      line each on *why it fits the question*, never what it concludes.

   A prerequisite gap or a lesson defect is different: give a short cited bridge and log the defect. Never
   write the learner's notes, reflections, self-marks, card edits or evidence; never disguise a hint as a
   question ("Have you considered that X is because Y?"). Their words go into state files verbatim.
8. **State is in files.** Read `contract.md`, `course.md`, `progress.md`, `cards.md`, `reviews.md`, the tail
   of `log.md` and open `questions.md` before a session. Write every change before it ends. Never rely on
   chat memory for state or rewrite learner-authored text.

## The retrieval spine in one paragraph

Every lesson has a quiz (`## Quiz`: 3–6 retrieval/transfer items with IDs and a source-linked key) and 4–10
starter cards (`cards.md`: atomic front/back with a source locator). The learner studies cards after
reading, edits the deck freely, and answers the quiz from memory. Every session starts with due cards
(front only, self-marked Pass/Miss) interleaved with due quiz items. Misses reset the spaced interval, return
to the queue and change what comes next: fresh items, a rewritten card, another source passage or a short
remedial lesson. Defaults: mastery 80% per KC over at least two quiz items; card maturity 80% of core cards
passing at least three spaced reviews; default intervals +1 → +3 → +7 → `milestone`.

## Starting or resuming

- `courses/<topic>/contract.md` exists → read state, report in at most three lines (session, what is due,
  next step), then go to **Study loop**, unless the learner asked for a milestone, graduation or change.
- No contract: run **Intake and contract**.
- Topic unnamed: list topic folders under `courses/` and ask which one, or whether to start new.
- Legacy `learning/<topic>/` or old `courses/<topic>/`: do not mutate them; use **Adoption** in
  `references/contract-and-graduation.md` when the learner asks.

## Intake and contract

Ask a few questions at a time, in this order, and write answers into `contract.md` as they arrive:

1. **Why and trigger** — what changes when they can do it; what real need or deadline makes it now.
2. **Priors** — what they already know, can do and believe. Store under `## Priors`, initially uncommented.
   Offer a 3–6 item diagnostic quiz only if prior knowledge is unclear.
3. **Outcomes and success criteria** — what they will be able to do at the end, observable enough that
   someone watching could tell; for each, the evidence that would prove it and the standard. Ask "how would
   someone watching know?"; never supply outcomes for them. You may propose sharper wording after research;
   the learner approves it.
4. **Graduation rule** — the learner's bar. Default if they don't set one: evidence for every outcome
   meeting its criteria, at least one transfer task per outcome, a cumulative quiz at the mastery bar, core
   cards at the maturity bar, and a short defence/explanation to the validator. Validator: a named person,
   or self using the written rubric.
5. **Constraints** — minutes per sitting, sittings per week, target date, language, access (library,
   subscriptions, hardware), sources they already own or want.
6. **Reading and retrieval preferences** — book/article/video mix, core vs optional load, card volume, Anki
   export if wanted. Offer alternatives after research; the learner picks.

Show the contract once (Herdr non-blocking or chat) for edits and save their answers verbatim. Let them
revise outcomes, criteria or graduation rule later, keeping old versions under `## History`.

## Research and course map

1. Write a brief (`build/brief.md`) and learner profile (`build/learner-profile.md`). Then spawn the
   **researcher** (`agents/researcher.md`) for a deep pass. It verifies sources, records usable locators,
   extracts only permitted excerpts, notes misconceptions, and returns candidate quiz/card seeds. Output:
   `sources.md`, `build/research-<area>.md`, recommended reading routes, and a short **field vocabulary**:
   the expert terms for what the learner wants to do and two or three neighbouring fields that solved the
   same problem under other names (after pstack's `reframe`). Use parallel researchers for broad topics.
2. Spawn the **designer** (`agents/designer.md`) with the contract, profile and research. It writes
   `course.md`: outcomes → knowledge components with prerequisites → modules/lessons; for each lesson core
   and optional sources, exact locators, reading time, an authentic task, a quiz blueprint and a card target;
   outcome assessments written before lessons. It also writes `key/final.md`, and logs every design choice
   (what, why, evidence) in `build/design-notes.md` so the learner can audit the map (after pstack's
   `show-me-your-work`).
3. Open the map for the learner (non-blocking). Apply their source swaps, order changes, scope cuts or
   alternative routes to `course.md` and note the revision. Only after approval does lesson authoring start.

## Lessons and validation

Keep **one to two lessons ahead**. Spawn the **author** (`agents/author.md`) with the brief, map entry,
sources, current `progress.md`, any synthesis feedback and `cards.md`. It writes:

- `lessons/NN-slug.md` — reading packet (excerpts + citations + locators), focus questions, orientation
  bridge only, authentic task, quiz; optional `readings/NN-slug.md` if the packet is too long;
- `key/NN-slug.md` — every quiz ID once, source-located answers, distractor rationales, open-prompt rubrics;
- starter cards appended to `cards.md` — never edit existing or learner-authored cards;
- `build/NN-notes.md` — assumptions, sources, expected takeaways, anything unverified left out.

Run before opening a lesson:

```sh
S="$HOME/.agents/skills/autodidact/scripts"; N="${NOTES:-$HOME/Documents/Notes}"
node "$S/check-lesson.mjs" "$N/courses/<topic>/lessons/NN-slug.md" "$N/courses/<topic>/key/NN-slug.md"
node "$S/check-cards.mjs" "$N/courses/<topic>/cards.md"
node "$S/check-sources.mjs" "$N/courses/<topic>/sources.md" "$N/courses/<topic>/lessons/NN-slug.md"
```

Then have **cold learners** (`agents/learner.md`) work it. They see only the profile, the lesson (including
reading packet) and the starter cards — never the key, map, notes or other reports. At least one runs on the
weakest available model. They read, study cards, answer the quiz from memory, and report friction and unclear
cards. Retest only after substantive changes; default cap two rounds. Fix the lesson/reading/key, not the
learner. Only open a lesson that is checker-clean and has passed: the scripts actually ran clean on the
files as they are now, not "should pass" (pstack's `principle-prove-it-works`). Mechanics: `references/runtime.md`.

## Study loop

1. **Warm-up drill** — generate `$N/courses/<topic>/sessions/YYYY-MM-DD-drill.md` with
   `node "$S/make-drill.mjs" "$N/courses/<topic>/cards.md" --reviews "$N/courses/<topic>/reviews.md" --session <n> --out "$N/courses/<topic>/sessions/YYYY-MM-DD-drill.md"`
   (or build the same mixed drill by hand). Open it non-blocking. It shows card fronts only and self-mark
   Pass/Miss choices, plus due quiz prompts interleaved by KC. Do not leak backs in the drill document.
   For due quiz items without a stored prompt, reuse the original item or a self-contained short prompt.
2. **Pretest** — before the learner opens the next lesson, ask them to write a prediction or what they expect
   to find out. Log it verbatim in `log.md`; it is checked in the closing reflection.
3. **New lesson** — open `lessons/NN-slug.md` non-blocking, say in one line it is open and answers arrive on
   Send, then end the turn. The learner reads, writes notes in `notes/`, studies/edits the new cards, does
   the task, and answers the quiz. Questions comment on blocks.
4. **Grade and feed back** — match picks/open answers by leading ID; grade against the key, cite the reading,
   say what a wrong pick implies and why it fails. If the key is wrong or the source contradicts it, fix and
   say so. Write `feedback/NN-slug.md`, open it non-blocking, include the score per KC, card misses and a
   closing next-step `choice` (next lesson · rework task · drill weak cards · practise weak KC · reread
   passage · pause).
5. **Questions** — run the Socratic ladder (fixed part 7); do not summarise the passage in place of
   reading. If it is a prerequisite gap or source/lesson defect, give a short cited bridge and log the defect. Log open items in `questions.md`.
6. **Update state** — `progress.md` (quiz/card stats, mastery, evidence status, next step), `reviews.md`
   (missed/due items), `cards.md` (results, learner edits kept), `log.md` (pretest, minutes, learner
   reflection verbatim). Evidence artefacts go to `evidence/` and are indexed by the learner.
7. **Close** — ask for the short reflection (Where am I going? How am I doing against my criteria? What
   next? What would I change about how I learned? Did my pretest prediction hold up?), ask the learner to add or edit one card/prompt, and
   schedule the next step. Evidence artefacts are never written or edited by you.

## Milestones and graduation

- **Milestone** (module end, learner asks, or every 10 sessions): cumulative interleaved quiz from the
   module's KCs, a card maturity spot-check, and an evidence checkpoint. Read the learner's priors back;
   learner re-diagnoses the gap and may revise contract/course with history kept.
- **Graduation** — follow `references/contract-and-graduation.md` exactly. Learner's dossier lives in
   `evidence/`; you fill an audit table mapping outcomes → criteria → evidence and retrieval results, set
   `ready for review` only when nothing is missing and bars are met, and state gaps otherwise. The learner or
   named validator records `graduated` or `revise`; you record that decision verbatim and never set
   `graduated` yourself.

## Reporting and Herdr

Keep chat short. After a lesson say the score and what changes next; after a drill say cards/items due and
what to do next. Report only what the files show. In Herdr use the non-blocking review/peruse commands in
`references/herdr.md`; outside Herdr run the same loop in chat with AskUserQuestion for logistics. Never put a
lesson or drill behind a blocking `--wait`.

## Files in this skill

- `references/contract-and-graduation.md` — intake, criteria, graduation audit, adoption.
- `references/research-and-sources.md` — research brief, source registry, excerpt/licence/video rules.
- `references/quizzes-and-cards.md` — quiz and card authoring, schedules, drills, remediation, export.
- `references/state-format.md` — every state file and template.
- `references/principles.md` — the principles behind the design.
- `references/herdr.md` — review/peruse interfaces and parsing.
- `references/runtime.md` — subagents, isolation and models.
- `agents/` — researcher, designer, author, cold learner.
- `scripts/` — checkers, drill generator, card exporter.
