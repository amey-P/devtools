---
name: effective-ml
description: "Apply Yaron Minsky's nine Effective ML lessons when designing or reviewing Rust types, enums, constructors, module APIs and error handling: making illegal states unrepresentable, exhaustive matches, visible fallibility. Not for explaining these ideas to someone (explainer) or for non-Rust code."
---

# Effective ML, for Rust

Goal: Rust code a reviewer can trust by reading, because the compiler rules out the bugs that matter. The
lessons come from Jane Street, where a bad value costs money. Sources: Minsky's
[Effective ML](https://blog.janestreet.com/effective-ml/) (the nine lessons) and
[Effective ML Revisited](https://blog.janestreet.com/effective-ml-revisited/) (code for five of them).

Lesson 1 is the reason for the others; lesson 8 is the brake on 2, 3 and 7. Below, each lesson gets only
what is specific to Rust or easy to get wrong.

1. **Favor readers over writers.** Domain-named types (`Strike`, not `f64`), explicit return types on public
   APIs, `Option`/`Result` instead of sentinels. Test: can a reviewer tell what is legal from the signature?
2. **Create uniform interfaces.** Types of one kind expose the same operations under the same names. Implement
   the standard traits that are meaningful for the type, and keep them consistent: `Display`/`FromStr` round
   trip exactly where both exist, `Ord` only for a real total order, `Hash` agreeing with `Eq`. Generate a
   family of types from one table so no member drifts.
3. **Make illegal states unrepresentable.** If a field combination is never valid, make it unbuildable: one
   enum variant per state carrying that state's fields. Minsky's connection example: `Connected` carries a
   mandatory session id and an optional `last_ping: Option<(Time, PingId)>`, because a session exists before
   its first ping. An `Option` is right when the value is independently absent; it is wrong when it is
   "always `Some` when kind == X". Value constraints go in a newtype with a private field and a checked
   constructor. Signs you skipped it: a `bool` that must agree with another field, a doc comment like "must
   not be NaN".
4. **Code for exhaustiveness.** No `_ =>` on enums you own, so a new variant breaks every match that needs a
   decision (`clippy::wildcard_enum_match_arm`). Use `#[non_exhaustive]` only for consumers you don't
   control: across a closed workspace it forces exactly the wildcard this lesson forbids.
5. **Open few modules.** No glob imports beyond a well-known prelude and `use super::*` in tests. Import the
   module, not the item, when the item name is generic (`fields::encode`).
6. **Make common errors obvious.** Fallible operations return `Option`/`Result`; a panicking variant says so
   at the call site (`expect("why")`, an `_or_panic` name, documented `# Panics`). `_unchecked` means
   something else: an unsafe precondition whose violation is undefined behaviour, not a panic. `#[must_use]`
   on fallible results; error enums name the cause. Which panics to forbid by lint is project policy.
7. **Avoid boilerplate.** Each fact once: `derive`, or a small `macro_rules!` over one table producing the
   enum, parser, printer and `ALL`. A macro must delete real duplication and document what it generates.
8. **Avoid complex type-hackery.** Newtypes, enums and private fields cover almost every case. Phantom types,
   typestate or sealed traits only when they remove a bug class from many call sites. Wrap a primitive when two
   meanings already share it or it carries an invariant, not because it is a primitive.
9. **Don't be puritanical about purity.** Mutation is fine when it is local and owned; `fn apply(&mut self)`
   is as testable as `fn merge(self) -> Self`. "Pure" here means free of I/O and framework dependencies.
   Avoid shared mutable state a reader can't trace.

## Reviewing

Look for, in order of payoff: field combinations that break an invariant (3); `Option` fields that depend on
another field (3); `_ =>` on crate-local enums (4); two meanings sharing one primitive (1, 8); panics that are
unnamed or unexplained (6); duplicated tables (7); generics or traits that don't remove a real bug class (8).
Report each with the lesson it breaks and the smallest change that fixes it.
