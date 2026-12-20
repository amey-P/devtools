---
name: effective-ml
description: "Yaron Minsky's nine Effective ML lessons, translated to Rust. Use when designing or reviewing types, enums, constructors, module APIs or error handling in Rust (or any ML-family language), or when the user mentions Effective ML, illegal states or exhaustiveness. Fills in the type-level details for pstack's principle-type-system-discipline, principle-model-the-domain and principle-boundary-discipline, and settles where they conflict."
---

# Effective ML, for Rust

Source: Yaron Minsky (Jane Street), [Effective ML](https://blog.janestreet.com/effective-ml/) (2010 talk: the nine lessons) and [Effective ML Revisited](https://blog.janestreet.com/effective-ml-revisited/) (2011: code for five of them). The lessons come from a trading firm, where a bad value costs money: the goal is code a reviewer can trust by reading, with the compiler doing the checking.

Apply them in order. Lesson 1 is the reason for all the others.

## 1. Favor readers over writers

Code is read far more often than it is written, so optimize for the reviewer, not the author. Pay a few more keystrokes for explicit names, qualified paths and types that tell you what a value is.

- Rust: name types after domain nouns (`Strike`, not `f64`). Spell out return types in public APIs. Prefer `Option`/`Result` you can see over sentinel values.
- Test: can a reviewer tell what is legal from the signature alone, without reading the body?

## 2. Create uniform interfaces

Every type of the same kind should expose the same set of operations, with the same names. Then a reader learns the pattern once. (In OCaml: a `Comparable` signature that every key type includes, giving `compare`, `min`/`max`, `Map` and `Set`.)

- Rust: implement the standard traits consistently: `Display` + `FromStr` as an exact round trip, `Ord`/`Hash` wherever `Eq` holds, and serde that goes through `FromStr`/`TryFrom`. When a family of types shares a shape, generate it from one macro or table, so no member can drift from the others.
- Test: does adding a new member of the family take one line, and does it get every operation automatically?

## 3. Make illegal states unrepresentable

If a combination of fields is never valid, design the type so it can't be built. The canonical example: a connection record with `state` plus a pile of optional fields (`session_id`, `last_ping`, `when_disconnected`) allows "connected, but no session id". Split it into one variant per state, each carrying exactly the fields that state needs, with no `Option`s.

- Rust: put the data inside an enum variant (`Future { expiry }`, `Option { expiry, right, strike }`), not in a tag plus optional fields. Use a newtype with a private field and a checked constructor for value constraints (positive, finite, canonical). Keep fields private once an invariant links them.
- Signs you skipped it: an `Option` field that is "always `Some` when kind == X", a `bool` that has to agree with another field, or a doc comment saying "must not be NaN".

## 4. Code for exhaustiveness

Write `match` so that adding a variant breaks the build everywhere the new case needs a decision. A wildcard arm `_ => default` silently gives every future variant the default. (The 2011 post's own example uses `_ -> 0`, and that is the thing to avoid.)

- Rust: list the variants instead of writing `_`. Inside the defining crate, write `A | B | C => …` even when they share an arm. Turn on `clippy::wildcard_enum_match_arm`. A wildcard is fine for open sets (strings, integers), and outside the crate for `#[non_exhaustive]` enums, where the compiler requires it.
- Test: add a dummy variant. Does the compiler point at every place that needs to handle it?

## 5. Open few modules

Every `open` (a glob import) makes the reader guess where a name comes from. Open only a project-wide prelude, bring other modules in under a short local alias, and qualify the rest.

- Rust: no `use foo::*` except a well-known prelude (`pyo3::prelude`, `leptos::prelude`) and `use super::*` in tests. Import the module, not the item, when the item's name is generic: `fields::encode`, `bus::put`. clippy `wildcard_imports` (pedantic) enforces this.

## 6. Make common errors obvious

When an operation can fail, the failure should show up in the type or in the name. In OCaml's Core every partial function comes as a pair: `find` returns an option, and `find_exn` raises.

- Rust: the default returns `Option`/`Result`. Name the panicking version so it's obvious at the call site: `expect("reason")`, `_unchecked`, `_or_panic`. Mark fallible results and builders `#[must_use]`. Error enums name the cause (`ScripError::Strike(String)`), not a bare string. Deny `unwrap_used`, `indexing_slicing` and `panic` outside tests.

## 7. Avoid boilerplate

Repeated hand-written code drifts apart, and reviewers stop reading it. Make each fact appear once, and generate the rest.

- Rust: `derive`, declarative macros that take one table (a name, a token, a field) and produce the enum, its parser, printer, serde and `ALL` list together. Prefer a small `macro_rules!` over a proc-macro, and a function over a macro.
- Limit: a macro is code that every reader has to expand in their head. Use one only when it deletes real duplication, and document what it generates.

## 8. Avoid complex type-hackery

Use the type system to rule out the bugs you actually get, not to show off. Trait gymnastics, deep generic bounds and type-level arithmetic cost every reader (lesson 1) and every compile.

- Rust: newtypes, enums and private fields cover almost every case. Reach for phantom types, typestate or sealed traits only when they remove a class of bug from many call sites, and keep the type parameters to one or two. If the error messages need a guide, back off.
- This is the brake on lessons 2 and 3.

## 9. Don't be puritanical about purity

Default to immutable values and pure functions, but use mutation when it is clearer or faster: a local mutable buffer, an in-place merge, a cache. What matters is that the mutable state is local and owned, not whether the code is formally pure.

- Rust: ownership already makes `&mut` local and visible. A `fn merge(self, overlay) -> Self` and a `fn apply(&mut self, …)` are equally fine. What to avoid is shared mutable state (globals, `Arc<Mutex<_>>` passed around everywhere) that a reader can't trace.

## How this fits with other skills

`reader.md` (next to this file) collects every related principle from the skills on this machine: pstack's type-system, model-the-domain, boundary, reader-load, encode-lessons, subtract, root-cause and test principles, typescript-best-practices, create-formal-verification-skill and rust-production-audit, plus a few house rules of this skill. It groups them under these nine lessons. Read it when a rule here seems to clash with another skill. The conflicts it settles:

- **How much to brand:** wrap a primitive when meanings collide or it carries an invariant, not every primitive (lesson 8 over rust-production-audit 1.1).
- **`#[non_exhaustive]`:** only for consumers you don't control. In a closed workspace it disables lesson 4 downstream.
- **"Pure":** free of I/O and framework dependencies, not free of `&mut` (lesson 9 over boundary-discipline's wording).

## Review checklist

1. Public structs: does any field combination break an invariant? If so, make the fields private, add a constructor, or turn it into an enum with data per variant. (3)
2. Every `Option` field: is it truly independent, or does it depend on another field? (3)
3. Every `_ =>` on a crate-local enum: list the variants instead. (4)
4. Primitives in signatures: are two different meanings sharing `f64`/`i64`/`String`? (1, 3)
5. Every panicking path: is it named or `expect`ed with a reason? (6)
6. Glob imports outside preludes and tests. (5)
7. Any duplicated table (name to token, field to encoder): make it one macro input. (7)
8. Any generic or trait added for safety: does it remove a real bug class? If not, delete it. (8)
