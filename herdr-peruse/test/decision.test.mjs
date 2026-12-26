// Writing decision.json from the mod (mod/quick.js writeDecision; submit(), on top of it, is in quick.test.mjs).
//   node --test herdr-peruse/test/decision.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { submit, writeDecision } from "../mod/quick.js";

const HOME = mkdtempSync(join(tmpdir(), "peruse-decision-"));
after(() => rmSync(HOME, { recursive: true, force: true }));
let n = 0;
function review(files = {}) {
  const dir = join(HOME, `rv-${++n}`);
  mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}
// writeFile only creates, as writeTextFile(path, text, null) does.
const io = (over = {}) => ({
  readJson: async (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } },
  exists: async (p) => existsSync(p),
  writeFile: async (p, text) => writeFileSync(p, text, { flag: "wx" }),
  now: () => 1234,
  ...over,
});
const boom = async () => { throw new Error("EIO"); };
const read = (dir) => readFileSync(join(dir, "decision.json"), "utf8");

test("every decision is written whole, with the time, in decide()'s order", async () => {
  for (const [given, text] of [
    [{ decision: "read" }, '{"decision":"read","at":1234}'],
    [{ decision: "dismissed" }, '{"decision":"dismissed","at":1234}'],
    [{ decision: "clarify", asks: { q: "why?" } }, '{"decision":"clarify","at":1234,"asks":{"q":"why?"}}'],
    [{ decision: "answer", answers: { q: "A" }, notes: { q: "n" } }, '{"decision":"answer","at":1234,"answers":{"q":"A"},"notes":{"q":"n"}}'],
  ]) {
    const dir = review();
    assert.equal(await writeDecision(dir, given, io()), "sent");
    assert.equal(read(dir), text);
  }
});

test("a decision, a cancelled marker or a missing folder: gone, and nothing is written", async () => {
  const decided = review({ "decision.json": "theirs" });
  assert.equal(await writeDecision(decided, { decision: "dismissed" }, io()), "gone");
  assert.equal(read(decided), "theirs");
  // "replaced" is also what a send-mode document gets when a newer version is published.
  for (const why of ["replaced", "interrupted", ""]) {
    const dir = review({ cancelled: why });
    assert.equal(await writeDecision(dir, { decision: "read" }, io()), "gone");
    assert.equal(existsSync(join(dir, "decision.json")), false);
  }
  const missing = join(HOME, "rv-missing");
  assert.equal(await writeDecision(missing, { decision: "read" }, io()), "gone");
  assert.equal(existsSync(missing), false);
});

test("two writers at once: one is sent, the other gone", async () => {
  const dir = review();
  const outcomes = await Promise.all([writeDecision(dir, { decision: "dismissed" }, io()), writeDecision(dir, { decision: "read" }, io())]);
  assert.deepEqual(outcomes.sort(), ["gone", "sent"]);
});

test("a disk that fails is failed, never thrown, and can be retried", async () => {
  const dir = review();
  assert.equal(await writeDecision(dir, { decision: "read" }, io({ writeFile: boom })), "failed");
  assert.equal(await writeDecision(dir, { decision: "read" }, io({ exists: boom })), "failed");
  assert.equal(await writeDecision(dir, { decision: "read" }, io()), "sent");
});

test("only submit() looks at the draft; one it can't read sends nothing", async () => {
  const draft = JSON.stringify({ choice: { other: ["typed"] } });
  assert.equal(await writeDecision(review({ "draft.json": draft }), { decision: "answer", answers: { q: "typed" } }, io()), "sent");
  const dir = review();
  assert.equal(await submit(dir, { answers: { q: "A" } }, io({ readJson: boom })), "failed");
  assert.equal(existsSync(join(dir, "decision.json")), false);
  assert.equal(await submit(review({ cancelled: "" }), { answers: { q: "A" } }, io({ readJson: boom })), "gone");
});
