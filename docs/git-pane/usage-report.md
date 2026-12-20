# Git usage on this machine, and what the git pane should surface

Window: transcripts from the last 90 days, but retention limits what exists. Claude transcripts start 2026-11-20, pi 2026-10-16, codex 2026-12-17. Human history is `~/.zhistory`, which holds 252 lines from 2026-12-15 to 2026-12-20.
Method: 46,314 deduplicated shell tool calls (pi 28,996, claude 15,864, codex 1,454). Each call was split into commands with a quote-aware splitter that drops heredoc bodies, and every `git`, `gh`, `hc` and git-skill-script command was extracted. Scripts and raw data are in `/private/tmp/claude-502/s/413261261547/scratchpad`. The main ones are `extract.py`, `parse.py`, `stats1.py`, `stats2.py`, `s3.py` and `s4.py`. `calls.jsonl` is the deduped call table.
Total git commands: 12,905 (pi 7,382, claude 5,167, codex 356).

Caveats:
- Codex is undercounted. Its commands arrive as JS strings (`await eval(load(""))(\`…\`)`), and I only recognised git when it was the first word of a segment.
- Error counts come from regexes over the whole tool result of a compound command, so they are noisy.
- Sequences are per session, in transcript order.
- Agent usage is mostly one workflow: a human orchestrator plus `hc` subagents that work in sibling worktrees and merge back with `--no-ff`.

## 1. Human terminal usage (very thin)

`~/.zhistory` is the only source, and it is short. Aliases come from `~/.config/zsh/05-aliases.zsh`:

| alias | expands to |
|---|---|
| `gits` | `git status` |
| `gitb` | `git branch --format=…%(committerdate:relative) [author] --sort=-committerdate` (a most-recently-touched branch list) |
| `gitl` | `git log --graph --pretty=… --abbrev-commit -30` |

Other front-ends and config:
- The OMZ `git` plugin is enabled (`03-oh-my-zsh.zsh`: `plugins=(git herdr vi-mode)`), but none of its aliases appear in the history.
- `~/.gitconfig` has no `[alias]` section. It only sets credential helpers (gh) and the user.
- `gitui` is typed once (line 73) and is not installed. `~/.config/gitui` holds a keybindings file. `lazygit` and `gt` are not installed. `gh` is installed.

The history has about 25 non-trivial human commands, so percentages here are weak evidence:
- `gits`: 5 (about 2% of all history lines). They sit at 4 of the 5 session starts, right after `cd …/agentctl` and before `claude`, `codex` or `pi`. The pattern is cd, then `gits`, then launch an agent, then `gits` again later.
- `gitb`: 2, both directly beside a `gits`.
- `gitui`: 1 (failed, not installed).
- `gitl`: 0.
- Zero human `git diff`, `commit`, `add`, `push`, `worktree` or `stash` commands.
- One `rm -r .beads .gate.lock .git`, which is repo teardown.

The history is also tiny in time. 96 of the 252 lines share one import timestamp (2026-12-15 00h). The rest are spread thinly over 5 days. A last-5-days sample says little about habits.

**Inference:** the human does not drive git by hand. They glance at `status` and the branch list, and the agents do the rest. This is the strongest argument for the pane: it is the human's only window onto what the agents did to the repo. It should answer "what state is each worktree in" without typing.

## 2. Agent usage

### 2.1 Subcommand mix (share of git commands)

| subcommand | claude (5,167) | pi (7,382) | codex (356) |
|---|---|---|---|
| status | 902 (17.5%) | 1,661 (22.5%) | 104 (29.2%) |
| log | 955 (18.5%) | 1,496 (20.3%) | 29 (8.1%) |
| diff | 873 (16.9%) | 1,384 (18.7%) | 92 (25.8%) |
| show | 427 (8.3%) | 717 (9.7%) | 21 (5.9%) |
| add | 341 (6.6%) | 407 (5.5%) | 8 |
| commit | 339 (6.6%) | 413 (5.6%) | 9 |
| worktree | 214 (4.1%) | 241 (3.3%) | 18 (5.1%) |
| branch | 168 (3.3%) | 299 (4.1%) | 4 |
| stash | 127 (2.5%) | 80 (1.1%) | 0 |
| merge | 88 (1.7%) | 96 (1.3%) | 12 (3.4%) |
| rev-parse | 62 | 139 | 28 (7.9%) |
| check-ignore | 98 | 122 | 7 |
| grep | 138 | – | 5 |
| ls-files | 96 | 51 | 5 |
| checkout / switch | 41 / 29 | 56 / 15 | 0 / 1 |
| merge-base | 40 | 25 | 1 |
| tag | 22 | 6 | 0 |

Rare:
- push: 14 in claude and about 3 in pi, and 0 pull in claude.
- fetch: 7 in claude and 4 in pi.
- reset: 7 in claude and 9 in pi.
- cherry-pick: 8, all in pi.
- rebase: 4 in total.
- revert: 4, all in codex.
- reflog: 3.

All sources combined (12,905), the headline shares are:
- status about 21%
- log about 19%
- diff about 18%
- show about 9%
- add and commit about 6% each
- branch about 3.6%
- worktree about 3.7%

"Read" commands (status, log, diff, show, rev-parse and similar) make up about 70% or more. The agents are mostly asking questions, not changing state.

### 2.2 Top normalized flag patterns

Counts are claude / pi / codex. Positional arguments are dropped.

| pattern | claude | pi | codex |
|---|---|---|---|
| `git status --short` | 818 (15.8%) | 1,220 (16.5%) | 50 (14.0%) |
| `git log --oneline -N` | 553 (10.7%) | 1,116 (15.1%) | 16 (4.5%) |
| `git diff --stat` | 341 (6.6%) | 465 (6.3%) | 30 (8.4%) |
| `git diff -- <paths>` | 189 + 94 with `--stat` | 440 | 12 |
| `git show --stat <sha>` | 138 | 305 | few |
| `git show <sha>` | 218 | 237 | 13 |
| `git log --oneline` (no N) | 188 | 112 | – |
| `git add <paths>` | 225 | 362 | 4 |
| `git commit -m` / `-qm` / `-F -` (heredoc) | 177 + 41 + 99 | 282 + 92 | 6 |
| `git branch --show-current` | 48 | 166 | – |
| `git worktree add -b <branch> <path> <base>` | about 35 | about 83 | – |
| `git merge --no-ff -m …` | 19 + 17 | 84 | 11 |
| `git merge --ff-only` | 25 | – | – |
| `git merge-base --is-ancestor A B` | 31 | about 9 | 1 |
| `git status --branch --short` / `-sb` | 23 | 144 | 46 |
| `git diff --check` | – | 45 | 28 (codex) |
| `git status --porcelain` | 17 | 140 | 2 |

Other findings:
- `git status` is `--short` (or `-sb`) in about 95% of calls. Nobody uses long status.
- The `-N` on `log --oneline` is mostly small: `-1` 686, `-3` 417, `-5` 278, `-2` 229, `-8` 114, `-4` 81, `-6` 52, `-15` 46.
- Log flags: `--oneline` 2,229 uses. The next most frequent are `--all` 79, `--graph` 21, `--first-parent` 16, `--merges` 7 and `--no-merges` 7. `--graph` is rare for agents.
- `log --format=%B` (39) and `%h %s` (23) read commit bodies and subjects. Per-commit bodies are read often, which suggests agents write the "what happened" in commit messages and read it back.
- `-C <path>` is used on 459 of 12,905 commands (3.6%): log 161, status 159, diff 55. Agents routinely inspect a sibling worktree from outside it.
- `show --stat` is 486 of the show calls, which is about 40%.
- Branch flags: `--show-current` 214, `-a` 75, `-d` 56, `-vv` 32, `-D` 18, `--merged` 14, `--no-merged` 12, `--contains` 11.
- Commit messages are mostly conventional: of the `-m` messages parseable in `commit` calls, feat 137, fix 67, test 63, docs 54, chore 18. Recent agentctl history is `fix:` 21, `feat:` 7, `docs:` 5, plus `Merge T1..T4: …` no-ff merges.

### 2.3 `gh`, `hc` and the git skill scripts

- `gh`: 37 calls, almost all in claude. Mostly `repo edit/view/list/create`, `api repos/…/contents|releases`, `pr list` 2 and `search issues` 2. **No PR workflow shows up**, because the remote is barely used. The pane has no need for PR or CI data on this evidence.
- `hc` is 5,674 calls, none of them git commands. The git-relevant ones are:
  - `hc run --bg --name <x> --cwd <worktree> <agent>`: 683.
  - `hc wait`: 1,236.
  - `hc send`: 924.
  - `hc read`: 792.
  - The `--cwd` of a `run` is nearly always a sibling worktree, so every subagent maps to one worktree. This is the agent-to-worktree link the pane can show.
- `agents/skills/git/scripts/git-changes.sh` and `git-recon.sh`: only 43 uses, all pi (changes 38, recon 5). Claude and codex use raw git instead. The pane covers what these scripts summarize (status plus recent activity) without a command.

### 2.4 Time of day

Agent git activity peaks late at night and around midday.
- Pi's peak hours are 22h and 23h (696 and 964 commands) and 0h (731).
- Claude's peaks are 11h (716), 23h (665) and 1h (454).
- Codex's peaks are 16h to 17h and 22h to 23h.
- Hours 6h to 9h are almost empty for all agents.

The human history is the same: bursts around 11h, 21h and 23h to 0h, not a 9-to-5 shape. **Inference:** the pane is most often opened to review work done while away. A "since you last looked" view fits that, more than a live-activity view.

## 3. Workflow sequences (questions being answered)

### 3.1 Bigrams and n-grams

Per session, with consecutive duplicates collapsed, all agents combined.

Bigrams:
- log → status 757
- add → commit 621
- status → log 560
- status → diff 488
- commit → log 487
- diff → status 317
- log → diff 265
- diff → add 219
- log → show 215
- status → branch 161
- branch → log 155
- worktree → branch 94

Trigrams:
- add → commit → log 387
- commit → log → status 194
- diff → add → commit 189
- log → status → diff 168
- log → status → log 156
- status → diff → add 142
- status → add → commit 143

4-grams:
- add → commit → log → status 158
- status → diff → add → commit 126
- diff → add → commit → log 115
- log → add → commit → log 115

Uncollapsed:
- diff → diff 1,112
- show → show 536
- status → status 392
- log → log 383
- worktree → worktree 114

Session shape:
- First git command: status 374, log 322, diff 40, rev-parse 38, show 32.
- Last git command: status 329, log 204, diff 118, show 68, rev-parse 51.
- Codex is mostly `status > diff > status` (20 times) and `diff > status > diff` (19 times), a tight dirty-check loop around edits.

### 3.2 The questions behind them

Mapping is inference from the sequences. Evidence is in parentheses.

1. **"What state am I in?"**: `status --short` then `log --oneline -N`. This is the session opener and closer (status 374 and 329 of ~700 sessions; log 322 and 204). Branch name comes separately via `branch --show-current` 214 times, so the current branch is not shown by `status --short`, and agents keep asking for it.
2. **"What changed?"**: `status` then `diff --stat` then `diff -- <path>`. 1,112 consecutive diff-diff pairs mean one `diff` call per file: agents walk files one at a time.
3. **"Did my commit land / what did the agent commit?"**: `add → commit → log → status` (158 four-grams), and `commit → log` 487. Agents verify every commit with `log --oneline -1/-3` (686 `-1`, 417 `-3`) and then `status` to confirm clean. For the human, "what did the agent commit" is `log` on a worktree branch past the base.
4. **"Where is this branch vs main?"**: `log main..HEAD` is the top range (57), plus `<sha>..HEAD` 45, `origin/main..HEAD` 7, and `diff main...HEAD` 26 plus about 70 more three-dot diffs against `epic/…`, `plan/…`. `rev-list --left-right --count` 10. The pane already computes this for worktrees (`rev-list --left-right --count base...HEAD`).
5. **"Is this merged yet / safe to delete?"**: `merge-base --is-ancestor` 41, `branch --merged` 14, `--no-merged` 12, `--contains` 11, `branch -d` 56, `-D` 18, followed by `worktree remove` (126 across claude and pi). Merged is a first-class state. The pane already has a `merged` flag.
6. **"Which worktrees exist and what is in them?"**: `worktree list` 179 times (claude 99, pi 67, codex 13). Then `-C <wt> status/log` 320 times, one call per worktree. This is the loop the overview card replaces.
7. **"What did this commit change?"**: `show --stat <sha>` 486, then `show <sha>`, then `diff <sha>~1..<sha>`. The pane's graph is the natural entry for this.
8. **Merge cycle (orchestrator):** `worktree add -b plan/<epic>-<id> ../<repo>-<id> <base>`, then the agent works and commits, then `merge --no-ff -m "merge <branch>: <summary>"` (or `--ff-only`), then `branch -d`, then `worktree remove`. See section 4.

## 4. Worktrees, branches and the rest

### 4.1 Worktrees

- Counts: `worktree add` about 160 (claude 59, pi 98, codex 1), `remove` 126, `list` 179, `prune` 5, `move` 2.
- Shape of `add`: mostly `add -b <new-branch> <../sibling-path> [<base>]`. About 11 are `add --detach <path> <sha>` for probes and baselines.
- **Path convention is a sibling directory next to the repo:** `../markets-markets-<id>` (18), `../analysis-am-<id>` (16), `../agentctl-<id>` (12), plus `-baseline` and `-probe` suffixes, `../markets-serve-P1..P5`, `../agentctl-fleet-attention`, `../agentctl-peruse-verify`. The id is a 3 to 4 character bead id such as `am-7b5`, `markets-38s`, `ox4`. Throwaway ones land in `/tmp` or the scratchpad (`/private/tmp/.../scratchpad/wt`, `/tmp/head-check`), which show as detached HEAD.
- How many exist:
  - Right now, `~/workspace` has 17 repos with a `.git`. Worktree counts: tradestation-monolith 5, chat_insights 5, agentctl 2, analysis 2, vantage 2, and 1 for the rest. Today agentctl has 2 worktrees, markets 1 (it merged back).
  - Historically, `git worktree list` output in transcripts (121 calls) has median 2 rows and a max of 17. Distribution: 1 → 47, 2 → 29, 3 → 10, 4 → 14, 5 → 7, 6 → 4, 10 → 5, 11 → 1, 12 → 2, 14 → 1, 17 → 1. So peaks of 10 to 17 happen during a fan-out run, and the pane must still read well at 12 to 17.
- The worktree list output also carries `(detached HEAD)` entries. Detached HEAD appears in 14 of the worktree-list results (probe/baseline worktrees and `uiv-src` checkouts). The pane already has `detached`, `locked` and `prunable` per worktree.

### 4.2 Branches

- Naming conventions:
  - `plan/<epic>` is the integration branch, and `plan/<epic>-<id>` is a per-task branch (`plan/reactor-fny`, `plan/sizing_regimes-am-7b5.1`, `plan/serve-P1`).
  - `feat/…` (`feat/peruse-web`, `feat/fleet-attention-first`, `feat/watcher-telegram`).
  - Also `fix/…`, `chore/…`, `docs/…`, `epic/…`, `critique/…`, `tooling/…`, `polish/…`, `ui/…`, `rename/…`, `backup/pre-…`.
  - Some older ones are un-prefixed (`gleam-space-icons`, `agent-plugins`).
- `backup/pre-rewrite`, `backup/pre-merge-mod-apis`, `backup/pre-multi-merge` are created before risky merges or history rewrites (3, 2, 2 mentions). A `backup/` marker deserves a visible tag.
- Branch list size: `git branch` output has median 22 lines, p90 55, max 93 (103 samples). A flat branch list is too long to read, so grouping by prefix or by "has a worktree" helps.
- Today's repos are quiet: agentctl has 2 local branches and `origin/main` plus `origin/feat/peruse-web`; markets has 2 local.

### 4.3 Merge, rebase, cherry-pick, reset, stash, push, pull, fetch

- **Merge is the integration path.** `merge` is 196 across sources: `--no-ff -m` (about 130) and `--ff-only` (about 25), with `--no-commit` for multi-branch trial merges. agentctl has 69 merge commits out of 446, markets 78 of 293, analysis 29 of 139. Merge commits are common enough that `git log --first-parent` (16 uses) is the right main-line view.
- Rebase is rare: 4 uses (3 `rebase main`, 1 `--continue`). Rebase-in-progress UI matters little here.
- Cherry-pick: 8 uses, all in pi (and one `--abort`). Revert: 4, all codex (`revert -m 1 --no-edit <merge>`, used to undo a merge).
- Reset: 16 uses (`--hard` 4, `--soft` 2, the rest unstage with `reset -q -- <paths>`). `reflog`: 3.
- Stash: claude 127, pi 80. The main uses are `stash list` 74 and `stash push -u -m "<name> wip …"` or `stash -q` followed by `stash pop`. Stash is a short-lived "park, switch, restore" step, not long-term storage. In 62 `stash list` outputs, 52 were empty, 9 had 1 and 1 had 2. Today every repo has 0 stashes. **Stash is lowest-value pane content here**, but one of the few things lost silently, so a count only when non-zero is right.
- **Push/pull/fetch are nearly absent:** push about 17 (`origin main` about 13, `--force-with-lease origin main` 4, one `--delete`), pull 7, fetch about 11. The upstream state matters little. Most of the history lives local-only: remotes exist in only 4 of 17 repos. The pane's `ahead/behind upstream` is low-value compared with `ahead/behind base`.
- Tags: 22 + 6 `git tag` lists, 1 annotated tag created. `describe` 6. Tags are used rarely (only markets_art has 4). `norma-v*` tags exist once.

## 5. Pain signals

Regex hits in tool results (noisy, so treat as lower and upper bounds):
- **Merge conflicts:** about 11 results mention `CONFLICT`. 5 came from `merge`, 4 from `status` and 2 from `diff`/`stash`/`commit`. A stash pop that conflicted after a multi-branch merge is visible in claude: `stash push -u …` followed by `CONFLICT (content): Merge conflict in .gitignore` and `CONFLICT (modify/delete): crates/serve/DESIGN.md`. Conflicts are infrequent (single digits across 12,905 commands) but they stall an orchestrator, so showing the conflicted file list matters.
- **Rejected push, lock files, "already checked out":** about 1 each. Not a real problem here.
- **`not a git repository`:** 28 (status) + 12 (rev-parse) + a few others, about 45. Agents run git outside a repo, mostly from scratchpad or `/tmp`.
- **`fatal:` other:** status 33, log 14, rev-parse 14, worktree 9. The ones I read were bad revisions (`ambiguous argument '92b7330^..HEAD'`, `invalid object name 'v2.1'`), a pathspec that matched nothing (`fatal: pathspec 'herdr-review/package-lock.json' did not match any files`, exit 128), and `git worktree add` into a detached commit.
- **"nothing to commit":** 94 on status and 10 on stash, so agents often run `commit` or `stash` on a clean tree. The agent does not know the tree is clean before acting.
- **Detached HEAD:** 14 worktree lists, 4 status, 1 ls-files. All came from throwaway baseline or probe worktrees, not from accidental detaches.
- **Repeated calls:** 5 to 12 same-subcommand calls in a row: diff ×5 to ×12 (about 60 runs), show ×5 to ×11 (about 28), grep ×5 to ×6, log ×5 (4), stash ×6 (2), status ×5 (4). Runs of `diff` are one call per file. `status` repeats about 392 times back to back, a re-check after each change.
- **`check-ignore`:** 220 calls (claude 98, pi 122). Agents repeatedly ask whether a path is ignored, mostly for generated files and handoff notes. The pane shows untracked files, so an ignored/untracked mismatch is something agents struggle to see.
- **Untracking handoff/plan files:** `reset -q -- HANDOFF.md PLAN.md` appears 4 times and a commit titled "untrack the working plan and the personal notebook" 2 times. Agents repeatedly stage files that should stay local.
- `worktree remove --force` is 31 (claude) + 50 (pi) calls. Agents force-remove worktrees that still have changes or untracked files. A dirty-worktree warning before removal would catch this, but the human is not the one removing them.

## 6. What the pane shows today vs what's missing

Read from `herdr-git/*.js` (3,059 lines, no edits):

**Already there:**
- Working-tree status: `status --porcelain=v2 --branch -z`, with staged/modified/untracked/conflict file lists, per-file +/- lines (`numstat`), ahead/behind upstream.
- Worktree overview: one card per worktree. It shows dirty count, ahead/behind the base branch (`rev-list --left-right --count base...HEAD`), `merged` and `fresh` flags, an in-progress operation (rebase, merge, cherry-pick, revert, bisect, read from the git dir), the agents whose terminals are inside, and the last commit.
- Branch list with upstream and track (`for-each-ref` including `%(worktreepath)`), stash count and list, remotes, latest tag plus commits since (`describe`).
- Commit graph (`graph.js`, lane layout) and recent/incoming commits (`log -n 6`, `HEAD..@{u}`).
- A "pulse" glow when something noteworthy changes, and a sidebar strip with branch, cleanliness and base comparison.

**Missing or weak, against the evidence above** (ranked in section 7):
- A "since you last looked" view. The pane shows state, not what changed while the user was away.
- Commits per worktree branch since base as a readable list (the card shows a count, `log base..HEAD` shows subjects).
- A one-line "is it safe to remove" signal per worktree (merged and clean, versus dirty or has unmerged commits).
- Conflicted files surfaced on the card, not only inside the drill-down.
- Branch list grouping (prefix, has-a-worktree, merged), given a median of 22 and a max of 93 branches.
- First-parent history view for merge-heavy repos.
- Ignored-file and `backup/*` markers.

## 7. Information the pane should surface, ranked

| # | item | evidence | in the pane today? |
|---|---|---|---|
| 1 | **Per-worktree dirty state: clean or N changed files**, with conflicts called out | status is 21% of all git commands; `status → diff` and `diff → status` 805 pairs; "nothing to commit" 94 times; codex `status > diff > status` loop | Yes (dirty count, status). Conflict badge exists, file list only on drill-down |
| 2 | **Commits ahead of base per worktree, with subjects** ("what did the agent commit") | `commit → log` 487; `add → commit → log` 387; `log main..HEAD` top range; `log -1/-3` 1,100+ | Count yes; subject list only in drill-down |
| 3 | **Merged / safe-to-remove flag per worktree** | `merge-base --is-ancestor` 41, `branch --merged/--no-merged` 26, `branch -d/-D` 74, `worktree remove` 126 (81 forced) | Yes (`merged`, `fresh`); no "removing would lose X" warning |
| 4 | **All worktrees at once, with branch, path and agent** | `worktree list` 179, then `-C <wt> status/log` 320; peaks of 10 to 17 worktrees; sibling-dir naming; `hc run --cwd <wt>` ties agents to worktrees | Yes (overview cards, agents per card). Must scale to 17 |
| 5 | **Current branch name, always visible** | `branch --show-current` 214 (agents re-ask because `status --short` omits it) | Yes (sidebar strip) |
| 6 | **Last commit (sha, subject, age) for HEAD and every worktree** | `log -1` 686 (single most common `-N`); `show --stat` 486; `log --format=%h %s` | Last commit subject yes; sha and age partly |
| 7 | **What a commit touched (`--stat`)** | `show --stat` 486 (about 40% of show); `diff --stat` about 860 across sources | Graph rows; check whether a commit click shows the file stat |
| 8 | **In-progress operation and conflicts** (merge, cherry-pick, revert) | `merge --no-commit` trial merges; about 11 CONFLICT results; revert -m 1 (codex); cherry-pick 8; rebase only 4 | Yes (`loadOperation`) |
| 9 | **Branch list grouped and filtered** (has worktree, merged, prefix `plan/`, `feat/`, `backup/`) | median 22 and max 93 branches; `branch -a/-vv/--list` 130; `gitb` alias sorted by recent commit | Branch list yes; grouping and merged-ness unclear |
| 10 | **First-parent main line with merge commits** | 196 merges; 16 `--first-parent`; agentctl 69 of 446 commits are merges, markets 78 of 293 | Graph shows lanes; no first-parent mode |
| 11 | **Stash count**, when non-zero | 127 + 80 stash calls but 52 of 62 lists empty; used as a short park, then pop | Yes (count in overview) |
| 12 | **Upstream ahead/behind and remote state** | push about 17, pull 7, fetch about 11 in 12,905; remotes in 4 of 17 repos | Yes, but low value for this user; keep it quiet |
| 13 | **Tags and describe** | `tag` 28, `describe` 6; 1 repo has tags | Yes; low value, keep out of the way |

Gaps to prioritise, in my judgment (inference, not measured):
1. A one-click list of commit subjects ahead of base on each worktree card. This answers "what did the agent commit" without opening the drill-down (rank 2).
2. A "remove safely" cue on each card: clean and merged, versus "N dirty files, M unmerged commits". It counters the 81 forced removals (rank 3).
3. Conflicted file names on the card when `u` entries exist (rank 8 and 1).
4. Branch grouping by prefix and worktree membership (rank 9).
5. A first-parent toggle on the graph, since 15 to 27% of commits in the busiest repos (agentctl 69/446, markets 78/293) are merges (rank 10).
6. A "since last opened" marker for new commits and merges, from the 22h to 1h and 11h usage peaks (section 2.4).

Things that agents do that the pane should not copy: `check-ignore` (220), `ls-files`, `grep`, `rev-parse`, `archive`, and `gh`. They are tool plumbing and say nothing about repo state a human would look for.
