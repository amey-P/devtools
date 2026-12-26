# Pi prompt palette

A pi plugin that parks the draft you are writing and finds it again later, plus past prompts
and pi's own slash commands. It adds two fixed keys, Ctrl+Shift+S and Ctrl+Shift+R.

Nothing the plugin does submits a prompt or runs a command. It only puts text in the editor;
you press Enter in pi.

## Keys

| Where | Key | Result |
|---|---|---|
| Editor with text | Ctrl+Shift+S | Park the whole draft (pasted blocks expanded) and clear the editor. |
| Editor empty or whitespace-only | Ctrl+Shift+S | Restore the newest parked draft and remove it from the stack. Shows `No parked drafts` when none. |
| Editor | Ctrl+Shift+R | Open the picker. The draft stays as it was. |
| Picker | Type, ↑/↓, PgUp/PgDn | Filter and move. |
| Picker | Enter | Insert the selected item at the cursor, or stage `/command `. |
| Picker | Ctrl+X, then Ctrl+X again | Delete the selected parked draft. Any other key cancels the pending delete. |
| Picker | Esc or Ctrl+C | Close without changing the editor or cursor. When a delete is pending, the first press only cancels the delete. |

Enter on a parked draft or past prompt inserts it at the cursor. Enter on a command puts
`/name ` in the editor as the whole message; a non-empty draft is parked first, with the
notice `Draft parked · Ctrl+Shift+S brings it back`. If parking is refused, nothing changes.
`/quit` and `!ls` are only placed in the editor, never run.

The footer shows `parked N` while there are parked drafts in this process.

## Picker

One overlay list over parked drafts, past prompts and pi's slash commands.

- With no query, parked drafts come first (newest first), then recent prompts (newest first).
  Commands are left out until you type.
- A typed query is split on spaces and every word must match. Commands whose name starts
  with the first word come first in pi's menu order (exact name first, and any remaining
  words must appear in the name or description), then parked drafts and prompts containing
  every word literally, then fuzzy matches via `fzf` 0.5.2 on command names/descriptions and
  draft/prompt titles/first lines. A leading `/` shows commands only; `/` alone lists every
  command.
- Commands come from pi's live `/` autocomplete provider, joined with `pi.getCommands()`
  metadata for descriptions and sources. If the command list cannot be read, the picker
  shows `commands unavailable · use /` (or `commands partial · use /` when only metadata
  fallback is available) and keeps the rest working.
- `fzf@0.5.2` is used at runtime. If the dependency is unavailable or throws, the picker
  falls back to a built-in literal matcher plus a bounded Levenshtein matcher on the same
  search fields, and still opens.
- History comes from the current session (all branches) and the 30 newest same-cwd session
  files next to it, read-only. Caps are 1,000 prompts and 64 MiB read (plus a 1 MiB per-line
  cap); if a limit is hit the picker shows `older prompts not shown`. Exact duplicate prompt
  texts are removed, keeping the newest. Skill calls are shown as `/skill:name arguments`.

## Scope and lifetime

Parked drafts are in memory only. The plugin has no config file, writes no stash files and
keeps no logs. Drafts last for the pi process: they survive `/new`, `/resume` and `/fork`
within the same process, and clear on `/reload`, quit or crash. Other pi windows have their
own stacks, and drafts are kept per canonical working directory.

Limits are 100 parked drafts and 256 KiB per draft. When the stack is full or a draft is
oversized, the draft is refused with a message, the editor is left untouched, and old drafts
are never evicted. Whitespace-only text is not parked.

## Install

From the agentctl repo:

```sh
./install.sh install plugins prompt-palette pi
./install.sh status plugins prompt-palette
./install.sh uninstall plugins prompt-palette pi
```

`fzf@0.5.2` is a declared dependency installed in the agentctl checkout (`npm install` at the
repo root). Restart existing pi sessions after installing, or run `/reload`.

No Vim component is included. The optional external `pi-vim-editor` package is not installed
by this plugin.

## Keys and conflicts

The plugin uses Ctrl+Shift+S and Ctrl+Shift+R, which do not collide with Pi's built-in
bindings. If your terminal does not report Ctrl+Shift combinations distinctly, the keys may
not reach Pi; use a terminal that supports the Kitty keyboard protocol if needed.

## Privacy and limits

Draft text stays in memory. The only disk access is read-only session JSONL files for
history (and loading the `fzf` dependency). Drafts, prompts and commands are never logged by
the plugin and never sent to a model by it; the plugin makes no network calls. Picker
rendering strips terminal control sequences from candidate text and notices.

## Rollback

Uninstall the plugin and restart pi:

```sh
./install.sh uninstall plugins prompt-palette pi
```

The plugin creates no files, so nothing is left on disk by it.
