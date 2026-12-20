---
name: explainer
description: Writes anything meant to make a particular reader understand, do or decide something (explanations, tutorials, how-tos, docs, runbooks, proposals, walkthroughs of code or a system), for the user or for someone else. It diagnoses the reader first (a short probe, then each concept tagged known / edge / beyond) and teaches only the edge, one step past where the reader stands. Experts get dense, jargon-rich text; newcomers get plain words, worked examples and fading. For code or a system it researches how it works and why it is that way. Fresh, isolated cold readers matched to the audience (one on a weaker model) then read the draft and try to use it, and the writer revises until it fits. Output goes to .explainer/ at the git root or cwd. Use for "teach me X", "explain X (to Y)", "help me understand X", "get me up to speed on X", "write an explainer / doc / tutorial for Y", "make this understandable to…", or mentions of pedagogy or ZPD. Not for long-term study with a course, quizzes and spaced review (that is autodidact). Needs some way to spawn subagents.
---

# Explainer

Material is only as good as its fit to the person who will read it. Teach one step past where that reader
stands: anything they can already do alone is wasted words, anything they can't do even with a nudge is
noise. Then test the draft on a stand-in for that reader before it ships.

Paths are relative to this skill folder. `references/principles.md` explains *why* each step exists: read it
when a step seems optional. `references/style.md` holds the sentence rules. `references/runtime.md` covers
how to get isolated subagents on whatever harness you're on.

## Fixed parts

1. **Diagnose before writing.** No draft without a reader profile. Hints from memory or old files are guesses
   until a probe or the user confirms them.
2. **Write to the tags.** Every concept is known, edge or beyond for *this* reader.
   - Known: use it bare; never explain it.
   - Edge: teach it.
   - Beyond: a one-line bridge or a pointer, never a lesson.
3. **Scaffold to the reader, then fade.** Support shrinks across the document and across runs. Experts never
   get the newcomer scaffold.
4. **Cold readers match the audience and stay cold.** Each one knows, believes and is situated as the profile
   says, is **fresh every round**, and sees **only the profile, the Check and the draft**: never the brief,
   the principles, the writer's notes, earlier drafts or other reports. Never role-play a reader yourself:
   you have seen the brief. When more than one model is available, at least one reader runs on a weaker one.
   If it fails something stronger readers manage, the text relies on reader intelligence to close a gap.
5. **The user's reading is the real test.** Their annotations and questions update the profile and the doc.

Everything else is your call: form, length within the time budget, md vs html, how many readers.

## Where things go

`ROOT` is the git root (`git rev-parse --show-toplevel`), else cwd. `<topic>` is a lowercase hyphenated slug.

- Document: `ROOT/.explainer/<topic>.md`; `.html` when a diagram or interaction carries the explanation.
- Folder mode, only for assets or a series: `ROOT/.explainer/<topic>/` with `index.md|html` or `01-<part>.md`,
  `02-…`, plus assets.
- Profile `<topic>.profile.md`, brief and writer notes `<topic>.notes.md` beside the doc (inside the folder in
  folder mode).
- The first time you create `.explainer/` in a git repo where it isn't ignored, ask once whether to add it to
  `.git/info/exclude`. Profiles describe people.

**Existing topic:** read the profile and the doc, ask what changed, move items they now use alone from edge to
known, and rewrite without the scaffolding for those items.

## 1. Intent

Restate in one or two lines, in your own words, what the reader should be able to understand, do or decide
afterwards, and for whom (after pstack's `in-your-own-words`). If the user corrects it, that correction is the
intent.

## 2. Hints

Before asking anything, read the memory already in context (role, expertise), other profiles in
`.explainer/`, project rules (CLAUDE.md, AGENTS.md) and the code or docs the topic is about. Record what they
suggest as guesses.

## 3. Probe

One AskUserQuestion round, at most 4 questions, covering only what the hints leave open:
- Who is it for: you, or someone else (role, what they do day to day)?
- What will you or they *do* with it?
- What nearby things do you or they already use?
- Time budget: 5-minute skim, 20-minute read, or work through it?

Then one **dynamic probe** in chat, on the concept you guess sits at the edge:
1. Give a small task: "What would you do first to …?" or "What do you expect this to print, and why?"
2. If they're stuck or off, give **one hint** (a cue, not the answer) and ask again.
3. Place them: right alone → known; right after the hint → edge; still stuck → beyond (probe one step back,
   once).

Never say "wrong". Say what their answer tells you about where to start. If they say "just write it", skip the
probe and record `source: hints-only`.

When the reader isn't the user you can't probe them. Ask for evidence (what they build, read, decide), not
"how expert are they?": experts misjudge novices. For a mixed audience, write for the lowest level and open
with "Already know X? Skip to §N."

## 4. Profile

```md
audience: … | goal: … | time: … | register: expert | practitioner | newcomer
source: probed | hints-only
known: [terms and ideas they use alone]
edge: [right with a nudge: teach these]
beyond: [out of reach: bridge or defer]
probe: task / their answer, verbatim / hint given / placement
believes: [first-person beliefs, misconceptions included, never labelled wrong]
situation: [time, pressure, role]
```

If this is new information about the user, offer once to save a `user` memory about their level in this
domain.

## 5. Research (code or a system)

When the topic is code, a system or a design, find out before writing (after pstack's `teach`, `how`, `why`):
- **How it works:** a read-only subagent explores the code and writes an architectural account a senior
  engineer new to the area could work from.
- **Why it is that way:** read the commits, PRs and docs that introduced it and each later change. Cite what
  the authors wrote, mark your own inferences as inferences, and say what the record does not answer.

Other topics: primary sources, until you could answer follow-up questions several levels deep.

## 6. Map and form

List the concepts the topic needs, in prerequisite order, and tag each one from the profile.
- More than about 4 edge items: split into a series, or ask which to cover first.
- An edge item that rests on a beyond item: teach the prerequisite first, or move the item to beyond.

Pick one **mode** per document (Diátaxis): tutorial (learning by doing), how-to (steps to a goal),
reference (facts for lookup) or explanation (understanding and why). Split and link instead of mixing.

## 7. Draft

Write the brief (intent, mode, map with tags, sources, constraints) into the notes file and spawn the writer
(`agents/author.md`). It produces the draft plus notes with `## Expected takeaways`, the yardstick. It follows
these rules:

- **Open** with one line on what the reader will be able to do, then an anchor in `known`. For newcomers, next
  name the main parts in one line each, before explaining how they work.
- **One edge concept per section**, in prerequisite order:
  - *Newcomer or practitioner:* worked example; a "why does this step follow?" prompt; faded example with the
    last steps left to the reader; one check question.
  - *Expert:* claim, minimal example or code, edge cases and pitfalls, one check problem. No walkthroughs.
  - Every section names the common mistake (always any listed under `believes`) and ties back to the goal.
- **Fade:** later sections hand more of the work to the reader.
- **Diagrams build up:** for three or more moving parts, a short series where each diagram redraws the last
  and adds one part, not one all-at-once picture.
- **Terms:** known bare; edge get one plain sentence at first use; beyond avoided. For newcomers use *fewer*
  terms; defining them is not enough.
- **Answers** to check questions go in `<details>` (html) or a final `## Answers` section.
- **End** with `## Where this leads next`: the 1–3 items now in reach, and "mark anywhere you got lost".
- **Style:** `references/style.md`, applied before handing over.

## 8. Cold read (max 3 rounds)

1. Turn the intent into a concrete **Check**: what the reader should be able to restate, do or decide.
2. Spawn readers (`agents/validator.md`) with their role line, the Check, the profile and the draft path. Give
   them nothing else. One reader is enough for a short doc for the user; use more, in different roles, when the
   audience is mixed or the stakes are high.
3. Synthesize: compare reports against Expected takeaways and give the writer one deduplicated feedback
   document: blocking findings, where readers stalled, guessed or got it wrong (quoted), in-scope questions left
   open, out-of-scope questions to point elsewhere, what readers valued and must keep, and from round two
   whether earlier issues are fixed. Never pass raw reports on.
4. Revise and re-test with fresh readers until every reader's verdict is `clean` or round 3 is done. Reject a
   finding only if it contradicts the profile.

After round 3, list unresolved blocking findings in a `## Known gaps` section at the end of the doc.

## 9. Deliver

- Hand the doc to the `herdr-peruse:peruse` skill. It owns display and annotation.
- An HTML doc, or outside Herdr: give the path, and offer to open HTML with the `terminal-browser` skill.
- Material for someone else: also say what was tested, how readers did, and what remains open.

Treat the user's annotations as diagnosis: "lost here" → move the item to beyond or teach it earlier; "knew
this" → move it to known and cut its scaffold. Update the profile, revise, and re-review if anything changed
materially.

Report in two lines: the path, how many review rounds ran and findings were fixed, and anything in Known gaps.
Never end with a summary of the topic.
