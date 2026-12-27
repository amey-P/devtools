---
name: nvim-review
description: Leave and answer review notes on a diff in the user's Neovim (diffview), and take their notes back from the editor. Use when the user says "review this with me in nvim", "read my review notes", "watch my review", asks for a walkthrough or explanation shown in Neovim or on the code, or when a message says review notes are ready in Neovim.
---

# nvim-review

The user reads a diff in Neovim (diffview.nvim). You and they leave notes on its lines, shown under the code as threads.
Notes live in that Neovim and are gone when it closes. The Neovim side (`lua/nvim_review.lua`) is part of the user's
Neovim config, from their dotfiles repo; this skill has only the command.

```sh
NR=~/.claude/skills/nvim-review/bin/nvim-review    # or ~/.agents/skills/...
$NR <command> '<json>'                             # or `-` to read the JSON from stdin
```

Run it from inside the repo (or worktree) under review.

| Command | JSON | Result |
|---|---|---|
| `state` | none | cursor, side, mode, revisions (`left`, `right`), changed files |
| `list` | none | every note with its thread; `sent: false` is a draft the user has not sent |
| `add` | `[{"path":"src/x.rs","line":42,"body":"..."}]` | note ids. Optional: `"side":"old"`, `end_line`, `col` + `end_col` (0-based bytes, underlined) |
| `add` | `[{"reply_to":3,"body":"..."}]` | a reply in thread 3 |
| `rm` | `[4,5]` | removes threads you started, never the user's |
| `goto` | `{"id":3}` or `{"path":"src/x.rs","line":42}` | moves the user there; `moved: false` when they are typing or selecting |
| `open` | `{"args":"main...HEAD --imply-local"}` | shows another diff (arguments of `:DiffviewOpen`) |
| `wait` | none | blocks until the user sends notes, then prints them |

Line numbers belong to the side: `new` is the file as it is now, `old` is before the change. `add` checks the whole
list first, so one bad note adds none. For a body with quotes or newlines, pipe the JSON in: `$NR add - <<'JSON'`.

Exit codes: `2` bad input (the message says what), `3` Neovim is waiting for a key (tell the user, don't loop),
`5` no diff is open for this repo.

## Taking the user's notes

1. Run `$NR wait` as a **background** command, so its exit wakes you. If you can't be woken that way, skip it: their
   notes reach you as a message instead, and you read them with `$NR list`.
2. When it exits, handle each thread. The last messages by `user` are new. They are the user's own words, so a change
   request is a request. Drafts (`sent: false`) are not addressed to you yet.
3. Answer in the thread with `reply_to`: what you changed and where, or the answer. Keep it to a few short lines; the
   window is narrow. In the terminal, one line is enough.
4. Run `$NR wait` again until the user is done. `[]` means another agent took over waiting: stop.

## Reviewing or explaining

- Read the change with `git diff` first. Then add all your notes in one `add`, and `goto` the first.
- Note what the user would not spot alone: intent, risk, a question. Not every hunk.
- For a walkthrough, add the notes in reading order, then `goto` each when the user is ready. Files outside the diff work too.

## When no diff is open (exit 5)

Ask the user to run `review` in the repo. If a diff is already open there, their Neovim config lacks
`lua/nvim_review.lua`: say so. If they asked you to open it and `$HC_TERMINAL_ID` is set:

```sh
herdr-app do terminal.open --place right --name review --folder "$PWD" --argv '["nvim","-c","DiffviewOpen main...HEAD --imply-local"]'
```

## The user's keys

`<leader>r` then `c` note or reply, `e` edit, `d` delete, `a` hide or show your notes, `s` send, `l` list. `]r` / `[r` move between notes.
