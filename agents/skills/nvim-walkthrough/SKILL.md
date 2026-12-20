---
name: nvim-walkthrough
description: Show code walkthroughs, explanations and inline notes inside the user's Neovim instead of as text in the terminal, and take their questions back from the editor. Use when the user asks to walk through, tour or explain code "in nvim / in the editor / show me", to step through review findings, or when an explanation is anchored to many code locations. Only inside herdr-core ($HC_TERMINAL_ID set).
---

# nvim-walkthrough

`bin/nvim-ctl` (in this skill's directory) drives a Neovim instance over its RPC socket. It attaches to an nvim
whose cwd is inside your git root, or opens one in a herdr split to the right. Tours open in
their **own tabpage** with the code on the left and a markdown panel on the right. The skill never
writes the user's buffers or touches their windows.

```sh
NC=~/.claude/skills/nvim-walkthrough/bin/nvim-ctl
```

## Workflow
1. Read the code first. Write a tour to the scratchpad in CodeTour format; see `examples/demo.tour`.
   Use 3–10 steps of 5–30 lines each, with bodies of a few short markdown paragraphs. Anchor
   with `pattern` (a unique literal line, plus `span` for the line count) rather than `line`
   where you can, because patterns survive edits.
2. Run `$NC tour /path/x.tour`. It prints a JSON session summary. Check `steps[].stale` and
   `matches>1`, and fix any bad anchors.
3. End your turn with a one-line pointer ("walkthrough open in nvim: ]w/[w to move,
   <leader>wa to ask"). Questions come back as your next input.
4. One-offs don't need a tour file: `$NC explain src/x.rs:40-52 --title "Lock order" - <<'EOF' … EOF`.
   While a tour is running, `explain` appends a step and jumps to it.

## Messages from the editor
They arrive as `<hc from="tN">[nvim <kind> tour=<id> step=i/n path:L1-L2] text</hc>`. The user
typed them in nvim, so treat them as the user's own messages.
- `q`: a question. Read `path:L1-L2` yourself, then reply with `$NC say -` (it appears under the
  step in the panel). Use `note` for a line-level callout, or `explain`/`go` to show other code.
  Keep the chat reply in the terminal to one line.
- `done`: the step is understood. Move on with `$NC go next` if that helps.
- `pick`: the answer to your `ask`, in the form `prompt → choice`.

## Commands
| cmd | effect |
|---|---|
| `state` | JSON: session, cursor, visual selection, mode, steps. Run it to see what the user is looking at |
| `tour PATH` | open a tour at step 1 (replaces the current one) |
| `explain FILE:L1[-L2] [--title T] (TEXT \| -)` | show a range with an explanation |
| `go next\|prev\|N\|ID` | move to another step |
| `say (TEXT \| -)` | append your reply to the current step's thread |
| `note FILE:L [--kind info\|warn\|q] TEXT` | virtual-line callout under line L (stays until `clear`) |
| `ask PROMPT OPT…` | picker in nvim; the choice comes back as a `pick` message |
| `clear [--quit]` | close the tour tab and remove all marks/maps; `--quit` only quits an nvim the skill spawned |
| `sock` | print the socket it would use |

Flags before the command: `--sock PATH` (or `$NVIM_CTL_SOCK`) to target a specific nvim,
`--timeout SEC`, and `--reload` to reload the Lua modules after you edit the skill.

Exit codes: `3` means nvim is busy (a prompt or pending operator): tell the user, don't retry in
a loop. `4` is a timeout, `5` means no nvim was found and none could be spawned, `2` is a usage
error or a Lua error inside nvim (on stderr).

## Keys for the user (only in tour buffers, restored on clear)
`]w` / `[w` step · `gw` pick step · `<leader>wa` ask (normal: step or line; visual: selection) ·
`<leader>wd` done · `q` in the panel closes.

## Rules
- Run `state` before acting on an nvim you did not spawn, and say in one line that you are opening
  a tab there.
- Don't paste code into `say`; point at `path:L`. The panel is narrow, so write short paragraphs.
- Run `clear` when the walkthrough is over or the user moves on.
