# agentctl

One repo for everything custom around my coding agents: mods, layouts and agent integrations for the [Herdr app](https://herdr.dev), the pi and Claude Code configs I wrote (statuslines, skills), and the herdr subagents MCP server. One script installs them on macOS, Linux or Windows.

| Project | Installs | Into `$HERDR_APP_HOME` |
|---|---|---|
| `herdr-git/` | Git section in the minimal layout's sidebar, plus a full commit-graph window on ctrl-shift-g (see below) | `mods/git` |
| `herdr-beads/` | Beads (`bd`) board for the focused repo, in a floating window on ctrl-shift-b | `mods/beads` |
| `herdr-minimal/` | The minimal layout and the space-icons mod | `layouts/minimal.{json,svg}`, `mods/space-icons` |
| `herdr-sidebar/` | Space-tree sidebar mod, used by the minimal layout | `mods/space-tree` |
| `herdr-usage/` | Agent usage widget at the bottom of the minimal layout's sidebar, plus its settings page (ctrl-shift-u) (see below) | `mods/agent-usage`, `mods/usage-settings` |
| `herdr-fleet/` | Fleet: every agent and sub-agent (headless ones too) as cards on one canvas, with arrows for who started whom and who messages whom, in a floating window on ctrl-shift-a (see below) | `mods/fleet` |
| `herdr-peruse/` | Peruse mods: read and annotate any markdown (agent docs, plans, quick decisions), its inbox and settings | `mods/peruse`, `mods/peruse-inbox`, `mods/peruse-settings`, plus `mods/review` (a shim for the old name; see [its README](herdr-peruse/README.md)) |
| `plugins/` → *plugins* (opt-in) | Coding-agent plugins, each installable into several agents. `plugins/peruse`: peruse's Claude Code plugin (hooks, skill) and pi extension, from one folder ([README](plugins/peruse/README.md)); `plugins/modes`: pi modes for tools, MCP servers, skills and prompt ([README](plugins/modes/README.md)); `plugins/prompt-palette`: park drafts with Ctrl+Shift+S and pick parked drafts, past prompts and slash commands with Ctrl+Shift+R ([README](plugins/prompt-palette/README.md)); `plugins/zen`: toggle folded Pi chat with Ctrl+Alt+Z and expand details with Ctrl+O ([README](plugins/zen/README.md)) | Claude Code's `agentctl` marketplace, pi's settings |
| `agents/` → *links* (opt-in) | The default instructions every session gets (`AGENTS.md`, symlinked as Claude's `CLAUDE.md` too), pi powerline statusline extension, Claude Code statusline, custom skills (every folder in `agents/skills/`), hc role templates (`agents/herdr-templates/`: worker, coder, planner, orchestrator, judge, ideator), symlinked so edits apply at once | `~/.pi/agent/AGENTS.md`, `~/.claude/CLAUDE.md`, `~/.pi/agent/extensions/`, `~/.claude/statusline.sh`, `~/.agents/skills/` and `~/.claude/skills/`, `~/.config/herdr-core/templates/` |
| `telemetry/` → *telemetry* (opt-in) | Local-first agent telemetry: loopback mitmproxy service + capture addon, CA/env generation, per-agent settings patches, JSONL event/body store (optional SQLite import) and report ([README](telemetry/README.md)) | user services (`~/Library/LaunchAgents/dev.agentctl.telemetry*.plist` or `~/.config/systemd/user/agent-telemetry.service`), env in `~/.config/agent-telemetry/`, data in `~/.local/state/agentctl/telemetry/` |
| `herdr-subagents-mcp/` | Rust MCP server for spawning and steering herdr subagents (build with `cargo build --release`) | **not registered**; see [its README](herdr-subagents-mcp/README.md) to register it again |

`HERDR_APP_HOME` defaults to `~/.config/herdr-app`.

## Install

```sh
git clone https://github.com/amey-P/devtools.git agentctl && cd agentctl
./install.sh                 # install everything
./install.sh install git     # or one target: git | minimal | sidebar | usage | fleet | peruse
./install.sh install telemetry   # opt-in: local mitmproxy capture (see below)
./install.sh status          # ● current  ◐ differs/symlink  ○ missing; exit 0 when all current
./install.sh uninstall [target]
```

**Agent plugins are opt-in and kept apart from the mods.** `install`, `status` and every mod target leave Claude Code and pi alone. A plugin is a folder under `plugins/`; its targets come from what's in it (`.claude-plugin/plugin.json` for Claude, a `"pi"` field in `package.json` for pi).

```sh
./install.sh install plugins peruse [claude|pi]   # opt in: every agent on PATH, or one
./install.sh install plugins                      # refresh whatever is installed (never adds one)
./install.sh status plugins [peruse]              # ● current  ◐ differs  · not installed
./install.sh uninstall plugins [peruse] [claude|pi]
./install.sh bump peruse patch                    # after editing it: Claude caches plugins by version
```

Being installed is what counts as opted in, so there's no state file. A plugin that needs a Herdr mod (peruse needs the peruse mods) only warns when it's missing; install the mod with its own target. The old `agents` target still works and maps to `plugins`. The logic lives in `scripts/plugins.mjs`.

**Agent configs are opt-in too.** `./install.sh install links` symlinks `agents/` into `~/.pi`, `~/.claude` and `~/.agents` (an existing real file is moved to `~/.local/state/agentctl/backup/`, not beside it, where pi or the skill loader would still pick it up); `status links` and `uninstall links` work the same way. Unlike Herdr mods these load fine through a symlink, so there's nothing to re-sync. The list lives in `scripts/links.mjs`.

**Telemetry is opt-in.** `./install.sh install telemetry` starts a local loopback `mitmdump` service (macOS LaunchAgent or Linux systemd user unit), generates a local CA + `~/.config/agent-telemetry/env`, patches Claude Code and (if installed) opencode settings to use it (pi, omp and codex receive proxy + CA from the env), and stores token/model events and sanitized LLM bodies as gzipped JSONL in `~/.local/state/agentctl/telemetry/` (optional SQLite snapshot via `telemetry/sqlite_import.py`). `./install.sh status telemetry`, `./install.sh telemetry doctor`, `./install.sh uninstall telemetry [--purge]` manage it. Mitmproxy itself comes from dotfiles (`mitmproxy` package); the env file is sourced by dotfiles' `07-telemetry.zsh`. Herdr-launched agents need herdr-core's environment, so restart it once after install: `source ~/.config/agent-telemetry/env && hc server stop && hc server start`. Full details, analysis and limitations: [`telemetry/README.md`](telemetry/README.md).

**Skills.** Each `agents/skills/<name>/` with a `SKILL.md` (frontmatter `name` must equal the folder name) is linked to both `~/.agents/skills/<name>` and `~/.claude/skills/<name>`. Adding, renaming or removing one needs `install links` again, which also removes links whose skill folder is gone. Skills from other installers in those folders are left alone.

`strict-setup` sets a Rust or Python repo up with strict lints, type checks and one gate command. It only configures: findings are left for you. Tests: `node --test agents/skills/strict-setup/scripts/test/setup.test.mjs`.

**hc role templates.** Each `agents/herdr-templates/<name>.md` (frontmatter `name` must equal the filename) is linked to `~/.config/herdr-core/templates/<name>.md`, so `hc run <name> "<task>"` uses the repo's copy. Editing one applies at once; adding, renaming or removing one needs `install links` again, which also removes links whose template is gone (`status links` shows them as `dangling`). Your own templates in that folder are left alone. Commands use absolute Homebrew paths (`/opt/homebrew/bin/{pi,claude,codex}`).

| Template | Runs | When to choose it |
|---|---|---|
| `worker` | pi, `opencode-go/deepseek-v4.1-flash`, default thinking | Choose for a quick lookup, a command, or a small edit with no commit. |
| `coder` | pi, `opencode-go/glm-5.3-flash`, default thinking | Choose for a code change that should be tested and committed. |
| `planner` | Claude Opus, effort medium | Choose when a goal needs a written, verifiable plan before coding. |
| `orchestrator` | Claude Sonnet, default effort | Choose to carry a multi-step plan to completion by delegating to other agents. |
| `judge` | Codex `gpt-6.3-astra`, reasoning high, `workspace-write` | Choose for an independent review of code, tests or a plan, with an optional PASS/FAIL verdict. |
| `ideator` | Codex `gpt-6.3-astra`, reasoning medium | Choose to compare approaches and get a recommendation before deciding. |

You can also skip the clone:

```sh
curl -fsSL https://raw.githubusercontent.com/amey-P/devtools/main/install.sh | bash
curl -fsSL https://raw.githubusercontent.com/amey-P/devtools/main/install.sh | bash -s -- install peruse   # pass a command/target
```

On Windows (PowerShell), run `.\install.ps1` in a clone (same commands and targets), or skip the clone:

```powershell
irm https://raw.githubusercontent.com/amey-P/devtools/main/install.ps1 | iex
```

That clones into `%LOCALAPPDATA%\herdr-devtools`. Both scripts only bootstrap: the work happens in `install.mjs`, which you can also run directly with `node install.mjs …` on any OS.

The bootstrap clones into `~/.local/share/herdr-devtools`, or pulls there if a clone already exists, and then runs that copy's `install.sh`.

**Requirements:** Node.js 18+, and `git` for the bootstrap. Nothing else: no rsync, no bash on Windows. When Node is missing, the scripts print the install command for your OS (brew, apt, dnf, pacman, apk, zypper or winget). Herdr's home is `HERDR_APP_HOME`, else what `herdr-app --help` reports, else `~/.config/herdr-app`. The `plugins` target installs into Claude and pi only when `claude` or `pi` is on PATH. When `herdr-app` is on PATH, each mod is validated with `herdr-app check`.

| Variable | Default | |
|---|---|---|
| `HERDR_APP_HOME` | `~/.config/herdr-app` | Herdr's home |
| `HERDR_DEVTOOLS_REPO` | `https://github.com/amey-P/devtools.git` | Git URL the bootstrap clones from |
| `HERDR_DEVTOOLS_DIR` | `~/.local/share/herdr-devtools` | Where the bootstrap clones to |

## Spaces and tabs in the sidebar

The minimal layout's sidebar lists tabs under each open space. The active space stays open. Use the chevron to open or fold any other space. Herdr remembers your choice.

Click a space or tab to select it, double-click to rename it, or right-click for its menu. You can change a space's colour from that menu. The `+` beside **Spaces** creates a space. The `+` on the active space's row opens the **New tab** menu.

Each tab shows a program icon and a name. Automatic names follow the agent's live title when available. A spinner means the tab is working, a dot means it's blocked or done, and idle tabs have no mark. A folded space shows the most urgent status across its tabs.

When you add another machine, the sidebar groups spaces by machine, including machines with no open spaces. A check means the machine is ready. Hover over a heading or rail icon for details. Click a machine’s name to hide or show its inactive spaces. Use its `+` to open a space there. The active space stays visible, and the rail always shows every space. Click **needs login** or **rebuilt** (an `!` in the rail) to open **Settings > Machines**. The sidebar checks connections every 15 seconds while the window is visible.

Below 160px, the sidebar shows an avatar for each space and program icons for the active space's tabs. Hover over an avatar or icon to see its name.

Before upgrading, save any custom `overrides.json` or icons from `mods/space-tree`. Running `node install.mjs install sidebar` removes the old overrides, bundled icons and generated icons from that folder. The separate `space-icons` mod keeps its own files.

## Beads in the sidebar

`herdr-beads` is a section of the minimal layout's sidebar plus a board window. The sidebar shows `Beads 23/36` (closed/total) and an open button, then In progress, Ready and Blocked groups; In progress and Blocked rows show the title, then ID and time or what it waits on, Ready rows are shorter, the header and Blocked stay pinned while the middle scrolls, and Blocked folds. Under 220px of height it shows three group links only; without beads it is one line. On the narrow icon rail each group has an icon and count, a red `P0` under a group that has one, and `!` when stale; hover lists the group and a click opens the board there. Clicking a bead opens it on the board.

ctrl-shift-b opens the board as a floating window (80% of the window). Two git rows sit above a filter row: the first shows repo, branch, changed files, ahead/behind base, latest subject and its age, with git window, refresh and close buttons; the second shows worktree totals and trouble named by worktree (operation, conflicts and blocked agent), with an Agents menu on the right. Clicking one of a bead's commits in its detail opens it in the git window. Below are four columns in order: In progress, Ready, Blocked and Closed; an epic with children is a filter with progress, never a card, and a childless epic is a card. Under 1200px the board shows four pinned count buttons above one grouped list, with detail beside it.

| Keys | Action |
|---|---|
| `h j k l`, arrows | Move |
| `1` `2` `3` `4` | In progress, Ready, Blocked, Closed |
| `/`, `r`, `?`, `Esc` | Search; read again; these keys; back or close |
| `Tab`, `Enter` | Detail and back; open the detail |
| `c`, `x`, `p` then `0`–`4` | Claim a ready bead; close with a reason; set the priority |
| `i`, `y` | Paste the ID and title into the terminal; copy the ID |

Edits (claim, priority, close with a nonblank reason, reopen) all go through `bd`, one at a time. Before writing, it asks `bd` for the exact bead and database again; a bead moves only after `bd` confirms and the data is read again. It never passes `--force`, and `bd`'s refusal is shown as is. Reopen is a button in the detail, without a key.

`i` pastes the bead's ID and title into the last focused terminal without Enter, and replaces the clipboard.

The mod needs `bd` on the repo's machine; `bv` is not used.

Install with `node install.mjs install beads git minimal`; the minimal layout option **Show beads** hides the sidebar section. `node --test herdr-beads/test/*.test.mjs` runs the tests.

## Git in the sidebar

`herdr-git` is a section at the bottom of the minimal layout's sidebar, above the usage widget (the sidebar's `git` block). Closed, it is one row: the branch with a clean/dirty/conflict dot, a rebase/merge/cherry-pick/revert/bisect in progress (with its step), the number of changed files and ahead/behind. Clicking it opens the block (Herdr keeps the size, so it stays open across restarts). The block describes the current worktree only: its working tree, how far it is ahead of and behind the base branch, its recent and incoming commits, and the agents whose terminals are in it (click one to focus it). With more than one checkout, a row at the bottom sums up the rest (`5 worktrees · 2 dirty · 1 blocked`) and opens the overview. The commit graph and commit details are too wide for the sidebar: the graph button, or ctrl-shift-g, opens the full view as a window. The command palette lists it too, as "Git: worktrees and history". On the narrow icon rail the row shrinks to the branch glyph, and a click opens that window.

### Worktree overview

Built for agent workflows where each agent works in its own `git worktree`. When the repo has more than one checkout, the window opens on an overview with one card per worktree. Each card shows:

- the branch and folder
- an operation in progress and conflicts
- how far it is ahead of and behind the base branch, and its upstream
- changed files and lines, and the last commit
- `merged`, `no commits yet`, `locked` or `missing` when they apply
- the agents working in it, with their status (click one to focus it)

The worktree you're in comes first. The rest are ordered by what needs you: a conflict or a stopped rebase, then a blocked agent, a finished agent, uncommitted work and unmerged commits; clean ones come next, and merged or missing ones last. Click a card (or j/k and Enter) to drill into the full view for that worktree. Its history starts on "Since main", which shows only that worktree's own commits. Esc or `‹ Worktrees` goes back. In the window, the mouse's back and forward side buttons step through where you've been: the overview, the worktree you drilled into and the commits you selected (the last 50 steps; the sidebar ignores them). `o` opens the worktree's space. The base branch is `git config herdr.base` if set, else `origin/HEAD`, else `main`/`master`/`trunk`. Cards refresh every 8 seconds while the overview is shown, and right away when anything under the shared git dir changes. While Herdr's window isn't visible (minimized, hidden, covered or on another Space) the periodic refreshes pause, and one full refresh runs within about 2 seconds of it coming back; the file watch keeps working meanwhile.

It follows the focused terminal's repo, falling back to the tab's other terminals and the space's folder. It handles ordinary checkouts, linked worktrees, submodules, a folder inside `.git` and bare repos (including the `.bare` + worktrees layout), on this machine or a space's. Locally it watches the work tree and both git dirs, so commits made in any worktree show up at once. ctrl-shift-g opens the full view in any layout (`./install.sh install git` rebinds the old split-pane key; anything else bound there is left alone). Drag a changed file from the status card (sidebar or window), or a file that still exists from a commit's details, into a terminal and its absolute path is typed there; deleted files don't drag. `node --test herdr-git/test` runs its unit tests.

## Fleet

`herdr-fleet/fleet` shows every agent from one level up: one canvas in a floating window. ctrl-shift-a opens it and closes it again (`mod.open {name: "fleet"}`; the command palette has it too). Drag its header to move the window: it reopens where you left it.

- **Agents are free cards.** A card shows its state glyph, name and address, what the agent says it's doing (else its title or task), and tags. The tags cover headless, role (template), model, why it's blocked, its tab when the space has several, its machine, and how it ended. A card with more than four tags keeps the hot blocked reason full-size and non-shrinking, keeps the model full when it fits and otherwise shrinks/truncates it with the full model tooltip, keeps other tags while they fit the row, and collapses the rest into a non-shrinking `+N` badge that stays visible inside the 224px row and lists the hidden tags in its tooltip; a four-or-fewer-tag row shrinks/truncates with full tooltips. A braille sparkline of its last hour sits at the bottom (12 cells folded, 16 unfolded), with the footer row constrained/overflow-hidden and its status/duration truncating with a full tooltip so a full-hour footer fits the card content. The header row bounds and truncates a long qualified address (`max_w <= 128`, full address tooltip) so the name keeps at least 48px even for long remote machine addresses. A blocked agent's card has a border in the blocked color. Headless sub-agents (started with `visible: false`, so no pane) are cards like any other. Finished ones show dimmed for 15 minutes. State/branch/chevron/close marks are SVG icons, not text glyphs, and the UI uses a readable 11–16px scale with contrast-checked tokens. Closed cards are button-role tiles with a click activation path (press/release and double-click focus still work), while only the selected open card tile is a non-button `group` so dossier controls never nest in a button; a previously selected fading tile returns to `button` role and its inactive dossier controls are disabled with no stale labels, tab stops or handlers. Every interactive control shows a visible focus style, including a 2px focusable ring on card tiles around their inset summary, and tab order follows the header, rail (when scoped), canvas and footer (inside an open dossier: header head, header close, body links/messages, then actions). Header fit is dynamic from the available width: primary `LIVE`, `BLOCKED` and `WORKING` counts always stay visible, secondary counters collapse into an accessible `+N` status (tooltip and accessibility label list them) whenever they do not all fit (and always below 760px), machine bits are capped into `+M` with per-machine state tooltips/labels while long machine names truncate with full labels, and the clock is hidden first when room is needed (also below 440px) then machine bits are dropped (leaving only `+M` when space is tight, including at 400/420) before counts can clip.
- **Hierarchy is arrows.** A solid arrow runs from each parent to its children, laid out as a tidy tree: parents above, children centred below. An agent with more than four sub-agents hangs them in columns off a trunk instead of one long row; in a scoped space, wide/dense blocks wrap into fewer columns (down to one) so a dense fan fits the scoped canvas width without overlaps.
- **Messages are dashed arrows** with a `×n` count, brighter when recent (under 5 minutes, then under 30). Hover the count for the last message, or click it to jump between the two agents. The dossier message log shows the newest 8 rows and marks longer logs `latest 8 of N` (compact `8/N` with the full label as tooltip when narrow). The legend sits in its own flow row below the rail/canvas and above the footer, so it never overlays cards, an open dossier or help; its height adjusts for compact wrapped edge items and status rows, shrinking the canvas/dossier/help viewport; when several statuses are active together (poll/read/scan), they collapse into one combined truncating status row (all status texts in its label/tooltip) that stays <=44px with the edge row at 400/420/520. Below 720px wide the legend edge items are icon-only but keep role `image`, an accessibility label and a tooltip (wide items add visible text), while capture-status text stays full (role `status` with accessibility label/tooltip): `no messages seen yet` when empty and healthy, `scanning messages…` while reads are pending, and `message capture failed · retrying` / `poll failed · retrying` on failure (a failed poll at startup leaves finished extras empty, while a failed poll after a successful poll keeps the last-known finished extras available while degraded); failed reads retry with bounded backoff and recover on the same turn without waiting for a new message.
- **Spaces are faint washes** with a hairline edge and a small label: the space name, total agent count, blocked count (in color) and the branch, in that order. Remote-machine spaces and `unplaced` groups carry their machine prefix (`pi · box`, `pi · unplaced`) in the overview label, scoped heading and rail row/tooltip/accessibility label, including when a single remote machine is the only active machine or when a remote empty space sits alongside active local agents (only local-only fleets stay plain); rail accessible labels pluralize (`1 agent`, `2 agents`). Long space names truncate with a full-name tooltip while counts stay visible, and the scoped heading is width-constrained to the canvas with a full-label tooltip. Spaces without agents sit as chips in the bottom-left corner. Agents outside any space go in an `unplaced` wash. A terminal is placed by its pane, its `herdr.space`/`herdr.tab` labels, its parent, or its `where` label. Click or double-click a space's label to open that space alone and persist it; the label also activates through its button role.
- **The dossier is the card.** Click a card and it opens in place, on top, at up to 460px wide (shrinking to fit a scoped canvas with padding) and capped to the actual canvas viewport above the legend flow row with a scrollable body, so the open/revealed dossier and its action buttons never overlap the legend. It shows state, progress, title, task, model/effort/permission flags, links to its parent and children, folder, running command, uptime, time in state and turn, flags, how it ended, its last hour, and the messages it sent and received. At narrow widths the action row wraps inside the dossier; at dossier width <=320px (covering the 520 scoped dossier and 400/420) the compact header hides the program icon and short id while keeping a usable truncated name with tooltip, action buttons are 24px icon+short-label controls with full accessible labels/tooltips that wrap into at most two rows, and the scrollable body keeps at least 40px at 400/420 (>0 at 520 under stacked statuses); each enabled action has one tab stop. Body rows adapt to the content width (activity spark columns, 4-12-cell progress meter, `PERMISSION` key/label fit or truncate+tooltip, compact `8/N` message heading with full tooltip, long flag tags shrinking/truncating with full tooltip). Message rows stack when the dossier is <=240px wide (a 62px truncating tooltipped time cell and 24px recipient on one line, full-width body below), while wider narrow rows use fixed 56/84 or 68/110 time/recipient columns. Buttons focus, peek, pin/unpin, fold its sub-agents, or give a headless agent a pane; disabled ended actions explain `agent ended (not live)` on hover and drop active shortcut glyphs, and a blocked alert shows its reason without repeating the state word. Close it with its visible `✕` control, its header, empty canvas, or `Esc`. Absent message recipients are shown disabled rather than as dead links.

**Packing.** Each space packs its agents into rows whose shape suits the window. The spaces then go onto the canvas largest first, each into the lowest gap that fits, so short spaces fill in beside tall ones. When everything fits strictly inside the window (no overflow allowance), the overview sits centred; the canvas area excludes the legend flow row and, when empty spaces exist, the bottom-left empty-spaces tray inset, so tight fits stay clear of both.

**One space at a time.** When the overview no longer fits the window, Fleet switches to showing one space, with a rail of spaces on the left; the rail starts with an `overview` row that pins the overview, and empty spaces sit at the bottom under `EMPTY`. Each rail row shows the space name, total agent count, blocked icon/count and branch in that order (plus its state icon), with remote-machine rows machine-prefixed (`pi · box`) so same-named local/remote spaces differ; long names truncate with full-name tooltips. Click a space, or press `[`/`]`, to switch. Fleet starts on the space holding the open card, else the first one with a blocked agent, else the active one. A message to or from another space ends in a chip naming that space and agent, kept inside the viewport width with truncated labels and a visible `×n` count; click it to go there (folded children still keep their space's stub, deduped onto the visible ancestor). The scoped layout wraps dense blocks to fit the canvas width, and its home pan shifts to fit cards/chips when they fit or anchors at the top so the heading and top/root card stay visible when content is taller than the canvas viewport (the legend is a separate flow row below the canvas, never overlapping cards/dossier/help; compact legend edge items are icon-only below 720px but keep role `image`, accessibility label and tooltip, capture status text stays full for one status, and multiple simultaneous statuses collapse into one combined truncating summary row that stays <=44px at 400/420/520). The scoped home pan is computed from the closed-layout cards/chips, so `0`/home while a dossier is open stores the clean home; at 420/400-wide scoped canvases the fixed 252px closed card can clip at the right edge (the dossier still shrinks to fit with its <=320px compact header/actions, adaptive body rows, >=40px body at 400/420 and stacked message rows). Selecting an agent elsewhere (`Tab`, `n`, a link in a card, `m` message jump) switches to its space. `z` pins the other view (the overview, or one space) and pressing it again goes back to choosing automatically; on an empty fleet `z`/mode is a no-op and the footer stays `OVERVIEW · AUTO`. The footer shows the current view; filtering in a scoped view searches the whole fleet and transiently switches to a matching space, restoring the prior space when the filter clears unless you explicitly choose a space or pin the view (the auto-switch itself is not saved); a query matching a folded child unfolds it just for the filter.

Moving around: drag empty canvas, or scroll, to pan. Drag a card to move it: it keeps that offset from its automatic spot as agents come and go, until `r` lays everything out again. `0` or the footer home control pans back home: in the overview it clears the saved pan so a reopen starts clean, and each space keeps its own pan (the scoped home fits cards/chips or top-anchors when taller than the canvas viewport, and uses the closed layout even when a dossier is open; a stored overview pan is restored on reopen). Single-click or double-click a space label to open that space; double-click a card to focus its agent, while double-clicking a dossier header does not fall through to focus. Footer controls also open the filter, jump to the next blocked/errored agent, toggle shells and finished terminals, reset moved cards (`fleet-relayout`), switch mode, reset home and open shortcut help by pointer; footer labels compact with state in tooltips at narrow widths and switch to single keys below 520px (`n`/`s`/`f`/`0`/`r`/`z`/`?`, icon-only filter); the clock is hidden below 440px (or whenever header fit needs the room), the view state prints uppercase below 440px or whenever a committed pill is shown, the hint shortens and truncates with a full tooltip whenever it does not fit (and hides while a committed filter is active), a committed filter shows as a bounded truncated pill that keeps at least 6 visible query characters with its full query on hover and marks the filter control active, and the focusable filter edit box fits its keep/clear controls with the query truncating while nonessential controls drop out in edit mode, so pointer users can finish or leave filtering without the keyboard. Whitespace-only queries are treated as no filter (neutral empty copy, all cards on a populated fleet, no pill); a long no-match message is constrained to the canvas width and wraps with the full query on hover. When no agent is blocked or errored, next is disabled with a `no blocked or errored agents` tooltip.

Keys: arrow keys or `h`/`j`/`k`/`l` move to the nearest card in that direction, `Tab`/`⇧Tab` walk the tree (from no selection `Tab` starts at the first agent and `⇧Tab` wraps to the last; folded targets unfold/reveal instead of becoming an invisible selection), `Enter` focuses the agent (and closes Fleet), `p` peeks, `Shift+K` gives a headless agent a pane, `Shift+P` pins/unpins the selected pane agent, `m` jumps to/cycles message peers, `Space` folds or unfolds a parent with children (a leaf is a no-op), `n` jumps to the next blocked or errored agent, `/` filters (non-matching cards dim only their non-text cues — surface/border, state glyph, blocked marks/tags/tone, folded badge, program image icon (dimmed by opacity) and sparkline — while all text stays readable; zero matches hide tiles with `Nothing matches "…".`, and `/` reopens prefilled with `Esc` restoring the committed query), `s` shows shells, `f` shows every finished terminal, `z` switches between the overview and one space (no-op when the fleet is empty), `[`/`]` step through spaces, `?` toggles the scrollable shortcut help with a visible close button (narrow windows use compact single-line `key · description` rows so the list is much shorter while staying scrollable and within 3x its height budget even under three stacked statuses; while help is open, `?`/`Esc` close it before any filter edit receives keys), and `Esc` otherwise walks the ladder: restore/clear the filter (restoring the committed query while editing), then clear selection, then close Fleet. Pointer filter editing has `keep`/`clear` buttons and a truncating query, fits a compact edit layout with nonessential controls omitted at narrow widths, and exits when another control, card or empty canvas is pressed; clicking help exits edit first. When no cards show only because shells or finished terminals are hidden, the empty state names the hidden counts and offers clickable show controls; malformed saved view state falls back to safe defaults.

**How messages are found.** herdr-core has no event for `hc send`. Instead it types each one into the receiver as `<hc from="t7 name">…</hc>`, and its own notes to a parent as `<hc>t7 name is blocked…</hc>`. When an agent's turn counter moves, Fleet reads its screen (`hc read --lines 600`, three at a time, only while the window is open) and keeps the blocks that start a line (up to 500, kept across restarts). So: there are no messages when hc's `notes = false`. A message that scrolled out of history, or that the agent's UI collapsed (a long paste shown as `[Pasted text]`), before Fleet read it is missed. The time shown is when Fleet first saw it. The sparklines also only fill in while Fleet is open, dated back by `status_ms` (or when Herdr saw the state begin) for the state an agent is in.

`node --test herdr-fleet/test` runs its unit tests (tree placement, message parsing, canvas packing on random fleets, arrows, the space view and its stubs, activity buckets, palette contrast).

## Agent usage widget

`herdr-usage/agent-usage` shows one row per tracked service (Claude Code, Codex, pi, OpenCode Go) at the bottom of the sidebar: a bar for the plan limit in use (5h window, with ticks for the other windows — weekly and monthly where the service has them), the percent or today's cost, and a dot that pulses while one of its agents works. Bars turn green, then amber at 50%, then red at 80%. Hover the strip for a detail card with every limit window, reset times, today and 7-day tokens and cost, a 7-day sparkline and the live agents (click a dot to focus it). Click the strip to pin the detail open. A folded sidebar shows a rail of tiles instead. Bind `agent-usage.toggle` or `agent-usage.refresh` in `keys.json` if you want keys for them.

**Toggling and swapping services.** Each service has a switch in the detail card — flip it off and the service disappears from the strip, the card and the rail (the card footer shows "N hidden · show" to bring them back). Which services exist at all is `herdr-usage/agent-usage/services.json`: add, remove or set `"enabled": false` there and sync — no code changes. Each entry gives the row's `label`, `icon`, `brand` color, how live agents match it (`program`/`apps`), and `api: true` for services whose usage lives server-side instead of in local logs.

**Settings (ctrl-shift-u).** The ⚙ in the card's footer, ctrl-shift-u, or the command palette entry "Usage settings", opens a floating settings window (bind `mod.open {name: "usage-settings"}` if your keys.json lost the binding — `./install.sh install usage` adds it for you). Per service: enabled (off = not scanned at all) and in strip (off = scanned, but left out of the widget; the card's switch writes the same setting). Global: how often the scanner re-reads logs (1–60 min) and the limit APIs (5–60 min), plus a clear-cache button. Your edits go to `<HERDR_APP_HOME>/data/agent-usage/config.json`, holding only what differs from the defaults, so re-running the installer or `sync.sh` never clobbers them; the widget follows changes live (it watches the file). A hand-broken config.json is never overwritten: the widget keeps its last good settings and Save refuses until the file parses. Labels, icons, colors and live-agent matchers stay in `services.json`; estimate prices, API endpoints and log dirs live in `scan.mjs`. The widget tells the scanner which services to scan (`scan.mjs --services a,b`), so `scan.mjs` never reads config.json.

It runs `node scan.mjs` from the mod folder every `scan.everyMinutes` (a minute by default, set in the settings). While Herdr's window isn't visible the scans pause; within about 2 seconds of it coming back the widget checks whether one is due and runs it if so. The scanner:

- reads session logs under `~/.claude/projects`, `~/.pi/agent/sessions` and `~/.codex/sessions` (last 8 days) and caches its read offsets in `~/.cache/herdr-agent-usage/`.
- every `scan.limitsEveryMinutes` (five minutes by default), reads the Claude Code OAuth token (from the macOS Keychain item `Claude Code-credentials` or `~/.claude/.credentials.json`) and calls `https://api.anthropic.com/api/oauth/usage` for plan limits. It never refreshes or prints the token. If the token has expired, the card asks you to reconnect. Codex limits come from its logs, with no network call.
- asks `https://opencode.ai/zen/go/v1/usage` (with the plan's API key) for OpenCode Go's rolling 5h / weekly / monthly usage. The key is taken from the first of: `OPENCODE_GO_API_KEY` (or `OPENCODE_API_KEY` / `OPENCODE_ZEN_API_KEY`), pi's `~/.pi/agent/auth.json`, or the opencode CLI's `~/.local/share/opencode/auth.json` — wherever you configured the Go key. It is read, never printed. Without a key the card shows a "not connected" note.

Claude cost is estimated at API list prices, shown with a `~`. pi reports its own cost. OpenCode Go's API reports percentages and reset times only — no dollar figures or history — so its card section shows the three windows without token stats.

### Minimal layout options

Settings › Look lists six options for the minimal layout (stored in `settings.json` under `layouts.minimal`), each taking effect at once:

- **Show beads** (`show_board`, default on): the sidebar's beads section.
- **Show git** (`show_git`, default on): the sidebar's git section.
- **Show usage** (`show_usage`, default on): the agent usage widget. While it is off the widget also stops scanning; switching it back on lets the next due check scan (within about 40 s).
- **Fade unfocused panes** (`fade_unfocused`: off, subtle, strong; default off): dims panes that don't have focus.
- **Rounded panes** (`rounded`, default on): rounded or square pane corners.
- **Reduce motion** (`reduce_motion`, default off) keeps the working spinner still in the spaces list and limits motion to brief fades in space-icons, Beads, Usage and every Peruse window. Fleet doesn't follow it yet. See [shared](shared/README.md).

Because each switch always writes an explicit `hidden` value for its block, show/hide/toggle commands for the `board`, `git` and `usage` blocks are always rejected. Use these options instead.

## Develop

Edit files in this repo, never in Herdr's home. Then run:

```sh
./install.sh watch           # re-copy every project on change (Ctrl-C stops all)
./herdr-sidebar/sync.sh --watch   # or just one project
```

- **Copies, not symlinks.** Herdr neither hot-reloads nor loads mod SVGs through a symlinked mod folder. If a symlink is found where a mod should be, the installer replaces it with a copy.
- Herdr writes `jsconfig.json` and `*.d.ts` into mod folders. These are never copied or deleted, and git ignores them.
- If Herdr changed the minimal layout in its home (the theme picker writes `theme`), sync adopts the newer copy back into the repo and keeps the old one as `.bak`.
### Type checking

The mods stay plain `.js` (Herdr runs them on QuickJS), with types in JSDoc comments, checked by TypeScript:

```sh
npm install                  # once: typescript + @types/node, dev-only
npm run typecheck            # every mod and the Node scripts
npm run typecheck -- usage   # only projects whose name contains "usage" (`node`: the Node scripts)
npm run typecheck -- --by-file   # error counts per file
node scripts/same-runtime.mjs main   # prove a change touched only comments (JSDoc), not code
```

- Each mod folder has a `tsconfig.json` extending `tsconfig.mod.json`; the root `tsconfig.json` covers the Node scripts (`*.mjs`). Editors pick these up, so errors show inline.
- `noImplicitAny` is on: a parameter without a JSDoc type (`/** @param {string} id */`) is an error. Existing code is being annotated over time, so the check doesn't pass yet.
- The script regenerates each mod's `gpui-kit.d.ts` with `herdr-app check` first. Fixes for gaps in Herdr's own types go in `types/herdr.d.ts`.
- `tsconfig.json` and `*.d.ts` are dev-only; the installers never copy them.
- Give arrays built by `push` in a loop an explicit type: tsc once took ~10 minutes inferring one (`herdr-git` `statusCard`).

- `install.mjs` does all installing (a mirror copy like `rsync --delete`, content-hash status, an mtime poll for `watch`); `scripts/keys.mjs` does the keys.json edits. Each project's `sync.sh` is a one-line wrapper around it.

### Previewing a mod in a browser

`scripts/harness/preview.mjs` mounts a real Herdr mod through `scripts/harness/host.mjs` and serves its recorded element tree as an interactive HTML/CSS page: clicks, typing, keys, hover cards, scene switches and light/dark themes exercise the mod's real handlers, with no Herdr window or live data. Point it at any fixture module that exports `scenes`:

```sh
node scripts/harness/preview.mjs --fixture .agents/skills/verify-herdr-beads-git/fixtures/beads-git.mjs
```

It prints a local URL; open it to preview the bead+git view (`herdr-beads` sidebar/board and `herdr-git` sidebar/window) for design input. For scripted visual+interactive verification, `.agents/skills/verify-herdr-beads-git/scripts/preview-verify.mjs` launches the same preview on an isolated port, drives it with headless Chrome (clicks, keys, fill, ARIA snapshots, PNG screenshots, read-only evals) and saves evidence under `artifacts/verify-herdr-beads-git/evidence/<run-id>/`; its `SKILL.md` and feature map document the recipes.

The preview approximates GPUI layout/paint in CSS; it proves the mods' state, handlers and responses (and gives a quick design surface), not GPUI's exact renderer. Use `scripts/harness/lab.mjs` / `herdr-app check` on a disposable copy for real Herdr frames.

## Adding a project

1. Create `herdr-<name>/` with its mod folder(s).
2. In `install.mjs`, add the name to `TARGETS` and an entry to `SPEC` (its mods, files and key bindings); install, status, watch and uninstall all read from that.
3. Optionally add a `sync.sh` wrapper like `herdr-sidebar/sync.sh`.
