#!/usr/bin/env node
// graph.mjs: model.json → Mermaid views of the data model.
//
//   node graph.mjs <model.json> --out <dir> [--focus TypeA,TypeB] [--depth 2] [--all]
//
// Writes <dir>/types.mmd, enums.mmd, primitives.mmd and index.md (all three in fences, plus a fact table).
// --focus keeps the named types and their neighbours within --depth edges (default 1). Private types are left
// out unless --all, or unless a focused type reaches them.

import { join } from "node:path";
import { die, parseArgs, readJson, writeText, BARE } from "./lib.mjs";

const TOOL = "graph";
const args = parseArgs(process.argv.slice(2), ["all"]);
const [modelPath] = args._;
if (!modelPath || !args.out) die(TOOL, "usage: graph.mjs <model.json> --out <dir> [--focus A,B] [--depth N] [--all]");

const model = readJson(modelPath);
const keep = selectTypes(model, args.focus?.split(",").map((s) => s.trim()), Number(args.depth ?? 1), args.all);
const types = model.types.filter((t) => keep.has(t.id));
const ids = new Map(types.map((t) => [t.id, mid(t)]));


function selectTypes(model, focus, depth, all) {
  if (!focus) return new Set(model.types.filter((t) => all || t.vis !== "private").map((t) => t.id));
  const byName = new Map(model.types.map((t) => [t.name, t.id]));
  const missing = focus.filter((n) => !byName.has(n));
  if (missing.length) die(TOOL, `--focus: no type named ${missing.join(", ")}`);
  const seen = new Set(focus.map((n) => byName.get(n)));
  let frontier = [...seen];
  for (let d = 0; d < depth; d++) {
    const next = [];
    for (const e of model.edges) {
      for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) {
        if (frontier.includes(a) && model.types.some((t) => t.id === b) && !seen.has(b)) { seen.add(b); next.push(b); }
      }
    }
    frontier = next;
  }
  return seen;
}

/** Mermaid-safe, unique id for a type: its name, suffixed with its id on a clash. */
function mid(t) {
  const clash = model.types.filter((u) => u.name === t.name).length > 1;
  return clash ? `${t.name}_${t.id}` : t.name;
}

// Mermaid's ~generic~ syntax can't nest or hold commas; angle quotes read the same and parse as text.
const esc = (s) => s.replace(/</g, "‹").replace(/>/g, "›").replace(/[{}"]/g, "");
const sigil = (vis) => (vis === "pub" ? "+" : vis === "private" ? "-" : "~");

function classDiagram(types) {
  const out = ["classDiagram", "  direction LR"];
  for (const t of types) {
    const lines = [];
    if (t.kind === "alias") lines.push(`    <<alias ${esc(t.target)}>>`);
    else if (t.kind === "enum") lines.push("    <<enum>>");
    if (t.invariants.length) lines.push("    <<invariant>>");
    for (const f of t.fields) lines.push(`    ${sigil(f.vis)}${esc(f.ty)} ${f.name}`);
    for (const v of t.variants) lines.push(`    ${v.name}(${v.fields.map((f) => esc(f.ty)).join(", ")})`);
    for (const c of t.ctors) lines.push(`    ${sigil(c.vis)}${c.name}(${c.params.map((p) => esc(p.ty)).join(", ")}) ${esc(c.ret)}`);
    out.push(`  class ${ids.get(t.id)} {`, ...lines, "  }");
  }
  const seen = new Set();
  for (const e of model.edges) {
    if (!ids.has(e.from) || !ids.has(e.to)) continue;
    const arrow = e.via === "alias" ? "..>" : "*--";
    const key = `${e.from}${arrow}${e.to}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(`  ${ids.get(e.from)} ${arrow} ${ids.get(e.to)}`);
  }
  return out.join("\n") + "\n";
}

/** One cluster per enum whose variants carry data: which state carries which fields. */
function enumMap(types) {
  const out = ["flowchart LR"];
  for (const t of types.filter((t) => t.kind === "enum")) {
    const id = ids.get(t.id);
    out.push(`  subgraph ${id}_g["${t.name}"]`, "    direction TB");
    for (const v of t.variants) {
      const payload = v.fields.map((f) => `${/^\d+$/.test(f.name) ? "" : f.name + ": "}${f.ty}`).join("<br/>");
      out.push(`    ${id}_${v.name}["<b>${v.name}</b>${payload ? "<br/>" + escHtml(payload) : ""}"]`);
    }
    out.push("  end");
  }
  if (out.length === 1) out.push('  none["no enums in view"]');
  return out.join("\n") + "\n";
}

const escHtml = (s) => s.replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "'").replace(/&lt;br\/&gt;/g, "<br/>");

/** Each bare primitive (directly or through an alias) → every field that holds it. Fan-in = shared meaning. */
function primitiveFanIn(types) {
  const aliasOf = new Map(model.types.filter((t) => t.kind === "alias").map((t) => [t.name, t]));
  const uses = new Map(); // primitive → [{via, at}]
  const add = (prim, via, at) => { if (!uses.has(prim)) uses.set(prim, []); uses.get(prim).push({ via, at }); };
  // Error types hold messages, not domain values: their Strings are not shared meaning.
  const isError = (t) => /Error$/.test(t.name) || t.impls.includes("Error") || t.derives.includes("Error");
  for (const t of types) {
    if (t.kind === "alias" || isError(t)) continue;
    const fields = [...t.fields.map((f) => [f, `${t.name}.${f.name}`]),
      ...t.variants.flatMap((v) => v.fields.map((f) => [f, `${t.name}::${v.name}.${f.name}`]))];
    for (const [f, at] of fields) {
      for (const p of f.prims) if (BARE.has(p)) add(p, null, at);
      for (const [name, a] of aliasOf) if (new RegExp(`\\b${name}\\b`).test(f.ty)) for (const p of a.prims) if (BARE.has(p)) add(p, name, at);
    }
  }
  const out = ["flowchart LR"];
  let n = 0;
  for (const [prim, list] of [...uses].sort((a, b) => b[1].length - a[1].length)) {
    out.push(`  P_${prim}(["${prim} · ${list.length}"])`);
    const aliases = new Set();
    for (const { via, at } of list) {
      if (via && !aliases.has(via)) { aliases.add(via); out.push(`  P_${prim} -.- A_${prim}_${via}{{"type ${via}"}}`); }
      out.push(`  ${via ? `A_${prim}_${via}` : `P_${prim}`} --> F${n++}["${at}"]`);
    }
  }
  if (out.length === 1) out.push('  none["no bare primitives in view"]');
  return out.join("\n") + "\n";
}

function index(types, views) {
  const row = (t) => {
    const pub = t.fields.filter((f) => f.vis === "pub").length;
    const ctor = t.ctors.map((c) => `${c.name}→${c.ret.startsWith("Result") ? "Result" : c.ret.startsWith("Option") ? "Option" : "Self"}`).join(", ");
    return `| \`${t.name}\` | ${t.kind} | ${t.kind === "struct" ? `${pub}/${t.fields.length}` : t.kind === "enum" ? `${t.variants.length} variants` : t.target} | ${ctor || "—"} | ${t.invariants.length ? "doc" : "—"} | ${[...t.derives, ...t.impls].join(" ") || "—"} | ${t.at ?? ""} |`;
  };
  return [
    `# Data model: \`${model.crate}\``, "",
    `${types.length} types in view. Fields: \`+\` pub, \`~\` restricted, \`-\` private. \`<<invariant>>\` = the doc comment states one.`, "",
    "## Types and composition", "", "```mermaid", views.types.trim(), "```", "",
    "## Enum states and their payloads", "", "```mermaid", views.enums.trim(), "```", "",
    "## Bare primitives and who shares them", "", "```mermaid", views.primitives.trim(), "```", "",
    "## Facts", "",
    "| Type | Kind | pub fields / shape | Constructors | Invariant | Derives + impls | Where |",
    "|---|---|---|---|---|---|---|",
    ...types.map(row), "",
  ].join("\n");
}

const views = {
  types: classDiagram(types),
  enums: enumMap(types),
  primitives: primitiveFanIn(types),
};
for (const [name, text] of Object.entries(views)) writeText(join(args.out, `${name}.mmd`), text);
writeText(join(args.out, "index.md"), index(types, views));
