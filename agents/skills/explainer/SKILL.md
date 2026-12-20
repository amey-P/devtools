---
name: explainer
description: "Write one piece of material that makes a particular reader understand, do or decide something: an explanation, tutorial, how-to, runbook, proposal or code walkthrough, for the user or for someone else. Use for \"explain X (to Y)\", \"help me understand X\", \"get me up to speed on X\", \"write a doc / tutorial for Y\". Not for sustained study with a course and spaced review (autodidact)."
---

# Explainer

Goal: material that *this* reader can use to understand, do or decide what they need, with nothing they
already know and nothing out of their reach. Failure looks like an expert wading through definitions, a
newcomer stopped by an undefined term, or a document that reads well but leaves the reader unable to act.

Two facts shape the method. Writers can't see past their own knowledge (the curse of knowledge), so the draft
is tested on stand-ins for the reader before the user sees it. And a model asked to play a novice drifts back
to expert reasoning, so the stand-ins work from an explicit profile and must show they can do the task, not
say they understood.

## Fixed parts

1. **Know the reader before drafting.** Write a profile: what they will do with the material, their time, and
   each concept the topic needs tagged *known* (use it bare), *edge* (teach it) or *beyond* (a one-line bridge
   or a pointer). Guesses from memory or old files stay guesses until the user confirms them or a small probe
   settles them: give a task at the suspected edge, and one hint if they're stuck. When the reader isn't the
   user, ask for evidence of what they build, read or decide, not "how expert are they?".
2. **Cold readers stay cold.** Each round uses fresh readers who see only their profile, the Check, and a copy
   of the draft with answers to its exercises removed. Not the brief, your research, earlier drafts or other
   reports, and no project context, memory, skills, tools or web. Launch them with whatever the harness offers
   (the `herdr-core` skill inside Herdr, else the native subagent tool or a headless CLI with context and tools
   disabled; check its `--help`). If you can't get that isolation, say so instead of simulating a reader
   yourself: you have seen the brief. When several models are available, put one reader on a weaker one; if it
   fails where stronger readers pass, the text is leaning on reader intelligence.
3. **The test is the reader's task.** Turn the intent into a Check the reader must perform (restate, predict,
   decide, carry out a step). A finding is blocking when a reader can't do the Check or is misled; a term a
   reader merely might not know is a question about the profile, not a defect.
4. **The user's reading is the final test.** Their annotations update the profile: "lost here" moves an item
   toward beyond or earlier; "knew this" moves it to known and its scaffold goes.

Everything else is your call: form, length, how many readers and rounds, how much to probe.

## How it usually goes

- **Intent.** Restate in a line what the reader should be able to do afterwards. A correction from the user
  is the intent.
- **Research.** For code or a system, find out how it works (a read-only exploration) and why it is that way
  (the commits, PRs and docs that introduced it; mark inferences as inferences). Hand the writer what you
  verified, not a reading list.
- **Form.** One Diátaxis mode per document: tutorial, how-to, reference or explanation. Teaching scaffolds
  (worked then faded examples, check questions, naming the common mistake) belong where the reader is
  learning an edge concept; a reference or a runbook under time pressure wants none of them. Experts get
  claims, minimal examples and pitfalls, not walkthroughs. For many moving parts, a short series of diagrams
  that each add one part beats one diagram of everything.
- **Draft.** A writer subagent (`agents/author.md`) gets the brief: intent, profile, mode, verified research
  and constraints. Its notes carry the expected takeaways, which you compare reader reports against.
- **Cold read** with readers built from `agents/validator.md`, one per audience role, each with a complete
  profile for that role (an expert reviewer's profile lists what experts know). Give the writer one
  deduplicated synthesis, never raw reports. Stop when no reader has a blocking finding or further rounds stop
  helping; list anything unresolved under `## Known gaps` in the document.
- **Deliver.** Hand it to the `herdr-peruse:peruse` skill for reading and annotation, or give the path outside
  Herdr. For material meant for someone else, say what was tested and what remains open.

## Where things go

`ROOT/.explainer/<topic>.md` (`.html` when a diagram or interaction carries it), with `<topic>.profile.md` and
`<topic>.notes.md` beside it; a folder `ROOT/.explainer/<topic>/` for a series or assets. `ROOT` is the git
root, else the working directory. Profiles describe people: the first time you create `.explainer/` in a repo
where it isn't ignored, ask whether to add it to `.git/info/exclude`. For an existing topic, read the profile
and the document first and ask what changed.
