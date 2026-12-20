---
name: effective-ml
description: "Use when designing, reviewing or auditing Rust types, enums, constructors, module APIs, error handling or a crate's data model: making illegal states unrepresentable, branding primitives, parsing at edges, checking claimed laws."
---

# Effective ML, for Rust

Goal: Rust code that a reviewer can trust by reading, because the compiler rules out the bugs that matter.
The principles live in `lenses/`. Read a lens file only when a step below calls for it. Every script prints
its own usage. `SKILL_DIR` is this folder's absolute path. Pass it to every subagent.

## Lenses

| Lens | Question | Principles |
|---|---|---|
| **S** `lenses/shape.md` | Can a type hold a value the domain forbids? | S1 illegal states · S2 model the domain · S3 exhaustive matches · S4 brand primitives · S5 units · S6 smart constructors · S7 refinement · S8 typestate/typed keys · S9 sealed traits |
| **I** `lenses/surface.md` | Can a reader trust the API and its edges without reading the body? | I1 readers over writers · I2 uniform interfaces · I3 few open modules · I4 reader load · I5 each fact once · I6 parse don't validate · I7 pure core · I8 authoritative schema · I9 anti-corruption layer |
| **B** `lenses/behaviour.md` | Do operations fail visibly, converge, and obey the laws they claim? | B1 obvious errors · B2 local vs shared mutation · B3 idempotence · B4 separate before serializing · B5 claimed laws checked · B6 behaviour not implementation |
| **R** `lenses/restraint.md` | Is the cure worse than the disease? (the brake; the arbiter applies it) | R1 no type-hackery · R2 subtract first · R3 migrate then delete · R4 lints over prose |

Lesson 1 (readers) is the reason for all of them. R is the brake on everything.

## Protocol

Modes: **review** a diff, **audit** a crate, or **design** a new model from a spec. Run from the workspace root.

**0. Scope**

```sh
node $SKILL_DIR/scripts/scope.mjs --diff [<base>] | --crate <name> | --path <p>   # → crates + files
RUN=target/effective-ml/$(date +%Y%m%d-%H%M); mkdir -p $RUN
```

Design mode: first write the draft types into the crate as a real module that compiles, so the same tools can
read them.

**1. Gather** (once per crate in scope)

```sh
node $SKILL_DIR/scripts/model.mjs  --crate <name> --out $RUN/model.json
node $SKILL_DIR/scripts/smells.mjs <crate-dir> --model $RUN/model.json --out $RUN/smells.jsonl   # --no-clippy if the build is broken
for L in S I B R; do jq -c "select(.lens==\"$L\")" $RUN/smells.jsonl > $RUN/smells-$L.jsonl; done
```

**2. Map and study.** Draw the model, show it, and write down what it claims.

```sh
node $SKILL_DIR/scripts/graph.mjs $RUN/model.json --out $RUN/graph             # whole crate
node $SKILL_DIR/scripts/graph.mjs $RUN/model.json --out $RUN/graph-focus --focus A,B --depth 2
```

- Show `$RUN/graph/index.md` to the user. In Herdr use the `herdr-peruse:peruse` skill. Otherwise use
  `terminal-browser`, or paste the Mermaid block that matters into chat.
- Study the graph before reading any source. `types.mmd` shows what composes what. `enums.mmd` shows which
  state carries which data. In `primitives.mmd`, fan-in shows one primitive carrying several meanings.
- Write `$RUN/invariants.md`, one row per rule the domain imposes. Columns: invariant · stated where
  (doc / spec / user) · enforced by (**type** / **constructor** / **runtime check** / **doc only**) ·
  `file:line`. Seed it from:
  ```sh
  jq -r '.types[]|select(.invariants|length>0)|"\(.name)\t\(.invariants|join(" / "))\t\(.at)"' $RUN/model.json
  ```
- Ask the user now about any invariant the code can't settle. Don't wait until after the fan-out.

**3. Fan out.** Choose the size first.

- **Small** (a diff under about 50 changed lines, or one type): don't spawn anything. Read only the lens
  sections whose ids appear in `smells.jsonl`. Apply `agents/lens.md` yourself, then go to step 4 as your own
  arbiter.
- **Otherwise:** spawn three strong-model subagents in parallel, one each for S, I and B, using whatever
  orchestration you have. Each one's brief is `agents/lens.md` plus:
  `SKILL_DIR`, `RUN`, its lens letter, the scope JSON and any user answers from step 2. Each writes
  `$RUN/lens-<X>.json` and passes `findings.mjs check`.

**4. Arbitrate.**

```sh
node $SKILL_DIR/scripts/findings.mjs check $RUN/lens-*.json
node $SKILL_DIR/scripts/findings.mjs merge $RUN/lens-*.json > $RUN/merged.json
```

Spawn one strong subagent with `agents/arbiter.md` as its brief. It vetoes findings using R1-R4, resolves
conflicts, ranks, and writes `$RUN/final.json` and `$RUN/report.md`. Show the user `report.md` along with a
`graph.mjs --focus` view of the types at the top of the ranking. Put the `questions` from `final.json` to the
user before you change any code.

**5. Design and correct.** Work through the accepted findings in rank order, one at a time:

1. Before the edit:
   ```sh
   node $SKILL_DIR/scripts/graph.mjs $RUN/model.json --out $RUN/before-<id> --focus <Type>
   ```
2. Apply the smallest fix from the finding.
3. Let the compiler list the callers and migrate all of them in the same change (R3):
   ```sh
   cargo check --workspace --message-format short
   ```
4. If the finding names a lint, add it to `[workspace.lints]` (R4).
5. Rebuild the model and redraw the same focus to show the before and after:
   ```sh
   node $SKILL_DIR/scripts/model.mjs --crate <name> --out $RUN/after/model.json
   node $SKILL_DIR/scripts/graph.mjs $RUN/after/model.json --out $RUN/after-<id> --focus <Type>
   ```

Design mode repeats steps 1-5 on the draft until no finding is `blocking`.

**6. Verify.**

```sh
cargo check --workspace && cargo clippy --workspace --all-targets && cargo test --workspace
node $SKILL_DIR/scripts/smells.mjs <crate-dir> --model $RUN/after/model.json --out $RUN/after/smells.jsonl
node $SKILL_DIR/scripts/findings.mjs diff $RUN/smells.jsonl $RUN/after/smells.jsonl --findings $RUN/final.json
```

Done when `diff` exits 0, which means no new smells and no blocking finding still open, and every
"check by hand" finding has been checked. Report closed, open and deferred findings with `file:line`.

## Reporting a finding outside the protocol

When the user asks a quick question rather than for a review, give the principle id, the evidence
(`file:line`), the concrete bad outcome, and the smallest fix. Read only the lens file that holds that id.

## Scripts

| Script | Does |
|---|---|
| `scope.mjs` | diff, crate or path → `{crates, files}` |
| `model.mjs` | rustdoc JSON (stable Rust, `RUSTC_BOOTSTRAP=1`) → `model.json`: types, fields with visibility, variants, derives and impls, constructors, invariant and law lines from docs, fns, edges |
| `graph.mjs` | `model.json` → `types.mmd`, `enums.mmd`, `primitives.mmd` and `index.md` (diagrams plus a fact table) |
| `smells.mjs` | model-, clippy- and lint-config detectors → JSONL leads tagged with principle ids |
| `findings.mjs` | `check`, `merge`, `report`, and `diff` between runs, against `references/findings.schema.json` |

Tests: `node --test $SKILL_DIR/scripts/test/`. Sources and attribution: `references/sources.md`.
