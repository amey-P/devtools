# Herdr Git · Review the handoff

## Product thesis

When you return to a repo, the pane should answer three questions in order. Which checkout needs me, what did its agent commit, and what work remains outside the integration branch? Keep it read-only, with a short path from a surprising row to the responsible terminal or the exact commit and files.

The usage report covers 12,905 detected agent Git commands, roughly 70% reads. Human history spans only five days, with five `gits` and two `gitb` calls. Treat these as directional evidence. Codex is undercounted, error matches are noisy, and late-night activity suggests a return-to-review use case without proving it. Test that idea after fixing today's scan.

## Information hierarchy

| Surface | First read | Second read and what recedes | Evidence from the report |
|---|---|---|---|
| Sidebar strip | Keep two lines. Branch or detached SHA and explicit “Clean”, “3 changed” or “2 conflicts” on line one. Preserve task suffixes. | Repo and named base delta on line two, tip and age when space permits. Drop upstream arrows and repeated dirty totals. An operation takes precedence over age. | `gits` at four of five session starts, 214 agent branch-name checks, only about 17 pushes. |
| Sidebar body | Move the link to all worktrees and blocked agents above the scrollable file list. Then operation, conflicts, staged, changed and untracked paths for this checkout. | Focusable agents here, then three recent subjects with “Show more” to six. Collapse clean status into one line. Keep incoming history behind remote details. Hide empty groups. | 683 agent launches with a working directory, 488 status → diff pairs, frequent one- and three-commit logs. |
| Icon rail under 160 px | One static Git glyph and one mark for the current checkout. Priority is conflict, operation, dirty count, then quiet clean or unknown. | Hover or keyboard focus reveals the strip and overview shortcut. Click opens the window. Remove the permanent sync, line delta, base and age stack. | Short status dominates. Six simultaneous marks make the uncommon stall hard to find. |
| Overview cards | Branch, current marker, agent state, changed paths or conflict names, commits ahead of a named base. Keep an agent focus target distinct from opening the row. | Folder basename, tip SHA, subject and age, behind count and cleanup assessment. Expand for other agents, full path and subjects. Remove “local only”, remote badges and change bars. Show a single shared stash count only above zero. | 179 worktree lists, 320 sibling status/log reads, 52 of 62 stash lists empty. |
| Detail | Back to worktrees, branch and base, operation, changed paths with per-file stats, then history. Keep the existing automatic base range for a task with unique commits. | Selected commit opens message and file stats. Label merge stats “Compared with first parent”. Tuck tracked remote, nonzero divergence, existing tag and shared stash list into repo details. No zero badges. | 486 show-stat reads, 1,112 diff → diff pairs, remotes in four of 17 sampled repos, one annotated tag creation. |
| Graph | Subject, merge shape and HEAD, then age and short SHA. Default to Current on the integration checkout. Preserve All branches and Ahead of base. | First parent is optional. Show one relevant ref and a disclosure for the rest. Author and tag detail on selection. Drop coloured initials. | 2,229 one-line logs versus 21 graph requests. Merge subjects often summarize a whole task. |

Keep `hasOverview()` routing. A single ordinary checkout opens detail directly. A bare repo lists linked checkouts without inventing a working-tree status.

## Ranked investments

Costs are relative. S uses existing data, M changes interaction or loading, L adds durable state or cross-cutting validation. Commands below use the existing machine-aware runners with separate arguments. Resolve refs to full commit IDs before constructing ranges.

### 1 · Show the blockage on the card · S

**Which file stopped the merge?** Roughly 11 conflict mentions include a stash restore with two conflicting paths. In `overview.card()` put “2 conflicts · .gitignore · crates/serve/DESIGN.md” in place of the tip line. Show at most two paths and “+N” to reveal the rest. Open detail at Conflicts. Keep a stopped operation without unmerged paths labelled “Merge in progress”, never “1 conflict”. Split `worktrees.totals()` accordingly.

Use `loadWorktreeSummary().status.conflicts` from `parseStatus()`'s porcelain v2 u records and `loadOperation()`. No extra reads. Keep conflict and blocked-agent labels independent.

### 2 · Preview work beyond the base · M

**What did the agent commit?** There were 487 commit → log pairs and 57 main..HEAD ranges versus seven origin/main..HEAD. The count and `drill()` range already exist. Turn “3 ahead of plan/serve” into a disclosure that shows the latest three unique commits with short SHA, subject and age. “All 8” opens the existing range. Selecting a subject goes straight to `main.select()`, which already reads the body and first-parent numstat. A zero count has no disclosure.

Make the comparison trustworthy first. `loadBase()` currently prefers configured herdr.base, then origin/HEAD, then local defaults. Honour explicit configuration, otherwise prefer the local counterpart of origin/HEAD when available, then local main/master/trunk, then a clearly labelled remote fallback. Offer a view-only local base picker in the overview header for plan/* integration. Carry it into detail and Back. Never infer ancestry from a hyphen. Preserve plan/serve and origin/main verbatim in both `shortBase` helpers and `header()`. Replace suffix matching in `isBaseBranch()` with resolved ref identity. A local main and origin/main can differ.

Resolve once per refresh with `git rev-parse --verify --end-of-options '<ref>^{commit}'`. Reuse `parseLeftRight()` with `git rev-list --left-right --count <baseOID>...<headOID>`. On expansion only, run `git log --topo-order -n 3 --format=%H%x1f%ct%x1f%s <baseOID>..<headOID> --`. Cache by machine, common directory and both IDs. Discard late responses after a switch. Missing or invalid base means “Choose base”, with no fabricated zero.

### 3 · Explain cleanup risk · L

**Can this worktree be retired?** Of 126 removals, 81 used force. That records a risky choice, not proof of lost work. Show “Keep · 2 changed · 3 unique commits” or “Review · locked” in the row disclosure, with the strongest blocker visible even when closed. Only offer “Cleanup candidate · clean, tip in plan/serve” after checks. Keep checkout disposal distinct from branch deletion. Unique commits can survive checkout removal on a named branch.

Start with `parseWorktrees()`, `loadWorktreeSummary()`, `loadOperation()` and `agentsByWorktree()`. The current merged flag combines cleanliness and zero ahead with a reflog heuristic. It can admit detached heads. Fresh can also describe a dirty branch with zero ahead. Neither establishes suitability. Never nominate the primary checkout, current checkout, base, backup/*, detached, unborn, fresh or ambiguous branch, locked, missing, busy or occupied checkout. Treat unknown agent coverage, unreadable operation state, stale reads and inconsistent OIDs as “Review”. Preserve the primary entry from worktree list before sorting. Inspect all visible terminal CWDs, since the agent map filters out ordinary shells.

For otherwise eligible linked branches, verify on demand in that checkout with `git merge-base --is-ancestor <headOID> <baseOID>` (0 contained, 1 outside, other unknown) and `git status --porcelain=v2 --branch -z --untracked-files=all --ignored=matching --ignore-submodules=none`. Parse ignored ! records explicitly. Any local content, including ignored material, warrants review. Keep submodule checkouts under review if nested state is uncertain. Distinguish missing operation files from failed reads, which `loadOperation()` currently conflates. Invalidate on change. A snapshot cannot rule out external writers or stop an agent's command. No “Safe” guarantee or removal control.

### 4 · Keep 17 checkouts navigable · M

**Who needs me across the whole run?** Median two worktrees, peak 17. Use the compact rows below, with All and Needs attention counts. The latter includes conflicts, operations, blocked agents and read failures. Keep a visible current marker without pinning a quiet checkout above a stall at peak density. Separate missing and unreadable from merged in `attention()`. Use `ordered()` for both rendering and keyboard movement. Keep selection by path, reveal it on movement, and restore scroll on Back. Hold ordering during keyboard review until explicit refresh while updating statuses in place.

Reuse `loadOverview()`, `pool()` (four worktrees at once, cap 40), `sortWorktrees()` and `totals()`. Share the worktree enumeration with `loadRefs()` and skip its duplicate sibling probes when loading full summaries. Its current --untracked-files=no cannot support a clean claim. For lightweight sidebar counts use `git status --porcelain=v2 --branch -z --untracked-files=normal --no-renames` and `parseStatus()`. Count dirty checkouts there. For exact file totals use --untracked-files=all and union paths across status groups, since `dirtyCount()` double counts partially staged files and normal mode collapses directories. Until exact, say “changes”. Avoid loading the 400-commit graph behind the overview. Keep last good rows during rereads and mark stale failures.

### 5 · Group branches on demand · M

**Where is the integration branch or backup?** Branch lists reach 93, median 22, p90 55. `loadRefs()` collects branches but the reviewed renderers lack a dedicated browser. Add a searchable Branches drawer from the repo name, available in single-checkout detail too. Show Checked out first, then remaining branches by first slash component and Other, newest first within groups like gitb. Give backup/* a neutral shield and text. Preserve full names and task suffixes. A checked-out match jumps to its worktree. Other matches expose subject, SHA and comparison-base selection. No checkout mutation.

Use `parseBranches()` fields worktree, at, head, subject and name. For an optional “Contained in <base>” filter run once per base on drawer open, `git for-each-ref --merged=<baseOID> --format='%(refname:short)' refs/heads`. No per-branch probes. Exclude the base itself from contained results.

### 6 · Follow the integration line · M

**What landed in order?** About 130 no-ff merges, 69 merges among 446 agentctl commits, but only 16 explicit first-parent logs. Add First parent beside Current in `history()`, opt-in for HEAD, mutually exclusive with All branches and Ahead of base. Keep the choice in navigation history. The existing first-parent file diff does not change traversal.

Extend `loadLog()` with `git log --first-parent --topo-order -n 400 --format='%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%at%x1f%D%x1f%s' HEAD --`. Keep all parents for merge shape and detail, pass only parent zero to the edge loop in `graph.layout()`. Include mode in `refresh()` graph reuse checks. Otherwise hidden parents can leave dangling lanes. Keep the dashed WIP link and selected SHA when still visible.

### 7 · Since you last looked · L

**What arrived while I was away?** The 22h–01h and midday bursts make this plausible. Validate repeat visits before investing in persistence. Use a static “3 new” beside the tip and an optional Changed filter. Explain “Since last review” separately from “Ahead of base”. The integration branch can have new merges with zero ahead. Never equate commit age with unread state.

Store the last reviewed full HEAD per machine, common directory, worktree identity and branch in host-local view state, outside Git. First successful deliberate review seeds a baseline. Freeze it on return until “Mark reviewed” records the displayed OID. Sidebar refresh, focus changes and failed loads never acknowledge it. If durable storage is unavailable, label the scope “This session”. Compare `loadStatus().oid` or worktree head with the saved ID via `git merge-base --is-ancestor <seenOID> <headOID>`, then `git rev-list --count <seenOID>..<headOID>` for descendants only. Run only for changed tips. On non-ancestry say “History changed”, on missing objects or recreated worktrees offer a new baseline. Do not infer edits between identical tips.

## Visual direction and layout decision

**Use one ordered list at every size.** At two to five checkouts keep a relaxed two-line card with a single inline agent summary. From six onward default to compact rows, with a density override. Six is a proposed breakpoint to test, derived from the cost of today's extra agent rows. Keep the same column order and actions across densities.

| At 12–17 worktrees | Fit and effort | Risk and reversibility |
|---|---|---|
| Aligned list with one expandable row | M. At 36 px per row, 12 need 432 px and 17 need 612 px plus about 72 px of header. A 720 px body fits 17 collapsed rows. Reuses the current vertical order and j/k. | Less room for the tip at narrow widths. Fall back to two lines and scrolling. Easy to revert by switching row renderer. |
| Two-column card grid | M–L. At 84 px per card including gutter, six to nine rows need 504–756 px plus header. Better for simultaneous subject previews in a wide window. | Long sibling names compete with agent labels. Expansion shifts neighbours and requires spatial navigation and breakpoint logic. Harder to reverse once keyboard habits form. |

Reconsider the grid if actual review sessions mostly compare two expanded summaries side by side in wide windows and the list requires repeated switching. For now, optimize finding one blocked task among 17.

Illustrative compact rows, with the header supplying the common base. The conflict path takes the subject slot.

    agentctl    17 worktrees    1 conflict    1 blocked       Base  plan/serve
    Branch              Agent         State          Ahead   Latest
    plan/serve-P1       pi blocked    1 conflict         2   crates/serve/DESIGN.md
    plan/serve-P2       codex done    Clean              3   f1a9b42  Fix timeout   8m
    plan/serve  Here    —             2 changed          —   8bb431c  Merge P0     21m

- **Structure.** In `overview()` and `card()`, use 12 px outer gutters, 8 px column gaps, 1 px separators and a 24 px minimum action target. Replace repeated glyphs plus full agent rows with one named state and “+N”. Expand to `agentRow()` for all. Below roughly 680 px use two lines, dropping age, SHA and redundant folder text before branch suffix, conflict and ahead count. Give truncated text a full focus/hover readout. Keep agent, disclosure and space clicks from also drilling. Add Space for disclosure alongside j/k, Enter, o, r and Esc.
- **Type.** Follow Fleet's `fleet/ui.js` scale in Git's `ui.js`. Sentence-case 15 px semibold repo title, 14 px body, 13 px medium labels, 12 px mono SHA, counts and age. Prefer 12–13 px in the rail popover and strip over today's 9–10 px chips. Keep `graph.ROW` at 28 px. Align numeric columns right. Middle-truncate branch names.
- **Colour.** Mirror Peruse `mod/tokens.js` and Fleet `palette.js`. Grey chrome, surfaces, text and borders. Replace `rankColor()`, `changeBar()` and repeated chip fills with a 2 px semantic edge, icon and explicit label, at most a 10% tint for urgent rows. Red for conflict/error and minus counts, amber for blocked or interrupted, green for additions and verified containment. Clean, dirty counts, working, current and ahead are neutral and named. Use a neutral selection fill and accent focus outline. Reserve accent fill for one primary action such as Mark reviewed when present. No decorative accent tile or mandatory primary button. Target 4.5:1 text and 3:1 meaningful marks in light and dark themes.
- **Graph.** Replace `ui.palette()`'s rainbow with high-contrast grey trunk and quieter secondary strokes. Keep `rowPaths()` curves, dashed WIP and distinct merge rings. In `graphCell()`, `refPill()` and `commitRow()` use a solid HEAD marker and neutral refs. Test crossing lanes before shipping. If crossings prove ambiguous, highlight the selected ancestry by stroke weight.
- **Motion.** Retire `pulse.js` glow classification and `main.flash()/settle()` notification path while retaining refresh settlement. Remove both glow layers in `strip()/rail()` and opacity loops in `lineBranch()`, `railOp()`, `agentGlyph()`, `opBanner()` and `graphCell()`. No gradients, glows, pulsing or automatic slide on context change. Use static “Refreshing…” and immediate focus feedback. Keep only a short user-triggered fold transition, instant with reduced motion.
- **Truthful states.** In `refresh()`, `reloadOverview()`, `empty()` and `card()`, distinguish reading, stale, failed, no repository, no commits and clean. A failed worktree enumeration currently returns an empty list. Propagate the failure and offer Retry. Never show previous-repo data under a new name. Detached probes get a neutral SHA. Missing folders disable open and drill. Keep keyboard focus visible when filtering or restoring selection.

## Anti-list

- No stage, commit, merge, forced removal or bulk cleanup. Agents execute the workflow. A read-only pane cannot intercept an external removal.
- No PR/CI dashboard, automatic fetch, push prompts or persistent upstream warnings. Only two PR lists and sparse remote activity were observed.
- No permanent stash or release shelf, rebase wizard, ignore browser or shell command launcher. Keep actual operations and local-risk warnings visible. Routine plumbing does not need a permanent surface.
- No activity heatmap, flashing feed, coloured author identities or inferred agent ownership from branch names. Use machine-aware deepest-path matching. Stop fetching unused activity buckets and lifetime totals in `loadInsight()` if no surface consumes them.

## Delivery gates

**P1 · Trust the scan.** Ship the shared visual roles, conflict paths, base identity, compact list, accurate status and ahead preview. Verify fixtures at 1, 2, 12 and 17 checkouts, including a partially staged path, untracked-only sibling, detached probe, no repo and failed status. At 720 px usable height and wide layout all 17 collapsed rows fit. At narrow widths j/k reveals every row and Esc restores the same path. A plan/serve comparison survives drill and Back. Expanding one row runs one subject query, none on idle refresh. No repeating animation.

**P2 · Review integration and cleanup.** Add conservative cleanup checks, branch drawer and first-parent traversal. Verify no candidate for dirty, ignored, occupied, locked, primary, fresh, detached, unreadable or uncontained fixtures. A clean linked branch contained by a no-ff merge can qualify after verification. Search 93 branches without duplicate membership. A merge fixture shows one first-parent lane, preserves the merge node and opens the same file stats as full history.

**P3 · Remember review.** Validate the return workflow with a real break between sessions. A new merge on the base is visible on return. Background refresh leaves it unread, acknowledgement clears only the displayed revision, and a concurrent later commit remains new. Rewritten history, removed worktrees and identical paths on different machines never inherit false counts. Defer persistence if the user consistently goes straight to the latest subject and never needs a checkpoint.
