---
name: organize-code
description: "Organize code so readers can follow domain operations top down. Use when writing or refactoring code, choosing a project layout, deciding where logic belongs, what to expose, or whether to split or inline a layer."
---

# Organize code

A reader should be able to stop at any level and understand what happens. Going deeper should answer a new question.

Before editing, read the reference for the language, if there is one: [python.md](references/python.md), [rust.md](references/rust.md). Elsewhere, use the language's own means for the same moves.

## 1. Map the project

List what users do. Group operations around the rules they share, even across commands. Name top-level modules for those responsibilities. Skip directories dictated only by a pattern.

Make the path visible from entry point or package root to module to operation to private steps. Small programs can show several levels in one file.

- **Entry point** — Show the workflows and where each one goes.
- **Package or module root** — Show the child responsibilities and the operations callers need. Keep everything else private, and widen visibility only for a real caller.

## 2. Start at the call site

- **New code** — Sketch the call in the domain's vocabulary. Which outcomes must the caller distinguish? What can it ignore?
- **Refactor** — Trace real callers through success, skips and failure. Run focused tests first, covering gaps before moving code. Preserve public paths, signatures, results, errors and effect order.

Inventory decides whether it can reserve the items. The order determines whether to wait.

```text
place_order(order):
    if stock.try_reserve(order.items): return schedule_shipping(order)
    if order.allows_backorder:         return backorder(order)
    return decline(order)
```

## 3. Find the owner

Imagine changing one rule. Which code must change together? Put the decision where the facts live and pass the result to other callers. Keep similar code separate when it changes for different reasons.

No obvious home? Keep it private beside its caller. Avoid `utils` and `helpers`. A technical module earns its place by hiding a specific concern, like storage locking or Git exit codes. Leave policy with the caller.

Keep mutation local. Parse external data on entry. Model mutually exclusive states as one type with distinct variants when that eliminates conflicting flags.

## 4. Choose the smallest boundary

- **Too many layers** — You keep opening files to find the same call. Inline forwarding unless it preserves a supported import path, adapts a required signature or enforces a rule.
- **Too few layers** — Mechanics interrupt a decision, like SQL mixed into backorder policy. Extract a named step, even with one caller. Split a module when related operations can hide a rule or representation behind a narrow API.

### Several suppliers, one need

Start concrete. When a second supplier meets the same need, put both behind a port: an interface the caller owns, holding only the operations it uses and the guarantees it relies on, such as units, ordering and named failures. Each supplier gets an adapter that hides its auth, formats and quirks and returns the caller's own types.

- **Test for sameness first** — Would the caller ask for the same thing in the same words, whichever supplier answers? If sharing needs supplier-specific flags, these are different needs. Keep them apart, even if the code looks alike.
- **Declare differences** — When only some suppliers can do something, the adapter declares it as a capability. Callers check the capability, never the supplier's name. Unsupported is a normal result.
- **Choose the supplier once** — Select it in one place, by config or lookup.

Adding a supplier should take one adapter and one registration, and the adapter should pass the tests every supplier shares. If callers must change too, the port is leaking.

## 5. Read it back

Can you find the rule from the root? Without opening helpers, can you see outcomes, effects and dependencies between steps? Open each helper. What detail did it hide? Fix misleading names, empty handoffs and duplicated work in scope. Run focused tests and compare with the baseline for refactors.
