// Tests for assets/explorer/metrics.mjs: exact values on the tiny fixture, and small hand-built models for the
// rules a fixture can't isolate (reach through a chain, crate layers, vendor coupling, the Jaccard boundary).
// Needs cargo for the fixture model. Run: node --test scripts/test/
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { computeMetrics } from "../../assets/explorer/metrics.mjs";

const SCRIPTS = fileURLToPath(new URL("..", import.meta.url));
const FIXTURE = fileURLToPath(new URL("fixtures/tiny", import.meta.url));
let model, M, names;

before(() => {
  const tmp = mkdtempSync(join(tmpdir(), "effective-ml-metrics-"));
  const dir = join(tmp, "tiny");
  const run = join(tmp, "run");
  cpSync(FIXTURE, dir, { recursive: true });
  const r = spawnSync("node", [join(SCRIPTS, "model.mjs"), "--crate", "tiny", "--out", join(run, "model.json")],
    { cwd: dir, encoding: "utf8", env: { ...process.env, CARGO_TARGET_DIR: join(run, "target") } });
  assert.equal(r.status, 0, r.stderr);
  model = JSON.parse(readFileSync(join(run, "model.json"), "utf8"));
  M = computeMetrics(model, []);
  names = Object.fromEntries(model.types.map((t) => [t.name, t.id]));
});

const byName = (n) => M.types[names[n]];
const idOf = (n) => names[n];

test("guard class: open, mixed, private, sealed, by field visibility and constructors", () => {
  assert.equal(byName("Ohlc").guard, "open", "all fields pub");
  assert.equal(byName("Ticker").guard, "mixed", "private field but no constructor");
  assert.equal(byName("Stats").guard, "open");
  assert.equal(byName("Kind").guard, null, "enums have no guard");
  const hand = (fields, ctors) => computeMetrics({ types: [{ id: "a", name: "A", kind: "struct", fields, ctors, invariants: [], impls: [], derives: [] }], edges: [] }, []).types.a.guard;
  const priv = { name: "x", vis: "private", ty: "u8", refs: [], prims: [] };
  assert.equal(hand([priv], [{ name: "new", ret: "Result<Self, String>", params: [] }]), "sealed");
  assert.equal(hand([priv], [{ name: "new", ret: "Self", params: [] }]), "private");
  assert.equal(hand([priv], []), "mixed");
});

test("invariant at risk: a stated invariant with a way to break it", () => {
  assert.equal(byName("Ohlc").openInv, true, "invariant and pub fields");
  assert.equal(byName("Fill").openInv, true);
  assert.equal(byName("Order").openInv, false, "no stated invariant");
  assert.equal(byName("Ticker").openInv, false, "invariant-free");
  assert.equal(M.crates.tiny.openInvShare, 1, "both types with an invariant can be broken");
});

test("tag bits: bool and Option are one bit, a fieldless enum is log2 of its variants", () => {
  assert.equal(byName("Order").tagBits, 2, "bool + Option");
  assert.equal(byName("Fill").tagBits, 2);
  assert.equal(byName("OrderRequest").tagBits, 1, "a Side field: 2 variants");
  assert.equal(byName("Stats").tagBits, 0);
  assert.deepEqual(byName("Fill").fieldKinds.map((f) => [f.name, f.kind, f.pub]), [["filled", "bool", true], ["fill", "option", true]]);
  assert.deepEqual(byName("OrderRequest").fieldKinds.map((f) => f.kind), ["prim", "branded", "prim", "prim", "prim"]);
  assert.deepEqual(byName("Quote").fieldKinds, [{ name: "bid", kind: "alias", pub: true, cross: false }]);
});

test("reach: holders and fns that use a type, cumulative per depth", () => {
  assert.deepEqual(byName("Money").reach.d1.types.sort(), [idOf("Fill"), idOf("Order"), idOf("Ohlc")].sort());
  assert.equal(byName("Money").reach.d1.fns, 1, "Ohlc::new takes Money");
  assert.deepEqual(byName("Px").reach.d1.types.sort(), [idOf("Level"), idOf("Quote")].sort());
  assert.deepEqual(byName("Side").reach.d1.types.sort(), [idOf("OrderAck"), idOf("OrderRequest")].sort());
  assert.equal(byName("Side").reach.d1.crates, 1);
  assert.equal(byName("Kind").reach.d1.fns, 1, "side_for takes a Kind");
  assert.deepEqual(byName("Ohlc").reach.d3.types, [], "nothing holds Ohlc");
});

test("exhaustiveness: variants, wildcard sites from S3 smells, non_exhaustive, hand-written traits", () => {
  const smells = [{ id: "S3", enum: "Kind", file: "src/lib.rs", line: 84 }, { id: "S3", enum: "crate::Side", file: "src/lib.rs", line: 141 }, { id: "S6", file: "x", line: 1 }];
  const E = computeMetrics(model, smells).types;
  assert.deepEqual(E[idOf("Kind")].exhaust, { variants: 3, wildcardSites: ["src/lib.rs:84"], nonExhaustive: false });
  assert.deepEqual(E[idOf("Side")].exhaust, { variants: 2, wildcardSites: ["src/lib.rs:141"], nonExhaustive: false });
  assert.equal(byName("Venue").exhaust.nonExhaustive, true);
  assert.deepEqual(byName("Kind").lists, ["Display", "FromStr", "as_str", "ALL"]);
  assert.deepEqual(byName("Side").lists, []);
  assert.equal(byName("Ohlc").exhaust, null);
});

test("crate scorecard: guard mix, unbranded ratio, layer, same-name and error counts", () => {
  const c = M.crates.tiny;
  assert.deepEqual(c.guardMix, { open: 8, mixed: 2, private: 0, sealed: 0 });
  // 22 fields: 14 bool or bare primitive (2 bools, 12 prims incl. String and direct f64), 6 aliases of f64
  // (Money, Px, Option<Money>), 2 branded (Side).
  assert.ok(Math.abs(c.unbranded - 14 / 22) < 1e-9, `unbranded ${c.unbranded}`);
  assert.ok(Math.abs(c.aliased - 6 / 22) < 1e-9, `aliased ${c.aliased}`);
  assert.equal(c.layer, 0);
  assert.equal(c.errorTypes, 0);
  assert.equal(c.dupNames, 0);
  assert.equal(c.types, 15);
});

test("primitives: fan-in, meanings, unit suffixes", () => {
  const row = (p) => M.prims.rows.find((r) => r.prim === p);
  assert.deepEqual([row("f64").total, row("f64").meanings], [9, 8], "price is one meaning in two structs");
  assert.deepEqual([row("u64").total, row("u64").meanings], [4, 2]);
  assert.deepEqual(row("String").byCrate, { tiny: { fields: 5, meanings: 3, keys: ["0", "symbol", "tag"] } });
  assert.deepEqual(M.prims.rows.map((r) => r.prim)[0], "f64", "rows sorted by fan-in");
});

test("same concept: near-identical structs at the Jaccard threshold", () => {
  assert.deepEqual(M.dups.names, []);
  assert.equal(M.dups.pairs.length, 1);
  assert.equal(M.dups.pairs[0].jaccard, 0.8, "4 of 5 names shared");
  assert.deepEqual([M.dups.pairs[0].a, M.dups.pairs[0].b].sort(), [idOf("OrderAck"), idOf("OrderRequest")].sort());
});

// ---- hand-built models ----------------------------------------------------------------------------------------

const ty = (id, name, crate, extra = {}) => ({ id, name, crate, kind: "struct", vis: "pub", fields: [], variants: [],
  ctors: [], impls: [], derives: [], invariants: [], consts: [], methods: [], ...extra });
const pub = (name, ty_, refs = [], prims = []) => ({ name, ty: ty_, vis: "pub", refs, prims, invariants: [] });

test("reach: a chain of four types reaches one more holder per depth, fns included", () => {
  const types = [ty("A", "A", "k"), ty("B", "B", "k"), ty("C", "C", "k"), ty("D", "D", "k")];
  types[0].fields = [pub("b", "B", ["B"])];
  types[1].fields = [pub("c", "C", ["C"])];
  types[2].fields = [pub("d", "D", ["D"])];
  const edges = [{ from: "A", to: "B", via: "field" }, { from: "B", to: "C", via: "field" }, { from: "C", to: "D", via: "field" },
    { from: "k::take_c", to: "C", via: "param", label: "c" }];
  const r = computeMetrics({ crate: "k", types, edges }, []).types.D.reach;
  assert.deepEqual(r.d1, { types: ["C"], fns: 0, crates: 1 }, "C holds D; take_c takes a C, not a D");
  assert.deepEqual(r.d2.types.sort(), ["B", "C"]);
  assert.equal(r.d2.fns, 1);
  assert.deepEqual(r.d3.types.sort(), ["A", "B", "C"]);
  assert.equal(computeMetrics({ crate: "k", types, edges }, []).types.A.reach.d3.types.length, 0);
});

test("layers: a crate with no dependency in view is 0; each dependant adds one", () => {
  const types = [ty("a:1", "Base", "a"), ty("b:1", "Mid", "b"), ty("c:1", "Top", "c")];
  types[1].fields = [pub("x", "Base", ["a:1"])];
  types[2].fields = [pub("y", "Mid", ["b:1"])];
  const M2 = computeMetrics({ types, edges: [{ from: "b:1", to: "a:1", via: "field" }, { from: "c:1", to: "b:1", via: "field" }] }, []);
  assert.deepEqual(Object.fromEntries(Object.entries(M2.crates).map(([c, v]) => [c, v.layer])), { a: 0, b: 1, c: 2 });
});

test("coupling: one row per crate pair; vendor flags edges into the vendor crate from elsewhere", () => {
  const types = [ty("app:1", "Order", "app"), ty("norma:1", "Key", "norma"), ty("aqua:1", "Tick", "aqua")];
  const edges = [{ from: "app:1", to: "norma:1", via: "field" }, { from: "app:1", to: "norma:1", via: "param" },
    { from: "aqua:1", to: "norma:1", via: "field" }, { from: "norma:1", to: "norma:1", via: "field" }];
  const rows = computeMetrics({ types, edges }, [], { vendor: "norma" }).coupling;
  assert.deepEqual(rows.map((r) => [r.from, r.to, r.count, r.vendor]), [["app", "norma", 2, true], ["aqua", "norma", 1, true]]);
  const none = computeMetrics({ types, edges }, [], {}).coupling;
  assert.ok(none.every((r) => r.vendor === false));
});

test("same-name types across crates; field-name Jaccard at 0.7 and below", () => {
  const f = (names) => names.map((n) => pub(n, "u8"));
  const types = [
    ty("x:1", "Key", "x", { fields: f(["a", "b", "c", "d", "e", "f", "g"]) }),
    ty("y:1", "Key", "y", { fields: f(["a", "b", "c", "d", "e", "f", "h"]) }),
    ty("x:2", "P", "x", { fields: f(["a", "b", "c", "d"]) }),
    ty("x:3", "Q", "x", { fields: f(["a", "b", "c", "e"]) }),
    ty("x:4", "R", "x", { fields: f(["a", "b", "c"]) }),
  ];
  const D = computeMetrics({ types, edges: [] }, []).dups;
  assert.deepEqual(D.names, [{ name: "Key", ids: ["x:1", "y:1"] }]);
  // Key/Key: 6 shared of 8 names = 0.75 (counts). P/Q: 3 of 5 = 0.6 (below). P/R has 3 fields (not counted).
  assert.deepEqual(D.pairs.map((p) => [p.a, p.b, p.jaccard]), [["x:1", "y:1", 6 / 8]]);
  const edge = computeMetrics({ types: [ty("z:1", "S", "z", { fields: f(["a", "b", "c", "d", "e", "f", "g"]) }),
    ty("z:2", "T", "z", { fields: f(["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]) })], edges: [] }, []).dups.pairs;
  assert.deepEqual(edge.map((p) => p.jaccard), [0.7], "7 shared of 10 is exactly 0.7: the threshold counts");
});
