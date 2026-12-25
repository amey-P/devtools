// The arrival notch, the real view in Node (scripts/harness/host.mjs): what a person's clicks do while it moves (each
// of those tests is a bug the motion once caused), then what moves. notch.breaks.mjs keeps them honest.
//   node --test herdr-peruse/test/notch.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { load } from "../../scripts/harness/host.mjs";
import { CLOSE, EXIT, OPEN, ROW_IN, STAGGER } from "../../shared/motion.js";
import { QUESTIONS, arrive, card, list, props, vanish } from "./notch.scenario.js";

const MOD = process.env.HARNESS_MOD ?? fileURLToPath(new URL("../mod", import.meta.url));
const NOTCH = "peruse-notch";

/** The notch, with these reviews waiting ([id, kind], oldest first). */
async function notch(t, reviews, { config } = {}) {
  const host = await load(MOD, { name: "peruse", mounts: (spec) => spec.key === NOTCH });
  t.after(() => host.close());
  if (config) host.write("data/peruse/config.json", config);
  reviews.forEach(([id, kind], i) => arrive(host, id, i + 1, kind));
  const copy = await host.open(props, NOTCH);
  await host.advance(600);
  return { host, copy, decision: (id) => JSON.parse(host.read(`data/peruse/${id}/decision.json`)), meta: (id) => JSON.parse(host.read(`data/peruse/${id}/meta.json`)) };
}
const onCard = async (t, others = []) => {
  const n = await notch(t, [...others.map((id) => [id, "plan"]), ["rv-ask", "choice"]]);
  if (others.length) { await n.copy.click("pill-more"); await n.host.advance(500); }
  await n.copy.click(others.length ? "pill-row-rv-ask" : "pill");
  await n.host.advance(500);
  assert.match(n.copy.text(), /1 of 2/);
  return n;
};
const answerAll = async ({ host, copy }) => {
  await copy.click("card-option-0");
  await host.advance(500);
  await copy.click("card-option-1");
};

test("a second click just after the question changed answers nothing", async (t) => {
  // A double-click, and two clicks as slow as a double-click may be here.
  for (const [count, gap] of [[2, 120], [1, 120], [1, 340]]) {
    const n = await onCard(t);
    await n.copy.click("card-option-0");
    assert.match(n.copy.text(), /2 of 2/);
    await n.host.advance(gap);
    await n.copy.click("card-option-0", { count });
    await n.host.advance(5000);
    assert.match(n.copy.text(), /2 of 2/);
    assert.equal(n.decision("rv-ask"), null);
  }
});

test("a pick changed after Undo is not sent by itself", async (t) => {
  const n = await onCard(t);
  await answerAll(n);
  await n.host.advance(1000);
  await n.copy.click("card-undo");
  await n.host.advance(500);
  await n.copy.click("card-option-0");
  await n.host.advance(6000);
  assert.equal(n.decision("rv-ask"), null);
  assert.ok(n.copy.get("card-send"), "Send waits for the person");
});

test("an answer sent after Undo gets its whole hold: the old countdown doesn't send it", async (t) => {
  const n = await onCard(t);
  await answerAll(n);
  await n.host.advance(1000);
  await n.copy.click("card-undo");
  await n.host.advance(1000);
  await n.copy.click("card-send");
  await n.host.advance(2900); // the first countdown ended 1.9 s ago
  assert.equal(n.decision("rv-ask"), null);
  assert.ok(n.copy.get("card-undo"), "it can still be taken back");
  await n.host.advance(200);
  assert.equal(n.decision("rv-ask").decision, "answer");
});

test("a clock set back or on during the hold changes nothing: sent once, when Undo's time is up", async (t) => {
  for (const skew of [-200, -5000, -3_600_000, 3_600_000]) {
    const n = await onCard(t);
    await answerAll(n);
    let writes = 0;
    n.host.state.onFile = (call, path) => { if (call === "writeFile" && path.endsWith("decision.json")) writes++; };
    await n.host.advance(1000);
    n.host.state.skew = skew;
    await n.host.advance(1900);
    assert.equal(writes, 0, `${skew}: not yet`);
    assert.ok(n.copy.get("card-undo"));
    await n.host.advance(200);
    assert.equal(n.decision("rv-ask")?.decision, "answer", `${skew}: sent`);
    await n.host.advance(8000);
    assert.equal(writes, 1);
  }
});

test("a clock set back doesn't hold up the notch's coming or going", async (t) => {
  const n = await notch(t, []);
  assert.equal(n.host.copy, undefined);
  arrive(n.host, "rv-1", 1);
  const copy = await n.host.open(props, NOTCH);
  n.host.state.skew = -60_000;
  await n.host.advance(100);
  assert.equal(copy.get("notch").styles.h[0], 36, "it is out");
  await copy.click("pill-later");
  n.host.state.skew = -120_000;
  await n.host.advance(1000);
  assert.ok(copy.gone, "it has gone");
});

test("a review that arrives while the notch closes still gets a notch", async (t) => {
  for (const wait of [10, 150, 310]) {
    const n = await notch(t, [["rv-old", "plan"]]);
    vanish(n.host, "rv-old");
    await n.host.advance(wait);
    arrive(n.host, "rv-new", 9);
    await n.host.advance(2000);
    assert.ok(n.host.copy, `up after ${wait} ms`);
    assert.equal(n.host.copy.get("notch").styles.h[0], 36);
  }
});

test("the launcher doesn't leave an arrival to a notch that is closing", async (t) => {
  const n = await notch(t, [["rv-old", "plan"]]);
  await n.copy.click("pill-later");
  await n.host.advance(100);
  // The closing notch's watcher hasn't noticed: only the launcher knows.
  n.host.state.deaf = true;
  arrive(n.host, "rv-new", 9);
  n.host.write("data/peruse/.float/rv-new", "");
  const before = n.host.did.opened.length;
  await n.host.open({}); // ctrl-shift-r, or the bridge: main.js runLauncher
  await n.host.advance(400);
  assert.deepEqual(n.host.did.opened.slice(before).map((o) => o.key), [NOTCH]);
  await n.host.advance(1500);
  assert.match(n.host.copies.filter((c) => !c.gone && c.name === NOTCH).at(-1).text(), /Plan from pi/);
});

test("the keyboard goes back once the answer is held", async (t) => {
  const n = await onCard(t);
  assert.ok(await n.copy.key("down"), "the card has it");
  await answerAll(n);
  assert.deepEqual(n.host.did.run.at(-1), ["pane.focus", { pane: "p1" }]);
  assert.equal(await n.copy.key("1"), false);
});

test("a row that is fading out takes no clicks", async (t) => {
  for (const button of ["left", "right"]) {
    const n = await notch(t, [["rv-1", "plan"], ["rv-2", "choice"], ["rv-3", "plan"]]);
    await n.copy.click("pill-more");
    await n.host.advance(500);
    vanish(n.host, "rv-2");
    await n.host.advance(50);
    assert.equal(n.copy.get("pill-at-rv-2").styles.opacity[0], 0, "still drawn, on its way out");
    const did = JSON.stringify(n.host.did);
    await n.copy.click("pill-row-rv-2", { button, inert: true });
    await n.host.advance(1000);
    assert.equal(JSON.stringify(n.host.did), did);
    assert.equal(n.copy.get("pill-row-rv-2"), undefined);
  }
});

test("✕ on a card puts off that review only", async (t) => {
  const n = await onCard(t, ["rv-1", "rv-2"]);
  await n.copy.click("pill-later");
  await n.host.advance(1000);
  assert.deepEqual(["rv-ask", "rv-1", "rv-2"].map((id) => !!n.meta(id).pill), [false, true, true]);
  assert.equal(n.decision("rv-ask"), null);
});

test("an answer given elsewhere during the hold is never overwritten", async (t) => {
  const n = await onCard(t);
  await answerAll(n);
  await n.host.advance(2990);
  n.host.write("data/peruse/rv-ask/decision.json", { decision: "dismissed", at: 1 });
  await n.host.advance(500);
  assert.deepEqual(n.decision("rv-ask"), { decision: "dismissed", at: 1 });
  assert.match(n.copy.text(), /Already dismissed/);
});

test("nor one given at the last moment, just before the notch writes its own", async (t) => {
  const n = await onCard(t);
  await answerAll(n);
  const theirs = { decision: "dismissed", at: 1 };
  n.host.state.onFile = (call, path) => {
    if (call !== "writeFile" || !path.endsWith("rv-ask/decision.json")) return;
    n.host.state.onFile = null;
    n.host.write("data/peruse/rv-ask/decision.json", theirs);
  };
  await n.host.advance(3100);
  assert.equal(n.host.state.onFile, null, "it got that far");
  assert.deepEqual(n.decision("rv-ask"), theirs);
  assert.doesNotMatch(n.copy.text(), /Sent/);
});

test("the full view starts from the picks made on the card", async (t) => {
  const n = await onCard(t);
  await n.copy.click("card-option-1");
  await n.host.advance(500);
  await n.copy.click("card-full");
  await n.host.advance(100);
  const full = n.host.did.opened.at(-1);
  assert.equal(full.props.id, "rv-ask");
  const view = await n.host.open(full.props);
  await n.host.advance(500);
  assert.deepEqual(JSON.parse(n.host.read("data/peruse/rv-ask/draft.json")).choice.picks, [[1], []]);
  assert.match(view.text(), /1 of 2 questions answered/);
});

test("a slow read that finishes after ✕ doesn't bring the reviews back", async (t) => {
  const n = await notch(t, [["rv-1", "plan"], ["rv-2", "plan"]]);
  let release = () => {};
  n.host.state.onFile = (call, path) => {
    if (call !== "readFile" || !path.endsWith("rv-1/request.json")) return;
    n.host.state.onFile = null;
    return new Promise((go) => { release = go; });
  };
  n.host.write("data/peruse/rv-1/seen.json", {}); // something changed: it reads them all again
  await n.host.advance(10);
  assert.equal(n.host.state.onFile, null, "it is reading");
  await n.copy.click("pill-later");
  await n.host.advance(100);
  release();
  await n.host.advance(2000);
  assert.equal(n.host.copy, undefined, "the notch has gone");
});

test("a resized Herdr window gets its notch back in the middle, with no second entrance", async (t) => {
  const n = await notch(t, [["rv-1", "plan"]]);
  n.host.state.viewport = { width: 1000, height: 900 };
  const before = n.host.moves.length;
  await n.host.advance(1000);
  const { key, at, width } = n.host.did.opened.at(-1);
  assert.deepEqual([key, at.x + width / 2, at.y], [NOTCH, 500, 0]);
  assert.equal(n.host.copies.filter((c) => !c.gone).length, 1);
  assert.match(n.host.copy.text(), /Plan from pi/);
  assert.deepEqual(n.host.moves.slice(before), []);
});

test("a half-answered card comes along when the Herdr window is resized", async (t) => {
  const n = await onCard(t);
  await n.copy.click("card-option-1");
  await n.host.advance(500);
  n.host.state.viewport = { width: 1000, height: 900 };
  await n.host.advance(1000);
  const { copy } = n.host;
  assert.ok(n.copy.gone && copy !== n.copy);
  assert.match(copy.text(), /2 of 2/);
  await copy.click("card-option-0");
  await n.host.advance(3500);
  assert.deepEqual(Object.values(n.decision("rv-ask").answers), QUESTIONS.map((q, i) => q.options[1 - i].label));
});

test("reduced motion: nothing springs, loops or slides, in any state, by the switch or Peruse's old setting", async (t) => {
  for (const [scenario, options, config] of [[list, { reduce_motion: true }, {}], [card, {}, { ui: { motion: "reduced" } }]]) {
    const host = await load(MOD, { name: "peruse", options, mounts: (spec) => spec.key === NOTCH });
    t.after(() => host.close());
    host.write("data/peruse/config.json", config);
    scenario.seed(host);
    await host.open(scenario.props, NOTCH);
    await host.play(scenario.steps, (step) => assert.deepEqual(host.moving().filter((m) => m.kind === "loop"), [], step));
    assert.ok(host.moves.length > 5);
    for (const m of host.moves) assert.ok(m.prop === "opacity" && m.policy.duration <= 90, JSON.stringify(m));
  }
});

/** Each time `prop` of the element `id` animated. */
const moved = (host, id, prop) => host.moves.filter((m) => m.id === id && m.prop === prop);

test("the shape opens on one spring and closes on another", async (t) => {
  const n = await notch(t, [["rv-1", "plan"], ["rv-2", "plan"]]);
  await n.copy.click("pill-more");
  await n.host.advance(500);
  await n.copy.click("pill-more");
  await n.host.advance(500);
  await n.copy.click("pill-later");
  await n.host.advance(500);
  assert.deepEqual(moved(n.host, "notch", "height").map((m) => [m.from, m.to, m.policy]),
    [[0, 36, OPEN], [36, 112, OPEN], [112, 36, CLOSE], [36, 0, CLOSE]]);
});

test("rows come in one after another; one that arrives later enters too", async (t) => {
  const n = await notch(t, [["rv-1", "plan"], ["rv-2", "plan"], ["rv-3", "plan"]]);
  await n.copy.click("pill-more");
  await n.host.advance(500);
  const rows = ["rv-3", "rv-2", "rv-1"].map((id) => moved(n.host, `pill-at-${id}`, "opacity"));
  assert.deepEqual(rows.map((r) => r.map((m) => [m.from, m.to, m.policy.duration, m.policy.delay ?? 0])),
    [0, 1, 2].map((i) => [[0, 1, ROW_IN.duration, i * STAGGER]]));
  assert.equal(new Set(rows.map(([m]) => m.at)).size, 1, "the delay is all that sets them apart");
  arrive(n.host, "rv-4", 9);
  await n.host.advance(500);
  assert.deepEqual(moved(n.host, "pill-at-rv-4", "opacity").map((m) => [m.from, m.to]), [[0, 1]]);
});

test("a row that leaves fades out before it is taken away", async (t) => {
  const n = await notch(t, [["rv-1", "plan"], ["rv-2", "plan"], ["rv-3", "plan"]]);
  await n.copy.click("pill-more");
  await n.host.advance(500);
  vanish(n.host, "rv-2");
  await n.host.advance(1);
  const out = moved(n.host, "pill-at-rv-2", "opacity").at(-1);
  assert.deepEqual([out.from, out.to, out.policy], [1, 0, EXIT]);
  await n.host.advance(EXIT.duration);
  assert.ok(n.copy.get("pill-at-rv-2"), "still there when the fade ends");
  await n.host.advance(500);
  assert.equal(n.copy.get("pill-at-rv-2"), undefined);
});
