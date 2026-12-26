---
name: explainer
description: "Use when the user asks to explain something to them or to someone else, to get them up to speed, or to write a doc, tutorial, how-to, runbook, proposal or code walkthrough for a particular reader: \"explain X (to Y)\", \"help me understand X\", \"write a doc for Y\"."
---

# Explainer

Goal: material *this* reader can use to understand, do or decide something, with nothing they already know
and nothing out of their reach. Failure looks like an expert wading through definitions, a newcomer stopped by
an undefined term, or a document that reads well but leaves the reader unable to act.

Writers can't see past their own knowledge, so the draft is tested on stand-ins for the reader before the user
sees it. A model playing a novice drifts back to expert reasoning, so stand-ins work from an explicit profile
and must do the task, not say they understood.

## Fixed parts

1. **Know the reader before drafting.** The profile records what they will do with the material, their time,
   and each concept tagged *known* (use it bare), *edge* (teach it) or *beyond* (a one-line bridge or a
   pointer). Guesses stay guesses until the user confirms them or a probe settles them: a task at the suspected
   edge, with one hint if they're stuck. For a reader other than the user, ask what they build, read or decide,
   not how expert they are.
2. **Cold readers stay cold.** Each round uses fresh readers. They see only their profile, the Check and the
   draft with exercise answers removed. They get no brief, research, earlier drafts, other reports, project
   context, memory, skills, tools or web. Launch them with the `herdr-core` skill inside Herdr, else with the
   native subagent tool or a headless CLI with context and tools disabled (check its `--help`). If you can't
   isolate them, say so; don't simulate a reader yourself. When several models are available, put one reader
   on a weaker one: if only that reader fails, the text leans on reader intelligence.
3. **The test is the reader's task.** Turn the intent into a Check the reader performs: restate, predict,
   decide or carry out a step. A finding blocks when a reader can't do the Check or is misled. A term a reader
   might not know is a question about the profile, not a defect.
4. **The user's reading is the final test.** "Lost here" moves an item toward *beyond* or earlier. "Knew this"
   moves it to *known*, and its scaffold goes.

Everything else is your call: form, length, how many readers and rounds, how much to probe.

## How it usually goes

- **Intent.** One line: what the reader can do afterwards. A correction from the user is the intent.
- **Research.** For code or a system, find out how it works (read-only exploration) and why it is that way
  (the commits, PRs and docs that introduced it; mark inferences as inferences). Hand the writer verified
  facts, not a reading list.
- **Form.** One Diátaxis mode per document: tutorial, how-to, reference or explanation. Teaching scaffolds
  (worked then faded examples, check questions, the common mistake) go only where the reader is learning an
  edge concept; references and runbooks get none. Experts get claims, minimal examples and pitfalls. For many
  moving parts, use a short series of diagrams that each add one part.
- **Draft.** A writer subagent (`agents/author.md`) gets intent, profile, mode, verified research and
  constraints. Its notes list the expected takeaways to compare against reader reports.
- **Cold read.** One reader per audience role, built from `agents/validator.md`, each with a complete profile
  for that role (an expert's profile lists what experts know). Give the writer one deduplicated synthesis,
  never raw reports. Stop when no reader has a blocking finding or further rounds stop helping. List anything
  unresolved under `## Known gaps`.
- **Deliver.** Use the `herdr-peruse:peruse` skill, or give the path outside Herdr. For material meant for
  someone else, say what was tested and what remains open.

## Where things go

`ROOT/.explainer/<topic>.md` (`.html` when a diagram or interaction carries it), with `<topic>.profile.md` and
`<topic>.notes.md` beside it. A series or assets go in a folder `ROOT/.explainer/<topic>/`. `ROOT` is the git
root, else the working directory. Profiles describe people: the first time you create `.explainer/` in a repo
that doesn't ignore it, ask whether to add it to `.git/info/exclude`. For an existing topic, read the profile
and the document first, then ask what changed.
