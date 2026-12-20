# Explorer design

The explorer answers the questions an engineer asks about a type system by how it draws, not with prose. No question rail, no explanatory text on the canvas or in the panel; a legend only.

### Fixed channel allocation (same meaning at every altitude, legend only, no text)

| Channel | Encodes | Metric |
|---|---|---|
| Box fill | guard class: open / mixed / private / sealed (4-step categorical) | m.guard |
| Fill hatch | invariant stated in docs but constructible without the check | m.openInv |
| Box size / node area | reverse reach (holders + fns using it) | m.reach, m.aliasFanIn |
| Kind glyph | `S` `E` `=` | — |
| Border | finding severity (only `final.json`; smells never get a border) | findings |
| Field strip (one cell per field) | cell colour = field kind: branded / bare primitive / alias-of-primitive / bool / Option / other type; notch = pub; ↗ = read cross-crate | m.unbranded, m.tagBits, m.pubExposure |
| Edge stroke | log2(link count); dashed = same concept in another crate | m.coupling, m.dupFacts |
| Enum variant ticks | one tick per variant; red dot = wildcard match site; open bracket = `#[non_exhaustive]`; small chips `D F s` = hand-written Display / FromStr / as_str | m.exhaust, m.dupFacts(a) |

Smells feed the metrics. They are drawn only as cell or tick marks, never as paragraphs. Their raw list sits behind a collapsed "Leads (n)" at the bottom of the panel.

### Altitudes (breadcrumb `W › norma › value/quote.rs › Quote`; Esc or `-` goes up; `/` searches)

| Alt | Canvas | Cap | Companion small multiples (always on, no selection) |
|---|---|---|---|
| W workspace | crate DAG laid out by layer (foundation at the bottom). Each node is a stacked bar of guard classes plus a field-kind bar. Edges are weighted. | ≤10 nodes | primitive × crate matrix (shade = distinct meanings, unit suffixes grouped); enum strip for the whole workspace, sorted by wildcard sites |
| C crate | today's nesting, closed at file level. Each file box is filled by its guard-class mix. Neighbour crates appear as stubs. | ≤30 boxes | per-file field-kind bars; the crate's enums as a strip |
| F file | type cards: fill, hatch, size and field strip | ≤25 cards | — |
| T type | ego view. Holders sit in columns by depth 1-3, with `+n` chips per crate past 12. Held types are on the right. | 1+12+12 | today's detail panel as tables, with field rows coloured like the strip and wildcard sites listed as `file:line` |

A legibility floor caps the budget: no text under 11 px at fit.

### Acceptance (question → where the answer is visible)

| Question | Answered by |
|---|---|
| Which types can hold a state their docs forbid? | red + hatched cards (F); hatched share in the crate bar (W/C) |
| Where do flags and Options multiply states? | long runs of bool/Option cells in field strips (F, T) |
| Which primitives carry several meanings? | dark cells in the primitive matrix (W) |
| Which aliases are names, not types? | large `=` nodes (F/T); alias cells in the strip |
| What breaks if I change X? | ego columns (T); node size everywhere |
| Which enums aren't matched exhaustively? | red dots on the enum strip (W/C) |
| Where is one fact stated twice? | dashed edges; `D F s` chips |
| Do crates depend sensibly / does a vendor model leak? | layered DAG with weighted edges (W) |


## Metrics

Computed at build time by `assets/explorer/metrics.mjs`, embedded in the page and printed in `facts.md`.

### Kept

| Rank | Id | Metric | Lens | Formula | Data | Real value in this run |
|---|---|---|---|---|---|---|
| 1 | **m.guard** | **Guard class** per struct: `sealed` (all fields private and ≥1 fallible ctor), `private` (private fields, ctor returns `Self`), `mixed`, `open` (all pub) | S1 S6 | categorical from `fields[].vis`, `ctors[].ret ~ /^(Result\|Option)</` | ✓ | open structs: tabula 94/166, fivepaisa 23/55, norma 9/30 |
| 2 | **m.openInv** | **Invariant at risk**: the doc states an invariant ∧ (∃ pub field ∨ a ctor returns `Self` ∨ `Default`) | S1 S6 | boolean, with the invariant line as evidence | ✓ (`invariants`, `vis`, `ctors`, `derives`) | **36 of 73** types with a stated invariant can be built to break it |
| 3 | **m.tagBits** | **Free tag bits** = Σ over fields of log2(card) for finite-cardinality fields: `bool` = 1, `Option<_>` discriminant = 1, fieldless local enum = log2(variants). 2^bits = combinations the type admits that the doc may rule out. | S1 | sum over `fields[].ty`. Enum cardinality comes from the local enum's `variants.length` via `refs`. | ✓ (+ cardinality lookup) | `norma::Quote` 19 bits (its doc says the fields are independent, so the Brake applies), `tabula::RowFrame` 12, `fivepaisa::PlaceOrderResponse` 6/6 fields with an invariant |
| 4 | **m.coupled** | **Coupled fields**: an invariant line (type or field doc) that names ≥2 of the type's own fields, or a `bool` beside an `Option` (the existing S1 smell) | S1 | token match of invariant text against `fields[].name` | **+** field-level `invariants` (field docs aren't read today) | turns m.tagBits from "big" into "big and constrained" |
| 5 | **m.primMeanings** | **Primitive fan-in by meaning**: per bare primitive P → fields holding P (directly or via alias), grouped by *meaning key* = field name minus unit suffix, lowercased; meanings = distinct keys; crates = distinct crates | S4 S5 | from `graph.mjs primitiveFanIn()`, plus a name normaliser | ✓ fan-in; **+** meaning key, unit suffix (`_ms _s _secs _px _minutes _lots _paise _bps`) | f64 330 fields, i64 116, String 160, u64 39 (`tick_ms`, `timeout_ms`, `shutdown_ms`, `stats_every_s`: the units are in the names) |
| 6 | **m.unbranded** | **Unbranded ratio** per crate/file = fields of bare type (also inside `Option`) / all fields, error types excluded | S4 | ratio | ✓ | tabula 55%, fivepaisa 54%, calculus 50%, augur 47%, norma **9%** |
| 7 | **m.aliasFanIn** | **Alias-not-type** = `pub type X = prim` × number of holder types (and crates) | S4 | `edges.to == alias` with `via != param` | ✓ | `Price` ← 11, `Qty` ← 9 (shot-10) |
| 8 | **m.reach** | **Blast radius** of type T = reverse-reachable set over `holds` ∪ `param` ∪ `ret` edges, reported as {types, fns, crates} per depth 1..3 | I1 R3 | BFS on reversed edges | **+** keep `param` edges in the payload (they exist in `model.edges` but `graph.mjs` drops them); **+** `ret` refs in `model.mjs fn()` | answers "what breaks if I change X"; `rg` counts can calibrate the fix's `callers` |
| 9 | **m.exhaust** | **Exhaustiveness** per local enum: wildcard arms that target it (count, sites); `#[non_exhaustive]` inside the workspace (S3 says this forces wildcards) | S3 | the clippy `wildcard_enum_match_arm` suggestion lists the variants as `Enum::Variant`, so parse the enum path from `children[].spans[].suggested_replacement` | **+** smells.mjs: an `enum` field on S3 rows; **+** attrs fix (§1.4) | 44 S3 hits today, none attributed to an enum |
| 10 | **m.coupling** | **Crate coupling**: crate×crate count of edges (field / variant / alias / param), plus instability `I = Ce/(Ca+Ce)` (Martin). Vendor leak = edges into the vendor adapter crate from a non-adapter crate. | I9 I3 | aggregate `cross` edges by crate | ✓ (cross edges in `combine`) | machina→norma 30, aqueduct→norma 15, fivepaisa→norma 15, augur→norma 11, **aqueduct→fivepaisa 8** (I9 lead) |
| 11 | **m.dupFacts** | **Fact duplication**, two parts. (a) Per enum, *variant lists* = number of hand-written {`Display`, `FromStr`, `Serialize`/`Deserialize` impl (not derive), `as_str`/`name`/`from_str`-like method, `ALL` const}. (b) Across types, *same concept* = same name in ≥2 crates, or field-name Jaccard ≥ 0.7 between structs with ≥4 fields. | I5 I8 | (a) `impls` minus `derives`, method names; (b) pairwise Jaccard on `fields[].name` sets (465² is fine at build time) | ✓ (a); **+** associated consts for `ALL`; ✓ (b) | (a) 7 enums hand-write `Display`+`FromStr`+`as_str`: `Interval, Exchange, Kind, Right, Channel, KeyKind, PutMode`. (b) 20 repeated names. |
| 12 | **m.errSpread** | **Error-type spread**: error types per crate; variants per error; `String`/`&str` payload variants (B1); fns returning `Result<_, String>` / `Box<dyn Error>` / `anyhow`; error→error wrap edges | B1 I2 | from types named `*Error` or impl `Error`, variants' field types, `fns[].ret` | ✓ | 32 error types; `ScripError` defined 3×, `StreamError` 2× in fivepaisa alone |
| 13 | **m.pubExposure** | **Exposed fields** = pub fields read across a crate boundary (a field edge with `cross`), per type | S1 I9 | join of `vis == pub` and cross edges | ✓ | separates "pub but local" (harmless) from "pub and shared" |
| 14 | **m.boolParams** | **Positional bools / twin primitives** in pub fns: params of type `bool`; ≥2 params of the same bare type | I1 S4 | `fns[].params[].ty` | ✓ | cheap I1 lead |
| 15 | **m.laws** | **Law coverage**: claimed laws (`laws[]`) vs a harness naming the type (proptest/kani) | B5 | claims ✓; coverage **+** per-type harness grep (today crate-level boolean) | partly | 79 B5 leads, all "crate has no harness" |
| 16 | **m.panics** | **Panic density** per file = B1 clippy hits / fns in file | B1 | smells ÷ fns by file | ✓ | 116 B1; show it only at file altitude |

### Cut

| Candidate | Why cut |
|---|---|
| Raw `as` cast counts (S5 clippy `cast_*`, 301 rows) | 39% of all leads, mostly benign numeric glue. m.primMeanings' unit-suffix grouping carries the S5 signal better. Keep the rows in smells.jsonl for the lens agent, but out of the page's ranking. |
| "Valid states" as a number | Not statically computable: the domain decides it. m.tagBits is the honest proxy, and m.coupled says whether the doc constrains it. |
| Glob imports (I3), methods per type, derive count, LOC, nesting depth | Low decision value. None of them changes what a developer would fix in the type system. |
| B2/B3/B4 (shared mutation, idempotence, serialisation) | These are about behaviour in fn bodies. rustdoc JSON has no bodies, and `rg` leads belong to the B lens agent, not to the type map. |
| Fan-out (types a type holds) | Mostly noise. Fan-in (m.reach, m.aliasFanIn) is what predicts breakage. |


