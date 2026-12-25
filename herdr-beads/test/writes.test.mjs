// What becomes of a write, its reason and its copy. The letters are the review's.
import test from "node:test";
import assert from "node:assert/strict";
import { mount } from "./host.mjs";
import { fake, no, ok, open } from "./fake.mjs";

const { draftOf, writing } = await import("../actions.js");
const { createLane, createTurns } = await import("../lane.js");
const { closeBoard } = await import("../header.js");
const later = () => { let release; const wait = new Promise((r) => { release = r; }); return { wait, release }; };
const tick = async (n = 5) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

test("E: Enter sends the text of this copy's field, not what another one typed since", async () => {
  const io = fake(), m = await open(io);
  await m.press("x"); await m.type("mine");
  const b = await mount({ exec: io.exec, props: { sel: "demo-a" }, fresh: false });
  await b.draw();
  b.in(() => { b.view.closing = "demo-a"; b.view.reason.type("theirs"); });
  await m.press("enter"); await m.draw();
  assert.deepEqual(io.writes, [["bd", "close", "demo-a", "--reason=mine"]]);
  assert.equal(m.in(() => draftOf(m.view, "demo-a")), "theirs", "the other draft was not the one sent");
});

test("E: closed with another reason keeps the draft and says so", async () => {
  const io = fake(), m = await open(io);
  io.answer = () => { Object.assign(io.folders["/repo"][0], { status: "closed", close_reason: "someone else's" }); return ok(""); };
  await m.press("x"); await m.type("mine"); await m.press("enter"); await m.draw();
  assert.match(m.view.result.text, /closed with another reason: someone else's/);
  assert.equal(m.in(() => draftOf(m.view, "demo-a")), "mine");
});

// Herdr never tells a closed copy that its command ended, so `first` stays open here.
for (const writes of [false, true]) {
  test(`F: a copy that left takes no turn and starts no command; its ${writes ? "write keeps the turn until its time is up" : "read frees the turn at once"}`, async () => {
    const up = later(), turns = createTurns(1000), a = {}, b = {}, ran = [], cx = { sleep: () => up.wait };
    turns.take(null, a, cx, () => new Promise(() => {}), async (run) => { ran.push("a1"); await run([], "", writes); ran.push("a2"); });
    turns.take(null, a, cx, async () => ok(""), async () => { ran.push("queued"); });
    turns.take(null, b, cx, async () => ok(""), async () => { ran.push("b"); });
    await tick();
    turns.leave(a);
    await tick();
    assert.deepEqual(ran, writes ? ["a1"] : ["a1", "b"]);
    const { now } = Date;
    Date.now = () => now() + 1001;
    try { up.release(); await tick(); } finally { Date.now = now; }
    assert.deepEqual(ran, ["a1", "b"]);
  });
}

test("F: a copy that closes between two commands sends nothing more, and frees both locks", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" }), { bd } = io, look = later();
  io.bd = async (...a) => { if (writing() && a[0].includes("--id")) await look.wait; return bd(...a); };
  await m.press("c");
  m.close();
  assert.ok(!writing());
  assert.deepEqual([m.notes[0].title, m.notes[0].body], ["The claim of demo-b was not confirmed", "The board closed first, so nothing was written."]);
  look.release();
  await tick(20);
  assert.deepEqual([io.writes, m.late], [[], []]);
});

test("F: a copy closed with its command out says that it is not confirmed; one that wrote nothing says nothing", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" }), out = later();
  io.hold = out.wait;
  await m.press("c");
  m.close();
  assert.match(m.notes[0].body, /before bd's answer/);
  const quiet = await open(fake());
  quiet.close();
  assert.deepEqual(quiet.notes, []);
  out.release();
});

test("F: closing waits for this copy's write, and says so; a refusal keeps the board open", async () => {
  for (const refused of [false, true]) {
    const io = fake(), m = await open(io, { sel: "demo-b" }), out = later();
    io.hold = out.wait;
    if (refused) io.answer = () => no("Error: no");
    await m.press("c");
    m.in(() => closeBoard(m.view));
    await m.press("i");
    assert.deepEqual([m.closed, m.ran], [[], []]);
    await m.draw();
    assert.ok(m.texts().some((s) => /The board closes after it/.test(s)));
    out.release();
    await m.draw(); await m.draw();
    assert.deepEqual(m.closed, refused ? [] : ["o1"]);
  }
});

test("F: nothing is pasted while this copy writes", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" }), out = later();
  io.hold = out.wait;
  await m.press("c", "i");
  assert.match(m.view.result.text, /wait for bd/);
  assert.deepEqual([m.ran, m.clipboard], [[], ""]);
  out.release();
});

test("J: asking waits for the first run that starts after it, not for later ones", async () => {
  const gates = [], cx = { spawn: (fn) => { fn(cx); } };
  const lane = createLane(async () => { const g = later(); gates.push(g); await g.wait; });
  let done = 0;
  lane.ask(cx);
  lane.ask(cx).then(() => { done = 2; });
  await tick();
  gates[0].release(); await tick();
  assert.equal(done, 0);
  lane.ask(cx);
  gates[1].release(); await tick();
  assert.equal(done, 2);
  assert.equal(gates.length, 3);
  gates[2].release();
});
