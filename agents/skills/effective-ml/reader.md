# Reader: typed-design principles from every skill on this machine

Every principle about types, domain modelling and static checking found in the skills installed here, grouped under Minsky's nine Effective ML lessons. Each entry says what the source skill says, condensed but faithful, and names the skill. Where two skills disagree, a **Conflict** line says which one wins and why.

**Sources (all read 2026-12-20).**

| Skill | Path |
| --- | --- |
| effective-ml | `~/.claude/skills/effective-ml/SKILL.md` |
| principle-type-system-discipline | `~/.claude/plugins/cache/cursor-plugins/pstack/0.15.51/skills/principle-type-system-discipline/SKILL.md` |
| principle-model-the-domain | `…/pstack/0.15.51/skills/principle-model-the-domain/SKILL.md` |
| principle-boundary-discipline | `…/pstack/0.15.51/skills/principle-boundary-discipline/SKILL.md` |
| principle-minimize-reader-load | `…/pstack/0.15.51/skills/principle-minimize-reader-load/SKILL.md` |
| principle-encode-lessons-in-structure | `…/pstack/0.15.51/skills/principle-encode-lessons-in-structure/SKILL.md` |
| principle-subtract-before-you-add | `…/pstack/0.15.51/skills/principle-subtract-before-you-add/SKILL.md` |
| principle-fix-root-causes | `…/pstack/0.15.51/skills/principle-fix-root-causes/SKILL.md` |
| principle-test-behavior-not-implementation | `…/pstack/0.15.51/skills/principle-test-behavior-not-implementation/SKILL.md` |
| typescript-best-practices | `…/pstack/0.15.51/skills/typescript-best-practices/SKILL.md` |
| create-formal-verification-skill | `…/pstack/0.15.51/skills/create-formal-verification-skill/SKILL.md` |
| poteto-mode (principle index) | `…/pstack/0.15.51/skills/poteto-mode/SKILL.md` |
| rust-production-audit | `~/.claude/plugins/synced/<id>/rust-production-audit/skills/rust-production-audit/SKILL.md` |
| amey-mode | `~/.claude/skills/amey-mode/SKILL.md` |

I left out skills that only mention one of these words in passing (arena, poteto-help, the AWS skills, deep-research), and the trashed copy of rust-production-audit.

---

## 1. Favor readers over writers

- **effective-ml:** code is read far more than it is written. Name types after domain nouns, spell out return types in public APIs, and use `Option`/`Result` you can see instead of sentinel values. Test: can a reviewer tell what is legal from the signature alone?
- **minimize-reader-load:** reader load has two separate axes: layers to trace between question and answer, and hidden or mutable state to hold in your head. Collapse wrappers with one caller and adapters with no second implementation. Shrink state scope: return values over mutation, locals over fields, fields over module state, module state over globals. Derive values instead of keeping copies in sync. Name an invariant once at the boundary, not in every consumer. Test: can a new reader answer "where does X come from?" and "what can change X?" in under 30 seconds?
- **typescript-best-practices:** pass objects, not positional arguments, so the argument order explains itself (skip this on hot paths).
- **amey-mode:** state the reason for every key, field, prefix, option and variant right next to it in the design. Each one needs a consumer you can name.
- **rust-production-audit 5.1:** every public item has a `///` doc comment, and non-trivial items have an example.

## 2. Create uniform interfaces

- **effective-ml:** every type of the same kind exposes the same operations under the same names (OCaml's `Comparable`). In Rust: `Display` + `FromStr` as an exact round trip, `Ord`/`Hash` wherever `Eq` holds, and serde that goes through `FromStr`/`TryFrom`. Generate a family of types from one table so no member drifts.
- **model-the-domain:** use a map, registry or tagged union instead of branching spread across files.
- **type-system-discipline:** derive types from authoritative schemas. When a schema file owns a shape, derive from it instead of writing a parallel type by hand.
- **typescript-best-practices:** reach for `Pick`/`Omit`/`ReturnType`/`typeof` before declaring a new interface. Use the repo's schema library and infer the type from it (`z.infer`) before writing a guard by hand.

## 3. Make illegal states unrepresentable

The point every skill on the list agrees on.

- **effective-ml:** if a combination of fields is never valid, design the type so it can't be built. One variant per state, each carrying exactly the fields that state needs, with no `Option`s. Signs you skipped it: an `Option` that's "always `Some` when kind == X", a `bool` that has to agree with another field, a doc comment saying "must not be NaN".
- **type-system-discipline:** make the compiler reject impossible states, mismatched primitives and unhandled variants. **Brand semantic primitives:** if two arguments share a primitive type but mean different things, give each its own type, validated once when it's created.
- **model-the-domain:** encode the domain in a data structure instead of scattering it across conditionals. The right structure makes invalid states unrepresentable and deletes branches. Use a state machine instead of scattered booleans, a typed model instead of loose parameters, a reducer instead of ad hoc mutation. The sign you skipped it: a feature that grows an if/else chain by one more branch, or a second boolean that must stay in sync with the first.
- **typescript-best-practices:** tagged unions, no bags of optional fields. Branded types, validated once at the boundary, with the brand coming from a check that actually verifies, never from a cast. **Constructive modelling:** build the shape so the illegal value can't be constructed (`[T, ...T[]]` for non-empty, `start` + `duration` for a range), not a runtime guard. **Simplest total type:** keep `T[]` while every operation on it stays total, and strengthen to `NonEmpty<T>` only where the loose type forces `!`, a cast or a "should never happen" throw.
- **rust-production-audit 1.1 / 1.2:** newtype wrappers for primitive domain values, with no raw primitives crossing module boundaries. Enums over boolean flags, sum types over `Option<Option<T>>`.
- **fix-root-causes:** if a state should never exist, a check where it shows up hides the bug. Find what produced it. Guards, retries, swallowed errors and clamped values are the usual ways bugs get hidden.

**Conflict: how much to brand.** rust-production-audit 1.1 says to wrap "all primitive domain values". effective-ml lesson 8, typescript-best-practices "simplest total type" and subtract-before-you-add ("no speculative validators, parsers, or guards beyond what the spec demands") all say to wrap only where the loose type causes a real problem. **Resolution:** wrap a primitive when two meanings already share it, or when it carries an invariant (positive, canonical, in range). Don't wrap one just because it's a primitive. In norma terms: `Strike` and `Scrip` earn it; a loop counter doesn't.

## 4. Code for exhaustiveness

- **effective-ml:** write `match` so that adding a variant breaks the build everywhere the new case needs a decision. No `_ =>` on enums you own. Turn on `clippy::wildcard_enum_match_arm`.
- **type-system-discipline:** handle every variant.
- **typescript-best-practices:** `const _exhaustive: never = x;` in default arms. Prefer narrowing by discriminant switch, then `in`, then `typeof`/`instanceof`, then a user-defined guard, then `as`.
- **rust-production-audit 1.5:** `#[non_exhaustive]` on public enums and structs "where forward compatibility matters". **2.5:** error types detailed enough for callers to branch on, not one opaque catch-all.

**Conflict: `#[non_exhaustive]` vs exhaustiveness.** Outside the defining crate, `#[non_exhaustive]` *forces* a `_ =>` arm, so downstream crates lose exactly the check that lesson 4 asks for. **Resolution:** use `#[non_exhaustive]` only on enums published to consumers you don't control. In a `publish = false` workspace, where every consumer is rebuilt together (like forum), leave it off the enums that consumers `match` on, so a new variant breaks every match that needs updating. (Note: norma currently marks `Key`, `ScripKind`, `Exchange` and the token enums `#[non_exhaustive]`. That's worth revisiting.)

## 5. Open few modules

- **effective-ml:** no `use foo::*` except a well-known prelude (`pyo3::prelude`, `leptos::prelude`) and `use super::*` in tests. Import the module, not the item, when the item's name is generic. Enforced by `clippy::wildcard_imports` (pedantic).
- **minimize-reader-load:** the test "where does X come from?" in under 30 seconds is the same rule, stated more generally.

## 6. Make common errors obvious

- **effective-ml:** an operation that can fail says so in its type (`Option`/`Result`) or in its name (`expect("why")`, `_unchecked`). `#[must_use]` on fallible results. Error enums name the cause.
- **boundary-discipline:** validate, narrow types and handle errors where data crosses a system boundary (CLI arguments, config files, external APIs, network). Inside, trust the types: no re-validation, no redundant nil checks. Keep transport and framework types out of the public surface.
- **type-system-discipline:** external data is untyped until parsed. JSON, RPC payloads, CLI args, config, environment variables and database rows go through a parse function at the boundary that returns the typed model.
- **typescript-best-practices:** `unknown`, not `any`, for external data. No `as` casts before validation. A type guard must verify what it claims ("a lying guard is worse than `as`").
- **rust-production-audit 1.3 / 1.4 / 2.1-2.4:** parse, don't validate: fallible constructors at the boundary, infallible code inside. No `unwrap()`/`expect()` outside tests or true invariants, and `expect("reason")` if it can't be avoided. `thiserror` for domain errors, `anyhow` only in the application shell. Every error implements `Error` + `Display` + `Debug`. No `?` chains that lose context. No `panic!` in library code.
- **amey-mode:** fail at startup. Refuse to start on stale or missing inputs and exit with a code that names the cause. Don't degrade silently.

## 7. Avoid boilerplate

- **effective-ml:** each fact appears once and the rest is generated: `derive`, a small `macro_rules!` that takes one table. Use a macro only when it deletes real duplication, and document what it generates.
- **type-system-discipline** and **typescript-best-practices:** derive types from the schema that owns the shape instead of writing a parallel one by hand.
- **minimize-reader-load:** derive values instead of keeping copies in sync.
- **encode-lessons-in-structure:** if you catch yourself writing the same instruction twice, turn it into a lint, metadata flag, runtime check or script. If the fix is structural, use only the structural fix: the repeated instruction is the symptom.

## 8. Avoid complex type-hackery

- **effective-ml:** use the type system to rule out the bugs you actually get. Newtypes, enums and private fields cover almost every case. Reach for phantom types, typestate or sealed traits only when they remove a class of bug from many call sites. If the error messages need a guide, back off.
- **model-the-domain:** "Do not force it. Keep boring code when the shape is clear, local, and unlikely to grow, and distrust an abstraction that adds indirection without removing branches or invalid states."
- **typescript-best-practices:** simplest total type. Constructive modelling is "not a wish for refinement types".
- **subtract-before-you-add:** remove complexity first. Design for observed usage, not speculative edge cases. No speculative validators, parsers or guards.
- **amey-mode:** every key, field and type variant needs a consumer you can name today. "Might be useful later" is not a consumer. Leave room in the model for later cases, but build only the current one.

## 9. Don't be puritanical about purity

- **effective-ml:** default to immutable values and pure functions, but use mutation when it's clearer or faster. What matters is that mutable state is local and owned. Avoid shared mutable state that a reader can't trace.
- **boundary-discipline:** business logic lives in pure functions with no framework dependencies. The shell that calls them is thin. Test: can this be a pure function the shell just calls?
- **rust-production-audit 4.1 / 7.1:** pure domain logic lives in modules with no I/O dependencies and is unit-testable without mocks.
- **separate-before-serializing-shared-state:** when several actors might write the same key or object, first ask whether they're actually publishing independent facts. Give each its own key and merge where the state is read. Serialize access only when one shared write target is a real invariant.

**Conflict: what "pure" means.** boundary-discipline and rust-production-audit say "pure". effective-ml lesson 9 says local mutation is fine. **Resolution:** "pure" here means free of I/O and framework dependencies, not free of `&mut`. A `fn apply(&mut self, …)` on an owned value is as testable as `fn merge(self, …) -> Self`. Shared state is the thing to avoid, and separate-before-serializing-shared-state says how.

---

## Beyond the type checker: verification

Rules that types can't express (arithmetic relationships, round trips, ordering of events) need checks.

- **rust-production-audit 7.3 / 7.5:** `proptest` or `quickcheck` for functions with complex invariants. Snapshot tests (`insta`) for serialization output.
- **test-behavior-not-implementation:** a test is a claim about what callers can observe. Keep a test that fails when you break the behavior and still passes when you change the internals. Derive the expected value from the requirement, not from the code under test. Assert the error type callers branch on, not the message.
- **create-formal-verification-skill:** a test checks the cases someone thought of; formal verification checks every case in a stated scope. Pick the cheapest tool that answers the question: a model checker (TLA+) for event order, a verifier that runs on the code for per-input properties like overflow and data-structure invariants, a proof when no bound is enough. A check you've never seen fail proves nothing, so show it failing on a deliberately broken variant. Be honest about scope: a pass covers the model or the bound, not the whole system.
- **encode-lessons-in-structure:** a rule that can be checked by a tool belongs in a lint or test, not in an instruction.

## One-page synthesis

1. **Shape first** (poteto-mode: "Code → name the data shape first"). Model the domain as enums with data in each variant and newtypes with private fields and checked constructors, so invalid values can't be built (3).
2. **Parse at the edge, trust inside** (6, boundary-discipline). One fallible constructor per invariant, and no re-validation after that.
3. **Brand by evidence, not by reflex** (3 vs 8). Wrap a primitive when meanings collide or it carries an invariant.
4. **Exhaustive by default** (4). No `_ =>` on enums you own, and no `#[non_exhaustive]` inside a closed workspace.
5. **One table, generated** (2, 7). Uniform trait sets, produced by derive or a small macro.
6. **Readers over writers** (1, 5). Qualified names, visible fallibility, local state.
7. **Pure means no I/O, not no `&mut`** (9).
8. **Lint what can be linted** (encode-lessons-in-structure). Wildcard arms, glob imports, `unwrap` and `as` casts go in `[workspace.lints]`.
9. **Then verify what types can't express:** proptest, then a model checker or proof, each shown to fail on a broken variant.
