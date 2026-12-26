# Rust lints

Put this in the workspace root `Cargo.toml`. In a single-crate repo the tables are `[lints.rust]` and `[lints.clippy]`. The scripts read this block, so it is the one list of lints this skill sets.

```toml
[workspace.lints.rust]
unsafe_op_in_unsafe_fn = "warn"
unreachable_pub = "warn"

[workspace.lints.clippy]
all = { level = "warn", priority = -1 }
pedantic = { level = "warn", priority = -1 }
# A new enum variant must break every match that has to handle it.
wildcard_enum_match_arm = "warn"
# Fields are all public or all private: a mix leaves the invariant open.
partial_pub_fields = "warn"
# Library code returns errors; it doesn't panic.
unwrap_used = "warn"
expect_used = "warn"
panic = "warn"
indexing_slicing = "warn"
# `as` truncates and wraps silently.
as_conversions = "warn"
# Suppress with #[expect(.., reason = "..")], so stale suppressions show up.
allow_attributes = "warn"
allow_attributes_without_reason = "warn"
```

- **Inheriting:** each member needs `[lints]` with `workspace = true`. Cargo doesn't let a crate inherit and add its own levels, so a crate with its own `[lints.*]` tables (`lints: "own"`) gets the missing lints added there instead. Don't convert it to inheriting.
- **Levels:** keep `warn`, so local builds aren't blocked. The gate turns warnings into errors.
- **Groups** need `priority = -1`, or they override the single lints.

Tests may panic. Add to `clippy.toml` at the workspace root, if not already set:

```toml
allow-unwrap-in-tests = true
allow-expect-in-tests = true
allow-panic-in-tests = true
allow-indexing-slicing-in-tests = true
```

Gate command: `cargo clippy --workspace --all-targets -- -D warnings`. Add `--all-features` only if the crates' features can be combined.
