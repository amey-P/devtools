# Python checks

Add to `pyproject.toml`. The scripts read this block, so it is the one list of settings this skill sets.

```toml
[tool.basedpyright]
typeCheckingMode = "strict"
reportMatchNotExhaustive = "error"
reportUnnecessaryTypeIgnoreComment = "error"

[tool.ruff.lint]
# ANN: annotations, no Any. E722, BLE001: no blanket except.
# PGH003, PGH004, RUF100: suppressions name their rule and are still needed.
extend-select = ["ANN", "E722", "BLE001", "PGH003", "PGH004", "RUF100"]
```

- Install: `uv add --dev basedpyright ruff`. Without uv, use the repo's own dependency manager.
- `pyrightconfig.json` overrides `[tool.basedpyright]`, and `ruff.toml` overrides `[tool.ruff]`. If recon lists one, put the settings there.
- An existing `[tool.pyright]` or mypy setup: ask before replacing it.
- If `select` is already set for ruff, still add `extend-select`; it adds to it.

Gate commands: `uv run basedpyright` and `uv run ruff check`.

## The gap to report

`reportMatchNotExhaustive` catches a missing case, but any `case _:` silences it, and the error message itself suggests adding `case _: pass`. No basedpyright or ruff rule catches that. `case _: assert_never(x)` keeps the check. State this once in the closing report; don't write it into AGENTS.md.

basedpyright is in maintenance mode (its docs, checked 2026-12-25): no new features or pyright releases. `reportMatchNotExhaustive` exists in pyright under the same name if the user wants to switch.
