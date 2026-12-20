# Lens I · Surface: can a reader trust the API and its edges without reading the body?

Read first: `graph/facts.md` (Types table), the `pub` fns in `model.json`, and `smells.jsonl` rows with
`lens: "I"`. Edges are where outside data arrives: network, files, env, DB rows, FFI, CLI. Useful queries:

```sh
jq -r '.fns[] | select(.vis=="pub") | "\(.path)(\([.params[]|"\(.name): \(.ty)"]|join(", "))) -> \(.ret)"' $RUN/model.json
jq -r '.types[] | "\(.name)\t\((.derives+.impls)|join(" "))"' $RUN/model.json
rg -n 'serde_json::from|from_str|env::var|\.parse::<|Row|try_get' src     # edges
```

## I1 Favour readers over writers

- **Rule:** The signature alone tells a reader what is legal.
- **Signal:**
  - Sentinels (`-1`, `0.0`, `""`) where `Option` belongs.
  - Bare `f64`, `String` or `bool` parameters.
  - A positional `bool` argument (`f(x, true)`).
  - An inferred `impl Trait` return on a public API where the type matters.
- **Detect:**
  ```sh
  rg -n 'fn \w+\([^)]*: bool' src
  rg -n '== -1|== 0\.0|is_empty\(\) \{ return' src
  ```
- **Fix:** Use a domain type, `Option` or `Result`, or a two-variant enum in place of a `bool` parameter.
- **Brake:** Leave private helpers that have one caller alone.
- **Source:** Minsky L1.

## I2 Uniform interfaces

- **Rule:** Types of one kind expose the same operations under the same names, and their standard traits agree
  with each other.
- **Signal:**
  - `Display` without `FromStr`, or the reverse, on a type that has a text form.
  - `Ord` without `Eq`, or `Hash` without `Eq`.
  - Members of one family with different method names (`as_str` and `to_str`).
- **Detect:** `smells.mjs --only I2`. Compare method names across the family:
  ```sh
  jq -r '.types[] | "\(.name): \([.methods[].name]|join(" "))"' $RUN/model.json
  ```
- **Fix:**
  - Implement the missing half and add a round-trip property (B5).
  - Rename to the family's verb.
  - Implement `Ord` only for a real total order.
- **Brake:** A `Display` meant only for logs needs no `FromStr`; say so in its doc.
- **Source:** Minsky L2.

## I3 Open few modules

- **Rule:** No glob imports except a well-known prelude and `use super::*` in tests. When an item's name is
  generic, import its module and qualify it.
- **Signal:** `use foo::*;`, or two different `encode` functions in scope.
- **Detect:** `smells.mjs --only I3`, from clippy `wildcard_imports` and `enum_glob_use`.
- **Fix:** Name the items, or `use crate::fields;` and call `fields::encode`.
- **Brake:** Enum-variant globs inside one function body are acceptable when the match is long.
- **Source:** Minsky L5.

## I4 Minimize reader load

- **Rule:** Keep two costs low: the layers between a question and its answer, and the state a reader must
  track.
- **Signal:**
  - A wrapper with one caller.
  - A trait with one impl that isn't a seam for tests.
  - Fields that copy derivable data.
  - `pub` module-level state.
- **Detect:**
  ```sh
  rg -n '^\s*(pub )?trait ' src
  rg -n 'impl .* for ' src | cut -d' ' -f2 | sort | uniq -c   # traits with 1 impl
  ```
- **Fix:**
  - Inline pass-throughs.
  - Derive values instead of syncing copies.
  - Shrink scope: globals → fields → locals → return values.
- **Brake:** A seam that a test or a second implementation needs today stays.
- **Source:** pstack minimize-reader-load. Minsky L9.

## I5 State each fact once

- **Rule:** One table produces the enum, the parser, the printer and `ALL`. Duplicated lists drift apart.
- **Signal:** The same variant list in a `match` for `as_str`, again in `FromStr`, again in an `ALL` array.
- **Detect:**
  ```sh
  jq -r '.types[] | select(.kind=="enum") | .name' $RUN/model.json \
    | while read e; do echo "$e $(rg -c "$e::" src | awk -F: '{s+=$2} END {print s}')"; done
  ```
- **Fix:** `derive`, or a small `macro_rules!` over one table. Document what the macro generates.
- **Brake:** A macro must delete real duplication: three or more copies, or copies that have drifted before.
  Don't build macro towers (R1).
- **Source:** Minsky L7.

## I6 Parse, don't validate

- **Rule:** Untrusted input becomes a precise type once, at the edge where it arrives. Code further in takes the
  precise type and never checks it again.
- **Signal:**
  - A public fn that takes `&str` or `f64` where the crate has a parsed type (`scrip: &str` beside
    `Scrip`).
  - `is_valid()` functions.
  - Code that checks again a value the type already guarantees.
- **Detect:**
  ```sh
  smells.mjs --only I6
  rg -n 'fn is_valid|fn validate' src
  ```
- **Fix:** A `FromStr` or `TryFrom<Raw>` at the edge. Inner functions take the parsed type. Serde goes through
  `#[serde(try_from = "Raw")]` with `deny_unknown_fields`.
- **Brake:** A check at a real edge is required, not redundant.
- **Source:** forum §2. pstack type-system-discipline.

## I7 Boundary discipline, pure core

- **Rule:** Validation, error mapping and framework types live at the edges. The domain logic is plain
  functions with no I/O and no framework types.
- **Signal:**
  - A domain module that imports `redis`, `sqlx`, `tokio`, `reqwest` or `aws_*`.
  - Transport types (`serde_json::Value`, `HashMap<String, String>`) in public domain signatures.
- **Detect:**
  ```sh
  rg -n '^use (redis|sqlx|tokio|reqwest|aws_|axum|serde_json::Value)' src
  ```
- **Fix:** Split the module into a pure function and a thin shell that calls it, and convert at the shell.
- **Brake:** A crate whose whole job is the adapter is all shell.
- **Source:** pstack boundary-discipline. Minsky L9.

## I8 Derive from the authoritative schema

- **Rule:** When a schema owns a shape (a wire format, a DB table, an IDL), the Rust type comes from it or is
  checked against it. Don't keep a hand-written copy in parallel.
- **Signal:**
  - The same field list in a struct and in a SQL, JSON or proto file.
  - Hand-written field-name string constants.
- **Detect:**
  ```sh
  rg -n '"[a-z_]+" =>' src | wc -l
  ```
- **Fix:** Generate the type, or add a test that diffs the struct against the schema.
- **Brake:** Skip generation when there is no machine-readable schema.
- **Source:** pstack type-system-discipline.

## I9 Anti-corruption layer

- **Rule:** A vendor's model (names, codes, quirks) stays inside the vendor's adapter crate, which converts to
  domain types at its edge.
- **Signal:** Vendor types or vendor field names in another crate's public API.
- **Detect:**
  ```sh
  rg -n 'fivepaisa::|vendor::' crates --glob '!crates/fivepaisa/**'   # adapt the crate name
  ```
- **Fix:** Implement `From` or `TryFrom` from the vendor type to the domain type inside the adapter, and make
  the vendor type private.
- **Brake:** Apply this only when a second vendor or feed is plausible.
- **Source:** forum §10.
