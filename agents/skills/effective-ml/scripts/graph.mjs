#!/usr/bin/env node
// graph.mjs: model.json → an interactive explorer for people and a text fact sheet for agents.
//
//   node graph.mjs <model.json>... --out <dir> [--smells smells.jsonl] [--findings final.json] [--before old-model.json,...] [--vendor <crate>]
//
// Several models (one per crate) make one workspace view: types are keyed by crate, and a field whose type
// lives in another crate in view becomes an edge between the crates.
//
// Writes <dir>/explorer.html (one offline file: D3, ELK, the page modules under assets/explorer/ and the data
// inlined; each crate ⊃ folder ⊃ file ⊃ type nests, and a node budget decides how deep it opens) and
// <dir>/facts.md (type table, composition edges, enum states, primitive fan-in). --smells and --findings
// overlay leads and findings on their types; --before marks types added, removed or changed since that model.
// --vendor names the crate that wraps a vendor SDK: edges into it from other crates count as vendor coupling.
// The page and facts.md carry the metrics (assets/explorer/metrics.mjs) and the param/ret "uses" edges.
// Open a view with explorer.html#focus=Order&depth=2&tab=enums or #open=c:norma,f:norma/bus/key.rs&budget=80.

import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { die, parseArgs, readJson, readJsonl, writeText, BARE } from "./lib.mjs";
import { buildTree } from "../assets/explorer/tree.mjs";
import { computeMetrics } from "../assets/explorer/metrics.mjs";

const TOOL = "graph";
const USES = new Set(["param", "ret"]); // fn → type edges: kept in the payload as "uses", not drawn as layout edges
const ASSETS = new URL("../assets/", import.meta.url);
const args = parseArgs(process.argv.slice(2));
if (!args._.length || !args.out) {
  die(TOOL, "usage: graph.mjs <model.json>... --out <dir> [--smells F.jsonl] [--findings final.json] [--before old-model.json,...]");
}

const opt = (p, read) => (p ? (existsSync(p) ? read(p) : die(TOOL, `no such file: ${p}`)) : null);
const model = combine(args._.map((p) => opt(p, readJson)));
const smells = opt(args.smells, readJsonl) ?? [];
const findings = opt(args.findings, readJson)?.findings ?? [];
const before = args.before ? combine(args.before.split(",").map((p) => opt(p, readJson))) : null;
const multi = model.crates.length > 1;
const metrics = computeMetrics(model, smells, { vendor: args.vendor ?? null });

const byName = new Map();
for (const t of model.types) (byName.get(t.name) ?? byName.set(t.name, []).get(t.name)).push(t);
const isType = new Set(model.types.map((t) => t.id));
const typeEdges = dedupeEdges(model.edges.filter((e) => isType.has(e.from) && isType.has(e.to)));
const prims = primitiveFanIn();

writeText(join(args.out, "facts.md"), facts() + "\n" + metricsFacts());
writeText(join(args.out, "explorer.html"), explorer());

/**
 * Merges per-crate models: crates are labelled by cargo package (`norma-py`), ids become `<package>:<id>`, and
 * `ext` paths that name a type in view become edges. Paths keep the lib name (`_norma::Key`), so `lib` is the key
 * for resolving them.
 */
function combine(models) {
  const types = [], edges = [];
  for (const m of models) {
    const pkg = m.package ?? m.crate;
    const key = (id) => `${pkg}:${id}`;
    const fix = (f) => ({ ...f, refs: (f.refs ?? []).map(key) });
    for (const t of m.types) {
      types.push({ ...t, id: key(t.id), crate: pkg, lib: m.crate, refs: t.refs?.map(key), fields: t.fields.map(fix),
        variants: t.variants.map((v) => ({ ...v, fields: v.fields.map(fix) })) });
    }
    // A fn's path is already unique (its lib name leads), so only type ids are keyed.
    for (const e of m.edges) edges.push({ ...e, from: USES.has(e.via) ? e.from : key(e.from), to: key(e.to) });
  }
  // Re-exports make the path in a dependent crate differ from the defining one; lib + name is the fallback.
  const byPath = new Map(types.map((t) => [t.path, t.id]));
  const byCrateName = new Map();
  for (const t of types) { const k = `${t.lib}::${t.name}`; byCrateName.set(k, byCrateName.has(k) ? null : t.id); }
  const resolve = (p) => byPath.get(p) ?? byCrateName.get(`${p.split("::")[0]}::${p.split("::").pop()}`);
  for (const t of types) {
    const add = (paths, via, label) => { for (const p of paths ?? []) { const to = resolve(p); if (to && to !== t.id) edges.push({ from: t.id, to, via, label, cross: true }); } };
    for (const f of t.fields) add(f.ext, "field", f.name);
    for (const v of t.variants) for (const f of v.fields) add(f.ext, "variant", v.name);
    add(t.ext, "alias", "=");
  }
  const crates = models.map((m) => m.package ?? m.crate);
  return { crate: crates.join(" + "), crates, types, edges };
}

/** One edge per (from, to, via), labels joined: `Order -field-> Money` once, labelled `limit`. */
function dedupeEdges(edges) {
  const m = new Map();
  for (const e of edges) {
    const k = `${e.from}|${e.to}|${e.via}`;
    if (!m.has(k)) m.set(k, { from: e.from, to: e.to, via: e.via, cross: !!e.cross, labels: [] });
    if (e.label && !m.get(k).labels.includes(e.label)) m.get(k).labels.push(e.label);
  }
  return [...m.values()].map(({ labels, ...e }) => ({ ...e, label: labels.join(", ") }));
}

/** Each bare primitive (directly or through an alias) → every field that holds it. Fan-in = shared meaning. */
function primitiveFanIn() {
  const aliases = model.types.filter((t) => t.kind === "alias");
  // Error types hold messages, not domain values: their Strings are not shared meaning.
  const isError = (t) => /Error$/.test(t.name) || t.impls.includes("Error") || t.derives.includes("Error");
  const uses = new Map(); // prim → [{via, at, owner}]
  const add = (p, via, at, owner) => { if (!uses.has(p)) uses.set(p, []); uses.get(p).push({ via, at, owner }); };
  for (const t of model.types) {
    if (t.kind === "alias" || isError(t)) continue;
    const fields = [...t.fields.map((f) => [f, `${t.name}.${f.name}`]),
      ...t.variants.flatMap((v) => v.fields.map((f) => [f, `${t.name}::${v.name}.${f.name}`]))];
    for (const [f, at] of fields) {
      for (const p of f.prims) if (BARE.has(p)) add(p, null, at, t.id);
      for (const a of aliases) {
        const holds = a.crate === t.crate ? new RegExp(`\\b${a.name}\\b`).test(f.ty) : (f.ext ?? []).includes(a.path);
        if (holds) for (const p of a.prims ?? []) if (BARE.has(p)) add(p, a.id, at, t.id);
      }
    }
  }
  return [...uses].sort((a, b) => b[1].length - a[1].length).map(([prim, list]) => ({ prim, uses: list }));
}

/** The type a finding or smell is about: a type named by `hint`, else the nearest type above file:line. */
function ownerOf(file, line, hint) {
  const name = hint?.split("::")[0]?.replace(/<.*$/, "");
  const sameFile = (t) => t.at && (file.endsWith(t.at.replace(/:\d+$/, "")) || t.at.replace(/:\d+$/, "").endsWith(file));
  const named = byName.get(name) ?? [];
  if (named.length) return (named.find(sameFile) ?? named[0]).id;
  let best = null;
  for (const t of model.types) {
    if (!t.at) continue;
    const f = t.at.replace(/:\d+$/, "");
    const l = Number(t.at.split(":").pop());
    if (!(file.endsWith(f) || f.endsWith(file)) || l > line) continue;
    if (!best || l > best.l) best = { id: t.id, l };
  }
  return best?.id ?? null;
}

function diffTypes() {
  if (!before) return null;
  const sig = (t) => JSON.stringify([t.kind, t.vis, t.target, t.fields.map((f) => [f.name, f.ty, f.vis]),
    t.variants.map((v) => [v.name, v.fields.map((f) => f.ty)]), t.ctors.map((c) => [c.name, c.ret, c.params.map((p) => p.ty)]),
    t.derives, t.impls, t.invariants]);
  const old = new Map(before.types.map((t) => [t.path, t]));
  const status = {};
  for (const t of model.types) status[t.id] = !old.has(t.path) ? "added" : sig(old.get(t.path)) !== sig(t) ? "changed" : "same";
  const now = new Set(model.types.map((t) => t.path));
  const removed = before.types.filter((t) => !now.has(t.path)).map((t) => ({ ...t, id: `removed:${t.id}` }));
  for (const t of removed) status[t.id] = "removed";
  return { status, removed };
}

function explorer() {
  const diff = diffTypes();
  const data = {
    crate: model.crate,
    crates: model.crates,
    types: [...model.types, ...(diff?.removed ?? [])].map(({ methods = [], attrs, ...t }) => ({ ...t, methods: methods.map((m) => m.name) })),
    edges: typeEdges,
    prims,
    smells: smells.map((s) => ({ ...s, owner: ownerOf(s.file, s.line, s.what.match(/^[A-Za-z_][\w:]*/)?.[0]) })),
    findings: findings.map((f) => ({ ...f, owner: ownerOf(f.where.file, f.where.line, f.where.type) })),
    diff: diff && diff.status,
    uses: model.edges.filter((e) => USES.has(e.via)).map(({ from, to, via, label }) => ({ from, to, via, label })),
    metrics,
  };
  const asset = (f) => readFileSync(new URL(f, ASSETS), "utf8");
  const inline = (text) => text.replace(/<\/script/gi, "<\\/script");
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${multi ? "workspace" : model.crate} · data model</title>
<style>${asset("explorer.css")}</style></head>
<body>
<header>
  <nav id="crumbs" aria-label="where you are"></nav><span id="count"></span>
  <div id="search-box"><input id="search" placeholder="Find (/)" autocomplete="off"><ul id="matches"></ul></div>
  <details id="crates-pop"><summary title="Crates and filters">crates · filters</summary>
    <div class="pop">
      <div id="crates"></div>
      <div id="filters">
        <label><input type="checkbox" data-f="private"> private</label>
        <label><input type="checkbox" data-f="struct" checked> struct</label>
        <label><input type="checkbox" data-f="enum" checked> enum</label>
        <label><input type="checkbox" data-f="alias" checked> alias</label>
        <label><input type="checkbox" data-f="flagged"> findings only</label>
      </div>
      <button id="reset" title="Clear the filters and go to the workspace">Reset</button>
    </div>
  </details>
  <span class="grow"></span>
  <div id="budget-box" title="How many boxes the view may hold before it closes groups"><label>boxes <input id="budget" type="range" min="5" max="250" step="5"></label><span id="budget-n"></span><button data-act="auto">auto</button></div>
  <button id="fit" title="Fit to screen (f)">Fit</button>
</header>
<main><div id="stage"><svg id="canvas"></svg><div id="empty"></div><div id="notice" hidden></div><svg id="minimap"></svg></div>
<aside><section id="legend-box"><div id="legend"></div></section><section id="charts" hidden><div class="chart-head"><b>primitives</b><span class="lg"><span>fields</span></span></div><div id="chart-prims"></div><div class="chart-head"><b>enum matches</b><span class="lg"><i class="lg-tick"></i>variant<i class="lg-dotw"></i>match<b>[</b>open<b>D F s S A</b>impls</span></div><div id="chart-enums"></div></section><section id="detail"></section><section id="findings"></section></aside></main>
<script id="data" type="application/json">${json}</script>
<script>${inline(asset("vendor/d3.min.js"))}</script>
<script>${inline(asset("vendor/elk.bundled.cjs"))}</script>
<script type="importmap">${JSON.stringify({ imports: modules() })}</script>
<script type="module">import "em/main";</script>
</body></html>
`;
}

/** Every page module as `em/<name>` → a data: URL, its relative imports rewritten to `em/` specifiers, so the
 *  page stays one offline file of real ES modules. */
function modules() {
  const dir = fileURLToPath(new URL("explorer/", ASSETS));
  const out = {};
  const walk = (sub) => {
    for (const f of readdirSync(join(dir, sub), { withFileTypes: true })) {
      const rel = sub ? `${sub}/${f.name}` : f.name;
      if (f.isDirectory()) { walk(rel); continue; }
      if (!f.name.endsWith(".mjs")) continue;
      const src = readFileSync(join(dir, rel), "utf8").replace(/(from\s+|import\s+)"(\.{1,2}\/[^"]+)\.mjs"/g,
        (_, kw, spec) => `${kw}"em/${posix.normalize(posix.join(posix.dirname(rel), spec))}"`);
      const name = `em/${rel.replace(/\.mjs$/, "")}`;
      out[name] = `data:text/javascript;base64,${Buffer.from(`${src}\n//# sourceURL=${name}.mjs\n`).toString("base64")}`;
    }
  };
  walk("");
  return out;
}

function facts() {
  const name = new Map(model.types.map((t) => [t.id, multi ? `${t.crate}::${t.name}` : t.name]));
  const row = (t) => {
    const pub = t.fields.filter((f) => f.vis === "pub").length;
    const ctor = t.ctors.map((c) => `${c.name}→${c.ret.startsWith("Result") ? "Result" : c.ret.startsWith("Option") ? "Option" : "Self"}`).join(", ");
    const shape = t.kind === "struct" ? `${pub}/${t.fields.length}` : t.kind === "enum" ? `${t.variants.length} variants` : t.target;
    return `| \`${t.name}\` |${multi ? ` ${t.crate} |` : ""} ${t.kind} ${t.vis} | ${shape} | ${ctor || "—"} | ${t.invariants.length ? "doc" : "—"} | ${[...t.derives, ...t.impls].join(" ") || "—"} | ${t.at ?? ""} |`;
  };
  const payload = (v) => v.fields.map((f) => (/^\d+$/.test(f.name) ? f.ty : `${f.name}: ${f.ty}`)).join(", ");
  // The same crate ⊃ folder ⊃ file tree the explorer nests, so agents and people navigate one map.
  const tree = buildTree(model.types);
  const layoutLines = [];
  const order = new Map();
  const walk = (id, indent) => {
    for (const c of tree.get(id).children) {
      const n = tree.get(c);
      if (n.kind === "type") { order.set(c, order.size); continue; }
      layoutLines.push(`${"  ".repeat(indent)}- \`${n.label}\` · ${n.size} type${n.size === 1 ? "" : "s"}${n.kind === "file" ? `: ${n.children.map((t) => tree.get(t).label).join(", ")}` : ""}`);
      walk(c, indent + 1);
    }
  };
  walk(tree.root, 0);
  const ordered = [...model.types].sort((a, b) => (order.get(a.id) ?? 1e9) - (order.get(b.id) ?? 1e9));
  return [
    `# Data model: \`${model.crate}\``, "",
    `${model.types.length} types. pub fields = pub/all. Invariant "doc" = the doc comment states one.`, "",
    "## Layout (crate / folder / file: types in source order)", "",
    ...layoutLines, "",
    "## Types (in layout order)", "",
    `| Type |${multi ? " Crate |" : ""} Kind | pub fields / shape | Constructors | Invariant | Derives + impls | Where |`,
    `|---|${multi ? "---|" : ""}---|---|---|---|---|---|`,
    ...ordered.map(row), "",
    "## Composition (A → B: A holds B)", "",
    ...typeEdges.map((e) => `- \`${name.get(e.from)}\` → \`${name.get(e.to)}\` (${e.via}${e.label && e.label !== "=" ? `: ${e.label}` : ""}${e.cross ? ", across crates" : ""})`), "",
    "## Enum states", "",
    ...model.types.filter((t) => t.kind === "enum")
      .map((t) => `- \`${t.name}\`: ${t.variants.map((v) => (v.fields.length ? `${v.name}(${payload(v)})` : v.name)).join(" · ")}`), "",
    "## Bare primitives and who shares them (fan-in > 1: one primitive, several meanings)", "",
    ...prims.map(({ prim, uses }) => `- \`${prim}\` · ${uses.length}: ${uses.map((u) => (u.via ? `${u.at} (via ${name.get(u.via)})` : u.at)).join(", ")}`), "",
  ].join("\n");
}

/** The Metrics section of facts.md: crate scorecard, the tag-bit leaders, invariant risks, primitives, same
 *  concepts, enums with wildcard sites and coupling. Numbers only; definitions are in references/explorer-design.md. */
function metricsFacts() {
  const shown = new Map(model.types.map((t) => [t.id, multi ? `${t.crate}::${t.name}` : t.name]));
  const pct = (x) => (x == null ? "—" : `${Math.round(x * 100)}%`);
  const M = metrics.types;
  const guard = (t) => M[t.id].guard ?? "—";
  const crateRows = Object.entries(metrics.crates).map(([c, k]) =>
    `| \`${c}\` | ${k.types} | ${k.guardMix.open} · ${k.guardMix.mixed} · ${k.guardMix.private} · ${k.guardMix.sealed} | ${pct(k.openInvShare)} | ${pct(k.unbranded)} | ${pct(k.aliased)} | ${k.wildcards} | ${k.dupNames} | ${k.errorTypes} | ${k.layer} |`);
  const tagged = model.types.filter((t) => M[t.id].tagBits > 0).sort((a, b) => M[b.id].tagBits - M[a.id].tagBits).slice(0, 10);
  const risky = model.types.filter((t) => M[t.id].openInv);
  const prims = metrics.prims.rows.map((r) => {
    const units = Object.entries(r.units).map(([u, n]) => `${u}×${n}`).join(" ");
    const per = Object.entries(r.byCrate).map(([c, v]) => `${c} ${v.fields}`).join(", ");
    return `- \`${r.prim}\` · ${r.total} fields · ${r.meanings} meanings${units ? ` · units ${units}` : ""} · ${per}`;
  });
  const enums = model.types.filter((t) => M[t.id].exhaust).map((t) => {
    const e = M[t.id].exhaust;
    const sites = e.wildcardSites.length ? e.wildcardSites.join(", ") : "none";
    return `- \`${shown.get(t.id)}\`: ${e.variants} variants · wildcard sites: ${sites}${e.nonExhaustive ? " · #[non_exhaustive]" : ""}${M[t.id].lists.length ? ` · hand-written: ${M[t.id].lists.join(" ")}` : ""}`;
  });
  return [
    "## Metrics", "",
    "### Crates", "",
    "| Crate | Types | Guard open · mixed · private · sealed | Invariant at risk | Unbranded fields | Aliased fields | Wildcard sites | Same-name types | Error types | Layer |",
    "|---|---|---|---|---|---|---|---|---|---|",
    ...crateRows, "",
    "Layer 0 depends on no other crate in view. Unbranded = bool and bare primitive fields (or an Option of one) over all fields; aliased = fields typed by an alias of a primitive. Error types excluded.", "",
    "### Most state bits (tagBits: bool and Option count 1, a fieldless enum log2 of its variants)", "",
    ...tagged.map((t) => `- \`${shown.get(t.id)}\` · ${M[t.id].tagBits.toFixed(1)} bits · guard ${guard(t)}${M[t.id].openInv ? " · invariant at risk" : ""}`), "",
    "### Invariant at risk (a stated invariant the type can be built to break)", "",
    ...(risky.length ? risky.map((t) => `- \`${shown.get(t.id)}\`: ${t.invariants[0]}`) : ["none"]), "",
    "### Primitives (fields holding a bare primitive, directly or via an alias)", "",
    ...(prims.length ? prims : ["none"]), "",
    "### Same concept in more than one place", "",
    ...(metrics.dups.names.length ? metrics.dups.names.map((d) => `- same name \`${d.name}\`: ${d.ids.map((id) => shown.get(id) ?? id).join(", ")}`) : ["- same name: none"]),
    ...(metrics.dups.pairs.length ? metrics.dups.pairs.map((p) => `- same fields: \`${shown.get(p.a) ?? p.a}\` ~ \`${shown.get(p.b) ?? p.b}\` (Jaccard ${p.jaccard.toFixed(2)})`) : ["- same fields: none"]), "",
    "### Enums", "",
    ...(enums.length ? enums : ["none"]), "",
    "### Coupling (edges between crates)", "",
    ...(metrics.coupling.length ? metrics.coupling.map((c) => `- \`${c.from}\` → \`${c.to}\`: ${c.count}${c.vendor ? " · vendor leak" : ""}`) : ["none"]), "",
  ].join("\n");
}
