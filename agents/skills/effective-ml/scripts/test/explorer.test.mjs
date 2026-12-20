// Unit tests for the explorer's pure modules (assets/explorer/*.mjs): the tree, the disclosure policy that
// keeps the view within its node budget, edge lifting and the ELK graph. Run: node --test scripts/test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const A = new URL("../../assets/", import.meta.url);
const { index } = await import(new URL("explorer/data.mjs", A));
const { buildTree, sourceFile } = await import(new URL("explorer/tree.mjs", A));
const { cut, fillBudget, openGroup, reveal, refit, close, CAP } = await import(new URL("explorer/disclose.mjs", A));
const { lift } = await import(new URL("explorer/edges.mjs", A));
const { elkGraph, layout, parents, route } = await import(new URL("explorer/layout.mjs", A));
const ELK = createRequire(import.meta.url)(new URL("vendor/elk.bundled.cjs", A).pathname);
const { decodeHash, encodeHash, initial, openChain, autoBudget, legibleCap } = await import(new URL("explorer/state.mjs", A));
const { createPanel } = await import(new URL("explorer/panel.mjs", A));

const type = (crate, id, name, at, extra = {}) => ({ id: `${crate}:${id}`, crate, name, at, kind: "struct", vis: "pub",
  fields: [], variants: [], invariants: [], derives: [], impls: [], ctors: [], ...extra });

/** 8 crates · 4 folders · 4 files · 5 types = 640 types; each type holds the next one and a shared `Money`. */
function workspace() {
  const types = [], edges = [];
  for (let c = 0; c < 8; c++) {
    const crate = `crate${c}`;
    types.push(type(crate, 0, "Money", `crates/${crate}/src/lib.rs:1`));
    let n = 1;
    for (let d = 0; d < 4; d++) for (let f = 0; f < 4; f++) for (let t = 0; t < 5; t++, n++) {
      types.push(type(crate, n, `T${c}_${n}`, `crates/${crate}/src/dir${d}/file${f}.rs:${t * 10 + 1}`));
      if (n > 1) edges.push({ from: `${crate}:${n - 1}`, to: `${crate}:${n}`, via: "field", label: "next" });
      edges.push({ from: `${crate}:${n}`, to: "crate0:0", via: "field", label: "price", cross: c !== 0 });
    }
  }
  return { crate: "ws", crates: [...new Set(types.map((t) => t.crate))], types, edges, prims: [], smells: [], findings: [] };
}

test("tree: source paths, nesting, compact folders, rollups", () => {
  assert.equal(sourceFile("crates/norma/src/bus/event.rs:12"), "bus/event.rs");
  assert.equal(sourceFile("src/lib.rs:3"), "lib.rs");
  assert.equal(sourceFile(null), null);
  const types = [
    type("k", 1, "A", "crates/k/src/lib.rs:1"),
    type("k", 2, "B", "crates/k/src/a/b/c.rs:5"),
    type("k", 3, "C", "crates/k/src/x/y.rs:2"),
    type("k", 4, "D", "crates/k/src/x/z.rs:9"),
  ];
  const D = { types, edges: [], findings: [{ owner: "k:2", severity: "blocking" }], smells: [] };
  const tree = buildTree(types, index(D));
  const crate = tree.get("c:k");
  assert.deepEqual(crate.children.map((c) => tree.get(c).label), ["x", "a/b/c.rs", "lib.rs"], "folders, then files; a/b/c.rs compacted");
  assert.deepEqual(tree.ancestors("k:2"), ["f:k/a/b/c.rs", "c:k"]);
  assert.equal(crate.size, 4);
  assert.equal(crate.worst, "blocking");
  assert.equal(tree.get("d:k/x").size, 2);
  assert.equal(crate.flags, 1, "one live finding on a type: one ⚑");

  const smelly = index({ types, edges: [], findings: [], smells: [{ owner: "k:2", id: "S1", what: "x", file: "f.rs", line: 1 }] });
  const leads = buildTree(types, smelly);
  assert.equal(leads.get("c:k").flags, 0, "smell leads never produce a ⚑");
  assert.equal(leads.get("f:k/a/b/c.rs").flags, 0);
});

test("explorer: a link names the crate when the name is not unique; hash decoding reports unknown ids", () => {
  const D = { types: [type("norma", 1, "Key", "norma/src/key.rs:1"), type("other", 2, "Key", "other/src/key.rs:1"),
    type("norma", 3, "Quote", "norma/src/quote.rs:1")], edges: [{ from: "norma:3", to: "norma:1", via: "field", label: "k" }],
  findings: [], smells: [], prims: [] };
  const X = index(D);
  assert.equal(X.nameOf("norma:3"), "Quote", "a unique name stays bare");
  assert.equal(X.nameOf("norma:1"), "norma::Key");
  assert.equal(X.find("other::Key"), "other:2");
  assert.equal(X.find("Quote"), "norma:3");

  const els = { detail: { innerHTML: "" }, findings: { innerHTML: "" }, legend: { innerHTML: "" } };
  createPanel(X, els).showType(X.byId.get("norma:3"), { where: "", hidden: 0, depth: 1, focused: false });
  assert.match(els.detail.innerHTML, /data-go="norma:1">norma::Key</);

  const patch = decodeHash("#focus=Quote&depth=2&open=c:norma,zz:9,norma:1&more=Nope&select=other::Key", X.find);
  assert.equal(patch.focus, "norma:3");
  assert.equal(patch.depth, 2);
  assert.equal(patch.selected, "other:2");
  assert.deepEqual(patch.open, new Set(["c:norma", "norma:1"]), "unknown ids are dropped from the open set");
  assert.deepEqual(patch.more, new Set());
  assert.deepEqual(patch.unknown, ["zz:9", "Nope"]);
  assert.match(encodeHash({ tab: "types", open: null, more: new Set(), focus: "norma:3", depth: 2, selected: "norma:3" }, X.nameOf), /at=t:Quote/);
  assert.deepEqual(decodeHash("", X.find).unknown, []);
});

test("explorer: the minimap is hidden below 1400 px", () => {
  const css = readFileSync(new URL("explorer.css", A), "utf8");
  assert.match(css, /@media \(max-width: 1399px\)\s*\{\s*#minimap\s*\{\s*display: none;\s*\}\s*\}/);
});

test("disclose: the budget fills breadth-first and is never passed", () => {
  const D = workspace();
  const X = index(D);
  const tree = buildTree(D.types, X);
  for (const budget of [8, 30, 60, 120]) {
    const open = fillBudget(tree, budget, { rank: X.rank });
    const c = cut(tree, open, { rank: X.rank });
    assert.ok(c.size <= budget, `budget ${budget}: ${c.size}`);
    const depths = [...open].map((g) => tree.get(g).depth);
    if (budget >= 60) assert.ok(tree.get("root").children.every((g) => open.has(g)), "every crate opens before anything deeper");
    assert.ok(Math.max(...depths, 0) - Math.min(...depths, 99) <= 2, "no group runs far ahead of the rest");
  }
  const small = buildTree(D.types.filter((t) => t.crate === "crate1").slice(0, 6), X);
  const all = fillBudget(small, 60, {});
  assert.equal(cut(small, all, {}).leaves.filter((id) => small.get(id).leaf).length, 6, "a small model opens fully");
});

test("disclose: opening over budget closes least recently touched, never the path in use", () => {
  const D = workspace();
  const X = index(D);
  const tree = buildTree(D.types, X);
  const budget = 40;
  const lru = new Map([["c:crate3", 5]]);
  let open = fillBudget(tree, budget, {});
  open = openGroup(tree, open, "f:crate2/dir1/file2.rs", budget, { lru, protect: ["crate5:3"] });
  const c = cut(tree, open, {});
  assert.ok(c.size <= budget, `${c.size}`);
  for (const g of ["f:crate2/dir1/file2.rs", "d:crate2/dir1", "c:crate2"]) assert.ok(open.has(g), g);
  assert.ok(open.has("c:crate5"), "protected path stays open");
  assert.ok(open.has("c:crate3"), "recently touched survives over untouched groups");
  assert.ok(!open.has("d:crate2/dir3") || c.size <= budget);
});

test("disclose: reveal, close, refit, chips", () => {
  const D = workspace();
  const X = index(D);
  const tree = buildTree(D.types, X);
  const r = reveal(tree, new Set(), "crate6:42", 30, {});
  const c = cut(tree, r);
  assert.equal(c.rep.get("crate6:42"), "crate6:42", "the type has its own box");
  assert.ok(c.size <= 30);
  const closed = close(tree, r, "c:crate6");
  assert.ok(![...closed].some((g) => g.includes("crate6")), "closing a crate closes what is inside it");
  const down = refit(tree, fillBudget(tree, 100, {}), 20, {});
  assert.ok(cut(tree, down, {}).size <= 20);

  const big = Array.from({ length: CAP + 6 }, (_, i) => type("b", i, `B${i}`, `src/big.rs:${i + 1}`));
  const bt = buildTree(big, index({ types: big, edges: [] }));
  const bc = cut(bt, new Set(["c:b", "f:b/big.rs"]), {});
  assert.equal(bc.children.get("f:b/big.rs").length, CAP, "cap - 1 types and a chip");
  assert.equal(bc.chips.get("more:f:b/big.rs").hidden, 7);
  assert.equal(bc.rep.get("b:29"), "more:f:b/big.rs");
  const pinned = cut(bt, new Set(["c:b", "f:b/big.rs"]), { protect: ["b:29"] });
  assert.equal(pinned.rep.get("b:29"), "b:29", "a protected type takes a slot inside the cap");
  assert.equal(pinned.children.get("f:b/big.rs").length, CAP, "and the file still shows cap boxes");
});

test("edges: lifted to boxes, merged with counts, internal counted, hubs stubbed", () => {
  const D = workspace();
  const X = index(D);
  const tree = buildTree(D.types, X);
  const c = cut(tree, new Set(), {});
  const L = lift(D.edges, c.rep, { canHub: (id) => !!tree.get(id)?.leaf });
  assert.equal(L.edges.length, 7, "every other crate → crate0, once");
  assert.ok(L.edges.every((e) => e.to === "c:crate0" && e.count === 80 && e.cross));
  assert.equal(L.internal.get("c:crate0"), 80 + 79);
  assert.equal(L.hubs.size, 0, "groups are never hubs");

  const open = new Set([...tree.nodes.values()].filter((n) => tree.isGroup(n.id)).map((n) => n.id));
  const full = cut(tree, open, {});
  const F = lift(D.edges, full.rep, { canHub: (id) => !!tree.get(id)?.leaf });
  assert.ok(F.hubs.has("crate0:0"));
  assert.ok(F.edges.filter((e) => e.to === "crate0:0").every((e) => e.stub), "edges into the hub are stubs");
  assert.ok(F.edges.filter((e) => e.to !== "crate0:0").every((e) => !e.stub));
});

test("layout: nested ELK graph, boxes inside their containers, routes end on borders", async () => {
  const D = workspace();
  const X = index(D);
  const tree = buildTree(D.types, X);
  const open = fillBudget(tree, 60, {});
  const c = cut(tree, open, {});
  const L = lift(D.edges, c.rep, {});
  const graph = elkGraph(c, L.edges, { size: () => ({ width: 100, height: 30 }), header: () => 80 });
  const pos = await layout(new ELK(), graph);
  for (const id of [...c.leaves, ...c.containers]) assert.ok(pos.has(id), id);
  const parentOf = parents(c);
  for (const [id, p] of parentOf) {
    if (p === "root") continue;
    const b = pos.get(id), q = pos.get(p);
    assert.ok(b.x >= q.x && b.y >= q.y && b.x + b.w <= q.x + q.w + 0.5 && b.y + b.h <= q.y + q.h + 0.5, `${id} inside ${p}`);
  }
  const e = L.edges.find((x) => !x.stub);
  const pts = route(parentOf, pos, e.from, e.to);
  const onBorder = (b, [x, y]) => Math.min(Math.abs(x - b.x), Math.abs(x - b.x - b.w), Math.abs(y - b.y), Math.abs(y - b.y - b.h)) < 0.5;
  assert.ok(onBorder(pos.get(e.from), pts[0]) && onBorder(pos.get(e.to), pts.at(-1)));
});

test("hash: at, filters and crates round-trip; old focus/open hashes still decode", () => {
  const D = { types: [type("norma", 1, "Key", "norma/src/key.rs:1"), type("other", 2, "Key", "other/src/key.rs:1"),
    type("norma", 3, "Quote", "norma/src/quote.rs:1"), type("norma", 4, "Price", "norma/src/bus/price.rs:9")],
  edges: [], findings: [], smells: [], prims: [] };
  const X = index(D);
  const dec = (h) => decodeHash(h, X.find, X.crates);
  const enc = (patch) => encodeHash({ ...initial(X.crates), ...patch }, X.nameOf, X.crates);

  const t = dec("#at=t:norma::Key&depth=2&private=1&crates=norma");
  assert.deepEqual([t.at, t.focus, t.depth, t.selected], [{ kind: "t", id: "norma:1" }, "norma:1", 2, "norma:1"]);
  assert.deepEqual(t.f, { private: true });
  assert.deepEqual([...t.crates], ["norma"]);
  assert.equal(enc(t), "at=t:norma%3A%3AKey&depth=2&private=1&crates=norma".replace(/%3A/g, ":"));

  const f = dec("#at=f:norma/bus/key.rs");
  assert.deepEqual(f.at, { kind: "f", id: "norma/bus/key.rs" });
  assert.deepEqual([...f.open], ["c:norma", "d:norma/bus", "f:norma/bus/key.rs"]);
  assert.equal(enc(f), "at=f:norma/bus/key.rs");
  assert.deepEqual(openChain({ kind: "f", id: "norma/key.rs" }), ["c:norma", "f:norma/key.rs"]);
  assert.deepEqual(openChain({ kind: "c", id: "other" }), ["c:other"]);

  const c = dec("#at=c:other");
  assert.deepEqual(c.at, { kind: "c", id: "other" });
  assert.equal(enc(c), "at=c:other");

  assert.equal(enc(dec("#at=w")), "", "the workspace is the empty hash");
  assert.equal(enc(initial(X.crates)), "", "no filter narrows the view: no crates=");

  const old = dec("#focus=Quote&depth=3&tab=enums&budget=80");
  assert.deepEqual([old.focus, old.depth, old.tab, old.budget], ["norma:3", 3, "enums", 80]);

  const bad = dec("#at=w&crates=norma,ghost");
  assert.deepEqual(bad.unknown, ["ghost"]);
  assert.deepEqual([...bad.crates], ["norma"]);
  assert.deepEqual(dec("#at=t:Nope").unknown, ["t:Nope"]);
  assert.deepEqual(dec("#at=zz").unknown, ["zz"]);
});

test("legibility: the auto budget never exceeds the cap at which labels stay at 11 px", () => {
  const sizes = [[300, 200], [640, 480], [900, 700], [1100, 900], [1400, 1000], [1920, 1200], [3840, 2160]];
  for (const [w, h] of sizes) {
    const cap = legibleCap(w, h);
    assert.ok(autoBudget(w, h) <= cap, `${w}x${h}: auto ${autoBudget(w, h)} over cap ${cap}`);
    assert.ok(cap >= 5);
  }
  assert.equal(legibleCap(300, 200), 9, "a small canvas gets few boxes");
  assert.ok(legibleCap(1920, 1200) > legibleCap(1100, 900), "a larger canvas can show more");
  assert.equal(autoBudget(300, 200), 9, "the 20-box floor gives way to legibility");
  assert.ok(legibleCap(1000, 800, { width: 240, height: 76 }) < legibleCap(1000, 800), "bigger boxes, fewer of them");
});
