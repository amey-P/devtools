---
name: autodidact
description: "Use when the user wants to learn a topic in depth over weeks or months, or to start, continue or review such a course: \"I want to learn X properly\", \"build me a course on X\", \"continue my course\", \"graduation review\"."
---

# Autodidact

Goal: over weeks or months, the learner becomes able to do the outcomes they chose, proves it with evidence
they produced, and still recalls it later. Failure looks like a course that replaces the reading with
summaries, an agent that does the learner's thinking, or progress claims the state files can't back up.

Learner state lives in `$NOTES/courses/<topic>/` (`NOTES` defaults to `~/Documents/Notes`). File formats are in
`references/state-format.md`; the scripts in `scripts/` parse several of them, so keep to those formats. Give
any subagent that needs a reference or script this skill folder's absolute path.

## Fixed parts

Each exists because breaking it quietly ruins the course.

1. **The learner owns the destination and the verdicts.** They write the contract (why, priors, observable
   outcomes, how each would be proved, the graduation bar) and approve the course map before any lesson is
   written. Their words go into state verbatim, and revisions keep history. Never write their notes,
   reflections, card marks, evidence or graduation decision. Quizzes are graded against the key, cards are
   self-marked, and graduation is decided by the learner or their named validator.
2. **Real sources, really provided.** Every lesson assigns verified sources, puts the useful part in front of
   the learner (a located excerpt or transcript passage, within licence) and checks they read it. The lesson
   orients and tests; it doesn't retell. Never invent a quote, link, page or timestamp, and never use pirated
   or paywall-bypassing copies. Rules: `references/research-and-sources.md`.
3. **Retrieval is the spine.** Every lesson ships with a source-linked quiz and starter cards. Every session
   opens with a drill of due cards and quiz items. Misses change what comes next. Rules, schedule and the
   mastery rule: `references/retrieval.md`.
4. **The learner does the thinking.** When the assigned reading or their notes answer a question, help them
   find the answer: ask them to state the gap, check their notes or the passage and predict, then point to the
   exact passage. Don't disguise a hint as a question. A prerequisite gap or a defect in the lesson is
   different: give a short cited bridge and log the defect.
5. **State is in files.** Resume from the files, not chat memory, and write every change before the session
   ends.

Everything else is your call: wording, lesson size, item and card counts, session shape. Fit them to the
learner's contract and progress.

## Where to resume

Continue at the first unfinished stage and report in a line or two what is due and what is next. If no topic
is named, list `courses/` and ask. Never change a legacy `learning/<topic>/` or older layout automatically;
adopt it only when asked (`references/contract-and-graduation.md`).

| State | Next |
|---|---|
| no `contract.md`, or `Status: draft` | intake |
| contract approved, no approved `course.md` | research and map |
| map approved, next lesson not `validated` | author and validate it |
| a lesson is ready | study session |
| milestone due, or the learner asks | milestone or graduation |

## Stages

- **Intake** (`references/contract-and-graduation.md`). Ask a few questions at a time and save answers as they
  arrive. Mark the contract approved only when the learner says so, then create empty `cards.md` and
  `reviews.md`.
- **Research and map.** Write `build/learner-profile.md` (first person, from the contract and priors) and
  `build/brief.md`. Researchers (`agents/researcher.md`) write candidates to `build/research-<area>.md`; for a
  broad topic, run several in parallel, one per area. Merge them into `sources.md` and assign the `S` IDs. The
  designer (`agents/designer.md`) writes `course.md` and `key/final.md` and logs each design decision with its
  reason in `build/design-notes.md`. The learner reviews the map; apply their changes and record the approval
  in `course.md`.
- **Lessons**, one or two ahead of the learner. The author (`agents/author.md`) writes the lesson, its key and
  starter cards staged in `build/NN-cards.md`. Then validate:
  1. The checkers in `scripts/` pass on the current files (`check-lesson`, `check-cards --sources`,
     `check-sources`; each prints its usage when run without arguments).
  2. Fresh cold learners (`agents/learner.md`) work the lesson. They see only `build/learner-profile.md`, the
     lesson, any split reading packet and the staged cards, and never the key, map or notes. Give them no
     project context, memory, skills or tools: use the `herdr-core` skill inside Herdr, else the native
     subagent tool or a headless CLI with these disabled. When a weaker model is available, run one learner
     on it. If you can't isolate them, say so.
  3. Compare their answers with the key. A lesson is blocked by an item the packet doesn't answer, a wrong key
     or a misleading passage. Fix the lesson, not the learner, and retest. If a blocker survives two rounds,
     tell the learner and rework the source or the plan.

  Mark the lesson `validated` only after all three pass.
- **Study session.** Build the drill with `scripts/make-drill.mjs` (add `--milestone` at a milestone) and open
  it non-blocking with the `herdr-peruse:peruse` skill; outside Herdr, run it in chat. Ask for a pretest
  prediction, then open the lesson. Merge its staged cards into `cards.md`, due next session. Grade what comes
  back (`references/herdr.md` explains how to read it) and write `feedback/NN-slug.md` with the next-step
  choice. Update `progress.md`, `cards.md`, `reviews.md`, `log.md` and `questions.md`. Close with the
  learner's reflection: where they're going, how they're doing against their criteria, what next, what they'd
  change about how they learned, and whether the pretest held.
- **Milestones and graduation** (`references/contract-and-graduation.md`). A milestone covers a cumulative
  quiz, card maturity, an evidence checkpoint and the learner's priors read back. Graduation audits the
  evidence against their criteria; you may mark it `ready for review`.

Keep chat short; the work lives in the files and documents. Never end with a summary of the subject.
