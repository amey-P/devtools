---
name: strict-setup
description: "Set a Rust or Python repo up with strict linting and type checking, so tools enforce rules (exhaustive enum matches, no panics, no untyped code) instead of prompts and reviews. Use when the user asks to set up a repo's linters, clippy lints, basedpyright or ruff, a `just check` gate, or lint hooks for commits, CI or coding agents. Only configures tooling: it does not fix or review findings."
---

# Strict setup

Set the tooling up, prove it works, stop. Lint findings in the repo are someone else's task: don't fix, list, count or summarize them, and don't add suppressions for them.

`<skill>` below is this folder.

## 1. Recon

```sh
node <skill>/scripts/recon.mjs [repo]
```

Read-only, no builds. It prints JSON: crates and Python projects with their lint config, the existing gate, hooks, CI, agent files and installed tools. For each crate:

- `lints`: `workspace` (inherits), `own` (its own table, so workspace changes don't reach it) or `none`.
- `missing`: lints to add. `allowed`: lints the repo turned off. Leave those off; they are decisions.

Open only the files you are about to change.

## 2. Suggest, then ask once

Show a short table: what exists, what is missing, the cheapest way to add it. Extend what is there (an existing `lint` recipe, Makefile, hook manager or workflow); never add a second gate beside it.

The base is always the lint config plus one gate command. Ask which extras to add (multi-select), and mark the one with the least effort for this repo as recommended:

- git pre-commit hook
- Claude Code hook
- CI workflow
- one line in AGENTS.md or CLAUDE.md naming the gate command (skip it if a hook already runs the gate)

Say in the question that both hooks block work while old code still breaks the new rules.

If recon shows nothing missing, say so and offer only the extras that are absent.

## 3. Write

Read the reference for what you are writing: [rust.md](references/rust.md), [python.md](references/python.md), [enforce.md](references/enforce.md).

- Add only what recon lists as missing. Never lower a level, override an `allow`, reorder a table or drop a comment.
- Touch config files only, never source files.
- Before you enable a blocking hook, run the gate once with its output discarded and look only at the exit code. If it fails, tell the user and ask before enabling the hook.

## 4. Prove, then stop

```sh
node <skill>/scripts/prove.mjs [repo]
```

It copies the repo's lint levels into a throwaway project with a known violation and checks that each tool reports it. It never lints the repo. Run recon again too: `missing` should be empty.

Report what was set up, the gate command, anything skipped, and the Python gap from python.md if it applies. Show the diff. Don't commit unless asked.
