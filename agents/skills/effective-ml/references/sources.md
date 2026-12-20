# Sources

Each principle in `lenses/` gives its source on its last line. This file says where those sources are.

| Tag | Source |
|---|---|
| Minsky L1-L9 | Yaron Minsky, [Effective ML](https://blog.janestreet.com/effective-ml/) (the nine lessons) and [Effective ML Revisited](https://blog.janestreet.com/effective-ml-revisited/) (code for five of them). L1 readers over writers, L2 uniform interfaces, L3 illegal states unrepresentable, L4 exhaustiveness, L5 open few modules, L6 make common errors obvious, L7 avoid boilerplate, L8 avoid type-hackery, L9 don't be puritanical about purity. |
| forum §1-§11 | `automata-funds/forum` `docs/type-design.md`: the domain plan that applies these principles to market data. §2 parse don't validate, §3 newtypes, §4 units, §5 smart constructors, §6 Flux, §7 Kani, §8 proptest, §9 typed keys, §10 anti-corruption layer, §11 sealed traits, plus its Enforcement table. |
| pstack \<name\> | The pstack plugin's `principle-<name>` skills (`~/.claude/plugins/cache/cursor-plugins/pstack/*/skills/`): model-the-domain, type-system-discipline, boundary-discipline, minimize-reader-load, subtract-before-you-add, migrate-callers-then-delete-legacy-apis, make-operations-idempotent, separate-before-serializing-shared-state, encode-lessons-in-structure, test-behavior-not-implementation. The lenses restate them for Rust data modelling; they don't copy them. |

## Where each principle comes from

| Id | Principle | From |
|---|---|---|
| S1 | Illegal states unrepresentable | L3, model-the-domain, §1 |
| S2 | Model the domain | model-the-domain |
| S3 | Exhaustiveness | L4 |
| S4 | Brand semantic primitives | L1, L8, type-system-discipline, §3 |
| S5 | Units of measure | §4 |
| S6 | Smart constructors | §5, L3 |
| S7 | Refinement | §6, boundary-discipline |
| S8 | Typestate and typed keys | §9, L8 |
| S9 | Sealed traits | §11 |
| I1 | Readers over writers | L1 |
| I2 | Uniform interfaces | L2 |
| I3 | Open few modules | L5 |
| I4 | Minimize reader load | minimize-reader-load, L9 |
| I5 | State each fact once | L7 |
| I6 | Parse, don't validate | §2, type-system-discipline |
| I7 | Boundary discipline | boundary-discipline, L9 |
| I8 | Authoritative schema | type-system-discipline |
| I9 | Anti-corruption layer | §10 |
| B1 | Obvious errors | L6 |
| B2 | Local vs shared mutation | L9, minimize-reader-load |
| B3 | Idempotent operations | make-operations-idempotent |
| B4 | Separate before serializing | separate-before-serializing-shared-state |
| B5 | Claimed laws are checked | §6, §7, §8 |
| B6 | Behaviour, not implementation | test-behavior-not-implementation |
| R1 | Avoid type-hackery | L8 |
| R2 | Subtract before add | subtract-before-you-add |
| R3 | Migrate callers, delete legacy | migrate-callers-then-delete-legacy-apis |
| R4 | Lints, not prose | encode-lessons-in-structure, forum Enforcement |

## Vendored

The explorer is drawn with two vendored libraries, both inlined into `explorer.html` so the page works offline:

- `assets/vendor/d3.min.js` is D3 v7.9.2 (ISC, © Mike Bostock; licence in `assets/vendor/d3.LICENSE`): the SVG
  rendering, zoom and minimap.
- `assets/vendor/elk.bundled.cjs` is ELK (Eclipse Layout Kernel, via elkjs; EPL-2.0, licence in
  `assets/vendor/elk.LICENSE.md`): the layered and nested box layout.
