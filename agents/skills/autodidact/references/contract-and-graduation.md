# Contract, milestones, graduation, adoption

## Intake

The contract is the learner's (Knowles' learning contract): adults learn what they have a reason to learn, so
the why and the outcomes come from them. Ask a few questions at a time and save each answer to `contract.md`
verbatim as it arrives, with `Status: draft`. Infer what they've already told you and say what you inferred.

Cover: why and the trigger that makes it now; priors (what they know, can do and believe, recorded without
comment, read back at milestones); outcomes they can be observed doing ("how would someone watching know?"
until it is observable; never write an outcome for them, though after research you may propose wording for
their approval); for each outcome, the evidence that would prove it and how good it must be, written before
any study; the graduation rule and validator (a named person, or themselves against the written rubric);
cadence, target date and constraints (access, language, hardware); and preferences for reading mix, card
volume and export.

If they don't set a graduation rule, propose one for them to edit: evidence meeting each outcome's criteria,
a transfer task per outcome, a cumulative quiz at the mastery bar, the core deck at the maturity bar, and a
short explanation to the validator. Authentic evidence (a working artefact, an applied analysis, a real
project, an explanation to a person) is required; quiz items supplement it.

Show the contract once for edits. Set `Status: approved` only when the learner approves it.

## Revisions

The learner can revise outcomes, criteria, the bar, cadence or sources at any time. Keep the old version under
`## History` with the date and apply theirs verbatim.

## Milestones

At a module end, when the learner asks, or about every ten sessions: a cumulative interleaved quiz over the
module's KCs, a card maturity check, the evidence checkpoint against their criteria (formative; the artefact
stays theirs), and their priors read back ("which still hold?"), answers logged verbatim. They re-diagnose the
gap and may revise the contract or the map.

## Graduation

An audit of evidence against the learner's criteria plus the agreed retrieval bars, not your score.

Before it: every outcome has a criterion and learner-produced evidence in `evidence/`, indexed by the learner
in `evidence/INDEX.md` with their own self-assessment; the cumulative quizzes are attempted and recorded; the
core deck's maturity is known; open questions that affect an outcome are closed or listed as gaps.

Write `evidence/GRADUATION.md` with: a criteria audit per outcome (evidence present, a factual check, and
meets criteria, which is the learner's or validator's judgement), a retrieval summary (cumulative quiz by KC,
core deck maturity, transfer results), gaps with the remediation you suggest, the learner's self-assessment
verbatim, and a `## Final decision` section for decision, by whom, date and notes.

- Set `Status: ready for review` only if every criterion has evidence present and the retrieval bars are met;
  otherwise `not ready`, with the gaps.
- Never write `graduated` or decide for the learner. The learner or validator records `graduated` or `revise`
  under `## Final decision`; copy it verbatim into `contract.md` and `progress.md`. On `revise`, resume the
  study loop; a later review starts fresh and the old decision stays in history.
- After graduation, note in `progress.md` what they can now do, what is shaky, and any maintenance review.

## Adopting old state

Only when the learner asks, and never by editing the old files. Copy into `courses/<topic>/`, keep the
learner's words verbatim, ask only for what the current contract lacks, and leave the source files until the
learner confirms removal. Old lessons stay as reference or are re-authored as reading-first lessons before
active use. Seed cards only from verified material.

From the old andragogy layout (`learning/<topic>/`), where everything is learner-written: contract sections
map across verbatim; its pieces and their order become candidate KCs for the designer (the learner's order
wins unless it breaks a prerequisite, which you point out); its resources seed research and are verified
before entering `sources.md`; its review prompts become `R` rows in `reviews.md`, keeping interval and due
session; `log.md`, `questions.md` and `notes/` copy across unchanged, session numbering continuing.
