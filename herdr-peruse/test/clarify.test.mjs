// Explain first (a "clarify" decision on a quick decision): the bridge's text for the agent, the question fields that
// help the person (context, recommended), and the Claude hook's denial.
//   node --test herdr-peruse/test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HOME = mkdtempSync(join(tmpdir(), "peruse-clarify-"));
process.env.HERDR_APP_HOME = HOME;
const bridge = await import("../mod/bin/bridge.mjs");
const { isRecommended, shownLabel, questionSignature } = await import("../mod/review-key.js");

const raw = [{ question: "Which db?", header: "DB", context: " Where runs are stored. ",
  options: [{ label: "Postgres (Recommended)", description: "durable" }, { label: "SQLite", recommended: true }, { label: "Files", recommended: "yes" }] }];

test("normalizeQuestions keeps a question's context and an option's recommended flag", () => {
  const [q] = bridge.normalizeQuestions(raw);
  assert.equal(q.context, "Where runs are stored.");
  assert.equal(q.options[1].recommended, true);
  assert.equal("recommended" in q.options[2], false); // only a real true counts
  assert.match(bridge.questionsMarkdown([q]), /Where runs are stored\.\n\n- \*\*Postgres \(Recommended\)\*\*: durable\n- \*\*SQLite\*\* \(recommended\)/);
  // Context and recommendations are part of what was asked.
  assert.notEqual(questionSignature([q]), questionSignature([{ ...q, context: "" }]));
});

test("the Recommended badge: pi's flag or Claude's label suffix; the shown label drops the suffix", () => {
  assert.equal(isRecommended({ label: "Postgres (Recommended)" }), true);
  assert.equal(isRecommended({ label: "Postgres (recommended) " }), true);
  assert.equal(isRecommended({ label: "SQLite", recommended: true }), true);
  assert.equal(isRecommended({ label: "Recommended setup" }), false);
  assert.equal(shownLabel({ label: "Postgres (Recommended)" }), "Postgres");
  assert.equal(shownLabel({ label: "(Recommended)" }), "(Recommended)");
});

test("clarifyText: says nothing was answered, asks for a document, and lists the questions, doubts and leanings", () => {
  const qs = bridge.normalizeQuestions(raw);
  const t = bridge.clarifyText(qs, { "Which db?": "what does durable mean here?" }, { "Which db?": "SQLite" }, { tool: "ask_user" });
  assert.match(t, /HAS NOT ANSWERED/);
  assert.match(t, /\.peruse\/<YYYY-MM-DD>-<slug>\.md/);
  assert.match(t, /trade-off table/);
  assert.match(t, /```choice/);
  assert.match(t, /Do not ask these questions again with ask_user\./);
  assert.match(t, /## DB: Which db\?\nWhere runs are stored\.\n- Postgres \(Recommended\): durable\n- SQLite\n- Files/);
  assert.match(t, /The user asks: what does durable mean here\?/);
  assert.match(t, /Leaning towards \(not final\): SQLite/);
  // No doubts: it still asks for the options to be explained, and never claims a leaning.
  const bare = bridge.clarifyText(qs, undefined, undefined);
  assert.match(bare, /explain the options and their trade-offs/);
  assert.doesNotMatch(bare, /Leaning towards/);
  assert.match(bare, /again with AskUserQuestion/);
});

test("Claude's hook denies AskUserQuestion with the clarify text, and passes no answers", () => {
  // A stand-in for the installed bridge: Explain first was pressed.
  const home = mkdtempSync(join(tmpdir(), "peruse-hook-"));
  const bin = join(home, "mods", "peruse", "bin");
  mkdirSync(bin, { recursive: true });
  const real = new URL("../mod/bin/bridge.mjs", import.meta.url).href;
  writeFileSync(join(bin, "bridge.mjs"), [
    `export { normalizeQuestions, answersText, clarifyText } from ${JSON.stringify(real)};`,
    `export async function askChoice() { return { decision: "clarify", asks: { "Which db?": "why?" }, picks: {}, at: 1 }; }`,
  ].join("\n"));
  const hook = fileURLToPath(new URL("../../plugins/peruse/bin/claude-ask.mjs", import.meta.url));
  const out = execFileSync(process.execPath, [hook], { input: JSON.stringify({ tool_input: { questions: raw }, cwd: home }),
    env: { ...process.env, HERDR_APP_HOME: home, HERDR_PERUSE_ASK: "" } }).toString();
  const d = JSON.parse(out).hookSpecificOutput.decision;
  assert.equal(d.behavior, "deny");
  assert.equal(d.updatedInput, undefined);
  assert.match(d.message, /HAS NOT ANSWERED/);
  assert.match(d.message, /again with AskUserQuestion/);
  assert.match(d.message, /The user asks: why\?/);
});
