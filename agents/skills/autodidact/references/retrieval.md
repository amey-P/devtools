# Retrieval: quizzes, cards, drills, mastery

Three instruments, three jobs. **Cards** build fast recall of atomic pieces (terms, relations, steps, cues).
**Quizzes** test integration, discrimination and transfer to a new case, graded against a source-linked key.
**Evidence** tests application in the learner's world and is theirs to produce. A learner can be fluent on
cards and still fail a quiz or the evidence; each result tells you what to change.

Formats and IDs are in `state-format.md`. The scripts check structure; you judge quality.

## Quizzes

- Write the quiz before the lesson prose; the lesson exists to make it passable from the reading plus
  mastered prerequisites. Every item maps to one KC and its answer is derivable from the assigned passage,
  which the key cites. If it needs a fact the packet lacks, fix the packet.
- Each lesson needs at least one transfer item (a new case, not a copy of the example). Open prompts ask for an
  explanation, prediction or worked computation and have a rubric in the key.
- Choice items: distractors are real misconceptions, recorded in the key. The visible option text stays
  neutral, because a description that names the mistake gives the answer away (see `herdr.md`).
- Cumulative quizzes at module ends and for graduation interleave items across KCs, with at least one transfer
  item per outcome. A diagnostic quiz at intake is optional, to set the starting point when priors are unclear.

## Cards

- Atomic and checkable at a glance; an answer that needs an essay is a quiz prompt, not a card. Mix recall,
  cloze, why/how, procedure and application cards; each KC gets at least one application card.
- Source-bound: each cites `S<n>` and a locator, and is answerable from the reading. No leaked answers, no
  duplicate fronts, no copies of quiz items.
- The learner owns the deck: they edit, add, suspend or retire cards, and their text is kept verbatim. Starter
  cards are `Author: agent`. You may suggest a rewrite after a miss; change a card only with their agreement.
  Never delete a card; suspend it. The **core deck** for graduation is every card that isn't suspended.

## Schedule (cards, quiz items and learner prompts alike)

Intervals in sessions: 1 → 3 → 7 → `milestone`. A pass moves one step; a miss resets to 1. `milestone` items
return at module and course reviews. A card is `mature` after passes in at least three distinct sessions and an
interval of 7 or more.

## Drill

Every session opens with the due cards (fronts only, self-marked Pass/Miss), due quiz items (answered in the
learner's words, graded against the key) and due learner prompts (`R` IDs, self-marked, since they have no
key), interleaved by KC. `scripts/make-drill.mjs` builds it; it must never show a card back or a quiz answer.

## Mastery

One rule, overridable in the contract: a KC is **mastered** when the learner earns at least 80% of the credit on
at least two fresh quiz items for it, at least one of them transfer. A re-asked item is diagnosis, not fresh
evidence. A mastered KC that later misses in review is **shaky**. Record each graded item in `progress.md` with
its kind and credit so the rule can be recomputed from state. Don't teach a KC whose prerequisite is below the
bar; remediate first.

## Remediation

A miss is diagnostic. Read the pattern before reacting:
- quiz right but cards missing: reasoning is there, recall isn't automatic; keep drilling the cards;
- cards mature but quiz missing: integration or transfer is weak; add a transfer item, a worked example or a
  comparison of sources, not more definition cards;
- the same KC or item missed twice: change the representation (another passage, a worked example), then fresh
  items; schedule a remedial lesson if later material depends on it. Never repeat the same explanation louder;
- a card that keeps missing despite a rewrite: go back to the source;
- fast, accurate mastery: retire the easiest cards and fade worked steps sooner.

## Export

`scripts/export-cards.mjs <cards.md> [out.txt]` writes an Anki text import. The markdown deck stays the source
of truth; export is one-way.
