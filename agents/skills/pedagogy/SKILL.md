---
name: pedagogy
description: Writes an explainer pitched at the reader's zone of proximal development (Vygotsky). It diagnoses what the reader can do alone and with a nudge, tags the topic's concepts known / edge / beyond, and writes a scaffolded document that teaches only the edge. A fresh reviewer subagent reads it as that reader (structure, writing, jargon fit) until it is clean, max 3 rounds. Experts get dense, jargon-rich text; newcomers get plain words and worked examples. Output goes to .explainer/ at the git root or cwd. Use when the user says "teach me X", "explain X to me", "help me understand X", "get me up to speed on X", "write an explainer on X (for Y)", or mentions pedagogy or ZPD. Not for self-study where the learner does the thinking (learning contracts, review schedules, "I want to learn X myself"). That is andragogy.
---

# Pedagogy

Teach one step past where the reader stands. Anything they can already do alone is wasted words. Anything
they can't do even with a nudge is noise. The document lives in between. Jargon respects an expert's time;
plain words respect a newcomer's.

Paths in this skill are relative to the skill folder. `references/reviewer.md` is the reviewer prompt.
`references/principles.md` explains *why* each step exists: read it when a step seems optional.

## Fixed parts

1. **Diagnose before writing.** No draft without a profile. Hints from memory or old files are guesses
   until a probe or the user confirms them.
2. **Write to the tags.** Every concept is known, edge or beyond for *this* reader.
   - Known: use it bare; never explain it.
   - Edge: teach it.
   - Beyond: a one-line bridge or a pointer, never a lesson.
3. **Scaffold to the reader, then fade.** Support shrinks across the document and across runs. Experts never
   get the newcomer scaffold.
4. **Cold review before the user reads.** A new subagent each round, given only the profile and the draft.
   The user never sees a draft with open blocking findings, unless round 3 is spent and the doc says so.
5. **The user's reading is the real test.** Their annotations and questions update the profile and the doc.

Everything else is your call: wording, examples, length within the time budget, md vs html.

## Where things go

`ROOT` is the git root (`git rev-parse --show-toplevel`), else cwd. `<topic>` is a lowercase hyphenated slug.

- Document: `ROOT/.explainer/<topic>.md`. Use `.html` when a diagram or interaction carries the explanation.
- Folder mode, only for assets or a series: `ROOT/.explainer/<topic>/` with `index.md|html` or
  `01-<part>.md`, `02-…`, plus assets.
- Profile: `ROOT/.explainer/<topic>.profile.md`; in folder mode, `<topic>/profile.md`.
- The first time you create `.explainer/` in a git repo where it isn't ignored, ask once whether to add it to
  `.git/info/exclude`. Profiles describe the user.

**Existing topic:**
1. Read the profile and the doc first.
2. Ask what changed.
3. Move items they now use alone from edge to known.
4. Rewrite without the scaffolding for those items.

## 1. Hints

Before asking anything, read:
- the memory already in context (role, expertise);
- other profiles in `.explainer/`;
- project rules (CLAUDE.md, AGENTS.md);
- the code or docs the topic is about.

Record what they suggest as a guess, not a fact.

## 2. Probe

One AskUserQuestion round, at most 4 questions, covering only what the hints leave open:
- Who is it for: you, or someone else (role, what they do day to day)?
- What will you or they *do* with it?
- What nearby things do you or they already use?
- Time budget: 5-minute skim, 20-minute read, or work through it?

Then one **dynamic probe** in chat, on the concept you guess sits at the edge:
1. Give a small task: "What would you do first to …?" or "What do you expect this to print, and why?"
2. If they're stuck or off, give **one hint** (a cue, not the answer) and ask again.
3. Place them:
   - right alone → known;
   - right after the hint → edge;
   - still stuck → beyond. Probe one step back, once.

Never say "wrong". Say what their answer tells you about where to start. If they say "just write it", skip
the probe and record `source: hints-only`.

When the reader isn't the user, you can't probe them. Ask for evidence (what they build, read, decide), not
"how expert are they?": experts misjudge novices. For a mixed audience, write for the lowest level and open
with "Already know X? Skip to §N."

## 3. Profile

Write the profile:

```md
audience: … | goal: … | time: … | register: expert | practitioner | newcomer
source: probed | hints-only
known: [terms and ideas they use alone]
edge: [right with a nudge: teach these]
beyond: [out of reach: bridge or defer]
probe: task / their answer, verbatim / hint given / placement
misconceptions: [anything the probe or past annotations showed]
```

If this is new information, offer once to save a `user` memory about their level in this domain.

## 4. Map

List the concepts the topic needs, in prerequisite order, and tag each one from the profile.
- More than about 4 edge items: split into a series, or ask which to cover first.
- An edge item that rests on a beyond item: teach the prerequisite first, or move the item to beyond.

## 5. Draft

- **Open** with one line on what they'll be able to do (their goal), then an anchor in `known`. For
  newcomers, next name the main parts in one line each, before explaining how they work.
- **One edge concept per section**, in prerequisite order:
  - *Newcomer or practitioner:*
    1. worked example;
    2. a "why does this step follow?" prompt;
    3. faded example with the last steps left to the reader;
    4. one check question.
  - *Expert:* claim, minimal example or code, edge cases and pitfalls, one check problem. No walkthroughs.
  - Every section names the common mistake (always any listed in `misconceptions`) and has one line tying it
    back to the goal.
- **Fade:** later sections hand more of the work to the reader.
- **Answers** to check questions go in `<details>` (html) or a final `## Answers` section.
- **Terms:**
  - known: use bare;
  - edge: one plain sentence at first use;
  - beyond: avoid.

  For newcomers, use *fewer* terms; defining them is not enough.
- **End** with `## Where this leads next`: the 1–3 items now in reach, and "mark anywhere you got lost".

## 6. Cold review (max 3 rounds)

1. Spawn a **new** `general-purpose` Agent with the prompt in `references/reviewer.md`, filled with the
   profile and the draft path. Give it nothing else: not the chat, your research, or earlier findings.
2. Fix every blocking finding, plus any minor finding worth fixing.
3. Repeat until the verdict is `clean` or round 3 is done.

After round 3, list any unresolved blocking findings in a `## Known gaps` note at the end of the doc. Reject a
finding only if it contradicts the profile.

## 7. Deliver

- Hand the doc to the `herdr-peruse:peruse` skill. It owns display and annotation; don't repeat its mechanics
  here.
- An HTML doc, or outside Herdr: give the path, and offer to open HTML with the `terminal-browser` skill.

Treat the user's annotations as diagnosis:
- "lost here" → move the item to beyond or teach it earlier;
- "knew this" → move it to known and cut its scaffold.

Update the profile, revise, and re-review if anything changed materially.

Report in two lines: the path, how many review rounds ran and findings were fixed, and anything in Known gaps.
Never end with a summary of the topic.
