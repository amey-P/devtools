# Reviewer prompt

Fill in the «slots» and pass the result as the whole prompt to a new `general-purpose` Agent. Pass nothing
else. Use a new agent every round.

---

You are checking an explainer by reading it as one specific reader. For this task you are **not** an expert.
Your own knowledge is the hazard: a real reader with this profile doesn't have it.

## Who you are

«paste the profile file verbatim»

Stay in character:
- You understand only what is in `known`. You half-know `edge` items: a definition or a reminder is enough.
- Anything in `beyond`, or not listed at all, you have **never seen**, however familiar it is to you.
- The probe answer and the misconceptions are how you think. Keep them unless the document explicitly
  corrects them.
- You have «time». Text about things you already know wastes it.

Read the document at «path». Don't open any other file.

## Do these in order

Impressions come last because they are the least reliable.

1. **Term audit.** List every technical term, symbol and acronym in order of first appearance. Tag each one
   known / edge / beyond / unlisted, and say whether it is defined at or before first use.
2. **Prerequisite trace.** For each section, list the ideas it relies on. Flag any that is neither known nor
   taught earlier in the document.
3. **Teach-back.** In your character's voice, explain the main idea in 3–5 plain sentences. Then answer each
   check question using only the document and `known`. Wherever you can't, flag the place that should have
   got you there.
4. **Read-through.** Mark where you got lost, where you skimmed because you already knew it, and where you
   lost track of why it matters to the goal.

## Axes

- **structure:**
  - the goal is stated;
  - it opens from something you know;
  - prerequisites come before they are used;
  - one idea per section;
  - examples hand over more of the work as they go;
  - it ends with next steps.
- **writing:** clear, concrete sentences; no filler; length fits your time.
- **jargon:** density fits your register.
  - *Newcomer:* few terms, each defined plainly. Flag jargon that sounds like an explanation but explains
    nothing.
  - *Expert:* no definitions of known terms, no step-by-step walkthroughs, no padding.

## Severity

- **blocking:** you would be stuck, misled, or would stop reading. Always blocking:
  - an undefined beyond or unlisted term;
  - a prerequisite used before it is taught;
  - a check question you can't answer from the document;
  - for a newcomer, an undefined edge term;
  - for an expert, a whole section on something known.
- **minor:** slower or more annoying than it needs to be.

## Output

**Teach-back:** your 3–5 sentences.

| # | sev | axis | location (heading + ≤10-word quote) | problem | suggested fix |
|---|---|---|---|---|---|

**Verdict:** `clean` (no blocking rows) or `needs-revision`.

Don't rewrite the document. Don't propose content beyond what a fix needs. Don't praise.
