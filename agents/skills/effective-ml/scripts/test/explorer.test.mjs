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
const { decodeHash, encodeHash, initial, openChain, autoBudget, legibleCap, legibleBudget, MIN_LABEL_PX, LABEL_PX } = await import(new URL("explorer/state.mjs", A));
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

  assert.equal(enc(dec("#at=w")), "at=w", "the workspace is at=w");
  assert.equal(enc(initial(X.crates)), "at=w", "a fresh page starts at the workspace, with no filter params");

  const old = dec("#focus=Quote&depth=3&tab=enums&budget=80");
  assert.deepEqual([old.focus, old.depth, old.budget], ["norma:3", 3, 80]);
  assert.equal(enc(old), "at=t:Quote&depth=3&budget=80", "a focus is the type's ego");
  assert.equal(dec("#tab=enums").at, undefined, "an old tab= hash lands on the workspace: no at");
  assert.equal(enc(dec("#tab=prims")), "at=w");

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

// ---- channels (step 8a): pure parts of the composition view ----------------------------------------------------
const CH = await import(new URL("explorer/channels.mjs", A));
const TV = await import(new URL("explorer/views/types.mjs", A));
const await_scene = await import(new URL("explorer/scene.mjs", A));

test("channels: fill class, glyph, strip cells, reach scale, footers, guard mix, same-concept links", () => {
  assert.equal(CH.guardClass("open"), "guard-open");
  assert.equal(CH.guardClass("sealed"), "guard-sealed");
  assert.equal(CH.guardClass(null), "guard-neutral", "enums and aliases are neutral");
  assert.equal(CH.guardClass("weird"), "guard-neutral");
  assert.deepEqual(["struct", "enum", "alias", "trait"].map(CH.kindGlyph), ["S", "E", "=", ""]);
  assert.equal(CH.fieldClass("bool"), "fk-bool");
  assert.equal(CH.fieldClass("nope"), "fk-other");

  const fields = Array.from({ length: 30 }, (_, i) => ({ kind: "prim", pub: i === 0, cross: i === 1 }));
  const strip = CH.stripCells(fields);
  assert.equal(strip.cells.length, 24, "cells are capped");
  assert.equal(strip.more, 6);
  assert.equal(strip.cells[0].pub, true);
  assert.equal(strip.cells[1].cross, true);
  assert.deepEqual(CH.stripCells([]), { cells: [], more: 0 });

  assert.equal(CH.reachScale(0, 10), 1);
  assert.equal(CH.reachScale(10, 10), 1.35, "the most reached type is the top of the range");
  assert.equal(CH.reachScale(40, 10), 1.35, "clamped");
  assert.ok(Math.abs(CH.reachScale(1, 4) - (1 + 0.35 * 0.5)) < 1e-12, "sqrt: a quarter of the reach is half the growth");
  assert.ok(CH.reachScale(2, 10) < CH.reachScale(5, 10) && CH.reachScale(5, 10) < CH.reachScale(10, 10));

  assert.deepEqual(CH.footer({ strip }), { height: 12, width: 12 + 24 * 8 + 26 });
  assert.deepEqual(CH.footer({ mix: { total: 1 } }), { height: 7, width: 0 });
  assert.deepEqual(CH.footer({}), { height: 0, width: 0 });

  const mix = CH.mixOf({ types: { a: { guard: "open", openInv: true }, b: { guard: "sealed" }, c: { guard: null } } }, ["a", "b", "c", "zz"]);
  assert.deepEqual(mix, { open: 1, mixed: 0, private: 0, sealed: 1, neutral: 2, inv: 1, total: 4 });

  const links = CH.dupLinks({ dups: { names: [{ name: "Key", ids: ["b", "a", "c"] }], pairs: [{ a: "a", b: "b", jaccard: 0.8 }, { a: "c", b: "a", jaccard: 0.7 }] } });
  assert.deepEqual(links.map((l) => l.id).sort(), ["dup:a|b", "dup:a|c", "dup:b|c"], "each pair once");
  assert.equal(CH.reachCount({ reach: { d1: { types: ["x"], fns: 2 } } }), 3);
  assert.equal(CH.maxReach([{ id: "a" }, { id: "b" }], { types: { a: { reach: { d1: { types: [], fns: 4 } } } } }), 4);
});

test("channels: the CSS carries the same guard fills as the code", () => {
  const css = readFileSync(new URL("explorer.css", A), "utf8");
  for (const [g, colour] of Object.entries(CH.GUARD)) assert.match(css, new RegExp(`--g-${g}: ${colour};`), g);
});

const channelData = () => {
  const D = {
    types: [type("norma", 1, "Key", "norma/src/key.rs:1", { invariants: ["Invariant: id is set."] }),
      type("norma", 2, "Feed", "norma/src/feed.rs:1"), type("other", 3, "Key", "other/src/key.rs:1")],
    edges: [{ from: "norma:2", to: "norma:1", via: "field", label: "key" }],
    findings: [{ owner: "norma:1", severity: "should", principle: "S1", verdict: "accept", where: { file: "norma/src/key.rs", line: 1 } }],
    smells: [{ owner: "norma:1", id: "S4", what: "Key: pub fields of bare type: id: u64", file: "norma/src/key.rs", line: 1 }],
    prims: [], crates: ["norma", "other"],
  };
  const fk = (kind, pub = true, cross = false) => ({ name: "x", kind, pub, cross });
  D.types[0].fields = [{ name: "id", ty: "u64", vis: "pub", refs: [], prims: ["u64"] }, { name: "fee", ty: "Option<f64>", vis: "private", refs: [], prims: ["f64"] }];
  D.metrics = {
    types: {
      "norma:1": { crate: "norma", guard: "open", openInv: true, fieldKinds: [fk("prim"), fk("option", false, true)],
        reach: { d1: { types: ["norma:2"], fns: 1 }, d2: { types: [], fns: 0 }, d3: { types: [], fns: 0 } } },
      "norma:2": { crate: "norma", guard: "mixed", openInv: false, fieldKinds: [], reach: { d1: { types: [], fns: 0 } } },
      "other:3": { crate: "other", guard: "sealed", openInv: false, fieldKinds: [], reach: { d1: { types: [], fns: 0 } } },
    },
    crates: {}, coupling: [], prims: { rows: [] },
    dups: { names: [{ name: "Key", ids: ["norma:1", "other:3"] }], pairs: [] },
  };
  return D;
};

test("types view: a type box says its guard, invariant, glyph, reach and strip; a closed file says its guard mix", () => {
  const D = channelData();
  const X = index(D);
  const tree = TV.build(X, D.types).tree;
  const L = { hubs: new Set(), indeg: new Map(), internal: new Map() };
  const info = TV.leaf(X, tree, "norma:1", L);
  assert.equal(info.glyph, "S");
  assert.ok(info.cls.includes("guard-open") && info.cls.includes("inv"), info.cls.join(" "));
  assert.ok(info.cls.includes("sev-should"), "border = the live finding");
  assert.ok(!info.cls.some((c) => c === "smell"), "smell leads never draw a border");
  assert.deepEqual(info.strip.cells.map((c) => c.kind), ["prim", "option"]);
  assert.equal(info.scale, 1.35, "one reach item against a maximum of two: the top of the range");
  assert.equal(TV.leaf(X, tree, "norma:2", L).scale, 1, "a type nothing uses has no growth");
  assert.equal(TV.leaf(X, tree, "other:3", L).glyph, "S");

  const file = tree.ancestors("norma:1")[0];
  const mix = TV.closed(X, tree, file, L);
  assert.equal(mix.mix.total, 1, "norma/key.rs holds only Key");
  assert.equal(mix.mix.open, 1);
  assert.deepEqual(TV.links(X).map((l) => l.id), ["dup:norma:1|other:3"]);
});

test("panel: field rows take their kind colour; S1/S4 leads sit in a Leads list; one legend on the composition tab", () => {
  const D = channelData();
  const X = index(D);
  const els = { detail: { innerHTML: "" }, findings: { innerHTML: "" }, legend: { innerHTML: "" } };
  const P = createPanel(X, els);
  P.showType(X.byId.get("norma:1"), { where: "", hidden: 0, depth: 1, focused: false });
  const html = els.detail.innerHTML;
  assert.match(html, /class="mono fld fk-prim named"/, "id is named by the S4 lead");
  assert.match(html, /class="mono fld fk-option"/, "fee is coloured, not named");
  assert.match(html, /<details class="leads"><summary>Leads \(1\)<\/summary>/);
  assert.doesNotMatch(html, /Smells \(leads|Click a box/, "no smell paragraph, no prose hint");

  P.legend("types");
  assert.match(els.legend.innerHTML, /lg-sw guard-open/);
  assert.match(els.legend.innerHTML, /lg-sw hatch/);
  P.legend("enums");
  assert.equal(els.legend.innerHTML, "", "other tabs draw no legend");
});

test("legibility is measured: a layout whose fit scale is under 11/12 shrinks until it reaches it", () => {
  const min = MIN_LABEL_PX / LABEL_PX;
  assert.equal(legibleBudget(63, 0.95), 63, "already legible: nothing changes");
  assert.equal(legibleBudget(63, min), 63);
  const shrunk = legibleBudget(63, 0.6);
  assert.ok(shrunk < 63 && shrunk >= 5, `shrunk to ${shrunk}`);
  // Shrinking to the budget it returns puts the layout's scale back at or above the legible scale.
  assert.ok(0.6 * Math.sqrt(63 / shrunk) >= min - 1e-9, "the layout grows with the square root of its boxes");
  assert.equal(legibleBudget(6, 0.01), 5, "never below five");
  assert.equal(legibleBudget(63, null), 63);
});

test("legibility at real canvas sizes: the auto budget never exceeds the cap, and the cap shrinks for small windows", () => {
  // The page's canvas at 1600x1000 and 1280x760 windows (header and side panel taken off).
  for (const [w, h] of [[1220, 915], [880, 600], [1120, 680]]) {
    const cap = legibleCap(w, h);
    assert.ok(autoBudget(w, h) <= cap, `${w}x${h}`);
    assert.ok(cap >= 5);
  }
  assert.ok(legibleCap(880, 600) < legibleCap(1220, 915));
});

test("same-concept links are straight between the two box borders, never routed through the containers", () => {
  const SC = await_scene;
  const view = { info: new Map(), edges: [], children: new Map([["root", ["g"]], ["g", ["a", "b"]]]),
    links: [{ id: "dup:a|b", from: "a", to: "b" }] };
  const pos = new Map([["g", { x: 0, y: 0, w: 400, h: 300 }], ["a", { x: 20, y: 40, w: 100, h: 40 }], ["b", { x: 260, y: 200, w: 100, h: 40 }]]);
  const { edges } = SC.toScene(view, pos);
  const dup = edges.find((e) => e.cls.includes("dup"));
  assert.ok(dup, "the link is drawn");
  assert.equal(dup.points.length, 2, "two points: no container centres in between");
  const [p, q] = dup.points;
  // a's centre (70,60) toward b's centre (310,220) leaves a's bottom edge at (100,80); b is entered at (280,200).
  assert.deepEqual(p, [100, 80]);
  assert.deepEqual(q, [280, 200]);
  // A link to a box that is not on screen is not drawn.
  const hidden = SC.toScene({ ...view, links: [{ id: "dup:a|z", from: "a", to: "z" }] }, pos).edges.filter((e) => e.cls.includes("dup"));
  assert.equal(hidden.length, 0);
});

// ---- altitudes (step 8b): the crate DAG and the type ego --------------------------------------------------------
const CR = await import(new URL("explorer/views/crates.mjs", A));
const EG = await import(new URL("explorer/views/ego.mjs", A));

const crateData = (names) => {
  const types = [], tm = {};
  names.forEach((c, i) => {
    for (let k = 0; k <= i; k++) {
      const id = `${c}:${k}`;
      types.push({ id, crate: c, name: `T${k}`, kind: "struct", vis: "pub", invariants: [] });
      tm[id] = { crate: c, guard: k % 2 ? "open" : "sealed", openInv: k === 0, fieldKinds: [{ kind: "prim" }, { kind: "branded" }] };
    }
  });
  const crates = Object.fromEntries(names.map((c, i) => [c, { types: i + 1, layer: i % 3 }]));
  return { types, metrics: { types: tm, crates, coupling: [
    { from: names[1], to: names[0], count: 3, vendor: false },
    { from: names[2], to: names[0], count: 1, vendor: true },
    { from: names[2], to: "external", count: 9, vendor: false },
  ] } };
};

test("crate view: at most ten boxes (the largest kept), mix and kinds per crate, one edge per pair, vendor leaks tagged", () => {
  const names = Array.from({ length: 12 }, (_, i) => `c${String(i).padStart(2, "0")}`);
  const D = crateData(names);
  const { nodes, hidden } = CR.crateNodes(D);
  assert.equal(nodes.length, 10);
  assert.equal(hidden, 2, "the two smallest are left out");
  assert.ok(!nodes.some((n) => n.crate === "c00") && !nodes.some((n) => n.crate === "c01"));
  const last = nodes.find((n) => n.crate === "c11");
  assert.equal(last.types, 12);
  assert.equal(last.mix.total, 12);
  assert.equal(last.mix.open + last.mix.sealed + last.mix.neutral, 12, "every type is in one guard class");
  assert.equal(last.mix.inv, 1, "the one type with an open invariant");
  assert.deepEqual(last.kinds.map((k) => k.k).sort(), ["branded", "prim"]);
  const view = CR.crateView(D);
  assert.equal(view.info.size, 10);
  assert.deepEqual(view.children.get("root").length, 10);
  assert.equal(view.edges.some((x) => x.to === "crate:external"), false, "a crate outside the view has no box, so no edge");
});

test("crate view: edges point dependant to dependency; the ELK graph reverses them so foundations sit in the first layer", () => {
  const D = crateData(["alpha", "beta", "gamma"]);
  const view = CR.crateView(D);
  const beta = view.edges.find((e) => e.from === "crate:beta" && e.to === "crate:alpha");
  assert.equal(beta.count, 3);
  const vendor = view.edges.find((e) => e.from === "crate:gamma" && e.to === "crate:alpha");
  assert.deepEqual(vendor.vias, ["vendor"], "vendor leaks are tagged");
  const g = CR.crateGraph(view, () => ({ width: 100, height: 60 }));
  assert.equal(g.layoutOptions["elk.direction"], "UP");
  const reversed = g.edges.find((e) => e.id === beta.id);
  assert.deepEqual([reversed.sources, reversed.targets], [["crate:alpha"], ["crate:beta"]]);
  assert.equal(g.children.length, 3);
});

const egoData = () => {
  const types = [
    type("norma", "Core", "Core", "norma/src/core.rs:1", { invariants: ["Invariant: x."] }),
    type("norma", "Up1", "Up1", "norma/src/up.rs:1"),
    type("norma", "Up2", "Up2", "norma/src/up.rs:2"),
    type("app", "Down1", "Down1", "app/src/down.rs:1"),
    type("app", "Down2", "Down2", "app/src/down.rs:2"),
  ];
  const edges = [
    { from: "norma:Up1", to: "norma:Core", via: "field", label: "core" },
    { from: "norma:Up2", to: "norma:Up1", via: "field", label: "up" },
    { from: "norma:Core", to: "app:Down1", via: "field", label: "down" },
    { from: "app:Down1", to: "app:Down2", via: "field", label: "next" },
  ];
  const uses = [{ from: "norma::make", to: "norma:Core", via: "ret" }, { from: "norma::use", to: "norma:Core", via: "param" },
    { from: "norma::use", to: "app:Down1", via: "param" }];
  return { types, edges, uses, findings: [], smells: [], prims: [], crates: ["norma", "app"] };
};

test("ego view: the type at the centre, holders left by depth, held types right, fns as one chip per column", () => {
  const D = egoData();
  const X = index(D);
  const S = EG.egoScene(D, X, "norma:Core", 2);
  const at = (id) => S.boxes.find((b) => b.id === id);
  assert.equal(at("norma:Core").x, 0, "centre");
  assert.ok(at("norma:Up1").x < 0 && at("norma:Up2").x < at("norma:Up1").x, "holders stand left, deeper ones further");
  assert.ok(at("app:Down1").x > 0 && at("app:Down2").x > at("app:Down1").x, "held types stand right");
  assert.equal(at("norma:Core").cls.includes("centre"), true);
  assert.equal(at("norma:Core").title.endsWith("◆"), true, "an invariant mark");
  // Depth 1 stops at the first ring.
  const one = EG.egoScene(D, X, "norma:Core", 1);
  assert.equal(one.boxes.some((b) => b.id === "norma:Up2"), false);
  assert.equal(one.boxes.some((b) => b.id === "app:Down2"), false);
  // fns: one chip for the centre's own uses, one per column that has fns.
  const fns = S.boxes.filter((b) => b.cls.includes("fns"));
  assert.ok(fns.some((b) => b.title === "2 fns" && b.x === 0), "two fns take or return Core");
  assert.ok(fns.some((b) => b.title === "1 fn" && b.x > 0), "fn using Down1 in its column");
  // Edges leave one box side and enter the next; none is drawn to a box not on screen.
  const e = S.edges.find((x) => x.from === "norma:Up1" && x.to === "norma:Core");
  assert.equal(e.points.length, 2);
  assert.ok(e.points[0][0] < e.points[1][0], "from the holder's right side to the centre's left");
});

test("ego view: more than the cap in a column is shown as '+n in crate' chips", () => {
  const types = [type("norma", "Core", "Core", "norma/src/core.rs:1")];
  const edges = [];
  for (let k = 0; k < 14; k++) {
    types.push(type("app", `H${k}`, `H${k}`, `app/src/h.rs:${k}`));
    edges.push({ from: `app:H${k}`, to: "norma:Core", via: "field", label: "h" });
  }
  const D = { types, edges, uses: [], findings: [], smells: [], prims: [], crates: ["norma", "app"] };
  const X = index(D);
  const S = EG.egoScene(D, X, "norma:Core", 1, { cap: 12 });
  const left = S.boxes.filter((b) => b.depth === -1 && b.kind === "type");
  assert.equal(left.length, 12);
  const chip = S.boxes.find((b) => b.kind === "chip" && b.title === "+2 in app");
  assert.ok(chip, "the two left over are a chip");
  // A column never runs off the screen by more than its own height.
  const ys = S.boxes.filter((b) => b.depth === -1).map((b) => b.y);
  assert.ok(Math.max(...ys) - Math.min(...ys) < (12 + 1) * (EG.EGO.boxH + EG.EGO.gap) + 1);
});

// ---- charts and the crate scorecard (step 9a) ------------------------------------------------------------------
const CH2 = await import(new URL("explorer/charts.mjs", A));

test("charts: the primitive matrix is rows by fan-in and columns by crate; the crate view keeps one column", () => {
  const prims = { rows: [
    { prim: "f64", total: 9, byCrate: { norma: { fields: 6, meanings: 4, keys: ["price", "qty"] }, app: { fields: 3, meanings: 2, keys: ["fee_bps"] } } },
    { prim: "u8", total: 0, byCrate: {} },
    { prim: "bool", total: 2, byCrate: { app: { fields: 2, meanings: 2, keys: ["open", "ready"] } } },
  ] };
  const all = CH2.primMatrix(prims, ["app", "norma"]);
  assert.deepEqual(all.map((r) => r.prim), ["f64", "bool"], "rows with no field are left out");
  assert.deepEqual(all[0].cells.map((c) => [c.crate, c.fields]), [["app", 3], ["norma", 6]]);
  assert.deepEqual(all[1].cells.map((c) => c.fields), [2, 0], "a crate without the primitive is a zero cell");
  const one = CH2.primMatrix(prims, ["app", "norma"], "norma");
  assert.deepEqual(one[0].cells.map((c) => c.crate), ["norma"]);
  assert.deepEqual(one.map((r) => r.prim), ["f64"]);
  assert.deepEqual(one[0].cells[0].keys, ["price", "qty"], "keys carry unit suffixes when the fields had them");
});

test("charts: the enum strip sorts by wildcard matches, then variants; hand-written lists become letters", () => {
  const ex = (variants, sites, nonExhaustive = false) => ({ variants, wildcardSites: Array(sites).fill("x:1"), nonExhaustive });
  const types = {
    "n:1": { crate: "n", exhaust: ex(3, 0), lists: ["Display", "FromStr"] },
    "n:2": { crate: "n", exhaust: ex(5, 2, true), lists: ["as_str", "ALL", "Serialize"] },
    "n:3": { crate: "n", exhaust: ex(9, 2), lists: [] },
    "n:4": { crate: "m", exhaust: ex(2, 1), lists: [] },
    "n:5": { crate: "n", exhaust: null, lists: [] },
  };
  const nameOf = (id) => `E${id.slice(2)}`;
  const { rows, more } = CH2.enumRows(types, nameOf);
  assert.deepEqual(rows.map((r) => r.id), ["n:3", "n:2", "n:4", "n:1"], "2 sites first, then more variants; 1 site after; then 0");
  assert.equal(more, 0);
  assert.deepEqual(rows[1].lists, ["as_str", "ALL", "Serialize"]);
  assert.equal(rows[1].nonExhaustive, true);
  assert.deepEqual(CH2.enumRows(types, nameOf, "m").rows.map((r) => r.id), ["n:4"]);
  assert.equal(CH2.LIST_CHIPS.as_str, "s");
});

test("scorecard: every crate as a row of bars and numbers; the crate view shows its own row; no sentences", () => {
  const D = crateData(["alpha", "beta"]);
  const X = index({ ...D, types: [], edges: [], findings: [], smells: [], prims: [], crates: ["alpha", "beta"] });
  X.D.metrics.crates = { alpha: { types: 1, guardMix: { open: 1, mixed: 0, private: 0, sealed: 0 }, unbranded: 0.5, aliased: null, wildcards: 2, layer: 0 },
    beta: { types: 2, guardMix: { open: 0, mixed: 0, private: 0, sealed: 2 }, unbranded: 0, aliased: 0.25, wildcards: 0, layer: 1 } };
  const els = { detail: { innerHTML: "" }, findings: { innerHTML: "" }, legend: { innerHTML: "" } };
  const P = createPanel(X, els);
  P.showHint();
  assert.equal((els.detail.innerHTML.match(/<tr data-at=/g) ?? []).length, 2);
  assert.match(els.detail.innerHTML, /<td class="num">50%<\/td>/);
  assert.match(els.detail.innerHTML, /<td class="num">–<\/td>/, "a missing share is a dash");
  P.showHint("beta");
  assert.equal((els.detail.innerHTML.match(/<tr data-at=/g) ?? []).length, 1);
  assert.doesNotMatch(els.detail.innerHTML, /<p|sentence|hint/);
});

test("regression: a cut's child lists are copies; adding stub boxes under the root leaves the tree alone and the next cut runs (layout crash at small budgets)", () => {
  const D = workspace();
  const tree = buildTree(D.types, index(D));
  const open = new Set(["c:crate0", "c:crate1", ...tree.nodes.keys()].filter((id) => tree.isGroup(id)));
  for (const cap of [6, 24]) {
    const c = cut(tree, open, { cap });
    const rootKids = tree.get(tree.root).children.slice();
    c.children.get(tree.root).push("stub:crate9"); // what the crate view does with its neighbour stubs
    assert.deepEqual(tree.get(tree.root).children, rootKids, `cap ${cap}: the tree's root children are unchanged`);
    assert.doesNotThrow(() => cut(tree, open, { cap }), `cap ${cap}: the next cut walks only real nodes`);
    assert.equal(cut(tree, open, { cap }).size, c.size);
  }
});

test("crate counts are the types a reader can see under the filters, the same count the crate frame shows", () => {
  const D = crateData(["alpha", "beta"]);
  const all = CR.crateNodes(D).nodes.map((n) => [n.crate, n.types]);
  assert.deepEqual(all, [["alpha", 1], ["beta", 2]]);
  const hidden = CR.crateNodes(D, 10, (t) => t.name !== "T0").nodes.map((n) => [n.crate, n.types]);
  assert.deepEqual(hidden, [["alpha", 0], ["beta", 1]], "T0 is hidden in each crate, so it is not counted");
  assert.equal(CR.crateNodes(D, 10, (t) => t.name !== "T0").nodes[0].mix.total, 0);
});

test("a file's view keeps the links that touch its own boxes", async () => {
  const { touching } = await import(new URL("explorer/edges.mjs", A));
  const inside = (id) => id.startsWith("f:x") || id === "x:1";
  const edges = [{ from: "x:1", to: "y:1" }, { from: "y:1", to: "z:1" }, { from: "f:xfile", to: "z:2" }];
  assert.deepEqual(touching(edges, inside), [{ from: "x:1", to: "y:1" }, { from: "f:xfile", to: "z:2" }]);
});

test("twins: a type's twins are the types that state its concept, most alike first; crate pairs count them", async () => {
  const CHN = await import(new URL("explorer/channels.mjs", A));
  const metrics = { types: { "a:1": { crate: "a" }, "a:2": { crate: "a" }, "b:1": { crate: "b" }, "b:2": { crate: "b" } },
    dups: { names: [{ name: "Key", ids: ["a:1", "b:1"] }], pairs: [{ a: "a:1", b: "b:2", jaccard: 0.8 }, { a: "a:2", b: "b:1", jaccard: 0.5 }] } };
  // A shared name counts as the closest match (null jaccard sorts as 1); a struct overlap sorts by its score.
  assert.deepEqual(CHN.twinsOf(metrics, "a:1"), [{ id: "b:1", jaccard: null }, { id: "b:2", jaccard: 0.8 }]);
  assert.deepEqual(CHN.twinsOf(metrics, "b:1").map((t) => t.id), ["a:1", "a:2"]);
  assert.deepEqual(CHN.twinsOf(metrics, "zz"), []);
  assert.deepEqual(CHN.twinsOf(null, "a:1"), []);
  const crates = CHN.twinCrates(metrics);
  assert.deepEqual(crates, [{ a: "a", b: "b", count: 3 }], "three twin pairs between a and b, each counted once");
});

test("twin crates are found without a prior lookup (the view calls them cold)", async () => {
  const CHN = await import(new URL("explorer/channels.mjs", A));
  const metrics = { types: { "a:1": { crate: "a" }, "b:1": { crate: "b" } }, dups: { names: [{ name: "Key", ids: ["a:1", "b:1"] }] } };
  assert.deepEqual(CHN.twinCrates(metrics), [{ a: "a", b: "b", count: 1 }]);
});

test("ego view: a type with a twin off screen gets the ⧉ mark and one dashed stub for the twin", () => {
  const base = egoData();
  const D = { ...base, metrics: { types: {}, dups: { names: [{ name: "Core", ids: ["norma:Core", "other:Twin"] }], pairs: [] } } };
  const X = index(D);
  const S = EG.egoScene(D, X, "norma:Core", 1);
  const centre = S.boxes.find((b) => b.id === "norma:Core");
  assert.ok(centre.title.endsWith("⧉"), "the centre says it has a twin");
  assert.match(centre.tip, /same concept in .*same name/);
  const stubs = S.boxes.filter((b) => b.id === "twin:other:Twin");
  assert.equal(stubs.length, 1, "one stub for the twin");
  assert.equal(stubs[0].cls.includes("twin-stub"), true);
  const links = S.edges.filter((e) => e.to === "twin:other:Twin");
  assert.equal(links.length, 1, "one dashed link to it");
  assert.deepEqual(links[0].cls, ["twin"]);
});
