# Git pane architecture · Gate A

**Use one scan per refresh and one ordered list per overview.** A reviewer should be able to spot a stalled checkout, inspect its conflicts or commits beyond `plan/serve`, and return to the same row. The [usage report](usage-report.md) found a median of two worktrees and a peak of 17. It also found 487 commit → log pairs. That makes status worth reading up front and three commit subjects worth fetching on demand.

This is the design for [P1 · Trust the scan](direction.md). Git stays read-only. Cleanup appears here only as a P2 contract.

## Two ways to own a refresh

**A. Independent resources.** A repository store in `resources.js` owns one cell per query. Each view selects the cells it needs.

```ts
type Cell<T> = { kind: "pending" } | Scan<T>
interface Resources {
  index(repo: RepoKey): Cell<Index>
  status(tree: TreeKey, depth: "presence"): Cell<boolean>
  status(tree: TreeKey, depth: "exact"): Cell<Changes>
  delta(repo: RepoKey, range: Range): Cell<Counts>
  invalidate(change: Change): void
}
```

`load.js` fills cells. Sidebar, overview and detail selectors join results and subscribe to updates. A slow sibling can arrive independently. A base switch leaves status cells usable, but every join must check the index generation, status precision and both tips before displaying counts. Watch events must invalidate dependent cells, and navigation must release subscriptions. That cost makes sense if several live consumers share a store and incremental updates are essential.

**B. A snapshot for the active surface (chosen).** Each mounted Git view owns its last result. A stateless scan in `load.js` builds one page from a shared enumeration. It publishes once, after bounded reads. `worktrees.js` derives what to show from that page and current agents. A renderer receives only the variant it can draw.

```ts
type Page =
  | { kind: "overview", index: Index, rows: readonly Row[] }
  | { kind: "detail", index: Index, tree: Row, history: Read<History> }
  | { kind: "sidebar", index: Index, here: Row | Bare, siblings: readonly Presence[] }

declare function scan(io: Runners, repo: Repo, request: Request): Promise<Read<Page>>
declare function settle(previous: Scan<Page> | undefined, result: Read<Page>): Scan<Page>
declare function ordered(page: Overview, agents: AgentsByPath, review: Review): readonly DisplayRow[]
```

The slowest checkout can delay publication. Keep the last matching page visible during the read and isolate individual row failures. At the observed scale, this buys one place to reject an obsolete refresh, one comparison per checkout and no subscription lifecycle. Sidebar and window are separate mod instances. They share code and rules, with no assumption of shared memory.

## What a scan can say

These are contract sketches for `types.d.ts` and checked JS. Use explicit tags and exhaustive switches because the mod compiler disables strict null checks. Parse external data once. Brand full object IDs, canonical refs and normalized checkout paths at that boundary. Short hashes belong only in display text.

```ts
type Read<T> = { kind: "ok", value: T } | { kind: "failed", error: Failure }
type Scan<T> = Read<T> | { kind: "stale", value: T, error: Failure }
type Base =
  | { kind: "none", reason: "missing" | "invalid" }
  | { kind: "resolved", ref: FullRef, oid: Oid,
      source: "picker" | "config" | "local" | "remote-fallback" }
type Head =
  | { kind: "branch", ref: LocalRef, oid: Oid }
  | { kind: "detached", oid: Oid }
type Range = { base: Oid, head: Oid }
type Comparison =
  | { kind: "unavailable", reason: "no-base" | Failure }
  | { kind: "base" }
  | { kind: "compared", range: Range, ahead: number, behind: number }

type Edit = Omit<FileChange, "path">
type Change =
  | { kind: "tracked", staged: Edit, modified?: Edit }
  | { kind: "tracked", modified: Edit, staged?: never }
  | { kind: "untracked" } | { kind: "conflict", stats?: NumStat }
type Changes = ReadonlyMap<GitPath, Change>
type Presence = Entry & Read<{ dirty: boolean }>
type Contents = { changes: Changes, op: Read<Operation | "idle">, upstream: Upstream }
type Row = Entry & (
  | { kind: "missing" | "unscanned" }
  | { kind: "unreadable", error: Failure }
  | (Contents & { kind: "unborn", ref: LocalRef })
  | (Contents & { kind: "read", head: Head, comparison: Comparison, tip: Read<Tip> })
)
type Attention = "conflict" | "operation" | "blocked" | "unknown" | "dirty" | "ahead" | "clean"
```

- **Read quality.** A failure names the failed read and preserves its diagnostic. A failed worktree list fails the scan before routing. Only a matching previous success can become stale, with a visible warning and Retry. Show “Reading repository…” before first settlement and “Refreshing…” during rereads. Distinguish a genuine discovery miss from a probe failure. Only successful enumeration can yield “No worktrees”. A missing checkout disables open and drill. Unreadable and capped rows carry no invented status.
- **Identity.** `Index` owns the ordered entries, base read, picker options and shared stash information. Preserve the primary record before excluding bare entries or sorting. `Entry` holds path, primary and lock metadata. Compare the enumerated HEAD with porcelain branch and OID before publishing one authoritative head. If they disagree, mark the row unreadable and schedule a rescan. Only unborn HEAD means “No commits yet”.
- **Contents.** Parse NUL-delimited porcelain v2 with `--branch --no-renames`. Use `--untracked-files=all` for exact status. Key by raw Git path, preserving spaces and case. Store stage-specific code and numstat under that key. A partially staged file appears in both groups but contributes one to `changes.size` in the strip, detail, WIP and overview. Only `u` records contribute conflict paths. Sidebar siblings use `--untracked-files=normal` and return presence only, since directories can collapse. Count dirty checkouts there. Report incomplete coverage alongside known totals.
- **Attention.** `worktrees.js` derives one level in the order above. Known conflicts, active operations and blocked agents lead. Missing, failed or incomplete reads rank ahead of ordinary dirt. Clean requires a successful empty status. An absent base disables comparison without obscuring known contents. Needs attention includes the first four levels. Compute totals from independent facts across all rows before filtering. Count conflicted paths for “X conflicts”, blocked terminals for “Y blocked” and each matching checkout once for the filter. A blocked agent stays visible on a conflicted row. A merge with no unmerged paths says “Merge in progress” and contributes zero conflicts.

## From Git to the screen

1. **Context and scheduling · `main.js`.** Bind the existing read-only runners to the machine, resolve candidates with `discoverFirst`, then key the repo by machine and normalized common directory. Include checkout, surface, base choice and history mode in the request identity. Increment a generation on switches, even A → B → A. Drop late successes and errors. Clear mismatched content immediately. Coalesce watches, visible polling, resume and Retry in one queue. Full reads win over status-only requests. Reuse the current index on file-only edits, promoting a changed head or ref to a full scan. Route the sibling timer through the same queue. Always settle loading and drain queued work.
2. **Enumeration and routing · `load.js`.** Read `worktree list --porcelain -z` once per full scan. Keep `hasOverview()` semantics. One ordinary checkout opens detail. Multiple checkouts and bare roots open overview unless drilling. Bare roots have no status. Use `pool` with four workers, scanning up to 40 checkouts, including the active one. Keep further entries visibly unscanned. Resolve each checkout's own Git directory. Missing operation files mean idle after all checks succeed. A failed pointer or operation read stays unknown.
3. **Base and history · `load.js`.** `resolveBase(git, choice, refs) → Read<Base>` uses a temporary local picker override, otherwise explicit `herdr.base`, then the local counterpart of symbolic `origin/HEAD`, local main/master/trunk in order, finally the labelled remote target. Resolve the chosen canonical ref once per full refresh with `git rev-parse --verify --end-of-options '<ref>^{commit}'`. An invalid explicit choice shows “Choose base”. Never silently substitute another branch. Compare full refs for identity, even if two tips coincide. Strip only Git namespace prefixes for display, preserving `plan/serve` and `origin/main`. Use `parseLeftRight` on `git rev-list --left-right --count <baseOID>...<headOID>`. A failed count has no numeric value. Upstream divergence is a separate fact.
4. **Page reads.** Overview loads exact status, operation, tip and comparison per checkout. Skip numstat and the 400-commit graph. Sidebar loads exact current status once, lightweight siblings and recent history. Detail reads the target only, adds per-file stats and calls `loadLog` in one mode, Current, All branches or Ahead of base. Default to Current on the base and to the verified range for a task with unique commits. Keep merge stats labelled “Compared with first parent”. Log failures remain errors.
5. **Disclosure · `main.js` and `load.js`.** Only expanding a positive count requests `loadSubjects(git, range) → Read<Subject[]>` via `git log --topo-order -n 3 --format=%H%x1f%ct%x1f%s <baseOID>..<headOID> --`. Share pending work and successes per window by machine, common directory and both full IDs. Evict failures for Retry and prune keys no longer present after refresh. Check the current request, expanded path and range before displaying a reply. Collapse changed ranges. Idle refresh never fetches previews. “All N” drills into the same two-dot range. A subject also supplies its full SHA to `applyPending` for `select` after history loads. If the target moved, show the change and offer a fresh comparison.
6. **Navigation · `nav.js` and `main.js`.** Keep one location per history entry, including machine, repo, picker choice and either overview review state or detail target, mode and selection. Update the current overview entry before drilling. Retain its plain `ScrollHandle` while hidden, separate from the virtual graph handle. Back and Esc restore order, filter, density, disclosure, selected path and scroll. Esc dismisses an open commit first. Restore a vanished target to the overview and select the nearest surviving row. Never reuse a pick across repositories or write it to Git config.

## Overview at two and at 17

Two sketches use the same checkouts. The reviewer is looking for the path blocking P1.

```text
Aligned list
17 worktrees · 1 conflict · 1 blocked                    Base plan/serve
Branch               Agent          State           Ahead   Latest / conflict
plan/serve-P1        pi blocked     1 conflict          2   crates/serve/DESIGN.md
plan/serve-P2        codex done     Clean               3   f1a9b42 Fix timeout
plan/serve   Here    —              2 changed           —   8bb431c Merge P0

Two-column grid
plan/serve-P1      pi blocked   2 ahead   | plan/serve-P2    codex done   3 ahead
1 conflict · crates/serve/DESIGN.md       | Clean · f1a9b42 Fix timeout
plan/serve   Here               2 changed | …
8bb431c Merge P0                          |
```

| Test | Aligned list (choose) | Two-column grid |
|---|---|---|
| 12 / 17 collapsed, including 72 px header | 36 px rows give 504 / 684 px. At 17 there are 36 px left in 720. | 84 px per pair with gutter gives 576 / 828 px. The last pairs scroll. |
| Locate the stall | One state column and vertical j/k. Full row width for a long conflict path. | More room for two concurrent previews, but expansion shifts an unrelated neighbour. |
| Cost of changing density | Two renderings of one sequence, same focus and actions. | Reflow changes spatial neighbours and complicates keyboard traversal. |

Choose the list for finding one stall. Reconsider the grid if reviewers routinely compare two open previews side by side.

- **Density.** Default to relaxed two-line cards for two to five checkouts, compact from six, with an override. Count all checkouts before filtering. Below roughly 680 logical px use two lines and scroll. Use 12 px gutters, 8 px gaps, 1 px separators inside row height and at least 24 px targets. Drop age, SHA and redundant folder first. Middle-truncate branch names to keep suffixes. Reveal full text on focus or hover.
- **Order.** Match terminals once per projection with `agentsByWorktree` by machine and deepest path. Derive rows, totals and All / Needs attention counts together. Sort by attention, newest tip, then path. Mark Here without pinning it. Render and navigate the exact same sequence, including after filtering. On keyboard review freeze path order until explicit refresh. Refresh facts in place, remove vanished paths, append arrivals and keep the nearest visible selection.
- **Actions.** j/k reveals the selected direct child with `scroll_to_item`. Enter drills, o opens its space, r refreshes. Space toggles one inline expansion with full path, all agents and any ahead preview. Show one agent plus “+N” collapsed. Replace the tip with up to two conflict names, e.g. “4 conflicts · .gitignore · crates/serve/DESIGN.md +2”. Activate that text to drill, unfold Conflicts and reveal its first path. Agent focus, space and disclosure clicks consume their events.

## Presentation and removals

`ui.js` owns Git's theme roles, following Fleet's type and contrast scale and Peruse's colour rules. Use grey chrome, neutral selection, an accent focus outline and a 2 px edge with a named state. Red denotes conflict, error or deletion, amber denotes blocked or interrupted, green denotes additions. Use 15 px title, 14 px body, 13 px labels and 12 px mono counts, SHA and age. Check 4.5:1 text and 3:1 meaningful marks on light and dark surfaces.

- **Sidebar.** Put branch or detached SHA and explicit status above repo and named base delta. Prefer operation over tip age. Place the overview shortcut and blocked count above the files, followed by operation, status groups, agents and three recent subjects expandable to six. Below 160 px use one static glyph and one current status mark, with strip and shortcut on focus or hover. Remove the sync, bars, delta, base and age stack.
- **History.** Preserve `graph.js` geometry, 28 px rows, dashed WIP and merge rings. Draw a grey trunk, quieter lanes, solid HEAD and one neutral ref with access to the rest. Drop rainbow `palette()`, author colours and initials. Move incoming history, nonzero upstream divergence, tags and stashes into repo details. Hide empty metadata and show one shared stash count only above zero.
- **Delete with callers.** Retire duplicate enumeration in `loadRefs` and `loadOverview`, `NO_REFS` error substitution, `reloadOverview`'s separate queue, group-summing `dirtyCount`, overview numstat, `merged`/`fresh` and the reflog guess. Remove both `shortBase` helpers, suffix-based `isBaseBranch`, duplicate delta reads, `all`/`since` flag combinations and unused activity and lifetime queries in `loadInsight`.
- **Static feedback.** Delete chips, `rankColor`, `changeBar`, `pulse.js`, snapshot comparisons, `flash`, glow layers, automatic slides, spinners and opacity loops. Preserve refresh settlement, visibility gating and immediate focus feedback. Only a user fold may animate briefly, instantly with reduced motion.

## Cleanup contract for P2

```ts
type Cleanup =
  | { kind: "keep", reasons: NonEmpty<Blocker> }
  | { kind: "review", reasons: NonEmpty<Uncertainty> }
  | { kind: "candidate", proof: VerifiedLinkedCheckout }
```

Only the on-demand verifier may construct proof, bound to the machine, common directory, checkout, branch, both OIDs and scan generation. Keep primary, current, base, backup, detached, unborn, occupied or busy checkouts and those with known changes or unique commits. Review locked, missing, fresh or ambiguous cases, stale reads, uncertain submodules, incomplete terminal coverage and unreadable operation state. Inspect all visible terminal CWDs including ordinary shells.

Require a clean linked checkout, no active operation, positive evidence that the branch has been used, and `git merge-base --is-ancestor <headOID> <baseOID>` exit 0. Exit 1 means Keep, other errors mean Review. Recheck porcelain v2 with `--branch -z --untracked-files=all --ignored=matching --ignore-submodules=none`. Parse ignored `!` records and send ignored content to Review. Invalidate proof on any relevant change. “Cleanup candidate” concerns checkout disposal only. It cannot guarantee safety against concurrent writers or recommend deleting a branch. P1 runs none of these probes.

## P1 commit sequence

For each unit, exercise the failing case first, migrate all consumers and retire superseded tests in that commit. After **every** commit run `npm run typecheck` at the root and `node --test herdr-git/test/`. Proceed only when both pass.

| Commit | Observable check |
|---|---|
| 1. Remove unused activity reads and pulse feedback | A switch settles, queued refreshes drain, hidden polling resumes once and no automatic animation repeats. |
| 2. Count unique changed paths | A partially staged file appears in both groups and counts once. An untracked-only sibling counts as dirty. |
| 3. Unify enumeration and publish scan results | Failed list shows failure or stale rows with Retry. Failed status isolates one checkout. No repo, bare, unborn and detached differ. One list, no duplicate sibling probes or overview graph. |
| 4. Resolve base identity and history mode | Test config, local counterpart, defaults, remote fallback, invalid choice, equal tips and divergent local/remote names. The picker preserves `plan/serve` through drill and Back. |
| 5. Replace merge guesses with attention and conflict paths | Test text, pluralization, +N and Conflicts focus. A merge alone adds zero conflicts. Blocked remains visible alongside conflict. |
| 6. Align rows and unify keyboard review | Check 5/6 boundary, density override, filters, stable order on agent changes, j/k against rendered paths and Esc scroll restoration. |
| 7. Preview commits on expansion | Zero idle requests, one on first expansion, reuse until an OID changes, reject late responses. Verify All N and subject destinations. |
| 8. Apply shared roles to sidebar, graph and detail | Check narrow rail priority, empty metadata, contrast, crossing lanes and merge stats. |

Use disposable repositories under `/private/tmp/claude-502/s/413261261547/scratchpad/fixtures/` at 1, 2, 12 and 17 worktrees with a `plan/serve` base, a conflict, partial staging, an untracked-only sibling and a detached probe. Inject runner failures and delayed responses deterministically. Have the parent inspect wide 720 px fit, narrow keyboard reachability and restored focus in Herdr. The dimensions above are budgets pending that check.

## Design checks from pstack

| Skill | Application to this pane |
|---|---|
| architect | Trace a refresh through the sidebar, overview and history, then compare two ownership models. |
| principle-foundational-thinking | Identify what may move between Git reads, especially the integration ref and checkout tip. |
| principle-model-the-domain | Separate checkout contents, integration history and occupancy so a clean tree can still need attention. |
| principle-type-system-discipline | Require verified full commit IDs for ranges and evidence for a cleanup candidate. |
| principle-redesign-from-first-principles | Start with the reviewer's questions and reconsider which reads each surface needs. |
| principle-boundary-discipline | Classify Git exits, file errors and host observations before deriving labels. |
| principle-subtract-before-you-add | Remove unused activity reads and speculative merge labels before adding previews. |
| principle-migrate-callers-then-delete-legacy-apis | Change each contract, its consumers and its tests together, then remove its predecessor in the same commit. |
| principle-minimize-reader-load | Give a reviewer one place to trace a path count, a base choice or a row's position. |
| principle-experience-first | Make the stalled path visible immediately and preserve the reader's place through inspection. |
| principle-exhaust-the-design-space | Compare list and grid sketches with the same blocked task, long names and 17 checkouts. |
| principle-sequence-verifiable-units | End each P1 commit with a working pane and both repository checks passing. |
| principle-test-behavior-not-implementation | Assert displayed text, order, navigation destinations and actual Git requests. |
| principle-prove-it-works | Reproduce the handoff with real linked checkouts and check the rendered result with the parent. |
