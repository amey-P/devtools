# Python

- **Entry module** — Show each workflow here. A package can have several entry modules.
- **`__init__.py`** — Keep it light. A docstring pointing to the entry modules can suffice. Before re-exporting a function, check existing imports: a function named like a submodule shadows it.
- **Private** — Prefix private steps with `_`. If another module imports a `_name`, the decision is in the wrong place: have the owner expose the answer, e.g. `is_rejection(text)` instead of the marker and the normalizer.
- **Exclusive states** — Use a union of dataclasses.
- **Interchangeable providers** — Use a `Protocol` with only the methods the caller uses.
