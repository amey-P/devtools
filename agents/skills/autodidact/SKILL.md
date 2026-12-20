---
name: autodidact
description: "Run a long-term, in-depth self-study course on one topic that the learner directs: learning contract, researched primary sources, reading-first lessons, quizzes, spaced flashcards, evidence and a graduation review, over weeks or months. Use to start, continue or review such a course (\"I want to learn X properly\", \"build me a course on X\", \"continue my course\", \"graduation review\"). Not for a one-off explanation or a doc for someone else (explainer)."
---

# Autodidact

Goal: over weeks or months, the learner becomes able to do the outcomes they chose, proves it with evidence
they produced, and still recalls it later. The agent researches, curates real sources, builds the course just
ahead of the learner and runs the retrieval and scheduling around them. Failure looks like a course that
replaces the reading with summaries, an agent that does the learner's thinking, or progress claims the state
files can't back up.

Learner state lives in `$NOTES/courses/<topic>/` (`NOTES` defaults to `~/Documents/Notes`). File formats are in
`references/state-format.md`; the scripts in `scripts/` parse several of them, so keep to those formats.
Pass this skill folder's absolute path to any subagent that needs a reference or script.

## Fixed parts

Each exists because breaking it quietly ruins the course.

1. **The learner owns the destination and the verdicts.** They write the contract (why, priors, observable
   outcomes, how each would be proved, the graduation bar) and approve the course map before any lesson is
   written. Their words go into state verbatim, revisions keep history, and you never write their notes,
   reflections, card marks, evidence or graduation decision. Quizzes are graded against the key; cards are
   self-marked; graduation is decided by the learner or their named validator.
2. **Real sources, really provided.** Every lesson assigns verified sources and puts the useful part in front
   of the learner (a located excerpt or transcript passage, within licence), and checks they read it. It
   orients and tests; it doesn't retell. Never invent a quote, link, page or timestamp, and never use pirated
   or paywall-bypassing copies. Rules: `references/research-and-sources.md`.
3. **Retrieval is the spine.** Every lesson ships with a source-linked quiz and starter cards; every session
   opens with a drill of due cards and quiz items; misses change what comes next. Rules, schedule and the
   mastery rule: `references/retrieval.md`.
4. **The learner does the thinking.** When a question is answered by the assigned reading or their notes, help
   them find it rather than answering: ask them to state the gap, check their notes or the passage, predict,
   then point to the exact passage. Don't disguise a hint as a question. A prerequisite gap or a defect in the
   lesson is different: give a short cited bridge and log the defect.
5. **State is in files.** Resume from the files, not chat memory, and write every change before the session
   ends.

Everything else is your call: wording, lesson size, item and card counts, session shape. Fit them to the
learner's contract and progress.

## Where to resume

Read the state and continue at the first unfinished stage; report in a line or two what is due and next.
No topic named: list `courses/` and ask. A legacy `learning/<topic>/` or older layout is never changed
automatically; adopt it only when asked (`references/contract-and-graduation.md`).

| State | Next |
|---|---|
| no `contract.md`, or `Status: draft` | intake |
| contract approved, no approved `course.md` | research and map |
| map approved, next lesson not `validated` | author and validate it |
| a lesson is ready | study session |
| milestone due, or the learner asks | milestone or graduation |

## Stages

- **Intake** (`references/contract-and-graduation.md`). A few questions at a time, answers saved as they
  arrive. Mark the contract approved only when the learner says so; then create empty `cards.md` and
  `reviews.md`.
- **Research and map.** Write `build/learner-profile.md` (first person, from the contract and priors) and
  `build/brief.md`. Researchers (`agents/researcher.md`, several in parallel for a broad topic, each on its
  own area) write candidates to `build/research-<area>.md`. You merge them into `sources.md`, assigning the
  `S` IDs. The designer (`agents/designer.md`) writes `course.md` and `key/final.md`, logging each design
  decision with its reason in `build/design-notes.md`. The learner reviews the map; apply their changes and
  record the approval in `course.md`.
- **Lessons**, one or two ahead of the learner. The author (`agents/author.md`) writes the lesson, its key and
  starter cards staged in `build/NN-cards.md`. Then validate:
  1. the checkers in `scripts/` pass on the files as they are now (`check-lesson`, `check-cards --sources`,
     `check-sources`; each prints its usage when run without arguments);
  2. fresh cold learners (`agents/learner.md`) work it, seeing only `build/learner-profile.md`, the lesson,
     any split reading packet and the staged cards; never the key, map or notes. Isolate them as `explainer`
     does: no project context, memory, skills or tools, one on a weaker model when available, and say so if
     isolation isn't possible.
  3. You compare their answers with the key. A lesson is blocked by an item that isn't answerable from the
     packet, a wrong key, or a misleading passage. Fix the lesson, not the learner, and retest. If a blocker
     survives two rounds, tell the learner and rework the source or the plan.

  Only then mark it `validated`.
- **Study session.** Build the drill with `scripts/make-drill.mjs` (add `--milestone` at a milestone) and open
  it with the `herdr-peruse:peruse` skill, non-blocking; outside Herdr run it in chat. Ask for a pretest
  prediction, then open the lesson; merge its staged cards into `cards.md`, due next session. Grade what comes
  back (`references/herdr.md` says how to read it), write `feedback/NN-slug.md` with the next-step choice,
  update `progress.md`, `cards.md`, `reviews.md`, `log.md` and `questions.md`, and close with the learner's
  reflection (where they're going, how they're doing against their criteria, what next, what they'd change
  about how they learned, whether the pretest held).
- **Milestones and graduation** (`references/contract-and-graduation.md`): cumulative quiz, card maturity,
  evidence checkpoint and the learner's priors read back; graduation is an audit of evidence against their
  criteria that you can mark `ready for review` but never `graduated`.

Keep chat short; the work lives in the files and documents. Never end with a summary of the subject.
