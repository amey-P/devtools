// The web server's spool logic (mod/bin/web.mjs) against a temp herdr-app home.
//   node --test herdr-peruse/test
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const HOME = mkdtempSync(join(tmpdir(), "peruse-web-"));
process.env.HERDR_APP_HOME = HOME;
const web = await import("../mod/bin/web.mjs");
const { toMarkdown } = await import("../mod/feedback.js");
const DEFAULTS = JSON.parse(readFileSync(new URL("../mod/config.defaults.json", import.meta.url), "utf8"));

let n = 0;
/** A review in the spool. @param {Record<string, any>} req @param {Record<string, any>} [files] */
function review(req, files = {}) {
  const id = `rv-t${(n++).toString(36)}-abcd`;
  const dir = join(HOME, "data", "peruse", id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "request.json"), JSON.stringify({ id, kind: "plan", mode: "decision", terminal: "t1", target: "t1",
    title: "T", content: "# Plan\n\n- step one\n- step two\n", file: null, created: Date.now() + n, version: 1, ...req }));
  for (const [f, v] of Object.entries(files)) writeFileSync(join(dir, f), typeof v === "string" ? v : JSON.stringify(v));
  return id;
}

test("state follows the view's rules", () => {
  assert.equal(web.readReview(review({}))?.state, "pending");
  assert.equal(web.readReview(review({}, { "decision.json": { decision: "approve" } }))?.state, "approved");
  assert.equal(web.readReview(review({}, { "decision.json": { decision: "deny" } }))?.state, "changes");
  assert.equal(web.readReview(review({ mode: "send" }, { "decision.json": { decision: "deny" } }))?.state, "sent");
  assert.equal(web.readReview(review({}, { cancelled: "replaced" }))?.state, "replaced");
  assert.equal(web.readReview(review({}, { cancelled: "" }))?.state, "interrupted");
  assert.equal(web.readReview(review({ mode: "send" }, { "draft.json": [{ id: "a1" }] }))?.state, "draft");
  assert.equal(web.readReview(review({ mode: "send" }, { "sent.json": { at: 1 } }))?.state, "sent");
  assert.equal(web.readReview(review({ mode: "send" }))?.state, "open");
  assert.equal(web.readReview(review({ kind: "choice" }, { "decision.json": { decision: "answer" } }))?.state, "answered");
});

test("ids from outside can't leave the spool", () => {
  assert.equal(web.readReview("../../etc"), null);
  assert.equal(web.readReview("rv-x/../y"), null);
});

test("blocks are split as the view splits them", () => {
  const r = web.readReview(review({}));
  const { blocks } = web.contentOf(r.req);
  assert.deepEqual(blocks.map((b) => b.kind), ["heading", "item", "item"]);
});

const anns = [
  { id: "a1", block: 1, type: "comment", quote: "- step one", text: "smaller", created: 1 },
  { id: "a2", block: null, type: "general", quote: "", text: "overall fine", created: 2 },
];

test("deny carries the pane's feedback markdown", () => {
  const r = web.readReview(review({}));
  const d = web.buildDecision(r, { action: "deny", annotations: anns }, DEFAULTS.prompts);
  assert.equal(d.decision, "deny");
  const expected = toMarkdown(web.cleanAnnotations(anns), { heading: "Plan Feedback", subject: "this plan", labels: { intro: DEFAULTS.prompts.feedback.intro, sections: DEFAULTS.prompts.feedback.sections } });
  assert.equal(d.feedback, expected);
  assert.match(d.feedback, /^# Plan Feedback/);
  assert.throws(() => web.buildDecision(r, { action: "deny", annotations: [] }, DEFAULTS.prompts), /note/);
});

test("approve with notes uses the notes heading; doc framing uses the file path", () => {
  const r = web.readReview(review({}));
  const d = web.buildDecision(r, { action: "approve-notes", annotations: anns }, DEFAULTS.prompts);
  assert.match(d.notes, /^# Implementation notes\n\nNotes on the approved plan:/);
  const doc = web.readReview(review({ kind: "doc", file: join(homedir(), "x", "spec.md") }));
  const f = web.buildDecision(doc, { action: "deny", annotations: anns }, DEFAULTS.prompts);
  assert.match(f.feedback, /^# Notes on spec\.md\n\nI've reviewed `~\/x\/spec\.md`/);
});

test("answers have the choice form's shape", () => {
  const questions = [
    { question: "Which db?", multiSelect: false, options: [{ label: "Postgres" }, { label: "SQLite" }] },
    { question: "Which extras?", multiSelect: true, options: [{ label: "A" }, { label: "B" }, { label: "C" }] },
  ];
  const r = web.readReview(review({ kind: "choice", questions }));
  const d = web.buildDecision(r, { action: "answer", answers: { "Which db?": { picked: ["SQLite"] }, "Which extras?": { picked: ["C", "A"], other: "D" } }, notes: { "Which db?": " small " } }, DEFAULTS.prompts);
  assert.deepEqual({ ...d, at: 0 }, { decision: "answer", answers: { "Which db?": "SQLite", "Which extras?": "A, C, D" }, notes: { "Which db?": "small" }, at: 0 });
  assert.throws(() => web.buildDecision(r, { action: "answer", answers: { "Which db?": { picked: ["SQLite"] } } }, DEFAULTS.prompts), /every question/);
});

test("clarify (Explain first) needs no answer and carries what's unclear and the picks so far", () => {
  const questions = [
    { question: "Which db?", multiSelect: false, options: [{ label: "Postgres" }, { label: "SQLite" }] },
    { question: "Which extras?", multiSelect: true, options: [{ label: "A" }, { label: "B" }] },
  ];
  const r = web.readReview(review({ kind: "choice", questions }));
  // Nothing picked, nothing asked: still a clarify decision.
  assert.deepEqual({ ...web.buildDecision(r, { action: "clarify" }, DEFAULTS.prompts), at: 0 }, { decision: "clarify", at: 0 });
  const d = web.buildDecision(r, { action: "clarify", answers: { "Which db?": { picked: ["SQLite"] }, "Which extras?": { picked: [] } },
    asks: { "Which db?": " what is durable? ", "Which extras?": "  ", "Not a question": "x" } }, DEFAULTS.prompts);
  assert.deepEqual({ ...d, at: 0 }, { decision: "clarify", asks: { "Which db?": "what is durable?" }, picks: { "Which db?": "SQLite" }, at: 0 });
  assert.throws(() => web.buildDecision(web.readReview(review({})), { action: "clarify" }, DEFAULTS.prompts), /Only a decision/);
  assert.equal(web.readReview(review({ kind: "choice", questions }, { "decision.json": { decision: "clarify", at: 1 } }))?.state, "clarify");
});

test("read is for send mode, and only with no notes", () => {
  const s = web.readReview(review({ mode: "send", kind: "doc" }));
  assert.equal(web.buildDecision(s, { action: "read" }, DEFAULTS.prompts).decision, "read");
  assert.throws(() => web.buildDecision(s, { action: "read", annotations: anns }, DEFAULTS.prompts), /notes first/);
  assert.throws(() => web.buildDecision(s, { action: "approve" }, DEFAULTS.prompts), /send notes/);
});

test("the first decision wins; a cancelled review takes none", () => {
  const r = web.readReview(review({}));
  web.writeDecision(r, { decision: "approve", at: 1 });
  assert.throws(() => web.writeDecision(r, { decision: "deny", feedback: "x", at: 2 }), (e) => e.status === 409);
  assert.equal(JSON.parse(readFileSync(join(r.dir, "decision.json"), "utf8")).decision, "approve");
  const c = web.readReview(review({}, { cancelled: "replaced" }));
  assert.throws(() => web.writeDecision(c, { decision: "approve", at: 1 }), (e) => e.status === 409);
});

test("live: needs the person and the asking terminal is still there", () => {
  const ls = { spaces: [{ tabs: [{ id: "tb", terminals: [{ terminal: "t1", app: "claude", sub_agents: [] }] }] }] };
  const pending = web.readReview(review({ terminal: "t1" }));
  const gone = web.readReview(review({ terminal: "t9" }));
  const done = web.readReview(review({ terminal: "t1" }, { "decision.json": { decision: "approve" } }));
  assert.equal(web.anyLive([pending], ls), true);
  assert.equal(web.anyLive([gone, done], ls), false);
});
