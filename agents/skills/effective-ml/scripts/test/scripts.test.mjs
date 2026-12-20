// End-to-end tests for the effective-ml scripts against fixtures/tiny, a crate where each item triggers one
// detector and `Ticker` triggers none. Needs cargo and rg. Run: node --test scripts/test/
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { attrName, attrSource, enumOf, sentencesMatching, INVARIANT_RE } from "../lib.mjs";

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

test("attrs: every rustdoc attribute shape renders to its source text", () => {
  assert.equal(attrSource("#[non_exhaustive]"), "#[non_exhaustive]", "older rustdoc: text already");
  assert.equal(attrSource("non_exhaustive"), "#[non_exhaustive]", "older rustdoc: bare name");
  assert.equal(attrSource({ non_exhaustive: null }), "#[non_exhaustive]");
  assert.equal(attrSource({ other: "#[doc(hidden)]" }), "#[doc(hidden)]");
  assert.equal(attrSource({ other: "inline" }), "#[inline]");
  assert.equal(attrSource({ must_use: { reason: "check the result" } }), '#[must_use = "check the result"]');
  assert.equal(attrSource({ must_use: null }), "#[must_use]");
  assert.equal(attrSource({ deprecated: { since: null, note: null } }), "#[deprecated]");
  assert.equal(attrSource({ deprecated: { since: "1.2", note: "use Y" } }), '#[deprecated(since = "1.2", note = "use Y")]');
  assert.equal(attrName(attrSource({ non_exhaustive: null })), "non_exhaustive");
  assert.equal(attrName("#[derive(Debug)]"), "derive");
});

test("model: attrs are text, package is the cargo name, object-form attrs from newer rustdoc render", () => {
  assert.equal(model.package, "tiny");
  assert.equal(model.crate, "tiny");
  assert.ok(model.types.every((t) => t.attrs.every((a) => typeof a === "string" && a.startsWith("#["))), "no [object Object]");
  assert.equal(type("Side").nonExhaustive, false);
  assert.equal(type("Side").mustUse, false);

  // Newer rustdoc writes attributes as objects: rewrite the fixture's JSON that way and extract again.
  const doc = JSON.parse(readFileSync(join(run, "target/doc/tiny.json"), "utf8"));
  const named = (n) => Object.values(doc.index).find((it) => it.crate_id === 0 && it.name === n);
  named("Side").attrs = [{ non_exhaustive: null }];
  named("Ohlc").attrs = [{ must_use: { reason: "a range is useless unchecked" } }, { other: "#[doc(hidden)]" }];
  const json = join(run, "newer.json");
  writeFileSync(json, JSON.stringify(doc));
  ok(node("model.mjs", ["--rustdoc-json", json, "--package", "norma-py", "--out", join(run, "newer-model.json")]));
  const m = JSON.parse(readFileSync(join(run, "newer-model.json"), "utf8"));
  const t2 = (n) => m.types.find((t) => t.name === n);
  assert.equal(m.package, "norma-py");
  assert.equal(m.crate, "tiny", "the rustdoc crate name stays the lib name");
  assert.equal(t2("Side").nonExhaustive, true);
  assert.deepEqual(t2("Side").attrs, ["#[non_exhaustive]"]);
  assert.equal(t2("Ohlc").mustUse, true);
  assert.deepEqual(t2("Ohlc").attrs, ['#[must_use = "a range is useless unchecked"]', "#[doc(hidden)]"]);
  assert.equal(t2("Stats").nonExhaustive, false);
});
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

test("model: field invariants, return refs, associated consts, non_exhaustive, hand-written trait impls", () => {
  const fill = type("Fill");
  assert.deepEqual(fill.fields.map((f) => f.invariants.length), [1, 0], "only the field whose doc states an invariant");
  assert.match(fill.fields[0].invariants[0], /^Must agree with `fill`/);
  assert.deepEqual(fill.invariants, ["Invariant: `fill` is `Some` only when `filled` is true."]);
  assert.deepEqual(type("Ticker").fields[0].invariants, []);

  const sideFor = model.fns.find((f) => f.name === "side_for");
  assert.equal(sideFor.ret, "Side");
  assert.deepEqual(sideFor.retRefs, [type("Side").id], "the local type its return type names");

  assert.deepEqual(type("Kind").consts, ["ALL"]);
  assert.deepEqual(type("Ticker").consts, []);
  assert.ok(type("Kind").impls.includes("Display") && type("Kind").impls.includes("FromStr"));
  assert.deepEqual(type("Kind").methods.map((m) => m.name), ["as_str"]);

  assert.equal(type("Venue").nonExhaustive, true);
  assert.deepEqual(type("Venue").attrs, ["#[non_exhaustive]"]);
  assert.equal(type("Kind").nonExhaustive, false);

  const holders = new Set(model.edges.filter((e) => e.to === type("Px").id).map((e) => e.from));
  assert.equal(holders.size, 2, "Px is held by two structs");

  const names = (t) => new Set(t.fields.map((f) => f.name));
  const [a, b] = [names(type("OrderRequest")), names(type("OrderAck"))];
  assert.ok(a.size >= 4 && b.size >= 4 && [...b].filter((n) => a.has(n)).length / new Set([...a, ...b]).size >= 0.7);
});

test("smells: each detector fires on its item", () => {
  for (const [id, subject] of [
    ["S4", "pub type Money"], ["S4", "Stats"], ["S1", "Order: bool"], ["S1", "Ohlc: doc states"],
    ["S6", "Ohlc::new"], ["S6", "Stats: built by Default"], ["I2", "Label"], ["I6", "lookup(ticker"],
    ["B5", "Side"], ["S3", "_ => false"], ["S3", "_ => Side::Sell"], ["B1", "unwrap()"], ["R4", "wildcard_enum_match_arm"],
    ["S4", "pub type Px"], ["S1", "Fill: bool"], ["S1", "Fill: doc states"],
  ]) assert.equal(has(id, subject).length, 1, `${id} on ${subject}: ${JSON.stringify(smells.filter((s) => s.id === id))}`);
});

test("smells: the clean type triggers nothing", () => {
  assert.deepEqual(smells.filter((s) => /\bTicker\b/.test(s.what) && s.id !== "I6"), []);
});

test("enumOf: the enum a clippy suggestion names", () => {
  assert.equal(enumOf({ children: [{ spans: [{ suggested_replacement: "Kind::Market | Kind::Stop" }] }] }), "Kind");
  assert.equal(enumOf({ spans: [{ suggested_replacement: "crate::kind::Kind::Stop" }] }), "crate::kind::Kind");
  assert.equal(enumOf({ spans: [{ suggested_replacement: null }], children: [] }), null);
  assert.equal(enumOf({ children: [{ spans: [{ suggested_replacement: "_" }] }] }), null, "no variant named");
});

test("smells: clippy wildcard rows name their enum; cast rows are low weight", () => {
  const rows = ok(node("smells.mjs", [".", "--model", join(run, "model.json")])).stdout.trim().split("\n").map((l) => JSON.parse(l));
  const wild = rows.filter((s) => s.id === "S3" && s.source === "clippy")
    .map((s) => [s.what.match(/^clippy::(\w+)/)[1], s.enum]).sort();
  assert.deepEqual(wild, [["match_wildcard_for_single_variants", "Side"], ["wildcard_enum_match_arm", "Kind"]]);
  const casts = rows.filter((s) => /^clippy::cast_/.test(s.what));
  assert.equal(casts.length, 1);
  assert.equal(casts[0].weight, "low");
  const as = rows.find((s) => /^clippy::as_conversions/.test(s.what));
  assert.ok(as && as.weight === undefined && as.enum === undefined, "other rows carry neither field");
});

test("smells: --only filters by principle", () => {
  const r = ok(node("smells.mjs", [".", "--model", join(run, "model.json"), "--no-clippy", "--only", "S6"]));
  const ids = new Set(r.stdout.trim().split("\n").map((l) => JSON.parse(l).id));
  assert.deepEqual([...ids], ["S6"]);
});

const embedded = (html) => JSON.parse(html.match(/<script id="data" type="application\/json">(.*?)<\/script>/s)[1]);

test("graph: offline explorer with embedded data, and a text fact sheet", () => {
  writeFileSync(join(run, "smells.jsonl"), smells.map((s) => JSON.stringify(s)).join("\n") + "\n");
  ok(node("graph.mjs", [join(run, "model.json"), "--out", join(run, "graph"), "--smells", join(run, "smells.jsonl")]));
  const html = readFileSync(join(run, "graph/explorer.html"), "utf8");
  assert.doesNotMatch(html, /<script[^>]+src=/, "no external scripts");
  assert.doesNotMatch(html, /<link[^>]+href=/, "no external styles");
  assert.match(html, /<div id="notice" hidden><\/div>/, "the notice the page shows for unknown hash ids");
  const map = JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/s)[1]).imports;
  for (const m of ["em/main", "em/tree", "em/disclose", "em/edges", "em/layout", "em/render", "em/views/types"]) {
    assert.match(map[m] ?? "", /^data:text\/javascript;base64,/, m);
  }
  const main = Buffer.from(map["em/main"].split(",")[1], "base64").toString();
  assert.doesNotMatch(main, /from "\.\.?\//, "relative imports are rewritten to em/ specifiers");
  assert.match(html, /import "em\/main"/);
  const data = embedded(html);
  const id = (n) => data.types.find((t) => t.name === n).id;
  assert.deepEqual(data.types.find((t) => t.name === "Side").variants.map((v) => v.name), ["Buy", "Sell"]);
  assert.ok(data.edges.some((e) => e.from === id("Order") && e.to === id("Money")));
  assert.ok(data.smells.some((s) => s.owner === id("Ohlc")), "smells are tied to their type");
  assert.equal(data.prims.find((p) => p.prim === "f64").uses.filter((u) => u.via === id("Money")).length, 4);

  const facts = readFileSync(join(run, "graph/facts.md"), "utf8");
  assert.match(facts, /\| `Order` \| struct pub \| 2\/2 \|/);
  assert.match(facts, /`Order` → `Money` \(field: limit\)/);
  assert.match(facts, /`f64` · 9: .*Ohlc\.low \(via Money\)/);
  assert.match(facts, /`Side`: Buy · Sell/);
});

test("graph: findings and a before-model overlay the explorer", () => {
  const before = { ...model, types: model.types.filter((t) => t.name !== "Label").map((t) => (t.name === "Order" ? { ...t, fields: t.fields.slice(1) } : t)) };
  before.types.push({ ...type("Stats"), id: "999", name: "Gone", path: "tiny::Gone" });
  writeFileSync(join(run, "before.json"), JSON.stringify(before));
  writeFileSync(join(run, "f.json"), JSON.stringify({ lens: "final", findings: [finding("S-1", "S6", { verdict: "accept", rank: 1 })] }));
  ok(node("graph.mjs", [join(run, "model.json"), "--out", join(run, "g2"), "--findings", join(run, "f.json"), "--before", join(run, "before.json")]));
  const data = embedded(readFileSync(join(run, "g2/explorer.html"), "utf8"));
  const id = (n) => data.types.find((t) => t.name === n).id;
  assert.equal(data.findings[0].owner, id("Ohlc"));
  assert.equal(data.diff[id("Label")], "added");
  assert.equal(data.diff[id("Order")], "changed");
  assert.equal(data.diff[id("Ticker")], "same");
  assert.equal(data.diff[id("Gone")], "removed");
  assert.notEqual(node("graph.mjs", [join(run, "model.json"), "--out", join(run, "x"), "--findings", "nope.json"]).status, 0);
});

test("graph: several crate models make one workspace view with cross-crate edges", () => {
  const other = { crate: "app", types: [{ ...type("Stats"), id: "1", name: "Book", path: "app::Book",
    fields: [{ name: "price", ty: "Money", vis: "pub", refs: [], ext: ["tiny::Money"], prims: [] }] }], edges: [] };
  writeFileSync(join(run, "app.json"), JSON.stringify(other));
  ok(node("graph.mjs", [join(run, "model.json"), join(run, "app.json"), "--out", join(run, "ws")]));
  const data = embedded(readFileSync(join(run, "ws/explorer.html"), "utf8"));
  assert.deepEqual(data.crates, ["tiny", "app"]);
  const id = (n) => data.types.find((t) => t.name === n).id;
  assert.equal(id("Book"), "app:1");
  assert.ok(data.edges.some((e) => e.from === id("Book") && e.to === id("Money") && e.cross));
  assert.match(readFileSync(join(run, "ws/facts.md"), "utf8"), /`app::Book` → `tiny::Money` \(field: price, across crates\)/);
});

test("graph: metrics and uses in the payload; facts.md has a Metrics section", () => {
  ok(node("graph.mjs", [join(run, "model.json"), "--out", join(run, "metrics-g"), "--vendor", "tiny"]));
  const html = readFileSync(join(run, "metrics-g/explorer.html"), "utf8");
  const data = embedded(html);
  const id = (n) => data.types.find((t) => t.name === n).id;
  assert.equal(data.metrics.types[id("Stats")].guard, "open");
  assert.equal(data.metrics.types[id("Fill")].openInv, true);
  assert.equal(data.metrics.crates.tiny.types, 15);
  assert.ok(data.uses.some((u) => u.via === "param" && u.from === "tiny::Ohlc::new" && u.to === id("Money")), "param uses");
  assert.ok(data.uses.some((u) => u.via === "ret" && u.from === "tiny::side_for" && u.to === id("Side")), "return uses");
  assert.ok(data.edges.every((e) => data.types.some((t) => t.id === e.from) && data.types.some((t) => t.id === e.to)),
    "layout edges stay between types");
  const app = { crate: "app", types: [{ ...type("Stats"), id: "1", name: "Book", path: "app::Book",
    fields: [{ name: "price", ty: "Money", vis: "pub", refs: [], ext: ["tiny::Money"], prims: [] }] }], edges: [] };
  writeFileSync(join(run, "vendor-app.json"), JSON.stringify(app));
  ok(node("graph.mjs", [join(run, "model.json"), join(run, "vendor-app.json"), "--out", join(run, "vendor-g"), "--vendor", "tiny"]));
  const vendored = embedded(readFileSync(join(run, "vendor-g/explorer.html"), "utf8"));
  assert.deepEqual(vendored.metrics.coupling, [{ from: "app", to: "tiny", count: 1, vendor: true }], "--vendor marks the leak");

  const facts = readFileSync(join(run, "metrics-g/facts.md"), "utf8");
  assert.match(facts, /^## Metrics$/m);
  assert.match(facts, /^\| `tiny` \| 15 \| 8 · 2 · 0 · 0 \|/m);
  assert.match(facts, /`f64` · 9 fields · 8 meanings/);
  assert.match(facts, /same fields: `OrderRequest` ~ `OrderAck` \(Jaccard 0\.80\)/);
  assert.match(facts, /`Kind`: 3 variants · wildcard sites: none · hand-written: Display FromStr as_str ALL/);
  assert.match(facts, /### Most state bits/);
});

test("graph: crates are labelled by cargo package; the lib name still resolves paths", () => {
  const lib = { crate: "_norma", package: "norma-py", types: [{ ...type("Stats"), id: "1", name: "Bid", path: "_norma::Bid",
    fields: [{ name: "price", ty: "Money", vis: "pub", refs: [], ext: ["tiny::Money"], prims: [] }] }], edges: [] };
  writeFileSync(join(run, "norma.json"), JSON.stringify(lib));
  ok(node("graph.mjs", [join(run, "model.json"), join(run, "norma.json"), "--out", join(run, "pkg")]));
  const data = embedded(readFileSync(join(run, "pkg/explorer.html"), "utf8"));
  assert.deepEqual(data.crates, ["tiny", "norma-py"]);
  assert.ok(data.types.some((t) => t.id === "norma-py:1" && t.crate === "norma-py"));
  assert.ok(data.edges.some((e) => e.from === "norma-py:1" && e.cross));
  assert.match(readFileSync(join(run, "pkg/facts.md"), "utf8"), /`norma-py::Bid` → `tiny::Money` \(field: price, across crates\)/);
});

test("gather: scope to explorer in one command", () => {
  const out = join(run, "gathered");
  const r = ok(node("gather.mjs", ["--path", ".", "--no-clippy", "--run", out]));
  assert.match(r.stdout, /explorer: .*graph\/explorer\.html/);
  for (const f of ["scope.json", "model.json", "smells.jsonl", "smells-S.jsonl", "graph/explorer.html", "graph/facts.md"]) {
    assert.ok(readFileSync(join(out, f)), f);
  }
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

test("invariants are whole sentences, never cut mid-way", () => {
  const doc = "`last_ltp` untouched (pre-open `ltp` is `prev_close`, noise). The price must never be negative. Plain text here.\n\nA second paragraph: it is always finite.";
  assert.deepEqual(sentencesMatching(doc, INVARIANT_RE), [
    "The price must never be negative.",
    "A second paragraph: it is always finite.",
  ]);
  const keyed = "`last_ltp` untouched (pre-open `ltp` is `prev_close` noise and must be ignored). Next sentence.";
  assert.deepEqual(sentencesMatching(keyed, INVARIANT_RE), ["`last_ltp` untouched (pre-open `ltp` is `prev_close` noise and must be ignored)."]);
  assert.deepEqual(sentencesMatching("Code: ```\nmust not split\n```. Nothing here.", INVARIANT_RE), []);
  assert.deepEqual(sentencesMatching(undefined, INVARIANT_RE), []);
});
