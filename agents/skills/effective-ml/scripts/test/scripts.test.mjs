// End-to-end tests for the effective-ml scripts against fixtures/tiny, a crate where each item triggers one
// detector and `Ticker` triggers none. Needs cargo and rg. Run: node --test scripts/test/
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = fileURLToPath(new URL("..", import.meta.url));
const FIXTURE = fileURLToPath(new URL("fixtures/tiny", import.meta.url));
let dir, run, model, smells;

const node = (script, args, opts = {}) => {
  const r = spawnSync("node", [join(SCRIPTS, script), ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, CARGO_TARGET_DIR: join(run, "target") }, ...opts });
  return r;
};
const ok = (r) => { assert.equal(r.status, 0, r.stderr); return r; };

before(() => {
  const tmp = mkdtempSync(join(tmpdir(), "effective-ml-"));
  dir = join(tmp, "tiny");
  run = join(tmp, "run");
  cpSync(FIXTURE, dir, { recursive: true });
  ok(node("model.mjs", ["--crate", "tiny", "--out", join(run, "model.json")]));
  model = JSON.parse(readFileSync(join(run, "model.json"), "utf8"));
  const r = ok(node("smells.mjs", [".", "--model", join(run, "model.json"), "--no-clippy"]));
  smells = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
});

const type = (name) => model.types.find((t) => t.name === name);
const has = (id, subject) => smells.filter((s) => s.id === id && s.what.includes(subject));

test("model: fields, visibility, aliases, constructors, impls", () => {
  assert.equal(type("Money").kind, "alias");
  assert.equal(type("Money").target, "f64");
  assert.deepEqual(type("Order").fields.map((f) => [f.name, f.ty, f.vis]), [["is_limit", "bool", "pub"], ["limit", "Option<Money>", "pub"]]);
  assert.equal(type("Ticker").fields[0].vis, "private");
  assert.deepEqual(type("Ohlc").ctors.map((c) => [c.name, c.ret]), [["new", "Self"]]);
  assert.ok(type("Ticker").impls.includes("FromStr") && type("Ticker").impls.includes("Display"));
  assert.ok(type("Stats").derives.includes("Default"));
  assert.deepEqual(type("Side").variants.map((v) => v.name), ["Buy", "Sell"]);
  assert.ok(type("Ohlc").invariants.length > 0);
  assert.ok(model.edges.some((e) => e.from === type("Order").id && e.to === type("Money").id));
});

test("smells: each detector fires on its item", () => {
  for (const [id, subject] of [
    ["S4", "pub type Money"], ["S4", "Stats"], ["S1", "Order: bool"], ["S1", "Ohlc: doc states"],
    ["S6", "Ohlc::new"], ["S6", "Stats: built by Default"], ["I2", "Label"], ["I6", "lookup(ticker"],
    ["B5", "Side"], ["S3", "_ => false"], ["B1", "unwrap()"], ["R4", "wildcard_enum_match_arm"],
  ]) assert.equal(has(id, subject).length, 1, `${id} on ${subject}: ${JSON.stringify(smells.filter((s) => s.id === id))}`);
});

test("smells: the clean type triggers nothing", () => {
  assert.deepEqual(smells.filter((s) => /\bTicker\b/.test(s.what) && s.id !== "I6"), []);
});

test("smells: --only filters by principle", () => {
  const r = ok(node("smells.mjs", [".", "--model", join(run, "model.json"), "--no-clippy", "--only", "S6"]));
  const ids = new Set(r.stdout.trim().split("\n").map((l) => JSON.parse(l).id));
  assert.deepEqual([...ids], ["S6"]);
});

test("graph: diagrams and index are written; focus limits the view", () => {
  ok(node("graph.mjs", [join(run, "model.json"), "--out", join(run, "graph")]));
  const types = readFileSync(join(run, "graph/types.mmd"), "utf8");
  assert.match(types, /^classDiagram/);
  assert.match(types, /class Order \{[^}]*\+bool is_limit/);
  assert.match(types, /<<alias f64>>/);
  assert.match(types, /Order \*-- Money/);
  assert.match(readFileSync(join(run, "graph/primitives.mmd"), "utf8"), /type Money/);
  assert.match(readFileSync(join(run, "graph/enums.mmd"), "utf8"), /Side_Buy/);
  assert.match(readFileSync(join(run, "graph/index.md"), "utf8"), /```mermaid/);

  ok(node("graph.mjs", [join(run, "model.json"), "--out", join(run, "focus"), "--focus", "Order", "--depth", "1"]));
  const focused = readFileSync(join(run, "focus/types.mmd"), "utf8");
  assert.match(focused, /class Money/);
  assert.doesNotMatch(focused, /class Label/);
  assert.notEqual(node("graph.mjs", [join(run, "model.json"), "--out", join(run, "x"), "--focus", "Nope"]).status, 0);
});

const finding = (id, principle, extra = {}) => ({
  id, principle, severity: "blocking", where: { file: "src/lib.rs", line: 33, type: "Ohlc" },
  evidence: "pub low, pub high", why: "high < low can be built", fix: { summary: "private fields + checked new" },
  brake_checked: true, confidence: "medium", ...extra,
});

test("findings: check rejects bad files, merge joins lenses, report renders", () => {
  const good = join(run, "lens-S.json");
  const other = join(run, "lens-B.json");
  const bad = join(run, "lens-I.json");
  writeFileSync(good, JSON.stringify({ lens: "S", findings: [finding("S-1", "S6")] }));
  writeFileSync(other, JSON.stringify({ lens: "B", findings: [finding("B-1", "S6"), finding("B-2", "B5", { severity: "should" })] }));
  writeFileSync(bad, JSON.stringify({ lens: "I", findings: [finding("S-9", "X1", { severity: "urgent" })] }));
  ok(node("findings.mjs", ["check", good, other]));
  const r = node("findings.mjs", ["check", bad]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /doesn't match|not in/);

  const merged = JSON.parse(ok(node("findings.mjs", ["merge", good, other])).stdout);
  assert.equal(merged.findings.length, 2);
  assert.deepEqual(merged.findings[0].lenses, ["S", "B"]);
  assert.equal(merged.findings[0].confidence, "high");

  merged.findings[0].verdict = "accept"; merged.findings[0].rank = 1;
  merged.findings[1].verdict = "veto"; merged.findings[1].verdict_reason = "R2";
  writeFileSync(join(run, "final.json"), JSON.stringify(merged));
  const report = ok(node("findings.mjs", ["report", join(run, "final.json")])).stdout;
  assert.match(report, /1 to act on \(1 blocking\), 0 deferred on a question, 1 vetoed/);
  assert.match(report, /## Vetoed/);
});

test("findings diff: closed, new, and blocking still open", () => {
  const before = join(run, "before.jsonl");
  const after = join(run, "after.jsonl");
  const s = (id, what, line = 1) => JSON.stringify({ id, lens: id[0], file: "src/lib.rs", line, what, source: "model" });
  writeFileSync(before, [s("S6", "Ohlc::new returns Self"), s("I2", "Label: Display")].join("\n") + "\n");
  writeFileSync(after, [s("I2", "Label: Display", 9)].join("\n") + "\n");
  const closed = node("findings.mjs", ["diff", before, after]);
  assert.equal(closed.status, 0, closed.stdout);
  assert.match(closed.stdout, /closed \(1\)/);

  writeFileSync(join(run, "final2.json"), JSON.stringify({ lens: "final", findings: [finding("S-1", "S6", { smells: ["S6@src/lib.rs:33"], verdict: "accept" })] }));
  const stillOpen = node("findings.mjs", ["diff", before, before, "--findings", join(run, "final2.json")]);
  assert.equal(stillOpen.status, 1);
  assert.match(stillOpen.stdout, /OPEN/);

  writeFileSync(after, [s("I2", "Label: Display"), s("S1", "New: thing")].join("\n") + "\n");
  assert.equal(node("findings.mjs", ["diff", before, after]).status, 1);
});
