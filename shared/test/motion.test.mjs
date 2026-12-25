// shared/motion.js: how things move, what is on show, and that every mod's copy is the same file.
//   node --test shared/test/*.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { EXIT, follow, GUARD_MS, INSTANT, motion, OPEN, Presence, SOFT } from "../motion.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

/** Records the calls an element gets. */
const el = () => { const calls = []; const e = new Proxy({ calls }, { get: (t, k) => t[k] ?? ((...a) => { calls.push([k, ...a]); return e; }) }); return e; };

const find = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === "node_modules" || e.name.startsWith(".") ? []
  : e.isDirectory() ? find(join(dir, e.name)) : e.name === "motion.js" ? [relative(ROOT, join(dir, e.name))] : []));
const COPIES = find(ROOT).filter((f) => f !== join("shared", "motion.js"));

test("every mod's motion.js is a copy of shared/motion.js", () => {
  const original = readFileSync(join(ROOT, "shared/motion.js"));
  assert.ok(COPIES.length > 0);
  for (const copy of COPIES) {
    assert.ok(readFileSync(join(ROOT, copy)).equals(original), `${copy} has drifted. Change shared/motion.js, then: cp shared/motion.js ${copy}`);
  }
  assert.match(original.toString(), /const LAB = \{ slow: 1, reduced: null \};/);
});

test("a mod with motion.js moves things only through it, so reduced motion reaches all of it", () => {
  for (const dir of COPIES.map(dirname)) for (const f of readdirSync(join(ROOT, dir)).filter((f) => f.endsWith(".js") && f !== "motion.js")) {
    readFileSync(join(ROOT, dir, f), "utf8").split("\n").forEach((line, i) => {
      assert.doesNotMatch(line, /\.(transition|spring|loop)\(/, `${dir}/${f}:${i + 1}: use motion.js: m.to(el, prop, policy) or m.pulse(el, loop)`);
    });
  }
});

test("full: a policy's own shape picks a spring or an ease, unchanged", () => {
  const m = motion({});
  assert.deepEqual(m.to(m.to(el(), "height", OPEN), "opacity", SOFT).calls, [["spring", "height", OPEN], ["transition", "opacity", SOFT]]);
  assert.deepEqual(m.to(el(), "top", SOFT, 60).calls, [["transition", "top", { ...SOFT, delay: 60 }]]);
  assert.deepEqual([m.shift(6), m.wait(320), m.reduced], [6, 320, false]);
  assert.equal(m.pulse(el(), { from: 0, to: 1 }).calls[0][0], "loop");
});

test("reduced: opacity fades briefly, everything else jumps or holds still", () => {
  const m = motion({ reduce_motion: true });
  for (const prop of ["width", "height", "left", "top"]) for (const policy of [OPEN, SOFT]) assert.deepEqual(m.to(el(), prop, policy, 90).calls, []);
  for (const policy of [OPEN, SOFT]) assert.deepEqual(m.to(el(), "opacity", policy, 90).calls, [["transition", "opacity", INSTANT]]);
  assert.deepEqual(m.pulse(el(), { from: 0, to: 1 }).calls, []);
  assert.deepEqual([m.shift(6), m.wait(320), m.wait(50)], [0, 110, 50]);
});

test("only the switch itself reduces motion", () => {
  for (const options of [{}, { reduce_motion: false }, { reduce_motion: "on" }, { other: true }]) assert.equal(motion(options).reduced, false);
});

test("something new is hidden for a frame, then shown; forgotten, it is new again", () => {
  const p = new Presence();
  assert.equal(p.phase("a"), null);
  assert.equal(p.see("a", 100), "entering");
  assert.deepEqual([p.next(), p.tick(115), p.see("a", 115)], [116, [], "entering"]);
  assert.deepEqual([p.tick(116), p.see("a", 116), p.next()], [["a"], "shown", null]);
  p.forget("a");
  assert.equal(p.see("a", 200), "entering");
  p.mark("b");
  assert.equal(p.see("b", 200), "shown");
});

test("something on its way out is not open, whoever draws it", () => {
  const p = new Presence();
  p.mark("notch");
  assert.ok(p.live("notch"));
  p.leave("notch", 0, 320);
  assert.deepEqual([p.live("notch"), p.out("notch"), p.see("notch", 10)], [false, true, "leaving"]);
  p.leave("notch", 300, 320); // already leaving: not postponed
  assert.deepEqual(p.tick(320), ["notch"]);
  assert.deepEqual([p.see("notch", 330), p.live("notch")], ["gone", false]);
});

test("nothing is called back that was never sent out", () => {
  const p = new Presence();
  p.enter("notch", 0);
  assert.deepEqual([p.phase("notch"), p.see("notch", 100)], [null, "entering"]);
});

test("called back, it is shown at once, and the old closing never lands", () => {
  const p = new Presence();
  p.mark("notch");
  p.leave("notch", 0, 320);
  p.enter("notch", 100);
  assert.deepEqual([p.phase("notch"), p.tick(320), p.live("notch")], ["shown", [], true]);
  p.leave("notch", 330, 320);
  assert.deepEqual([p.tick(649), p.tick(650)], [[], ["notch"]]);
});

test("takes: not just after it came, not while it leaves, not if it was never drawn", () => {
  const p = new Presence();
  assert.equal(p.takes("q", 1e9), false);
  p.see("q", 1000);
  p.tick(1016);
  assert.deepEqual([p.takes("q", 1000 + GUARD_MS - 1), p.takes("q", 1000 + GUARD_MS), p.takes("q", 1001, 0)], [false, true, true]);
  p.leave("q", 2000, 100);
  assert.deepEqual([p.takes("q", 2001, 0), (p.tick(2100), p.takes("q", 9000, 0))], [false, false]);
  p.enter("q", 9000);
  assert.deepEqual([p.takes("q", 9001), p.takes("q", 9000 + GUARD_MS)], [false, true]);
  p.mark("r");
  assert.ok(p.takes("r", 0));
});

test("rows that go stay where they were until they are gone; one that returns is new", () => {
  const rows = (...keys) => keys.map((key) => ({ key, value: key.toUpperCase() }));
  const p = new Presence();
  p.sync(rows("a", "b", "c"), 0, 100);
  for (const k of "abc") p.mark(k);
  p.sync(rows("a", "c"), 10, 100);
  assert.deepEqual(p.items().map((i) => [i.key, i.value, i.index, i.leaving]), [["a", "A", 0, false], ["c", "C", 1, false], ["b", "B", 1, true]]);
  assert.equal(p.takes("b", 11, 0), false);
  p.sync(rows("b", "a", "c"), 50, 100);
  assert.deepEqual(p.items().map((i) => i.key), ["b", "a", "c"]);
  assert.deepEqual([p.tick(110), p.see("b", 120)], [[], "entering"]);
  p.sync([], 200, 0);
  assert.deepEqual([p.items(), p.phase("a")], [[], null]);
  p.sync(rows("a"), 200, 100);
  p.sync([], 210, 100);
  assert.deepEqual([p.tick(310), p.items()], [["a"], []]);
});

/** A clock whose timers can fire late, early or twice. */
function clock() {
  const real = Date.now, c = { now: 0, timers: [], restore: () => { Date.now = real; }, redraws: 0 };
  Date.now = () => c.now;
  const cx = { notify() { c.redraws++; }, timer: { after(ms, fn) { c.timers.push({ at: c.now + ms, fire: () => fn(cx) }); } } };
  return Object.assign(c, { cx });
}

test("follow: one timer for what is next, and a redraw only when something changed", (t) => {
  const c = clock(); t.after(c.restore);
  const p = new Presence(), seen = [], arm = follow(p, c.cx, (keys) => seen.push(...keys));
  arm();
  assert.equal(c.timers.length, 0);
  p.see("a", 0); arm(); p.see("b", 0); arm();
  assert.equal(c.timers.length, 1);
  c.now = 15; c.timers[0].fire(); // early
  assert.deepEqual([seen, c.redraws, c.timers.length], [[], 0, 2]);
  c.now = 16; c.timers[1].fire(); c.timers[1].fire(); c.timers[0].fire(); // on time, twice, and the first again
  assert.deepEqual([seen, c.redraws, c.timers.length], [["a", "b"], 1, 2]);
});

test("however late, early, often or out of order timers fire, the state is what the time says", (t) => {
  const c = clock(); t.after(c.restore);
  let seed = 7;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 300; round++) {
    c.now = 0; c.timers = [];
    const p = new Presence(), arm = follow(p, c.cx), truth = new Map();
    for (let i = 0; i < 40; i++) {
      const key = "abc"[random(3)], what = random(4);
      if (what === 0) { if (!truth.get(key)) truth.set(key, { open: true }); p.see(key, c.now); }
      if (what === 1) { truth.set(key, { open: false }); p.leave(key, c.now, EXIT.duration); }
      if (what === 2) { const e = truth.get(key); if (e) truth.set(key, { open: true }); p.enter(key, c.now); }
      arm();
      if (what === 3 && c.timers.length) c.timers[random(c.timers.length)].fire();
      c.now += random(60);
    }
    c.now += 1000;
    for (let i = 0; i < c.timers.length; i++) c.timers[i].fire();
    for (const [key, e] of truth) assert.equal(p.phase(key), e.open ? "shown" : "gone", `round ${round}, ${key}`);
    assert.equal(p.next(), null);
  }
});
