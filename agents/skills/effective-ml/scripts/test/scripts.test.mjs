// Run with node --test scripts/test/. Requires Cargo and rustdoc JSON support.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = fileURLToPath(new URL("..", import.meta.url));
const FIXTURE = fileURLToPath(new URL("fixtures/tiny", import.meta.url));
let tmp, dir, run, data, html;
const exec = (command, argv, opts = {}) => {
  const r = spawnSync(command, argv, { cwd: dir, encoding: "utf8", env: { ...process.env, CARGO_TARGET_DIR: join(tmp, "target") }, ...opts });
  assert.equal(r.status, 0, r.error?.message ?? r.stderr);
  return r.stdout;
};
const node = (script, ...args) => exec(process.execPath, [join(SCRIPTS, script), ...args]);
const embedded = (html) => JSON.parse(html.match(/<script id="data" type="application\/json">(.*?)<\/script>/s)[1]);
const type = (name) => data.types.find((t) => t.name === name);
const edge = (from, to, via, label) => data.edges.find((e) => e.from === type(from).id && e.to === type(to).id && e.via === via && e.label === label);

before(() => {
  tmp = mkdtempSync(join(tmpdir(), "effective-ml-"));
  dir = join(tmp, "project");
  run = join(tmp, "map");
  cpSync(FIXTURE, dir, { recursive: true });
  exec("cargo", ["generate-lockfile", "--offline"]);
  const stdout = node("gather.mjs", "--run", run);
  assert.match(stdout, /^explorer: .*\/graph\/explorer\.html/m);
  html = readFileSync(join(run, "graph/explorer.html"), "utf8");
  data = embedded(html);
});
after(() => { if (tmp) rmSync(tmp, { recursive: true, force: true }); });

test("one offline graph, no review artifacts, script-like Rust text stays data", () => {
  assert.deepEqual(readdirSync(run).sort(), ["app.json", "graph", "tiny.json"]);
  assert.deepEqual(readdirSync(join(run, "graph")), ["explorer.html"]);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href=|id="tabs"|id="findings"/);
  const map = JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/s)[1]).imports;
  for (const m of ["em/main", "em/tree", "em/panel", "em/disclose", "em/edges", "em/layout", "em/render"]) {
    assert.match(map[m] ?? "", /^data:text\/javascript;base64,/, m);
  }
  assert.doesNotMatch(Buffer.from(map["em/main"].split(",")[1], "base64").toString(), /from "\.\.?\//);
  assert.ok(data.impls.some((i) => i.source?.includes('"</script>"')));
});

test("maps fields (including nested generics), variant payloads, aliases and impls across crates", () => {
  assert.deepEqual(data.crates, ["app", "tiny"]);
  assert.ok(edge("Order", "Price", "field", "limit"));
  assert.ok(edge("Message", "Order", "variant", "Place.0"));
  assert.ok(edge("Message", "Ticker", "variant", "Cancel.ticker"));
  assert.ok(edge("Price", "Money", "alias", "alias of"));
  assert.ok(edge("Key", "Ticker", "alias", "alias of").cross);
  assert.ok(edge("Envelope", "Order", "field", ".0").cross);
  assert.ok(edge("Ticker", "Label", "impl", "implements"));
  assert.ok(edge("Envelope", "Label", "impl", "implements").cross);
  assert.ok(!type("Display"), "external traits do not get nodes");
});

test("embeds exact definitions and method bodies from separate files", () => {
  assert.equal(type("Ticker").source, "pub struct Ticker(String);");
  assert.equal(type("Accent").source, "pub struct Accent;");
  assert.equal(type("Following").source, "pub struct Following;");
  assert.match(type("Message").source, /enum Message \{\n    Place\(Order\),\n    Cancel \{ ticker: Ticker \},\n\}/);
  assert.equal(type("Key").at, "app/src/lib.rs:9");
  const blocks = data.impls.filter((i) => i.owner === type("Ticker").id);
  const checked = blocks.filter((i) => !i.derived);
  assert.equal(checked.length, 3, "synthetic and blanket impls omitted");
  assert.ok(checked.some((i) => i.at === "src/lib.rs:12" && i.source.includes("Self(name)")));
  assert.ok(checked.some((i) => i.at === "src/ticker_impl.rs:3" && i.source.includes("{ &self.0 }")));
  assert.ok(checked.some((i) => i.at === "src/ticker_impl.rs:7" && i.traitName === "Display"));
  assert.deepEqual(blocks.filter((i) => i.derived).map((i) => i.traitName).sort(), ["Clone", "Debug"]);
});

test("missing or unreadable spans fall back to declarations, never an unrelated file", () => {
  const doc = JSON.parse(readFileSync(join(tmp, "target/doc/tiny.json"), "utf8"));
  const ticker = Object.values(doc.index).find((x) => x.name === "Ticker" && x.inner.struct);
  ticker.span.filename = join(dir, "app/src/lib.rs");
  ticker.span.begin = [1, 1];
  ticker.span.end = [1, 4];
  const file = join(tmp, "snapshot.json"), model = join(tmp, "missing.json");
  writeFileSync(file, JSON.stringify(doc));
  node("model.mjs", "--rustdoc-json", file, "--out", model, "--source-root", run);
  const snapshot = JSON.parse(readFileSync(model, "utf8"));
  const t = snapshot.types.find((t) => t.name === "Ticker");
  assert.equal(t.source, null, "absolute paths outside the allowed source root aren't read");
  assert.equal(t.signature, "pub struct Ticker(String);");
  assert.ok(snapshot.impls.every((i) => !i.source));
  assert.ok(snapshot.impls.some((i) => /impl .*Label for .*Ticker$/.test(i.label)));
  ticker.span.begin[0] = 999;
  writeFileSync(file, JSON.stringify(doc));
  node("model.mjs", "--rustdoc-json", file, "--out", model);
  const stale = JSON.parse(readFileSync(model, "utf8"));
  assert.equal(stale.types.find((t) => t.name === "Ticker").source, null, "a stale line range doesn't embed unrelated text");
});

test("scope: path picks its crate; a flag without its value fails rather than expanding scope", () => {
  assert.deepEqual(JSON.parse(node("scope.mjs", "--path", "app/src/lib.rs")).crates, [{ name: "app", dir: "app" }]);
  const r = spawnSync(process.execPath, [join(SCRIPTS, "gather.mjs"), "--crate", "--run", run], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage:/);
});
