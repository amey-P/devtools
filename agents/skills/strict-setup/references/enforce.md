# Running the gate

Everything calls one command, so people, agents, hooks and CI run the same thing. Names below assume `just`. With a Makefile or other runner, add the same targets there.

## Gate

```just
# Every check. Stops at the first failure.
check: lint

# Lints and types; any warning fails.
lint:
    cargo clippy --workspace --all-targets -- -D warnings
    uv run basedpyright
    uv run ruff check
```

Keep only the lines for languages the repo has. If `check` or `lint` exists, add to it. In a mixed repo, run the Python lines from the folder of that `pyproject.toml`.

## Pre-commit hook

If the repo uses pre-commit, lefthook or husky, add `just lint` there. If `.git/hooks` already holds hooks, extend those: setting `core.hooksPath` turns them off. Otherwise commit `.githooks/pre-commit` (executable):

```sh
#!/bin/sh
# Lints the working tree, not only what is staged.
git diff --cached --name-only | grep -qE '\.(rs|py|pyi)$|(^|/)(Cargo|clippy|pyproject)\.toml$' || exit 0
exec just lint
```

Then `git config core.hooksPath .githooks`. That setting is per clone, so also add a recipe that runs it and tell the user.

## Claude Code hook

Commit `.claude/hooks/lint-gate.sh` (executable). It runs when the agent finishes a turn and returns failures to it:

```sh
#!/bin/sh
# Exit 2 sends stderr back to the agent. stop_hook_active means it was already sent once.
grep -q '"stop_hook_active": *true' && exit 0
cd "$CLAUDE_PROJECT_DIR" || exit 0
git status --porcelain | grep -qE '\.(rs|py|pyi)$' || exit 0
out=$(just lint 2>&1) && exit 0
printf '%s\n' "$out" | tail -n 60 >&2
exit 2
```

Merge into the project's `.claude/settings.json`, keeping hooks that are there:

```json
{
  "hooks": {
    "Stop": [
      { "hooks": [{ "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/lint-gate.sh", "timeout": 300 }] }
    ]
  }
}
```

## CI

Add a step to an existing workflow if there is one. Otherwise create `.github/workflows/check.yml`. Look up the current major version of each action first.

```yaml
name: check
on: [push, pull_request]
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<major>
      - uses: dtolnay/rust-toolchain@stable   # Rust; needs components: clippy
        with: { components: clippy }
      - uses: astral-sh/setup-uv@<major>      # Python
      - uses: extractions/setup-just@<major>
      - run: just check
```

## AGENTS.md or CLAUDE.md

One line in the file the repo already has: "Run `just check` before you finish." No lint rules in prose: the linter's message already says what to fix.
