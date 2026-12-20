# Restraint · R: is the cure worse than the disease?

This file isn't a lens. The arbiter applies it to every finding from S, I and B, and each lens agent reads the
rule its Brake line names. A finding that fails an R test is vetoed or reduced to its smallest form, and the
verdict cites the R id.

## R1 Avoid type-hackery

- **Rule:** Newtypes, enums and private fields cover almost every case. Phantom types, typestate, sealed traits,
  GATs and trait towers have to pay for themselves.
- **Test:** Does the change remove a real bug class (one seen, or one a stated invariant implies) at **many**
  call sites? Does it add at most one type parameter? Do the call sites read the same or better?
- **Veto when:**
  - The bug is hypothetical.
  - It has one call site.
  - The generic version makes the callers harder to read than a pair of named functions would.
- **Reduce to:** A newtype instead of phantom units, named functions instead of a typed key, `pub(crate)`
  instead of a sealed trait.
- **Source:** Minsky L8.

## R2 Subtract before you add

- **Rule:** Remove complexity first. No speculative validators, guards or layers beyond what the docs or the
  domain claim.
- **Test:** Could the finding be fixed by **deleting** something: a redundant check, a wrapper, a dead variant,
  a duplicate table?
- **Veto when:** The fix adds a check for a condition that no doc comment, spec or user states.
- **Reduce to:** The deletion. Or the single check at the edge (I6), with the repeats removed.
- **Source:** pstack subtract-before-you-add.

## R3 Migrate callers, then delete the old API

- **Rule:** A change to an internal API migrates every caller and deletes the old form in the same change. No
  compatibility shims inside a closed workspace.
- **Test:** Does `fix.callers` give the count? Is that count within the change's budget?
  ```sh
  rg -n '\bOldName\b' --type rust | wc -l
  cargo check --workspace 2>&1 | rg -c '^error'
  ```
- **Veto when:** The finding proposes keeping both the old and new APIs "for now" without an external consumer.
- **Reduce to:** Stage the change by compiler error. Make the breaking change, fix every error, and delete the
  tests that only pinned the old form.
- **Source:** pstack migrate-callers-then-delete-legacy-apis.

## R4 Encode lessons as lints, not prose

- **Rule:** When a finding's pattern can be checked mechanically, the fix includes the lint. Repeating it in
  review comments isn't a fix.
- **Test:** Is there a clippy lint, a `#[deny]`, a `compile_fail` doctest or a CI grep that would have caught
  it?
  ```sh
  rg -n 'wildcard_enum_match_arm|unwrap_used|as_conversions' Cargo.toml */Cargo.toml
  ```
- **Fix shape:** Add the lint to `[workspace.lints.clippy]`, and suppress single exceptions with
  `#[expect(lint, reason = "…")]`. A finding that needs judgment gets a line in the review checklist with an
  example of the failure.
- **Source:** pstack encode-lessons-in-structure. forum Enforcement.

## Arbitration order

When lenses conflict, choose in this order:
1. Reader first (Minsky L1): prefer the version a reviewer can check by reading.
2. Smaller change: R2 beats S8 or S5 when both fix the bug.
3. Edge over core: fix it once at the boundary (I6) instead of in every type.
