// Unit tests for the explorer's pure modules (assets/explorer/*.mjs): the tree, the disclosure policy that
// keeps the view within its node budget, edge lifting and the ELK graph. Run: node --test scripts/test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const A = new URL("../../assets/", import.meta.url);
const { buildTree, sourceFile } = await import(new URL("explorer/tree.mjs", A));
const { cut, fillBudget, openGroup, reveal, shrink, close, CAP } = await import(new URL("explorer/disclose.mjs", A));
const { createPanel } = await import(new URL("explorer/panel.mjs", A));
const { lift } = await import(new URL("explorer/edges.mjs", A));
const { elkGraph, layout, parents, route } = await import(new URL("explorer/layout.mjs", A));
const ELK = createRequire(import.meta.url)(new URL("vendor/elk.bundled.cjs", A).pathname);

const type = (crate, id, name, at, extra = {}) => ({ id: `${crate}:${id}`, crate, name, at, kind: "struct", path: `${crate}::${name}`, ...extra });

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
  return { types, edges };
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
  const tree = buildTree(types);
  const crate = tree.get("c:k");
  assert.deepEqual(crate.children.map((c) => tree.get(c).label), ["x", "a/b/c.rs", "lib.rs"], "folders, then files; a/b/c.rs compacted");
  assert.deepEqual(tree.ancestors("k:2"), ["f:k/a/b/c.rs", "c:k"]);
  assert.equal(crate.size, 4);
  assert.equal(tree.get("d:k/x").size, 2);
});

test("disclose: the budget fills breadth-first and is never passed", () => {
  const D = workspace();
  const tree = buildTree(D.types);
  for (const budget of [8, 30, 60, 120]) {
    const open = fillBudget(tree, budget);
    const c = cut(tree, open);
    assert.ok(c.size <= budget, `budget ${budget}: ${c.size}`);
    const depths = [...open].map((g) => tree.get(g).depth);
    if (budget >= 60) assert.ok(tree.get("root").children.every((g) => open.has(g)), "every crate opens before anything deeper");
    assert.ok(Math.max(...depths, 0) - Math.min(...depths, 99) <= 2, "no group runs far ahead of the rest");
  }
  const small = buildTree(D.types.filter((t) => t.crate === "crate1").slice(0, 6));
  const all = fillBudget(small, 60, {});
  assert.equal(cut(small, all, {}).leaves.filter((id) => small.get(id).leaf).length, 6, "a small model opens fully");
});

test("disclose: opening over budget closes least recently touched, never the path in use", () => {
  const D = workspace();
  const tree = buildTree(D.types);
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

test("disclose: reveal, close, shrink, chips", () => {
  const tree = buildTree(workspace().types);
  const r = reveal(tree, new Set(), "crate6:42", 30, {});
  const c = cut(tree, r);
  assert.equal(c.rep.get("crate6:42"), "crate6:42", "the type has its own box");
  assert.ok(c.size <= 30);
  const closed = close(tree, r, "c:crate6");
  assert.ok(![...closed].some((g) => g.includes("crate6")), "closing a crate closes what is inside it");
  const down = shrink(tree, fillBudget(tree, 100), 20);
  assert.ok(cut(tree, down, {}).size <= 20);

  const big = Array.from({ length: CAP + 6 }, (_, i) => type("b", i, `B${i}`, `src/big.rs:${i + 1}`));
  const bt = buildTree(big);
  const bc = cut(bt, new Set(["c:b", "f:b/big.rs"]), {});
  assert.equal(bc.children.get("f:b/big.rs").length, CAP, "cap - 1 types and a chip");
  assert.equal(bc.chips.get("more:f:b/big.rs").hidden, 7);
  assert.equal(bc.rep.get("b:29"), "more:f:b/big.rs");
  const pinned = cut(bt, new Set(["c:b", "f:b/big.rs"]), { protect: ["b:29"] });
  assert.equal(pinned.rep.get("b:29"), "b:29", "a protected type takes a slot inside the cap");
  assert.equal(pinned.children.get("f:b/big.rs").length, CAP, "and the file still shows cap boxes");
});

test("edges: lifted to boxes, merged with counts, hubs stubbed", () => {
  const D = workspace();
  const tree = buildTree(D.types);
  const c = cut(tree, new Set());
  const L = lift(D.edges, c.rep, { canHub: (id) => !!tree.get(id)?.leaf });
  assert.equal(L.length, 7, "every other crate → crate0, once");
  assert.ok(L.every((e) => e.to === "c:crate0" && e.count === 80 && !e.stub), "groups are never hubs");

  const open = new Set([...tree.nodes.values()].filter((n) => tree.isGroup(n.id)).map((n) => n.id));
  const full = cut(tree, open, {});
  const F = lift(D.edges, full.rep, { canHub: (id) => !!tree.get(id)?.leaf });
  assert.ok(F.some((e) => e.to === "crate0:0" && e.stub), "edges into the hub are stubs");
  assert.ok(F.every((e) => (e.to === "crate0:0") === e.stub));
});

test("layout: nested ELK graph, boxes inside their containers, routes end on borders", async () => {
  const D = workspace();
  const tree = buildTree(D.types);
  const open = fillBudget(tree, 60);
  const c = cut(tree, open, {});
  const edges = lift(D.edges, c.rep);
  const graph = elkGraph(c, edges, { size: () => ({ width: 100, height: 30 }), header: () => 80 });
  const pos = await layout(new ELK(), graph);
  for (const id of [...c.leaves, ...c.containers]) assert.ok(pos.has(id), id);
  const parentOf = parents(c);
  for (const [id, p] of parentOf) {
    if (p === "root") continue;
    const b = pos.get(id), q = pos.get(p);
    assert.ok(b.x >= q.x && b.y >= q.y && b.x + b.w <= q.x + q.w + 0.5 && b.y + b.h <= q.y + q.h + 0.5, `${id} inside ${p}`);
  }
  const e = edges.find((x) => !x.stub);
  const pts = route(parentOf, pos, e.from, e.to);
  const onBorder = (b, [x, y]) => Math.min(Math.abs(x - b.x), Math.abs(x - b.x - b.w), Math.abs(y - b.y), Math.abs(y - b.y - b.h)) < 0.5;
  assert.ok(onBorder(pos.get(e.from), pts[0]) && onBorder(pos.get(e.to), pts.at(-1)));
});

test("detail panel shows source before collapsed impls, escapes Rust code, and links neighbors", () => {
  const types = [type("k", 1, "A", "src/lib.rs:1", { source: "struct A(B);" }), type("k", 2, "B", null, { signature: "struct B;" })];
  const el = {};
  const panel = createPanel(el, { types, edges: [{ from: "k:1", to: "k:2", via: "field", label: ".0" }], impls: [
    { owner: "k:1", label: "impl A", at: "src/extra.rs:8", source: "impl A { fn call<T>() {} }" },
    { owner: "k:2", label: "impl B", source: null },
  ] }, buildTree(types));
  panel.show("k:1");
  assert.match(el.innerHTML, /Definition.*struct A\(B\);.*Implementations.*<details>.*impl A.*src\/extra\.rs:8.*&lt;T&gt;/s);
  assert.match(el.innerHTML, /data-go="k:2">k::B/);
  panel.show("k:2");
  assert.match(el.innerHTML, /Source unavailable.*struct B;.*Source unavailable/s);
  assert.match(el.innerHTML, /Incoming relationships.*data-go="k:1">k::A/s);
});
