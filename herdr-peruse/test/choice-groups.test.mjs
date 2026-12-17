// Unrelated quick decisions are not versions of each other: review-key.js signatures/group keys, plus the bridge's
// version/replace rules against a temp herdr-app home and a fake herdr-app boundary.
//   node --test herdr-peruse/test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { questionSignature, reviewGroupKey } from "../mod/review-key.js";

const qDb = [{ question: "Which database?", multiSelect: false, options: [{ label: "Postgres", description: "durable" }, { label: "SQLite", description: "zero setup" }] }];
const qPort = [{ question: "Which port should it use?", multiSelect: false, options: [{ label: "47391" }, { label: "48000" }] }];

test("questionSignature: distinct questions and options differ; identical questions match", () => {
  assert.notEqual(questionSignature(qDb), questionSignature(qPort));
  assert.equal(questionSignature(qDb), questionSignature(JSON.parse(JSON.stringify(qDb))));
  // Any difference that changes what is asked is a different question.
  assert.notEqual(questionSignature(qDb), questionSignature([{ ...qDb[0], question: "Which store?" }]));
  assert.notEqual(questionSignature(qDb), questionSignature([{ ...qDb[0], header: "DB" }]));
  assert.notEqual(questionSignature(qDb), questionSignature([{ ...qDb[0], multiSelect: true }]));
  assert.notEqual(questionSignature(qDb), questionSignature([{ ...qDb[0], options: [{ label: "MySQL" }] }]));
  assert.notEqual(questionSignature(qDb), questionSignature([{ ...qDb[0], options: [{ label: "Postgres" }, { label: "SQLite", description: "different" }] }]));
  // Question/option order does not change the identity of the ask.
  const qTwo = [
    { question: "Which checks?", multiSelect: true, options: [{ label: "Tests" }, { label: "Evidence" }] },
    { question: "Which database?", multiSelect: false, options: [{ label: "SQLite" }, { label: "Postgres" }] },
  ];
  assert.equal(questionSignature([qTwo[1], qTwo[0]]), questionSignature(qTwo));
});

test("reviewGroupKey: choices from one terminal group only by question", () => {
  const base = { terminal: "t1", kind: "choice", session: null };
  assert.notEqual(reviewGroupKey({ ...base, questions: qDb }), reviewGroupKey({ ...base, questions: qPort }));
  assert.equal(reviewGroupKey({ ...base, questions: qDb }), reviewGroupKey({ ...base, questions: JSON.parse(JSON.stringify(qDb)) }));
  // Different agents/terminals never fold, even for the same question.
  assert.notEqual(reviewGroupKey({ ...base, questions: qDb }), reviewGroupKey({ ...base, terminal: "t2", questions: qDb }));
  // Sessions still separate choices, as before.
  assert.notEqual(reviewGroupKey({ ...base, session: "s1", questions: qDb }), reviewGroupKey({ ...base, session: "s2", questions: qDb }));
  assert.equal(reviewGroupKey({ ...base, session: "s1", questions: qDb }), reviewGroupKey({ ...base, session: "s1", questions: qDb }));
});

test("reviewGroupKey: plans, docs and files keep their existing grouping", () => {
  // Plans: terminal | kind | session.
  const plan = { terminal: "t1", kind: "plan", session: "s1" };
  assert.equal(reviewGroupKey(plan), reviewGroupKey({ ...plan }));
  assert.notEqual(reviewGroupKey(plan), reviewGroupKey({ ...plan, session: "s2" }));
  assert.notEqual(reviewGroupKey(plan), reviewGroupKey({ ...plan, terminal: "t2" }));
  assert.notEqual(reviewGroupKey(plan), reviewGroupKey({ ...plan, kind: "ask" }));
  // Missing kind defaults to plan, as before.
  assert.equal(reviewGroupKey({ terminal: "t1", session: "s1" }), reviewGroupKey(plan));
  // Docs/files: same file groups; different file or missing file (its own id) does not.
  const docA = { terminal: "t1", kind: "doc", file: "/a.md", session: null };
  const docB = { terminal: "t1", kind: "doc", file: "/b.md", session: null };
  assert.equal(reviewGroupKey(docA), reviewGroupKey({ ...docA }));
  assert.notEqual(reviewGroupKey(docA), reviewGroupKey(docB));
  assert.notEqual(reviewGroupKey(docA), reviewGroupKey({ ...docA, kind: "file" }));
  const docNoFile1 = { terminal: "t1", kind: "doc", file: null, id: "rv-1", session: null };
  const docNoFile2 = { terminal: "t1", kind: "doc", file: null, id: "rv-2", session: null };
  assert.equal(reviewGroupKey(docNoFile1), reviewGroupKey({ ...docNoFile1 }));
  assert.notEqual(reviewGroupKey(docNoFile1), reviewGroupKey(docNoFile2));
  // Files keep the session in the key, as before.
  const fileA = { terminal: "t1", kind: "file", file: "/a.md", session: "s1" };
  assert.notEqual(reviewGroupKey(fileA), reviewGroupKey({ ...fileA, session: "s2" }));
});

// ---- bridge versioning/replacement boundary (fake herdr-app, temp HERDR_APP_HOME) -----------------------------

const HOME = mkdtempSync(join(tmpdir(), "peruse-choice-groups-"));
const SPOOL = join(HOME, "data", "peruse");
const BIN = join(HOME, "bin");
mkdirSync(SPOOL, { recursive: true });
mkdirSync(BIN, { recursive: true });
writeFileSync(join(SPOOL, "config.json"), JSON.stringify({ web: { enabled: false } }));
writeFileSync(join(BIN, "herdr-app"), `#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const args = process.argv.slice(2);
const spool = path.join(process.env.HERDR_APP_HOME, "data", "peruse");
if (args[0] === "ls") {
  console.log(JSON.stringify({ spaces: [{ id: "s1", name: "Space", tabs: [{ id: "tab1", name: "Tab", terminals: [{ terminal: "t1", pane: "pane1", app: "pi", name: "Agent" }] }] }] }));
} else if (args[0] === "do" && args[1] === "mod.open") {
  const queue = path.join(spool, ".float");
  for (const id of fs.existsSync(queue) ? fs.readdirSync(queue) : []) {
    const dir = path.join(spool, id);
    if (fs.existsSync(dir)) {
      fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ overlay: "ov-" + id }));
      fs.rmSync(path.join(queue, id), { force: true });
    }
  }
  console.log(JSON.stringify({ ok: true }));
} else {
  console.log(JSON.stringify({ ok: true }));
}
`, { mode: 0o755 });
process.env.HERDR_APP_HOME = HOME;
process.env.HC_TERMINAL_ID = "t1";
process.env.PATH = `${BIN}:${process.env.PATH}`;
const { openReview } = await import("../mod/bin/bridge.mjs");
after(() => rmSync(HOME, { recursive: true, force: true }));

/** @param {string} id */
const reqOf = (id) => JSON.parse(readFileSync(join(SPOOL, id, "request.json"), "utf8"));
/** @param {string} id @returns {string | null} */
const cancelledOf = (id) => {
  const p = join(SPOOL, id, "cancelled");
  return existsSync(p) ? readFileSync(p, "utf8") : null;
};
/** @param {Record<string, any>} o */
const open = async (o) => {
  const r = await openReview({ mode: "send", content: "Content", ...o });
  assert.ok(r && r.id, "review opened");
  return r.id;
};

test("bridge: choice asks are versions only of the same question", async () => {
  const a1 = await open({ kind: "choice", title: "Which database?", content: "## Which database?", questions: qDb });
  const a2 = await open({ kind: "choice", title: "Which port should it use?", content: "## Which port should it use?", questions: qPort });
  assert.equal(reqOf(a1).version, 1);
  assert.equal(reqOf(a2).version, 1);
  assert.equal(cancelledOf(a1), null, "a different question must not cancel the earlier pending ask");
  assert.equal(cancelledOf(a2), null);

  // Repeating the same question (even with a different body/content) replaces it and bumps the version.
  const a3 = await open({ kind: "choice", title: "Which port should it use?", content: "## Which port should it use? (again)", questions: JSON.parse(JSON.stringify(qPort)) });
  assert.equal(reqOf(a3).version, 2);
  assert.equal(cancelledOf(a2), "replaced");
  assert.equal(cancelledOf(a3), null);
  assert.equal(cancelledOf(a1), null, "unrelated ask stays pending");
});

test("bridge: plan, doc and file versioning is unchanged", async () => {
  // Plans: any resubmission from the same terminal/kind replaces the earlier one and bumps version.
  const p1 = await open({ kind: "plan", title: "Plan", content: "# Plan\n\n- one" });
  const p2 = await open({ kind: "plan", title: "Plan", content: "# Plan\n\n- one\n- two" });
  assert.equal(reqOf(p1).version, 1);
  assert.equal(reqOf(p2).version, 2);
  assert.equal(cancelledOf(p1), "replaced");
  assert.equal(cancelledOf(p2), null);

  // Docs: different files coexist; the same file replaces and bumps version.
  const d1 = await open({ kind: "doc", title: "a.md", content: "# A", file: "/tmp/a.md" });
  const d2 = await open({ kind: "doc", title: "b.md", content: "# B", file: "/tmp/b.md" });
  assert.equal(reqOf(d1).version, 1);
  assert.equal(reqOf(d2).version, 1);
  assert.equal(cancelledOf(d1), null);
  const d3 = await open({ kind: "doc", title: "a.md v2", content: "# A v2", file: "/tmp/a.md" });
  assert.equal(reqOf(d3).version, 2);
  assert.equal(cancelledOf(d1), "replaced");
  assert.equal(cancelledOf(d2), null);

  // Files: different files coexist; the same file replaces and bumps version.
  const f1 = await open({ kind: "file", title: "x.md", content: "# X", file: "/tmp/x.md", opener: "person" });
  const f2 = await open({ kind: "file", title: "y.md", content: "# Y", file: "/tmp/y.md", opener: "person" });
  assert.equal(reqOf(f1).version, 1);
  assert.equal(reqOf(f2).version, 1);
  assert.equal(cancelledOf(f1), null);
  const f3 = await open({ kind: "file", title: "x.md v2", content: "# X v2", file: "/tmp/x.md", opener: "person" });
  assert.equal(reqOf(f3).version, 2);
  assert.equal(cancelledOf(f1), "replaced");
  assert.equal(cancelledOf(f2), null);
});
