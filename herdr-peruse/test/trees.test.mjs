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
  "plan-floating-narrow": [{ props: { float: true, overlay: "o" }, width: 600 }],
  "plan-notes": [{ files: draft }],
  "plan-notes-narrow": [{ files: draft, width: 600 }, (r) => r.copy.click("pr-side-toggle")],
  "plan-preview": [{ files: draft }, (r) => r.copy.click("pr-tabs-preview")],
  "plan-approve-menu": [{ files: draft }, async (r) => { await r.copy.key("cmd-shift-enter"); await r.host.advance(300); }],
  "plan-editor-new": [{ files: draft }, async (r) => { await r.copy.send("blk-7", "on_hover", true); await r.copy.click("tb-comment-7"); await r.host.advance(300); }],
  "plan-editor-partial": [{ files: draft }, async (r) => { await r.copy.click("note-n1"); await r.host.advance(300); }],
  "plan-editor-delete": [{}, async (r) => { await r.copy.send("blk-7", "on_hover", true); await r.copy.click("tb-delete-7"); await r.host.advance(300); }],
  "plan-editor-general": [{ files: draft }, async (r) => { await r.copy.click("pr-general"); await r.host.advance(300); }],
  "plan-linked-page": [{ files: draft }, (r) => r.link("b-0-1", "notes.md")],
  "plan-settings-sizes": [{ files: draft, before: (h) => h.write("data/peruse/config.json", { ui: { font: "Serif", textSize: 18, contentWidth: 900, sidebarWidth: 400, sidebar: "open", readingTime: false } }) }],
  "plan-approved": [{ req: SHORT, files: { "decision.json": { decision: "approve", at } } }],
  "plan-approved-notes": [{ files: (h) => ({ ...draft(h), "decision.json": { decision: "approve", notes: "Do it", at } }) }],
  "plan-denied": [{ req: SHORT, files: { "decision.json": { decision: "deny", feedback: "No", at } } }],
  "plan-dismissed": [{ req: SHORT, files: { "decision.json": { decision: "dismissed", at } } }],
  "plan-replaced": [{ req: SHORT, files: { cancelled: "replaced" } }],
  "plan-interrupted": [{ req: SHORT, files: { cancelled: "interrupted" } }],
  "ask": [{ req: { kind: "ask", title: "Look at this" }, files: draft }],
  "ask-denied": [{ req: { kind: "ask", ...SHORT }, files: { "decision.json": { decision: "deny", at } } }],
  "doc": [{ req: (h) => ({ kind: "doc", mode: "send", target: "term1", file: h.at("docs/plan.md") }) }],
  "doc-notes": [{ req: (h) => ({ kind: "doc", mode: "send", target: "term1", file: h.at("docs/plan.md") }), files: draft }],
  "doc-sent": [{ req: (h) => ({ kind: "doc", mode: "send", target: "term1", file: h.at("docs/plan.md") }), files: { "sent.json": { at: ago(3), md: "x", to: "term1", count: 2 } } }],
  "doc-saved": [{ req: (h) => ({ kind: "doc", mode: "send", target: null, file: h.at("docs/plan.md") }), agents: [], files: { "sent.json": { at: ago(0), md: "x", to: null, count: 1, savedTo: "/x/plan.md.notes.md" } } }],
  "doc-read": [{ req: { kind: "doc", mode: "send", ...SHORT }, files: { "decision.json": { decision: "read", at } } }],
  "doc-html": [{ before: (h) => h.write("docs/a.html", "<h1>Report</h1><p>Fell <b>fast</b></p><ul><li>One</li></ul><pre>x = 1</pre>"),
    req: (h) => ({ kind: "doc", mode: "send", target: "term1", file: h.at("docs/a.html") }), files: { "draft.json": [{ id: "n1", block: 1, type: "replace", quote: "Fell", text: "Rose", created: ago(1) }] } }],
  "file": [{ req: null, props: (h) => ({ kind: "file", file: h.at("docs/plan.md") }) }, (r) => r.copy.send("blk-8", "on_hover", true)],
  "file-code": [{ req: null, before: (h) => h.write("docs/a.js", "const a = 1;\n\nconst b = 2;\n"), props: (h) => ({ kind: "file", file: h.at("docs/a.js") }) }],
  "file-missing": [{ req: null, agents: [], props: (h) => ({ kind: "file", file: h.at("docs/none.md") }) }],
  "reply": [{ req: null, before: (h) => h.write("data/peruse/replies/term1.json", { text: PLAN, at: ago(1) }), props: { kind: "reply", pane: "p1", tab: "t1" }, agents: [AGENT, { ...AGENT, address: "term2", focused: false, program: { name: "Codex", icon: "c.svg" } }] }],
  "reply-screen": [{ req: null, props: { kind: "reply", pane: "p1", tab: "t1" }, herdr: { hc: async () => ({ code: 0, stdout: "$ ls\n\na.js\n", stderr: "" }) } }],
  "reply-none": [{ req: null, props: { kind: "reply", pane: "p1", tab: "t1" }, agents: [] }],
  "choice": [{ req: { kind: "choice", questions: QS }, files: { "draft.json": { choice: { picks: [[1], []], notes: ["a note", ""] } } } }],
  "choice-narrow": [{ req: { kind: "choice", questions: QS }, width: 600 }],
  "choice-answered": [{ req: { kind: "choice", questions: QS }, files: { "draft.json": { choice: { picks: [[1], [0]] } }, "decision.json": { decision: "answer", answers: {}, at } } }],
  "choice-clarify": [{ req: { kind: "choice", questions: QS }, files: { "decision.json": { decision: "clarify", at } } }],
  "gone": [{ req: null, props: { id: "rv-gone" } }],
  "nothing": [{ req: null, props: { float: true } }],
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
import { readReview } from "./ui.js";
export default class extends View {
  init(_p, cx) { this.readReview = readReview; this.o = {}; const no = () => {}; this.detail = new Detail({ sz: (n) => n, cfg: null, refocusList: no, onOutcome: no, openFull: no, goToAgent: no }, cx); }
  render() { return div().id("around").child(this.detail.render(theme(), this.o)); }
  close() { this.detail.release(); }
}`);
const NOTES = { "draft.json": notes({ at: (p) => `/HOME/${p}` }) };
const DOC = { kind: "doc", mode: "send" };
/** @type {Record<string, [req: Record<string, unknown>, files?: Record<string, unknown>, o?: Record<string, unknown>]>} */
const ITEMS = {
  "plan": [{}],
  "plan-under-row": [SHORT, {}, { narrow: true }],
  "plan-notes": [{}, NOTES],
  "plan-approved": [SHORT, { "decision.json": { decision: "approve", notes: "Mind the gap", at: ago(5) } }],
  "plan-changes": [SHORT, { "decision.json": { decision: "deny", feedback: "# No\n\nNot yet", at: ago(5) } }],
  "plan-dismissed": [SHORT, { "decision.json": { decision: "dismissed", at: ago(5) } }],
  "plan-replaced": [SHORT, { cancelled: "replaced", "decision.json": { decision: "approve", at: ago(5) } }],
  "plan-interrupted": [SHORT, { cancelled: "interrupted" }],
  "ask-approved": [{ kind: "ask", ...SHORT }, { "decision.json": { decision: "approve", at: ago(5) } }],
  "ask-feedback": [{ kind: "ask", ...SHORT }, { "decision.json": { decision: "deny", feedback: "No", at: ago(5) } }],
  "doc": [DOC], "doc-notes": [DOC, NOTES],
  "doc-read": [{ ...DOC, ...SHORT }, { "decision.json": { decision: "read", at: ago(5) } }],
  "doc-sent": [{ ...DOC, ...SHORT }, { "sent.json": { at: ago(5), md: "Notes", to: "term1", count: 2 } }],
  "doc-saved": [{ ...DOC, ...SHORT }, { "sent.json": { at: ago(5), md: "Notes", to: null, count: 1, savedTo: "/x/a.md.notes.md" } }],
  "doc-html": [{ ...DOC, file: "docs/a.html" }],
  "doc-missing": [{ ...DOC, file: "docs/none.md" }],
  "choice": [{ kind: "choice", questions: QS }, { "draft.json": { choice: { picks: [[1], []] } } }],
  "choice-answered": [{ kind: "choice", questions: QS }, { "decision.json": { decision: "answer", answers: { "Which database?": "SQLite", "Which checks?": "Errors" }, notes: { "Which database?": "Small" }, at: ago(5) } }],
  "choice-clarify": [{ kind: "choice", questions: QS }, { "decision.json": { decision: "clarify", asks: { "Which database?": "Cost?" }, picks: { "Which checks?": "Speed" }, at: ago(5) } }],
};
for (const [name, [req, files = {}, o = {}]] of Object.entries(ITEMS)) test(`inbox: ${name}`, async () => {
  const host = await load(DETAIL, { name: "peruse", herdr: { agents: () => [AGENT] } });
  try {
    host.write("docs/a.html", "<h1>Report</h1><p>Fell <b>fast</b></p><pre>x = 1</pre>");
    for (const [f, v] of Object.entries(files)) host.write(`data/peruse/rv-a/${f}`, v);
    host.write("data/peruse/rv-a/request.json", { id: "rv-a", kind: "plan", mode: "decision", agent: "pi", terminal: "term1", title: "Move search", content: PLAN,
      session: "s", version: 2, created: ago(32), parent: { app: "pi", space_name: "studio", tab_name: "export", name: null }, ...req, file: req.file ? host.at(String(req.file)) : null });
    const copy = await host.open(), { view } = copy;
    Object.assign(view.o, o);
    const rec = await copy.within(() => view.readReview("rv-a"));
    copy.within(() => view.detail.show(buildQueue([{ ...rec, live: true }], Date.now())[0], copy.cx));
    await host.advance(1000);
    same(`inbox-${name}`, host, copy);
  } finally { host.close(); }
});
