// What the review and the inbox's right side draw, whole, against stored trees (test/trees/): a change to how they are
// built must not change what they build.
//   node --test herdr-peruse/test/trees.test.mjs
//   UPDATE_TREES=1 node --test herdr-peruse/test/trees.test.mjs      after a change that is meant to show
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { load, snapshot } from "../../scripts/harness/host.mjs";
import { AGENT, MOD, PLAN, QS, ago, notes, openReader } from "./reader.scenario.js";
import { buildQueue } from "../mod/inbox-core.js";

const STORE = fileURLToPath(new URL("./trees/", import.meta.url));
/** Builder calls that set the same thing: among these the last one counts, so their order is kept. */
const FAMILY = [[/^p[xytblr]?$/, "p"], [/^m[xytblr]?$/, "m"], [/^(size|w|h)(_full)?$/, "size"], [/^rounded/, "rounded"], [/^border_([\dtblr]|[tblr]_\d)/, "border"], [/^(overflow)/, "overflow"]];
const family = (/** @type {string} */ k) => FAMILY.find(([re]) => re.test(k))?.[1] ?? k;
const sorted = (o) => Object.fromEntries(Object.entries(o).sort(([a], [b]) => (family(a) < family(b) ? -1 : family(a) > family(b) ? 1 : 0)));
const calls = (o) => Object.entries(sorted(o)).map(([k, a]) => k + (Array.isArray(a) ? a.length ? `(${JSON.stringify(a).slice(1, -1)})` : "" : `(${JSON.stringify(a)})`)).join(" ");
/** One line per element. The order of calls that don't affect each other isn't part of it. */
const lines = (n, pad = "") => typeof n === "string" ? [pad + JSON.stringify(n)]
  : [`${pad}${n.tag}${n.id ? `#${n.id}` : ""} ${[calls(n.styles), n.handlers.length ? n.handlers.sort().join(" ") : "", n.moving.length ? JSON.stringify(n.moving) : ""].filter(Boolean).join(" ")}`,
    ...n.kids.flatMap((k) => lines(k, `${pad} `))];

function same(name, host, copy) {
  const now = lines(snapshot(copy.tree)).join("\n").replaceAll(host.home, "/HOME") + "\n", path = join(STORE, `${name}.txt`);
  if (process.env.UPDATE_TREES) { mkdirSync(STORE, { recursive: true }); writeFileSync(path, now); }
  assert.equal(now, readFileSync(path, "utf8"), name);
}
const draft = (host) => ({ "draft.json": notes(host) });
const at = 1_800_000_000_000, SHORT = { content: "# Move search\n\nKeep the old index.\n" };

/** @type {Record<string, [Parameters<typeof openReader>[0], ((r: Awaited<ReturnType<typeof openReader>>) => Promise<unknown>)?]>} */
const REVIEWS = {
  "plan": [{}, (r) => r.copy.send("blk-1", "on_hover", true)],
  "plan-notes": [{ files: draft }],
  "plan-editor-new": [{ files: draft }, async (r) => { await r.copy.send("blk-7", "on_hover", true); await r.copy.click("tb-comment-7"); await r.host.advance(300); }],
  "plan-approved": [{ req: SHORT, files: { "decision.json": { decision: "approve", at } } }],
  "doc-notes": [{ req: (h) => ({ kind: "doc", mode: "send", target: "term1", file: h.at("docs/plan.md") }), files: draft }],
  "file-code": [{ req: null, before: (h) => h.write("docs/a.js", "const a = 1;\n\nconst b = 2;\n"), props: (h) => ({ kind: "file", file: h.at("docs/a.js") }) }],
  "reply": [{ req: null, before: (h) => h.write("data/peruse/replies/term1.json", { text: PLAN, at: ago(1) }), props: { kind: "reply", pane: "p1", tab: "t1" }, agents: [AGENT, { ...AGENT, address: "term2", focused: false, program: { name: "Codex", icon: "c.svg" } }] }],
  "choice": [{ req: { kind: "choice", questions: QS }, files: { "draft.json": { choice: { picks: [[1], []], notes: ["a note", ""] } } } }],
};
for (const [name, [o, act]] of Object.entries(REVIEWS)) test(`review: ${name}`, async () => {
  const r = await openReader(o);
  try { await act?.(r); await r.host.settle(); same(`review-${name}`, r.host, r.copy); } finally { r.host.close(); }
});

// The inbox's right side alone, given queue items made from files.
const DETAIL = mkdtempSync(join(tmpdir(), "peruse-trees-"));
after(() => rmSync(DETAIL, { recursive: true, force: true }));
cpSync(MOD, DETAIL, { recursive: true });
writeFileSync(join(DETAIL, "main.js"), `import { View, div } from "gpui-kit";
import { theme } from "herdr";
import { Detail } from "./inbox-detail.js";
import { readReview } from "./spool.js";
export default class extends View {
  init(_p, cx) { this.readReview = readReview; const no = () => {}; this.detail = new Detail({ sz: (n) => n, cfg: null, refocusList: no, onOutcome: no, openFull: no, goToAgent: no }, cx); }
  render() { return div().id("around").child(this.detail.render(theme())); }
  close() { this.detail.release(); }
}`);
const NOTES = { "draft.json": notes({ at: (p) => `/HOME/${p}` }) };
const DOC = { kind: "doc", mode: "send" };
/** @type {Record<string, [req: Record<string, unknown>, files?: Record<string, unknown>]>} */
const ITEMS = {
  "plan-notes": [{}, NOTES],
  "plan-replaced": [SHORT, { cancelled: "replaced", "decision.json": { decision: "approve", at: ago(5) } }],
  "doc-sent": [{ ...DOC, ...SHORT }, { "sent.json": { at: ago(5), md: "Notes", to: "term1", count: 2 } }],
  "choice-answered": [{ kind: "choice", questions: QS }, { "decision.json": { decision: "answer", answers: { "Which database?": "SQLite", "Which checks?": "Errors" }, notes: { "Which database?": "Small" }, at: ago(5) } }],
};
/** The inbox's right side on one review. `live`: its agent still runs. */
async function openDetail(req, files = {}, live = true) {
  const host = await load(DETAIL, { name: "peruse", herdr: { agents: () => [AGENT] } });
  for (const [f, v] of Object.entries(files)) host.write(`data/peruse/rv-a/${f}`, v);
  host.write("data/peruse/rv-a/request.json", { id: "rv-a", kind: "plan", mode: "decision", agent: "pi", terminal: "term1", title: "Move search", content: PLAN,
    session: "s", version: 2, created: ago(32), parent: { app: "pi", space_name: "studio", tab_name: "export", name: null }, file: null, ...req });
  const copy = await host.open(), { view } = copy;
  const rec = await copy.within(() => view.readReview("rv-a"));
  copy.within(() => view.detail.show(buildQueue([{ ...rec, live }], Date.now())[0], copy.cx));
  await host.advance(1000);
  return { host, copy };
}
for (const [name, [req, files]] of Object.entries(ITEMS)) test(`inbox: ${name}`, async () => {
  const { host, copy } = await openDetail(req, files);
  try { same(`inbox-${name}`, host, copy); } finally { host.close(); }
});

// How each ending reads: in the review, its header's word and its card's title and body; in the inbox, its card's.
const decided = (decision, more = {}) => ({ "decision.json": { decision, at: ago(5), ...more } });
const sent = (more) => ({ "sent.json": { at: ago(5), md: "Notes", ...more } });
const ASK = { kind: "ask" }, ASKS = { kind: "choice", questions: QS };
const PICKED = { "draft.json": { choice: { picks: [[1], [0]] } } }, FILE = "/x/plan.md.notes.md";
/** `review`, `inbox`: null when no card is shown there.
 *  @type {[name: string, req: Record<string, unknown>, files: Record<string, unknown>, review: string[] | null, inbox: string[] | null][]} */
const ENDINGS = [
  ["plan approved", {}, decided("approve"),
    ["Approved", "Plan approved", "Pi can start."],
    ["Plan approved", "pi can start."]],
  ["plan approved with notes", {}, decided("approve", { notes: "Do it" }),
    ["Approved", "Approved with notes", "Pi will follow your notes while implementing."],
    ["Plan approved with notes", "pi has your notes."]],
  ["plan changes", {}, decided("deny", { feedback: "No" }),
    ["Changes requested", "Changes requested", "Your feedback was sent. Pi will revise the plan."],
    ["Changes requested", "pi will revise the plan."]],
  ["ask approved", ASK, decided("approve"),
    ["Approved", "Approved", "Pi can continue."],
    ["Approved", "pi can continue."]],
  ["ask approved with notes", ASK, decided("approve", { notes: "Do it" }),
    ["Approved", "Approved with notes", "Pi will follow your notes."],
    ["Approved with notes", "pi has your notes."]],
  ["ask feedback", ASK, decided("deny", { feedback: "No" }),
    ["Feedback sent", "Feedback sent", "Your feedback was sent to Pi."],
    ["Feedback sent", "pi has your feedback."]],
  ["dismissed", {}, decided("dismissed"),
    ["Closed", "Closed", "Closed without a decision."],
    ["Dismissed", "Closed without a decision."]],
  ["read", DOC, decided("read"),
    ["Read", "Read", "Marked as read. It stays in the inbox under Resolved for a week."],
    ["Read", "You marked it as read."]],
  ["sent", DOC, sent({ to: "term1", count: 2 }),
    ["Sent 5m ago", "Sent 2 notes to Pi", "Add more notes for another round."],
    ["Sent 2 notes", "pi has your feedback."]],
  ["saved", DOC, sent({ to: null, count: 1, savedTo: FILE }),
    ["Saved 5m ago", "Saved 1 note to plan.md.notes.md", "Add more notes for another round."],
    ["Saved 1 note to plan.md.notes.md", "No agent was there to send them to."]],
  ["answered", ASKS, { ...PICKED, ...decided("answer", { answers: {} }) },
    ["Answered", "Answered", "Pi has your answer: SQLite · Errors"],
    ["Answered", "pi has your answer."]],
  ["clarify", ASKS, decided("clarify"),
    ["Sent back to explain", "Sent back to explain", "Pi will explain the options and their trade-offs in a document, and you pick there."],
    ["Sent back to explain", "pi will explain the options in a document, and you pick there."]],
  ["plan replaced", {}, { cancelled: "replaced" },
    ["Closed", "Replaced", "A newer version of this plan replaced this review."],
    ["Replaced", "A newer version of this plan took its place."]],
  ["question replaced", ASKS, { cancelled: "replaced" },
    ["Closed", "Replaced", "A newer question replaced this review."],
    ["Replaced", "A newer question took its place."]],
  ["ask replaced", ASK, { cancelled: "replaced" },
    ["Closed", "Replaced", "A newer review request replaced this review."],
    ["Replaced", "A newer version took its place."]],
  ["replaced after an answer", {}, { cancelled: "replaced", ...decided("approve") },
    ["Approved", "Plan approved", "Pi can start."],
    ["Replaced", "A newer version of this plan took its place. Your answer came after that, and didn't reach it."]],
  ["interrupted", {}, { cancelled: "interrupted" },
    ["Closed", "No longer waiting", "The agent stopped waiting for this review."],
    ["No longer waiting", "pi stopped waiting for this."]],
  ["agent gone", {}, {},
    null,
    ["Agent gone", "pi is no longer running, so an answer would reach nobody."]],
];
for (const [name, req, files, review, inbox] of ENDINGS) test(`wording: ${name}`, async () => {
  /** The words drawn from the first line matching `from`. */
  const words = (copy, from) => { const all = lines(snapshot(copy.tree)).map((l) => l.trim()), i = all.findIndex((l) => from.test(l));
    return i < 0 ? [] : all.slice(i).filter((l) => l[0] === '"').map((l) => JSON.parse(l)); };
  const r = await openReader({ req, files }), d = await openDetail(req, files, name !== "agent gone");
  try {
    const [, , head] = words(r.copy, /^/), [title, body] = words(r.copy, /^svg .*size\(16\)/); // only this card has an icon that size
    const [title2, , body2] = words(d.copy, /#dt-outcome/); // the time is between them
    assert.deepEqual(title ? [head, title, body] : null, review);
    assert.deepEqual(title2 ? [title2, body2] : null, inbox);
  } finally { r.host.close(); d.host.close(); }
});
