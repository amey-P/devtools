# Rust

- **`main.rs`** — Show dispatch. A binary doesn't need a library crate, or a module per command, just for layout.
- **`lib.rs`** — Show the public API.
- **`mod.rs` or `name.rs`** — Show child responsibilities and the operations callers need.
- **Private** — Start private. Widen to `pub(super)` or `pub(crate)` as needed. Keep fields private when construction has rules.
- **Stable paths** — When code moves, keep supported public paths with `pub use`.
- **Exclusive states** — Use an enum.
- **Interchangeable providers** — Use a trait with only the methods the caller uses.
