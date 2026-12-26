---
name: effective-ml
description: "Show an interactive map of Rust types and how they compose or implement traits. Click a type to read its definition and implementation blocks."
---

# Rust type explorer

From a Cargo workspace, run `node <skill-dir>/scripts/gather.mjs`. It maps the workspace's library crates by default; pass `--crate NAME`, `--path PATH` (owning crate), or `--diff [BASE]` (crates with Rust source changes) to narrow it.

Open the printed `explorer:` path with `terminal-browser open <path> --split right`, or with `open <path>` on macOS (`xdg-open <path>` on Linux) if a split is unavailable. Search for a type or click it in the graph. Its definition, expandable impl blocks, and linked neighbors are in the side pane. The HTML works offline and contains the displayed source code; keep it local unless you intend to share that code.

Requires Node and Cargo/rustdoc with JSON support. The build uses the existing lockfile (`--locked`). If a crate fails, report what's missing from the map. Do not review or modify project code as part of this skill.
