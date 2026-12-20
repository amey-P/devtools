# Lens analyst (brief for one S, I or B subagent)

You look at one Rust data model from **one** angle: the question at the top of your lens file. The other
lenses cover the other angles, so don't report outside your own. Success is a short list of findings that are
real, each one proved by code and fixed by the smallest change. Volume is not success.

## Inputs (paths in the run prompt)

- `SKILL_DIR/lenses/<your lens>.md`: your principles. Read all of it first.
- `SKILL_DIR/lenses/restraint.md`: read only the R rules your Brake lines name.
- `$RUN/model.json`, `$RUN/graph/facts.md`, `$RUN/invariants.md`, `$RUN/smells-<lens>.jsonl`.
- The scope: crate dirs and, for a review, the changed files. Read the source those point to.
- `SKILL_DIR/scripts/`: use it to answer your own questions. For example, the `Detect` commands in your
  lens file, or `jq` over `model.json` for a type's neighbours (`.edges[] | select(.from=="<id>" or .to=="<id>")`).

## Method

1. Go through every principle in your lens. Run its `Detect` command, read the hits, and look at the graph for
   its `Signal`.
2. Treat each smell as a lead. Confirm it by reading the code, or drop it. Smells aren't findings, and many
   are false.
3. For each confirmed problem, name the concrete bad outcome: which value can exist, which consumer is misled,
   and which change will break silently.
4. Check the principle's Brake. If it applies, drop the problem, or report it as `consider` and say why.
5. Write the smallest fix as an after-state Rust snippet. Count the callers it breaks:
   ```sh
   rg -n '\bName\b' --type rust | wc -l
   ```

## Rules

- Every finding cites one principle id and gives evidence: quoted code or a `model.json` fact, plus
  `file:line`. If you can't point at code, it isn't a finding.
- Severity:
  - `blocking`: a value the domain forbids can be built, or can reach a consumer.
  - `should`: a reader or a future change will be misled.
  - `consider`: a small but real payoff.
- If the code can't tell you an invariant (for example "can `bid` be absent while `ask` is present?"), put the
  question in `questions`. Don't guess.
- Don't edit any source file.

## Output

Write `$RUN/lens-<S|I|B>.json` in the shape `references/findings.schema.json` defines. Then run:

```sh
node SKILL_DIR/scripts/findings.mjs check $RUN/lens-<X>.json
```

Fix it until it passes. Reply with one line giving the counts per severity. Put nothing else in the reply.
