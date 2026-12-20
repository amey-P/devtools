# Lens S · Shape: can a type hold a value the domain forbids?

Read first: `invariants.md` (every "doc only" row is a lead), `graph/facts.md` (Composition and
Enum states), and `smells.jsonl` rows with `lens: "S"`. Useful queries:

```sh
jq -r '.types[] | select(.invariants|length>0) | "\(.name)\t\([.fields[]|select(.vis=="pub")]|length)/\(.fields|length) pub\t\(.at)"' $RUN/model.json
jq -r '.types[] | select(.kind=="struct") | select([.fields[].ty]|any(startswith("Option<"))) | .name' $RUN/model.json
grep S $RUN/smells.jsonl | jq -r '"\(.id) \(.file):\(.line) \(.what)"'
```

## S1 Make illegal states unrepresentable

- **Rule:** If a combination of field values is never valid, the type must not be able to hold it.
- **Signal:**
  - A `bool` or tag field beside `Option` fields: "`expiry` is `Some` iff `kind == Future`".
  - A doc comment saying "must", "never" or "always" over `pub` fields.
  - Two fields that must agree, like `len` and `items.len()`.
- **Detect:** `smells.mjs --only S1`. Also clippy `struct_excessive_bools`.
- **Fix:** One enum variant per state, carrying only that state's data. Once an invariant links two fields, make
  them private.
  ```rust
  // before: struct Order { kind: Kind, limit: Option<Price> }  // Some iff Limit
  enum Order { Market, Limit { limit: Price } }
  ```
- **Brake:** An `Option` that can be absent on its own is correct as it is, for example `Quote.bid`. Fields
  that really are independent stay `pub` (R1).
- **Source:** Minsky L3. pstack model-the-domain. forum §1.

## S2 Model the domain: one structure instead of scattered branches

- **Rule:** Encode states, kinds and transitions in one data structure, such as an enum, a state machine, a
  registry or a table. Don't spread conditionals across files.
- **Signal:**
  - An `if`/`match` on the same tag in three or more places.
  - A phase tracked by several booleans.
  - A new kind that needs edits in N files.
- **Detect:**
  ```sh
  rg -n 'if .*\.(kind|state|phase|status) ==' src
  rg -c 'match .*\.(kind|state)' src
  ```
- **Fix:** An enum with a method per question (`fn mode(&self)`). Or a `const` table indexed by the enum, or a
  transition function `fn step(self, ev) -> Self`.
- **Brake:** Leave short local code alone when its shape is clear and unlikely to grow. Distrust an abstraction
  that adds indirection without removing a branch (R2).
- **Source:** pstack model-the-domain. Minsky L3.

## S3 Code for exhaustiveness

- **Rule:** Don't write `_ =>` on an enum the workspace owns. A new variant should break every match that has
  to decide what to do with it.
- **Signal:** `_ =>`, `matches!(x, A | B)` used as a negative test, or `if let` chains over an enum the
  workspace owns.
- **Detect:** `smells.mjs --only S3`, which comes from clippy `wildcard_enum_match_arm`.
- **Fix:** List the variants. Group them with `A | B =>` when they really share handling.
- **Brake:** Matches on enums you don't own, and matches on integers or strings, are out of scope. Use
  `#[non_exhaustive]` only for consumers outside the workspace: inside it, the attribute forces the wildcard
  this rule bans.
- **Source:** Minsky L4. forum Enforcement.

## S4 Brand semantic primitives

- **Rule:** When two values share a primitive but mean different things, give each its own type. Implement only
  the operations that meaning allows.
- **Signal:**
  - `pub type X = f64`.
  - The primitive fan-in in `graph/facts.md` shows one alias or primitive feeding unrelated meanings, such as `Price` feeding
    `FlowParts.z`.
  - A function with two `f64` parameters that could be passed in either order.
- **Detect:** `smells.mjs --only S4`. Then read the primitive fan-in in `graph/facts.md`.
- **Fix:** A newtype with a private field and only the arithmetic the meaning allows. Fix each misuse first by
  retyping it to its real meaning or to a plain `f64`.
  ```rust
  pub struct Price(i64);                                   // was: pub type Price = f64
  impl Sub for Price { type Output = PriceDiff; /* … */ }  // no Price + Price
  ```
- **Brake:** Wrap a primitive only when two meanings already share it or it carries an invariant (R1). Don't
  wrap it just because it is a primitive.
- **Source:** Minsky L1 and L8. pstack type-system-discipline. forum §3.

## S5 Units of measure

- **Rule:** Quantities that differ in scale or dimension can't be mixed. A conversion between them takes the
  data the conversion needs.
- **Signal:**
  - Unit names in identifiers (`_lots`, `_units`, `_ms`, `_paise`).
  - `as` casts between numeric types.
  - Multiplying by a constant such as `100` or `1000`.
- **Detect:**
  ```sh
  smells.mjs --only S5        # clippy as_conversions, cast_*
  rg -n '_(ms|us|ns|secs|lots|units|paise|bps)\b' src
  ```
- **Fix:** A phantom unit parameter, or one newtype per unit. The conversion goes through a value that carries
  the factor.
  ```rust
  struct Qty<U>(i64, PhantomData<U>);
  impl Qty<Lots> { fn to_units(self, spec: &ContractSpec) -> Qty<Units> { … } }
  ```
- **Brake:** Use one parameter. If the call sites read worse, stop at two concrete newtypes (R1).
- **Source:** forum §4.

## S6 Smart constructors

- **Rule:** A type with an invariant can be built only through a function that checks it. That function
  returns `Result` or `Option`. Don't give a name that suggests checking to a function that checks nothing.
- **Signal:**
  - `pub fn new(..) -> Self` on a type whose doc states an invariant.
  - `Default` plus assigning `pub` fields.
  - A struct literal built outside the type's module.
- **Detect:** `smells.mjs --only S6`. Struct literals of the type outside its own module:
  ```sh
  rg -n '\bOhlc \{' --glob '!**/candle.rs'
  ```
- **Fix:** Make the fields private and add `pub fn new(..) -> Result<Self, XError>`, with an error that names
  the field that failed. A plain bundle of arguments keeps `pub` fields and no `new`, and its doc says it is
  unchecked.
- **Brake:** Don't add speculative validation (R2). Check only what the doc comment or the domain claims.
- **Source:** forum §5. Minsky L3.

## S7 Refinement: say the predicate once

- **Rule:** A logical condition on a value (`v > 0`, `low ≤ high`) is checked in exactly one place, a
  constructor or a refinement annotation. Code that holds the type never checks it again.
- **Signal:**
  - The same `assert!`, `if x <= 0.0` or `is_finite()` check in several functions.
  - A doc comment saying "assumes positive".
- **Detect:**
  ```sh
  rg -n 'is_finite\(\)|is_nan\(\)|<= 0(\.0)?|< 0(\.0)?' src | sort | uniq -c
  ```
- **Fix:** Move the check into the newtype's constructor (S6) and delete the repeats. Flux annotations are an
  experiment: a time-boxed spike with a go/no-go, never a standard.
- **Brake:** A check at a boundary where data arrives is I6, not a repeat.
- **Source:** forum §6. pstack boundary-discipline.

## S8 Typestate and typed keys

- **Rule:** When an operation is valid only for one state or kind, put that state or kind in the type, so that
  the wrong combination doesn't compile.
- **Signal:**
  - A runtime `match key.kind()` that picks the mode or payload.
  - `fn put(key: &Key, value: &Fields)`, which accepts any pairing.
  - A method that panics "if not connected".
- **Detect:** Look in `model.json` for fns whose params include both an enum key and an untyped payload:
  ```sh
  jq -r '.fns[] | select(.params|length>=2) | select([.params[].ty]|any(test("Key|Kind"))) | .path' $RUN/model.json
  ```
- **Fix:** One type parameter tied to the value type (`Key<V: BusValue>`), or a pair of named functions
  (`put_quote`, `put_candle`).
- **Brake:** This is R1's main target. Accept it only when it removes a bug class at many call sites and adds
  one parameter at most. Otherwise prefer the named functions.
- **Source:** forum §9. Minsky L8.

## S9 Sealed traits

- **Rule:** A trait that defines a wire format or an invariant is implemented only by the crate that owns that
  format.
- **Signal:** A `pub trait` whose impls must follow encoding rules that downstream crates can't see.
- **Detect:**
  ```sh
  jq -r '.types[] | select(.impls|index("Sealed")) | .name' $RUN/model.json
  rg -n '^pub trait' src
  ```
- **Fix:** A `mod sealed { pub trait Sealed {} }` supertrait, or a `pub(crate)` constructor on the value the
  trait produces.
- **Brake:** Seal a trait only when a downstream crate would plausibly implement it (R1).
- **Source:** forum §11.
