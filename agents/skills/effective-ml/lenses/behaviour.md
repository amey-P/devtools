# Lens B · Behaviour: do operations fail visibly, converge, and obey the laws they claim?

Read first: the laws claimed in `model.json` (`types[].laws`, `fns[].laws`), the "runtime check" rows in
`invariants.md`, and `smells.jsonl` rows with `lens: "B"`. Useful queries:

```sh
jq -r '(.types[]|select(.laws|length>0)|"\(.name): \(.laws[0])"), (.fns[]|select(.laws|length>0)|"\(.path): \(.laws[0])")' $RUN/model.json
rg -n 'proptest!|#\[kani::proof\]|quickcheck' .                     # what is already proved or sampled
rg -n 'static mut|lazy_static|OnceLock|Mutex<|RwLock<|Arc<.*Mutex' src
```

## B1 Make common errors obvious

- **Rule:** A fallible operation returns `Option` or `Result`. A variant that panics says so at the call site.
- **Signal:**
  - `unwrap()` or a bare `expect()` in library code.
  - A `panic!` with no `# Panics` doc.
  - An error type that is a `String`.
  - A `Result` that is never `#[must_use]`.
  - `_unchecked` used for something that only panics.
- **Detect:** `smells.mjs --only B1`, from clippy `unwrap_used`, `expect_used`, `panic`, `indexing_slicing`,
  `missing_panics_doc` and `must_use_candidate`.
- **Fix:**
  - Return `Result<_, XError>`, with one enum variant per cause, each naming the field or input.
  - A deliberate panic becomes `expect("why it can't fail")`, an `_or_panic` name, or a `# Panics` section.
  - `_unchecked` is reserved for `unsafe` preconditions.
- **Brake:** Which panics are allowed is project policy (`clippy.toml`, test code). Follow the workspace's
  lints.
- **Source:** Minsky L6.

## B2 Local mutation is fine; shared mutation is not

- **Rule:** `&mut self` on a value you own is as testable as `self -> Self`. What hurts is mutable state that a
  reader can't trace.
- **Signal:**
  - `static mut`.
  - A global `Mutex` or `OnceLock` holding mutable domain state.
  - `Rc<RefCell<_>>` or `Arc<Mutex<_>>` passed deep into domain code.
- **Detect:**
  ```sh
  rg -n 'static mut|thread_local!|RefCell<|Arc<Mutex|Arc<RwLock' src
  ```
- **Fix:** Own the state in one place and pass `&mut` down. Return new values from pure functions.
- **Brake:** Don't rewrite clear `&mut self` code into a functional style for purity's sake.
- **Source:** Minsky L9. pstack minimize-reader-load.

## B3 Idempotent operations

- **Rule:** An operation that changes state ends in the same correct state however many times it runs and
  wherever a previous run stopped.
- **Signal:**
  - "Insert" with no upsert or key.
  - A counter incremented on retry.
  - A temp file that isn't renamed into place.
  - A lock with no staleness check.
  - "Run once" written in a comment.
- **Detect:**
  ```sh
  rg -n 'INSERT INTO(?!.*ON CONFLICT)|incr|fetch_add|create_new|fs::write' src -P
  ```
- **Fix:**
  - Read the current state, compute the difference, apply it.
  - Write to a temp path and `rename`.
  - Key writes by a natural id.
  - Use sequence numbers to drop duplicates.
- **Brake:** Pure functions and append-only logs that already deduplicate on read are fine.
- **Source:** pstack make-operations-idempotent.

## B4 Separate before serializing shared state

- **Rule:** When several actors write one object, first ask whether they publish independent facts. Give each
  writer its own key, file or field, and merge where the data is read.
- **Signal:**
  - Several tasks writing one hash, file or struct.
  - A lock added "to be safe".
  - Read-modify-write over the network.
- **Detect:**
  ```sh
  rg -n 'Mutex<|RwLock<|WATCH|MULTI|compare_and_swap|lock\(\)' src
  ```
- **Fix:** Use one key per writer, plus a reader-side merge. Keep a single writer or compare-and-swap only when
  one shared target is a real invariant.
- **Brake:** Leave real invariants that span writers serialized.
- **Source:** pstack separate-before-serializing-shared-state.

## B5 Every claimed law has a check, cheapest first

- **Rule:** Every law a doc comment claims (round trip, canonical form, idempotence, associativity, an
  identity, an ordering) is checked against generated inputs. The order is proptest, then Kani for core
  types, then Flux as a spike.
- **Signal:**
  - "round-trip", "canonical" or "associative" in a doc comment with no `proptest!` naming that type.
  - A `Display`/`FromStr` pair with no round-trip test.
- **Detect:**
  ```sh
  smells.mjs --only B5
  rg -n 'proptest!' -A3 tests | rg -o '\w+::(from_str|parse|merge)'   # what is covered
  ```
- **Fix:**
  ```rust
  proptest! { #[test] fn strike_round_trip(s in any_strike()) {
      prop_assert_eq!(s.to_string().parse::<Strike>(), Ok(s));
  } }
  ```
  - Keep `proptest-regressions/` in git.
  - Put Kani harnesses in `#[cfg(kani)]` and run them as a separate CI job.
- **Brake:** Don't write a law the docs don't claim. Add the claim first if it is true and matters.
- **Source:** forum §6, §7 and §8.

## B6 Test behaviour, not implementation

- **Rule:** Tests assert what a caller can observe through the public API. They don't assert private
  structure, call order or mocks of the crate's own code.
- **Signal:**
  - Tests that reach into `pub(crate)` internals.
  - Tests that break on a refactor that changes no behaviour.
  - Snapshot tests of `Debug` output.
- **Detect:**
  ```sh
  rg -n 'pub\(crate\)' src | wc -l
  rg -n 'use crate::' tests
  rg -n 'assert.*format!\("\{:\?\}"' tests
  ```
- **Fix:** Assert results, laws (B5) and errors through the public API. Delete tests that only pinned the old
  implementation when the API changes (R3).
- **Brake:** Unit tests of a private algorithm are fine when its interface is stable and narrow.
- **Source:** pstack test-behavior-not-implementation.
