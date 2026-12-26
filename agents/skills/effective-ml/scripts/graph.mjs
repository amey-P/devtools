#!/usr/bin/env node
// Bundle crate models into a single offline explorer.html.

import { readFileSync, readdirSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { die, parseArgs, readJson, writeText } from "./lib.mjs";

const ASSETS = new URL("../assets/", import.meta.url);
const args = parseArgs(process.argv.slice(2));
if (!args._.length || !args.out) die("graph", "usage: graph.mjs <model.json>... --out DIR [--skipped NAMES]");
const data = combine(args._.map(readJson));
data.skipped = args.skipped;
writeText(join(args.out, "explorer.html"), explorer(data));

function combine(models) {
  const types = [], impls = [], edges = [];
  for (const m of models) {
    for (const t of m.types) types.push({ ...t, crate: m.crate, id: `${m.crate}:${t.id}` });
  }
  const byId = new Set(types.map((t) => t.id));
  const byPath = new Map(types.map((t) => [t.path, t.id]));
  // A dependency may refer to a re-export rather than the defining module. Fall back only to an unambiguous name.
  const byCrateName = new Map();
  for (const t of types) {
    const key = `${t.crate}::${t.name}`;
    byCrateName.set(key, byCrateName.has(key) ? null : t.id);
  }
  const resolve = (crate, ref) => {
    if (ref?.id != null) {
      const id = `${crate}:${ref.id}`;
      return byId.has(id) ? id : null;
    }
    if (!ref?.path) return null;
    const parts = ref.path.split("::");
    return byPath.get(ref.path) ?? byCrateName.get(`${parts[0]}::${parts.at(-1)}`) ?? null;
  };
  const crateOf = new Map(types.map((t) => [t.id, t.crate]));
  const seen = new Set();
  function add(from, to, via, label) {
    if (!from || !to) return;
    const key = JSON.stringify([from, to, via, label]);
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from, to, via, label, cross: crateOf.get(from) !== crateOf.get(to) });
  }
  for (const t of types) {
    for (const e of t.relations) add(t.id, resolve(t.crate, e.to), e.via, e.label);
    delete t.relations;
  }
  for (const m of models) for (const i of m.impls) {
    const owner = resolve(m.crate, i.owner), trait = resolve(m.crate, i.trait);
    if (!owner && !trait) continue;
    impls.push({ ...i, owner, trait });
    if (!i.derived) add(owner, trait, "impl", i.negative ? "negative impl" : "implements");
  }
  return { crates: models.map((m) => m.crate), types, impls, edges };
}

function explorer(data) {
  const asset = (f) => readFileSync(new URL(f, ASSETS), "utf8");
  const inline = (text) => text.replace(/<\/script/gi, "<\\/script");
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Rust type explorer</title><style>${asset("explorer.css")}</style></head>
<body>
<header>
  <strong id="scope">Rust types</strong>
  <div id="search-box"><input id="search" aria-label="Find a type, file, or crate" placeholder="Find a type, file, or crate" autocomplete="off"><ul id="matches"></ul></div>
  <button id="fit">Fit graph</button>
  <p id="skipped" role="status" hidden></p>
</header>
<main>
  <div id="stage"><svg id="canvas" aria-label="Type relationship graph"></svg><p id="status" role="status">Laying out types…</p></div>
  <aside id="detail" aria-label="Type details" tabindex="-1"></aside>
</main>
<footer>Arrows point from a type to what it contains or implements. Dashed arrows are aliases or trait impls.</footer>
<script id="data" type="application/json">${json}</script>
<script>${inline(asset("vendor/d3.min.js"))}</script>
<script>${inline(asset("vendor/elk.bundled.cjs"))}</script>
<script type="importmap">${JSON.stringify({ imports: modules() })}</script>
<script type="module">import "em/main";</script>
</body>
</html>
`;
}

/** Pack each explorer module into a data URL so the page also works from file://. */
function modules() {
  const dir = fileURLToPath(new URL("explorer/", ASSETS));
  return Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith(".mjs")).map((file) => {
    const name = `em/${file.slice(0, -4)}`;
    const src = readFileSync(join(dir, file), "utf8").replace(/from "(\.\/[^"/]+)\.mjs"/g,
      (_, spec) => `from "em/${posix.normalize(spec)}"`);
    return [name, `data:text/javascript;base64,${Buffer.from(`${src}\n//# sourceURL=${file}\n`).toString("base64")}`];
  }));
}
