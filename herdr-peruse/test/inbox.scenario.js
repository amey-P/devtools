// The review inbox with one of everything in it (invented reviews), played by scripts/harness/lab.mjs in real frames,
// and seeded by Node tests with scripts/harness/host.mjs:
//
//   const host = await load(MOD, { name: "peruse", herdr: { agents: wide.agents } });
//   wide.seed(host);
//   const copy = await host.open(wide.props);
//   await copy.send("inbox", "on_size_change", wide.size);   // the lab's stage says this by itself
//
// No imports: the lab copies this file alone into its dev mod.
//   [ms from the start, name, (view, cx, files) => …]

/** @typedef {{ at: (path: string) => string, write: (path: string, value: unknown) => unknown }} Files */

const SPOOL = "data/peruse";
const MIN = 60_000, HOUR = 60 * MIN;

/** Selects a review by its id. The inbox selects by its items' keys (inbox-core.js), so it looks the key up. */
export const select = (/** @type {any} */ view, /** @type {any} */ cx, /** @type {string} */ id) => {
  const item = view.inbox.items.find((/** @type {any} */ x) => x.id === id);
  if (!item) throw new Error(`the inbox shows no ${id}`);
  return view.inbox.select(item.key, cx);
};

/** The reviews the steps go to. */
export const KEYS = { question: "rv-db", questions: "rv-rollout", plan: "rv-migrate-2", draft: "rv-notes", resolved: "rv-approved" };

/** The terminals still running, by address: [space, tab, app, name]. Any other terminal's agent is gone. */
const LIVE = /** @type {const} */ ({
  "t-api": ["api", "search", "claude-code", "Claude Code"], "t-web": ["web", "checkout", "pi", "pi"],
  "t-data": ["data", "migration", "codex", "Codex"], "t-docs": ["docs", "handbook", "claude-code", "Claude Code"],
});
const agents = () => Object.entries(LIVE).map(([address, [space_name, tab_name, app, name]], i) => ({
  address, pane: `p-${address}`, space: `s-${space_name}`, space_name, tab: `tb-${tab_name}`, tab_index: i, tab_name,
  status: "idle", since: null, app, title: tab_name, pane_name: null, seq: i, pinned: false, focused: false,
  program: { key: app, name, icon: null, tint: false, tile: null, color: null, shell: false, agent: true },
}));

/** One review in the spool, as bin/bridge.mjs and the mod leave it. `ago`: how long since it was asked. `file`: a name
 *  for `content` to be saved under, beside the request. `extra`: the other files, by name.
 *  @param {Files} files @param {string} id
 *  @param {{ kind: string, mode?: string, terminal: string, ago: number, title: string, content?: string, file?: string,
 *    session?: string, version?: number, questions?: unknown[] }} req @param {Record<string, unknown>} [extra] */
export function review(files, id, req, extra = {}) {
  const { kind, mode = "decision", terminal, ago, title, content = "", file, session = id, version = 1, questions } = req;
  const [space_name, tab_name, app] = LIVE[/** @type {keyof typeof LIVE} */ (terminal)] ?? ["infra", "nightly", "pi"];
  const dir = `${SPOOL}/${id}`;
  if (file) files.write(`${dir}/${file}`, content);
  for (const [name, value] of Object.entries(extra)) files.write(`${dir}/${name}`, value);
  // request.json last: a review with it is a whole one.
  return files.write(`${dir}/request.json`, { id, kind, mode, agent: app, terminal, target: terminal, opener: "agent", cwd: "/demo", title,
    content, file: file ? files.at(`${dir}/${file}`) : null, session, version, created: Date.now() - ago,
    space: `s-${space_name}`, tab: `tb-${tab_name}`, parent: { app, space_name, tab_name, name: null }, place: "float",
    ...(questions ? { questions } : {}) });
}

const PLAN_V1 = "# Move search to the new index\n\n1. Build the index.\n2. Switch reads.\n";
const PLAN_V2 = `# Move search to the new index

The current index rebuilds from scratch every night and takes 40 minutes. This plan replaces it with one that
updates as rows change, and keeps the old one readable until the new one has been checked.

## Steps

1. Add the \`search_documents\` table and its triggers.
2. Backfill in batches of 5,000 rows, pausing when replica lag passes 2 seconds.
3. Write to both indexes for a day and compare result counts per query.
4. Switch reads behind the \`search_v2\` flag: internal users first, then 10%, then everyone.
5. Drop the old index a week later.

## What can go wrong

- **Lag during the backfill.** The pause rule covers it; the job resumes where it stopped.
- **Ranking differs.** Expected for ties. The comparison ignores order within equal scores.
- **A trigger fails.** Writes must not fail with it: the trigger logs and skips the row.

| Stage | Traffic | Back out by |
|---|---|---|
| internal | 1% | turning the flag off |
| canary | 10% | turning the flag off |
| all | 100% | turning the flag off, old index still there |

\`\`\`sql
create table search_documents (id bigint primary key, body tsvector not null);
\`\`\`

## Not included

Synonyms, typo tolerance and the admin search page.
`;
const PLAN_CHOICE = `# Retire the legacy exporter

The nightly exporter has two readers left. Move both to the API, then delete it.

\`\`\`choice
When should the exporter stop running?
- Now: both readers already have API keys
- After one release: a week of overlap
\`\`\`

## Steps

1. Move the finance report to the API.
2. Move the audit job.
3. Delete the exporter and its cron entry.
`;
const DOC = `# How checkout retries payments

A payment is retried only when the provider says the failure is temporary.

- **Timeouts** retry three times, one, four and sixteen seconds apart.
- **Declines** never retry: the person is asked for another card.

Each attempt carries the same idempotency key, so a late success can't charge twice.
`;
const NOTES = `# Draft: on-call handbook

## Paging

Page the on-call engineer for anything that stops people checking out.

## Handover

Handover happens on Monday morning. The outgoing engineer lists what is still open.
`;
const HTML = `<!doctype html>
<html><head><title>Latency report</title></head><body>
<h1>Search latency, last week</h1>
<p>The 95th percentile fell from <strong>820 ms</strong> to <strong>310 ms</strong> after the cache change.</p>
<ul><li>Cold queries are unchanged.</li><li>Two spikes match the nightly rebuild.</li></ul>
<table><tr><th>Day</th><th>p95</th></tr><tr><td>Mon</td><td>820 ms</td></tr><tr><td>Fri</td><td>310 ms</td></tr></table>
</body></html>
`;
const QUESTION = [{ question: "Which database should the search index use?", header: "Database", options: [
  { label: "Postgres", description: "Already run here; one thing to operate.", recommended: true },
  { label: "SQLite", description: "One file per host, no server." },
  { label: "OpenSearch", description: "Better ranking, another cluster to run." },
] }];
const TWO = [
  { question: "How should the new checkout roll out?", header: "Rollout", options: [
    { label: "Behind a flag", description: "Ramp by percentage.", preview: "```\n1% → 10% → 50% → 100%\n```\nTurning the flag off backs it out." },
    { label: "All at once", description: "One deploy.", preview: "```\n0% → 100%\n```\nBacking out means a redeploy." },
  ] },
  { question: "Which checks must pass before widening it?", header: "Gates", multiSelect: true, options: [
    { label: "Error rate", preview: "Under 0.5% over 30 minutes." },
    { label: "Payment success", preview: "Within 1 point of the old checkout." },
    { label: "Page speed", preview: "p95 under 1.5 s." },
  ] },
];

/** What has been dealt with. @param {Files} files */
export function seedResolved(files) {
  const decided = (/** @type {number} */ ago, /** @type {Record<string, unknown>} */ d) => ({ "decision.json": { ...d, at: Date.now() - ago } });
  review(files, KEYS.resolved, { kind: "plan", terminal: "t-api", ago: 6 * HOUR, title: "Cache search results", content: "# Cache search results\n\nKeep each result for 60 seconds.\n" },
    decided(5 * HOUR, { decision: "approve" }));
  review(files, "rv-changes", { kind: "plan", terminal: "t-web", ago: 27 * HOUR, title: "Rewrite the cart service", content: "# Rewrite the cart service\n\nReplace it in one step.\n" },
    decided(26 * HOUR, { decision: "deny", feedback: "Do it in two steps: reads first, then writes." }));
  review(files, "rv-answered", { kind: "choice", terminal: "t-data", ago: 50 * HOUR, title: "Backfill window",
    questions: [{ question: "When should the backfill run?", options: [{ label: "Overnight" }, { label: "Now" }] }] },
    decided(49 * HOUR, { decision: "answer", answers: { "When should the backfill run?": "Overnight" } }));
  review(files, "rv-dismissed", { kind: "ask", terminal: "t-gone", ago: 74 * HOUR, title: "Delete the staging bucket?", content: "Nothing has read it in a month." },
    decided(73 * HOUR, { decision: "dismissed" }));
  review(files, "rv-read", { kind: "doc", mode: "send", terminal: "t-docs", ago: 98 * HOUR, title: "Release notes 2.3", file: "release.md", content: "# Release notes 2.3\n\nFaster search and a new checkout.\n" },
    decided(97 * HOUR, { decision: "read" }));
}

/** One of everything. @param {Files} files */
export function seed(files) {
  review(files, KEYS.question, { kind: "choice", terminal: "t-api", ago: 42 * MIN, title: "Pick the index database", questions: QUESTION });
  review(files, KEYS.questions, { kind: "choice", terminal: "t-web", ago: 18 * MIN, title: "Checkout rollout", questions: TWO });
  review(files, "rv-migrate-1", { kind: "plan", terminal: "t-data", ago: 3 * HOUR, title: "Move search to the new index", content: PLAN_V1, session: "migrate" },
    { cancelled: "replaced" });
  review(files, KEYS.plan, { kind: "plan", terminal: "t-data", ago: 25 * MIN, title: "Move search to the new index", content: PLAN_V2, session: "migrate", version: 2 });
  review(files, "rv-exporter", { kind: "plan", terminal: "t-docs", ago: 11 * MIN, title: "Retire the legacy exporter", content: PLAN_CHOICE });
  review(files, "rv-retries", { kind: "doc", mode: "send", terminal: "t-web", ago: 55 * MIN, title: "How checkout retries payments", file: "retries.md", content: DOC });
  review(files, KEYS.draft, { kind: "doc", mode: "send", terminal: "t-docs", ago: 2 * HOUR, title: "On-call handbook", file: "handbook.md", content: NOTES }, { "draft.json": [
    { id: "n1", block: 2, type: "comment", quote: "anything that stops people checking out", text: "Say who decides that it does.", created: Date.now() - HOUR },
    { id: "n2", block: null, type: "general", text: "Add what to do when nobody answers.", created: Date.now() - HOUR },
  ] });
  review(files, "rv-latency", { kind: "doc", mode: "send", terminal: "t-api", ago: 4 * HOUR, title: "Latency report", file: "latency.html", content: HTML });
  review(files, "rv-push", { kind: "ask", terminal: "t-api", ago: 5 * MIN, title: "Push the release branch?", content: "Tests pass. Pushing `release/2.4` starts the deploy to staging." });
  review(files, "rv-orphan", { kind: "plan", terminal: "t-gone", ago: 20 * HOUR, title: "Trim the nightly job", content: "# Trim the nightly job\n\nSkip tables that haven't changed.\n" });
  seedResolved(files);
}

/** @typedef {import("../../scripts/harness/host.mjs").Step[]} Steps */
const props = { inbox: true, float: true };
/** @param {[number, string, string][]} picks @returns {Steps} */
const going = (picks) => [[0, "open", () => {}], ...picks.map(([ms, name, key]) =>
  /** @type {Steps[number]} */ ([ms, name, (v, cx) => select(v, cx, key)]))];
// The last step is early enough for the lab's default 4x slower to fit its 15 s.
const steps = going([[800, "question", KEYS.question], [1500, "plan", KEYS.plan], [2200, "draft", KEYS.draft], [2900, "resolved", KEYS.resolved]]);

export const wide = { size: { width: 1040, height: 700 }, props, agents, seed, steps };
export const narrow = { size: { width: 560, height: 700 }, props, agents, seed, steps };
/** Nothing waits: only history. */
export const empty = { size: wide.size, props, agents, seed: seedResolved, steps: /** @type {Steps} */ ([...going([[800, "resolved", KEYS.resolved]]),
  [1500, "row open", (v, cx) => v.inbox.openRight(cx)]]) };
/** What goes wrong, as the person is told: picks that couldn't be saved, and a "Done reading" that was refused. */
export const trouble = { size: narrow.size, props, agents, seed, steps: /** @type {Steps} */ ([...going([[800, "question", KEYS.question]]),
  [1400, "picked", (v, cx) => v.inbox.detail.page.form.pick(0, 0, cx)],
  [2000, "unsaved", (v, cx) => { v.inbox.detail.draftOf(KEYS.question).failed = true; cx.notify(); }],
  [2500, "document", (v, cx) => select(v, cx, "rv-retries")],
  [3000, "refused", (v, cx) => { v.inbox.detail.page.why = "It is open in the full review: finish it there"; cx.notify(); }]]) };
/** Answers the first question, is moved on to the second, and dismisses that. Between "submitted" and "next": the outcome. */
const detail = (/** @type {any} */ view) => view.inbox.detail;
export const acts = { size: wide.size, props, agents, seed, steps: /** @type {Steps} */ ([
  [0, "open", () => {}],
  [500, "picked", (v, cx) => { detail(v).page.form.pick(0, 0, cx); cx.notify(); }],
  [800, "submitted", (v, cx) => detail(v).submit(cx)],
  [1900, "moving on", () => {}], // so that the lab's still of "submitted" is taken while the outcome is up
  [2400, "next", () => {}],
  [2800, "asked", (v, cx) => detail(v).askDismiss(cx)],
  [3300, "dismissed", (v, cx) => detail(v).confirm(cx)],
]) };
