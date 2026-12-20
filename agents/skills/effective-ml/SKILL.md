---
name: effective-ml
description: "Use when reviewing a Rust diff, auditing a crate's types, or designing a new data model from a spec; when the user asks whether a type can hold an invalid value, whether to brand a primitive, or how to model states, errors or constructors."
---

# Effective ML, for Rust

Goal: Rust code a reviewer can trust by reading, because the compiler rules out the bugs that matter.
`SKILL_DIR` is this folder's absolute path. Every script prints its usage. You orchestrate. Subagents do all
of the reviewing.

| Lens | Question | Principles |
|---|---|---|
| **S** `lenses/shape.md` | Can a type hold a value the domain forbids? | S1 illegal states · S2 model the domain · S3 exhaustive matches · S4 brand primitives · S5 units · S6 smart constructors · S7 refinement · S8 typestate/typed keys · S9 sealed traits |
| **I** `lenses/surface.md` | Can a reader trust the API and its edges without reading the body? | I1 readers over writers · I2 uniform interfaces · I3 few open modules · I4 reader load · I5 each fact once · I6 parse don't validate · I7 pure core · I8 authoritative schema · I9 anti-corruption layer |
| **B** `lenses/behaviour.md` | Do operations fail visibly, converge, and obey the laws they claim? | B1 obvious errors · B2 local vs shared mutation · B3 idempotence · B4 separate before serializing · B5 claimed laws checked · B6 behaviour not implementation |
| **R** `lenses/restraint.md` | Is the cure worse than the disease? (the arbiter's brake) | R1 no type-hackery · R2 subtract first · R3 migrate then delete · R4 lints over prose |

## Protocol

Modes: **review** a diff, **audit** a crate, **design** from a spec. In design mode, first write the draft
types as a real module that compiles. Run from the workspace root.

**1. Gather and map**

```sh
node $SKILL_DIR/scripts/gather.mjs --diff [<base>] | --crate <name> | --path <p> | --workspace   # [--no-clippy] if the build is broken; [--vendor <crate>] names the crate wrapping a vendor SDK (its edges count as vendor leaks)
```

Show the printed `explorer:` page with `terminal-browser open <it> --split right`, or `open <it>` where the
terminal can't show graphics (Herdr). It opens on the workspace (`#at=w`): one box per crate, laid out with the
foundations at the bottom, one edge per crate pair stroked by its count, vendor leaks in their own colour, and
charts beside it (primitives by crate, enum wildcard matches). Click a crate for `#at=c:<crate>` (its folders
open, files closed, neighbour crates as dashed stubs with link counts), a file for `#at=f:<file>`, a type for
`#at=t:<type>` (the type at the centre, holders left by depth, held types right). The breadcrumb goes back up;
Esc or `-` steps up one level. Search (`/`) finds types, files and folders; the crates popover holds the crate
checkboxes and filters. Link a view with `#at=t:Type&depth=2` or `#at=c:norma`. Agents drive it through
`window.explorer` (`go("w" | "c:<crate>" | "f:<file>" | "t:<type>")`, `select`, `open`, `close`, `setBudget`, `view()`).

Study `$RUN/graph/facts.md` before reading any source. Write `$RUN/invariants.md` with one row per domain
rule: invariant · stated where · enforced by (type / constructor / runtime check / doc only) · `file:line`.
Seed it with
`jq -r '.types[]|select(.invariants|length>0)|"\(.name)\t\(.invariants|join(" / "))\t\(.at)"' $RUN/model.json`.
Ask the user now about any invariant the code can't settle.

**2. Review (subagents only).** Whatever the size, never apply a lens yourself. Spawn three strong-model
subagents in parallel, one each for S, I and B. Each brief is `agents/lens.md` plus `SKILL_DIR`, `RUN`, the
lens letter, `$RUN/scope.json` and the user's answers. Each writes `$RUN/lens-<X>.json`. Then run:

```sh
node $SKILL_DIR/scripts/findings.mjs check $RUN/lens-*.json && node $SKILL_DIR/scripts/findings.mjs merge $RUN/lens-*.json > $RUN/merged.json
```

Then spawn one strong subagent with `agents/arbiter.md` as its brief. It writes `$RUN/final.json` and
`$RUN/report.md`.

**3. Show and ask**

```sh
node $SKILL_DIR/scripts/graph.mjs $RUN/model.json --out $RUN/graph --smells $RUN/smells.jsonl --findings $RUN/final.json
```

Reload the explorer: findings now sit on their types, ranked in the side panel. Summarise `report.md` and ask
the `questions` from `final.json` before you change any code.

**4. Fix and verify.** Work through the accepted findings in rank order. For each one, apply the smallest fix,
run `cargo check --workspace` and migrate every caller it reports in the same change (R3), and add any named
lint to `[workspace.lints]` (R4). Design mode repeats steps 1-4 until no finding is `blocking`. Then run:

```sh
cargo check --workspace && cargo clippy --workspace --all-targets && cargo test --workspace
node $SKILL_DIR/scripts/gather.mjs <same scope> --run $RUN/after
node $SKILL_DIR/scripts/findings.mjs diff $RUN/smells.jsonl $RUN/after/smells.jsonl --findings $RUN/final.json
node $SKILL_DIR/scripts/graph.mjs $RUN/after/model.json --out $RUN/after/graph --before $RUN/model.json --findings $RUN/final.json
```

Show the last explorer (types added, changed and removed are marked). Done when `diff` exits 0 and every "check
by hand" finding has been checked. Report closed, open and deferred findings with `file:line`.

**Quick question** (no review asked for): spawn one lens subagent for the lens that holds the principle. Answer
with the principle id, `file:line`, the concrete bad outcome and the smallest fix.

## Scripts

`gather` (scope → model → smells → graph) · `scope` · `model` (rustdoc JSON → `model.json`) · `smells` (JSONL
leads) · `graph` (`explorer.html` + `facts.md`) · `findings` (check, merge, report, diff). The page is D3 + ELK
(`assets/vendor/`) and one ES module per job in `assets/explorer/` (tree, disclose, edges, layout, scene,
render, charts, views/*: types for the type tree, crates for the workspace, ego for a type), inlined by `graph`. Tests: `node --test $SKILL_DIR/scripts/test/`. Sources:
`references/sources.md`.
