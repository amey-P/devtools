# Runtime: subagents, isolation and models

## Finding a mechanism

In order of preference:

1. **herdr-core (`hc`)** when inside Herdr (`HC_TERMINAL_ID` set) and the `herdr-core` skill is available:
   load it and use its sub-agent commands; it supports model choice and keeps the agents visible to the user.
2. **The host's native subagent tool**, e.g. Claude Code's `Agent` tool with a `model` override.
3. **A headless CLI on PATH** that can disable tools and context (`claude -p`, `pi --print`): check
   `command -v` and `--help`. A separate process with tools disabled gives the strongest isolation.

If none exists, tell the user. Never simulate a cold learner yourself; you have seen the key.

## Who gets what

| Agent | Persona | Gets | Tools |
|---|---|---|---|
| researcher | `agents/researcher.md` | topic, profile, contract, constraints, research brief | web research, read, write |
| designer | `agents/designer.md` | contract, profile, `sources.md`, `build/research-*.md`, `references/principles.md`, `references/quizzes-and-cards.md` | read, research, write |
| author | `agents/author.md` | brief, map entry, current `progress.md`, verified sources/excerpts, `cards.md`, synthesized feedback, references | read, research, write |
| cold learner | `agents/learner.md` | profile at that point, one lesson (including reading packet), starter cards, role line; never the key | none, or read-only on exactly the supplied files |

## Isolation contract for cold learners

- A **fresh agent every run**. Never resume one: a learner who has seen an earlier draft is no longer cold.
- Inputs are only the persona, the role line, the learner profile, the lesson (with its reading packet) and
  the starter cards. Never the quiz key, notes, map, brief, research notes, other reports or questions.
- The cold learner must be able to reach the checks from the reading packet alone. The starter cards are
  included so card ambiguity is caught; they must not reveal quiz answers that the reading does not support
  (the author writes cards and quiz separately for that reason).
- Switch off project context, memory, skills, MCP and web wherever the mechanism allows. The vault's
  `AGENTS.md` and the course folder must not be readable by a learner if you can prevent it: inline the
  inputs.
- Prefer inlining all inputs. Otherwise give the three paths with: *"Read exactly these files and nothing
  else. Use no other tools."* Use a temp directory outside the vault for the files when possible.
- Run learners in parallel in the background and wait for completion rather than polling. If a run produces
  nothing, fix the cause and re-run. Never hand-write a report.

## Models

- Strong model for researcher, designer and author.
- At least one cold learner on the **weakest available model** (Haiku-class floor); a second learner on a
  stronger or different-family model distinguishes a lesson defect from a floor effect. If only one model is
  available, carry on and say so.
- Validation is proportional to risk: always validate a new lesson or one with substantive changes; default
  cap two rounds; do not re-test untouched source packets/excerpts when only unrelated metadata changes.

## Example prompts (check flags against `--help`)

**Claude Code `Agent` tool**

```
Agent(description="Cold learner L03", model="haiku",
      prompt="<agents/learner.md contents>\n\nYour role: <role>\n\n=== learner profile ===\n<profile>\n\n=== lesson (including reading packet) ===\n<lesson>\n\n=== starter cards ===\n<cards>\n\nWork the lesson: read, study cards, answer the quiz from memory, then write your report.")
```

**`claude -p` (separate process, tools off)**

```bash
claude -p --model haiku --tools "" --strict-mcp-config --disable-slash-commands --no-session-persistence \
  --system-prompt "$(cat "$SKILL/agents/learner.md")" \
  "Your role: $ROLE
=== learner profile ===
$(cat "$PROFILE")
=== lesson (including reading packet) ===
$(cat "$LESSON")
=== starter cards ===
$(cat "$CARDS")" </dev/null > "$REPORT"
```

Run it from an empty temp directory so no project instructions load. Save untouched reports as
`build/NN-rK-<role>.md`. For the researcher/designer/author, put the persona in a system prompt or the
launch prompt and write outputs under `build/` or the course directory named in the brief.
