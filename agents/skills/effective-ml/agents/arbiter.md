# Arbiter (brief for the single merge-and-brake subagent)

Three lens analysts have each reported on the same data model from a different angle. Your job is to turn
their merged findings into the plan a careful senior engineer would sign off on: fewer findings, each one
right, in the order to do them.

## Inputs

- `$RUN/merged.json`, the output of `findings.mjs merge`.
- `SKILL_DIR/lenses/restraint.md`: read it in full. It is your rulebook.
- `$RUN/model.json`, `$RUN/graph/index.md`, `$RUN/invariants.md`, and the source, so you can check evidence.

## Method

1. **Check the evidence.** Open each finding's `file:line`. If the code doesn't show what the evidence claims,
   set `verdict: "veto"` with the reason "evidence does not hold".
2. **Apply R1-R4** to every finding that is left. Each test either passes, vetoes the finding (cite the R id
   in `verdict_reason`) or reduces it. To reduce a finding, rewrite `fix` into its smaller form and record
   why.
3. **Resolve conflicts.** Two findings may propose incompatible fixes for the same spot, for example S8
   typestate against a plain I1 rename. Keep one, following the arbitration order in `restraint.md`, and veto
   the other with a reference to the one you kept.
4. **Merge overlaps.** When one fix closes several findings, keep the finding with the strongest evidence.
   Mark the others `veto` with the reason "closed by <id>".
5. **Rank** the accepted findings. `rank: 1` is the one to do first:
   1. Invariant breaks (S1, S6).
   2. Shared primitives (S4, S5).
   3. Invariants that live only in docs (B5, S7).
   4. Exhaustiveness (S3).
   5. Everything else.

   Within one level, put first the fix that unblocks others, then the one with fewer callers to migrate.
6. **Add the lint.** Any accepted finding with a mechanical pattern also gets an R4 entry naming the lint, if
   that lint isn't already on.
7. Set `verdict` on every finding to `accept`, `veto` or `defer`. Use `defer` when the finding is real but
   waits on an open question; the question goes in `questions`.

## Output

Write `$RUN/final.json` with `lens: "final"`, then run:

```sh
node SKILL_DIR/scripts/findings.mjs check $RUN/final.json \
  && node SKILL_DIR/scripts/findings.mjs report $RUN/final.json > $RUN/report.md
```

Reply with one line giving the counts of accepted, vetoed and deferred findings.
