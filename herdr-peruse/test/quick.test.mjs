// Answering a simple decision in the notch (mod/quick.js): which reviews qualify, the one-question-at-a-time state,
// the undo hold, and writing decision.json the way the full view does.
//   node --test herdr-peruse/test
// ChoiceForm (mod/choice.js) imports gpui, so its shapes are written out here as literals.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOME = mkdtempSync(join(tmpdir(), "peruse-quick-"));
process.env.HERDR_APP_HOME = HOME;
const { isQuick, draftBlocksQuick, canQuick, QuickAnswer, AnswerCard, Hold, HOLD_MS, GUARD_MS, FATES, cardFate, mergeDraft, notBusy, saveChoice, submit } = await import("../mod/quick.js");
const { buildDecision, writeDecision } = await import("../mod/bin/web.mjs");

const opts = (...labels) => labels.map((label) => ({ label }));
const q1 = { question: "Which db?", header: "DB", multiSelect: false, options: opts("Postgres (Recommended)", "SQLite") };
const q2 = { question: "Which cache?", multiSelect: false, options: opts("Redis", "None", "Memory") };
const q3 = { question: "Ship today?", multiSelect: false, options: opts("Yes", "No") };
const req = (questions, extra = {}) => ({ kind: "choice", mode: "decision", questions, ...extra });
const one = (q) => req([{ ...q1, ...q }]);

test("isQuick: a choice decision of 1-3 short single-select questions", () => {
  assert.equal(isQuick(req([q1])), true);
  assert.equal(isQuick(req([q1, q2, q3])), true);
  assert.equal(isQuick(one({ options: opts("a", "b", "c", "d") })), true);
  assert.equal(isQuick(one({ question: "q".repeat(140), context: "c".repeat(160),
    options: [{ label: "l".repeat(48), description: "d".repeat(90), recommended: true }, { label: "b", preview: "" }] })), true);
});

test("isQuick: anything outside the limits opens in the full view", () => {
  const no = {
    "another kind": req([q1], { kind: "plan" }),
    "send mode": req([q1], { mode: "send" }),
    "no questions": req([]),
    "four questions": req([q1, q2, q3, { ...q3, question: "And?" }]),
    "multi-select": one({ multiSelect: true }),
    "one option": one({ options: opts("a") }),
    "five options": one({ options: opts("a", "b", "c", "d", "e") }),
    "a preview": one({ options: [{ label: "a", preview: "```js\n```" }, { label: "b" }] }),
    "long question": one({ question: "q".repeat(141) }),
    "long context": one({ context: "c".repeat(161) }),
    "long label": one({ options: opts("l".repeat(49), "b") }),
    "long description": one({ options: [{ label: "a", description: "d".repeat(91) }, { label: "b" }] }),
    "same question twice": req([q1, { ...q2, question: q1.question }]),
  };
  for (const [why, r] of Object.entries(no)) assert.equal(isQuick(r), false, why);
});

test("isQuick: anything malformed is false, never a throw", () => {
  const bad = [null, undefined, 3, "x", {}, req(undefined), req("q"), req({ length: 1 }), req([null]), req(["q"]),
    req(new Array(1)), one({ question: "" }), one({ question: "  " }), one({ question: 4 }), one({ context: 4 }),
    one({ header: 4 }), one({ multiSelect: "yes" }), one({ options: "ab" }), one({ options: null }),
    one({ options: [null, { label: "b" }] }), one({ options: ["a", "b"] }), one({ options: [{ label: "" }, { label: "b" }] }),
    one({ options: [{ label: 1 }, { label: "b" }] }), one({ options: [{ label: "a", description: 1 }, { label: "b" }] }),
    one({ options: [{ label: "a", preview: 1 }, { label: "b" }] })];
  for (const [i, r] of bad.entries()) assert.equal(isQuick(r), false, `case ${i}`);
});

test("a draft with Other text, a note or unclear text is not quick", () => {
  for (const choice of [{ other: ["", "mine"] }, { notes: ["careful"] }, { unclear: ["why?"] }])
    assert.equal(draftBlocksQuick({ choice }), true, JSON.stringify(choice));
  for (const draft of [null, undefined, [], {}, { choice: null }, { choice: { picks: [[1]], other: [""], otherOn: [true], notes: ["  "], unclear: [null] } }])
    assert.equal(draftBlocksQuick(draft), false, JSON.stringify(draft));
});

test("picking moves through the questions; back() returns and a re-pick keeps or changes the answer", () => {
  const a = new QuickAnswer([q1, q2, q3], null);
  assert.deepEqual([a.index, a.position, a.complete], [0, "1 of 3", false]);
  assert.equal(a.back(), false);
  assert.equal(a.pick(1), true);
  assert.deepEqual([a.index, a.position], [1, "2 of 3"]);
  assert.equal(a.back(), true);
  assert.equal(a.index, 0);
  a.pick(1); // the same option again keeps it (the full view would toggle it off)
  assert.equal(a.index, 1);
  assert.deepEqual(a.toDraft().picks, [[1], [], []]);
  a.pick(2);
  a.pick(0);
  assert.deepEqual([a.complete, a.index], [true, 2]);
  a.back();
  a.back();
  a.pick(0); // nothing left open: stays put
  assert.deepEqual([a.index, a.complete], [0, true]);
  assert.deepEqual(a.toDraft().picks, [[0], [2], [0]]);
});

test("pick ignores an option that isn't there", () => {
  const a = new QuickAnswer([q1], null);
  for (const o of [-1, 2, 0.5, "0", undefined]) assert.equal(a.pick(o), false, String(o));
  assert.equal(a.complete, false);
});

test("toDraft and result are what ChoiceForm would give", () => {
  const a = new QuickAnswer([q1, q2], null);
  assert.deepEqual(a.toDraft(), { picks: [[], []], other: ["", ""], otherOn: [false, false], notes: ["", ""], unclear: ["", ""] });
  a.pick(0);
  a.pick(1);
  assert.deepEqual(a.toDraft(), { picks: [[0], [1]], other: ["", ""], otherOn: [false, false], notes: ["", ""], unclear: ["", ""] });
  assert.deepEqual(a.result(), { answers: { "Which db?": "Postgres (Recommended)", "Which cache?": "None" } });
});

test("result matches the web page's decision for the same picks", () => {
  const a = new QuickAnswer([q1, q2], null);
  a.pick(1);
  a.pick(2);
  const web = buildDecision({ req: req([q1, q2]) }, { action: "answer",
    answers: { "Which db?": { picked: ["SQLite"] }, "Which cache?": { picked: ["Memory"] } } }, {});
  const { decision, at, ...rest } = web;
  assert.equal(decision, "answer");
  assert.deepEqual(a.result(), rest);
});

test("a saved draft resumes at the first open question", () => {
  const a = new QuickAnswer([q1, q2, q3], { choice: { picks: [[1], [], [0]], other: ["", "", ""], otherOn: [false, false, false], notes: ["", "", ""], unclear: ["", "", ""] } });
  assert.deepEqual([a.index, a.complete], [1, false]);
  a.pick(0);
  assert.equal(a.complete, true);
});

test("a fully picked draft resumes on the last question", () => {
  const a = new QuickAnswer([q1, q2], { choice: { picks: [[0], [0]] } });
  assert.deepEqual([a.index, a.complete], [1, true]);
});

test("picks that don't fit are dropped", () => {
  for (const picks of [[[0, 1]], [[7]], [[-1]], [["0"]], [0], "x"])
    assert.deepEqual(new QuickAnswer([q1], { choice: { picks } }).toDraft().picks, [[]], JSON.stringify(picks));
  for (const draft of [[{ id: "a1" }], "x", { choice: 3 }])
    assert.equal(new QuickAnswer([q1], draft).complete, false, JSON.stringify(draft));
});

test("hold: asking -> holding -> sending -> an outcome", () => {
  assert.equal(HOLD_MS, 3000);
  const asking = new Hold();
  const holding = asking.hold(1000);
  assert.deepEqual([asking.state, holding.state], ["asking", "holding"]); // transitions don't mutate
  assert.equal(holding.due(3999), false);
  assert.equal(holding.send(3999), holding);
  assert.equal(holding.due(4000), true);
  const sending = holding.send(4000);
  assert.equal(sending.state, "sending");
  for (const o of ["sent", "failed", "gone"]) assert.equal(sending.settle(o).state, o);
});

test("hold: never due after undo", () => {
  const h = new Hold().hold(0).undo();
  assert.equal(h.state, "asking");
  assert.equal(h.due(1e12), false);
  assert.equal(h.send(1e12).state, "asking");
  assert.equal(h.hold(10_000).due(12_999), false); // a new hold starts its own clock
});

test("hold: moves that don't apply change nothing; a failed send can be retried or undone", () => {
  const asking = new Hold();
  const holding = asking.hold(0);
  const sending = holding.send(HOLD_MS);
  assert.equal(asking.settle("sent"), asking);
  assert.equal(asking.undo(), asking);
  assert.equal(holding.hold(2000), holding); // picking again must not postpone or restart it
  assert.equal(sending.undo(), sending);
  assert.equal(sending.hold(0), sending);
  assert.equal(sending.due(1e12), false);
  for (const o of ["sent", "gone"]) {
    const end = sending.settle(o);
    assert.equal(end.undo(), end);
    assert.equal(end.hold(0), end);
  }
  const failed = sending.settle("failed");
  assert.equal(failed.undo().state, "asking");
  assert.equal(failed.hold(0).state, "holding");
});

// ---- submit ------------------------------------------------------------------------------------------------

let n = 0;
function review() {
  const dir = join(HOME, `rv-${++n}`);
  mkdirSync(dir);
  return dir;
}
// The mod's io: writeFile is writeTextFile(path, text, null), which only creates.
const io = (over = {}) => ({
  readJson: async (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } },
  exists: async (p) => existsSync(p),
  writeFile: async (p, text) => writeFileSync(p, text, { flag: "wx" }),
  now: () => 1234,
  ...over,
});
const answer = { answers: { "Which db?": "SQLite" } };
const read = (dir) => readFileSync(join(dir, "decision.json"), "utf8");

test("submit writes exactly what decide(\"answer\") writes", async () => {
  const dir = review();
  assert.equal(await submit(dir, answer, io()), "sent");
  assert.equal(read(dir), JSON.stringify({ decision: "answer", at: 1234, answers: { "Which db?": "SQLite" } }));
  assert.deepEqual(readdirSync(dir), ["decision.json"]);
});

test("submit is gone once the review is decided, cancelled or removed, and writes nothing", async () => {
  const decided = review();
  writeFileSync(join(decided, "decision.json"), "{}");
  assert.equal(await submit(decided, answer, io()), "gone");
  assert.equal(read(decided), "{}");
  const cancelled = review();
  writeFileSync(join(cancelled, "cancelled"), "replaced");
  assert.equal(await submit(cancelled, answer, io()), "gone");
  assert.equal(existsSync(join(cancelled, "decision.json")), false);
  assert.equal(await submit(join(HOME, "rv-missing"), answer, io()), "gone");
});

test("submit: a writer that wins between the check and the write keeps its decision", async () => {
  const dir = review();
  const late = io({ writeFile: async (p, text) => { writeFileSync(p, "theirs"); writeFileSync(p, text, { flag: "wx" }); } });
  assert.equal(await submit(dir, answer, late), "gone");
  assert.equal(read(dir), "theirs");
});

test("submit and the web page can't overwrite each other", async () => {
  const theirs = { decision: "dismissed", at: 1 };
  const webFirst = review();
  writeDecision({ dir: webFirst }, theirs);
  assert.equal(await submit(webFirst, answer, io()), "gone");
  assert.equal(read(webFirst), JSON.stringify(theirs));
  const notchFirst = review();
  assert.equal(await submit(notchFirst, answer, io()), "sent");
  assert.throws(() => writeDecision({ dir: notchFirst }, theirs), /Already decided/);
});

test("submit fails, without throwing, when the disk does", async () => {
  const boom = async () => { throw new Error("EIO"); };
  assert.equal(await submit(review(), answer, io({ writeFile: boom })), "failed");
  assert.equal(await submit(review(), answer, io({ exists: boom })), "failed");
});

test("submit fails rather than leave behind text written during the hold", async () => {
  const dir = review();
  writeFileSync(join(dir, "draft.json"), JSON.stringify({ choice: { notes: ["wait, one thing"] } }));
  assert.equal(await submit(dir, answer, io()), "failed");
  assert.equal(existsSync(join(dir, "decision.json")), false);
});

// ---- the card (notch) --------------------------------------------------------------------------------------

test("canQuick: a small decision with nothing typed in the full view", () => {
  assert.equal(canQuick(req([q1]), null), true);
  assert.equal(canQuick(req([q1]), { choice: { picks: [[1]] } }), true);
  assert.equal(canQuick(req([q1]), { choice: { notes: ["careful"] } }), false);
  assert.equal(canQuick(req([q1], { mode: "send" }), null), false);
});

/** A card shown at time 0, and a clock that has always moved past the guard. */
const card = (questions, draft = null) => new AnswerCard(questions, draft, 0);
let clock = 0;
const later = () => (clock += 1000);

test("only the last open pick starts the hold, and Undo stops it for good", () => {
  const c = card([q1, q2]);
  assert.equal(c.pick(1, later()), true);
  assert.equal(c.hold.state, "asking");
  assert.equal(c.pick(0, later()), true);
  assert.equal(c.hold.state, "holding");
  assert.equal(c.pick(1, later()), false, "no changes while held");
  assert.equal(c.back(later()), false);
  c.undo(later());
  assert.equal(c.hold.due(1e12), false);
  assert.deepEqual(c.answer.picks, [1, 0], "picks are kept");
  const at = later();
  assert.equal(c.send(at), true);
  assert.equal(c.hold.until, at + HOLD_MS);
});

test("once every question is answered, a pick moves on and only Send holds", () => {
  const c = card([q1, q2, q3]);
  c.pick(0, later()); c.pick(0, later()); c.pick(0, later());
  c.undo(later());
  c.back(later()); c.back(later());
  assert.equal(c.answer.index, 0);
  assert.equal(c.pick(1, later()), true);
  assert.equal(c.hold.state, "asking", "a correction sends nothing");
  assert.equal(c.answer.index, 1);
  assert.equal(c.pick(0, later()), true, "the same option again moves on too");
  assert.equal(c.answer.index, 2);
  c.pick(1, later());
  assert.equal(c.answer.index, 2, "stays on the last");
  assert.equal(c.hold.state, "asking");
  assert.equal(c.send(later()), true);
  assert.deepEqual(c.answer.picks, [1, 0, 1]);
});

test("a resumed, fully picked draft waits for Send, even after a changed pick", () => {
  const c = card([q1], { choice: { picks: [[0]] } });
  assert.equal(c.hold.state, "asking");
  assert.equal(c.pick(1, later()), true);
  assert.equal(c.hold.state, "asking");
  assert.equal(c.send(later()), true);
  assert.equal(c.hold.state, "holding");
  assert.equal(card([q1]).send(later()), false, "nothing to send yet");
});

test("enter on the last question of a complete card is Send", () => {
  const c = card([q1, q2], { choice: { picks: [[0], [1]] } });
  assert.equal(c.answer.index, 1);
  c.key("backspace", later());
  assert.equal(c.key("enter", later()), true);
  assert.equal(c.answer.index, 1, "before the last it steps on");
  assert.equal(c.hold.state, "asking");
  c.key("up", later());
  assert.equal(c.key("enter", later()), true);
  assert.equal(c.hold.state, "asking", "a changed pick still sends nothing");
  assert.deepEqual(c.answer.picks, [0, 0]);
  assert.equal(c.key("enter", later()), true);
  assert.equal(c.hold.state, "holding");
});

test("after a failed send, only Retry holds again", () => {
  const c = card([q1]);
  c.pick(0, later());
  c.hold = c.hold.send(1e12).settle("failed");
  const back = later();
  c.show(back);
  assert.equal(c.send(back + 1), false, "the card just came back");
  assert.equal(c.pick(1, later()), true);
  assert.equal(c.hold.state, "asking");
  assert.equal(c.send(later()), true);
  assert.equal(c.hold.state, "holding");
});

test("a second click or key right after the question changed answers nothing", () => {
  const c = card([q1, q2, q3]);
  assert.equal(c.pick(0, GUARD_MS - 1), false, "the row click's second half lands on the card");
  assert.equal(c.pick(0, GUARD_MS), true);
  assert.equal(c.pick(0, GUARD_MS + 100), false, "a double-click");
  assert.equal(c.key("1", GUARD_MS + 100), false);
  assert.equal(c.key("enter", GUARD_MS + 100), false);
  assert.equal(c.back(GUARD_MS + 100), false);
  assert.deepEqual(c.answer.picks, [0, null, null]);
  assert.equal(c.answer.index, 1);
  assert.equal(c.back(2 * GUARD_MS), true);
  assert.equal(c.pick(1, 2 * GUARD_MS + 1), false, "going back restarts it");
});

test("right after Undo, a click answers and sends nothing", () => {
  const c = card([q1, q2]);
  c.pick(0, later()); c.pick(0, later());
  const at = later();
  c.undo(at);
  assert.equal(c.hold.state, "asking");
  assert.equal(c.send(at + 100), false);
  assert.equal(c.pick(1, at + 100), false);
  assert.equal(c.send(at + GUARD_MS), true);
});

test("a held key repeats nothing but the arrows", () => {
  const c = card([q1, q2, q3]);
  assert.equal(c.key("1", later()), true);
  for (const key of ["1", "enter", "backspace", "escape"]) assert.equal(c.key(key, later(), true), false, key);
  assert.equal(c.key("down", later(), true), true);
  assert.equal(c.answer.index, 1);
});

test("keys: digits and arrows with enter pick, backspace goes back, escape folds", () => {
  const c = card([q2, q3]);
  assert.equal(c.key("4", later()), false, "no fourth option");
  assert.equal(c.key("down", 0), true, "moving the cursor is never too soon");
  assert.equal(c.cursor, 0);
  c.key("up", 0);
  assert.equal(c.cursor, 2, "wraps");
  assert.equal(c.key("enter", later()), true);
  assert.equal(c.answer.index, 1);
  assert.equal(c.cursor, -1);
  assert.equal(c.key("enter", later()), false, "nothing under the cursor, nothing picked");
  assert.equal(c.key("backspace", later()), true);
  assert.equal(c.answer.index, 0);
  assert.equal(c.direction, -1);
  assert.equal(c.key("escape", 0), "fold");
  assert.equal(c.key("x", later()), false);
  c.key("1", later()); c.key("1", later());
  assert.equal(c.hold.state, "holding");
  assert.equal(c.key("escape", later()), false, "a held answer has no card to fold");
});

test("cardFate reads the review's files", () => {
  const waiting = { exists: true, decision: null, cancelled: null, meta: { pill: true } };
  assert.equal(cardFate(waiting), null);
  assert.equal(cardFate({ ...waiting, meta: null }), null);
  assert.equal(cardFate({ ...waiting, exists: false }), "removed");
  assert.equal(cardFate({ ...waiting, decision: { decision: "answer" } }), "answered");
  assert.equal(cardFate({ ...waiting, decision: { decision: "dismissed" } }), "dismissed");
  assert.equal(cardFate({ ...waiting, cancelled: "replaced\n" }), "replaced");
  assert.equal(cardFate({ ...waiting, cancelled: "" }), "stopped");
  assert.equal(cardFate({ ...waiting, meta: { pane: "p1" } }), "moved");
  for (const k of ["answered", "dismissed", "replaced", "stopped", "removed", "moved", "typed", "gone", "sent"]) assert.ok(FATES[k]);
});

test("the review being answered is never opened on its own", () => {
  const list = [{ id: "a" }, { id: "b" }];
  assert.deepEqual(notBusy(list, "a"), [{ id: "b" }]);
  assert.deepEqual(notBusy(list, null), list);
});

test("two forms of one decision join question by question: only what this one changed goes over the disk", () => {
  const many = { ...q2, multiSelect: true };
  const d = (o) => ({ picks: [[], []], other: ["", ""], otherOn: [false, false], notes: ["", ""], unclear: ["", ""], ...o });
  const base = d({ notes: ["old", ""] });
  assert.deepEqual(mergeDraft([q1, many], base, d({ picks: [[0], []], notes: ["old", ""] }), d({ notes: ["theirs", ""], unclear: ["", "why?"] })),
    d({ picks: [[0], []], notes: ["theirs", ""], unclear: ["", "why?"] }));
  assert.deepEqual(mergeDraft([q1, many], base, d(), d({ notes: ["old", "x"] })).notes, ["", "x"], "a cleared note stays cleared");
  // Pick one: never an option and Other together; the text is kept, switched off. Pick any: both stand.
  const typed = d({ other: ["Redis", "Disk"], otherOn: [true, true] });
  assert.deepEqual(mergeDraft([q1, many], d(), d({ picks: [[1], [2]] }), typed), d({ picks: [[1], [2]], other: ["Redis", "Disk"], otherOn: [false, true] }));
  assert.deepEqual(mergeDraft([q1], null, { picks: [[1]] }, null), { picks: [[1]], other: [""], otherOn: [false], notes: [""], unclear: [""] });
});

test("saving a form joins what is there, tries once more when it changes in between, and never over what it can't read", async () => {
  let disk = JSON.stringify({ choice: { notes: ["theirs"] } }), sneak = JSON.stringify({ choice: { notes: ["later"] } });
  const io = { readText: async () => disk, writeText: async (_p, text, was) => {
    if (sneak) { disk = sneak; sneak = null; }
    if (was !== disk) throw new Error("stale");
    disk = text;
  } };
  const saved = await saveChoice("p", [q1], null, { picks: [[1]] }, io);
  assert.deepEqual([saved.picks, saved.notes], [[[1]], ["later"]]);
  assert.deepEqual(JSON.parse(disk), { choice: saved });
  assert.equal(await saveChoice("p", [q1], null, { picks: [[0]] }, { ...io, still: () => false }), null);
  disk = "{ half";
  await assert.rejects(saveChoice("p", [q1], null, { picks: [[0]] }, io));
  assert.equal(disk, "{ half");
});
