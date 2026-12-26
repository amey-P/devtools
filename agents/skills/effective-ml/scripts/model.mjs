#!/usr/bin/env node
// Extract the type map and embed Rust source from local rustdoc spans.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { die, isLib, metadata, parseArgs, pathIds, readJson, renderPath, renderTy, renderVis, writeJson } from "./lib.mjs";

const TOOL = "model";
const SUPPORTED_FORMATS = new Set([56, 57, 58, 59, 60, 61]);
const args = parseArgs(process.argv.slice(2));
if (!args.out || !(args.crate || args["rustdoc-json"])) {
  die(TOOL, "usage: model.mjs --crate NAME [--manifest-path PATH] --out FILE | --rustdoc-json FILE [--source-root DIR] --out FILE");
}
const { doc, root, crateRoot, prefix } = args["rustdoc-json"]
  ? { doc: readJson(args["rustdoc-json"]), root: resolve(args["source-root"] ?? ".") }
  : build(args.crate, args["manifest-path"]);
if (!SUPPORTED_FORMATS.has(doc.format_version) && !process.env.EFFECTIVE_ML_ANY_FORMAT) {
  die(TOOL, `rustdoc format_version ${doc.format_version} has not been tested (expected ${[...SUPPORTED_FORMATS].join(", ")})`);
}
writeJson(args.out, extract(doc, sourceReader(root, crateRoot, prefix)));

function build(crate, manifest) {
  const m = manifest ? ["--manifest-path", resolve(manifest)] : [];
  const meta = metadata(m);
  const pkg = meta.packages.find((p) => p.name === crate);
  const lib = pkg?.targets.find(isLib);
  if (!lib) die(TOOL, `no library target for '${crate}'`);
  try {
    execFileSync("cargo", ["rustdoc", "--locked", "-p", crate, "--lib", ...m, "--",
      "-Zunstable-options", "--output-format", "json", "--document-private-items"],
    { env: { ...process.env, RUSTC_BOOTSTRAP: "1" }, stdio: ["ignore", "ignore", "pipe"] });
  } catch (e) {
    die(TOOL, `cargo rustdoc --locked failed:\n${e.stderr?.toString().trim() || e.message}`);
  }
  const out = join(meta.target_directory, "doc", `${lib.name.replace(/-/g, "_")}.json`);
  if (!existsSync(out)) die(TOOL, `rustdoc JSON not found at ${out}`);
  const doc = readJson(out);
  const crateRoot = dirname(pkg.manifest_path);
  const crateSpan = doc.index[doc.root]?.span?.filename;
  // Rustdoc emits paths relative to its working directory. Match the root module span to Cargo's known source
  // path to distinguish workspace-relative spans from package-relative spans.
  const prefix = crateSpan && !isAbsolute(crateSpan) && resolve(crateRoot, crateSpan) === lib.src_path ? crateRoot : meta.workspace_root;
  return { doc, root: meta.workspace_root, crateRoot, prefix };
}

function sourceReader(root, crateRoot, prefix = root) {
  const roots = [root, crateRoot].filter(Boolean).map((dir) => realpathSync(dir));
  const cache = new Map();
  const within = (dir, path) => {
    const rel = relative(dir, path);
    return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
  };
  const linesOf = (path) => {
    if (!cache.has(path)) {
      let lines = null;
      try {
        const file = realpathSync(path);
        if (file.endsWith(".rs") && roots.some((dir) => within(dir, file)) && statSync(file).isFile()) {
          lines = readFileSync(file, "utf8").split(/\r?\n/);
        }
      } catch { /* remapped, generated, or no longer on disk */ }
      cache.set(path, lines);
    }
    return cache.get(path);
  };
  return (span) => {
    if (!span?.filename) return { at: null, source: null };
    const { filename, begin: [start, col], end: [end, endCol] } = span;
    const path = resolve(prefix, filename);
    const at = `${within(root, path) ? relative(root, path) : filename}:${start}`;
    const lines = linesOf(path);
    if (!lines || ![start, col, end, endCol].every((n) => Number.isInteger(n) && n > 0) || start > end || end > lines.length) return { at, source: null };
    // rustdoc columns are one-based Unicode character positions, with an exclusive end.
    const first = Array.from(lines[start - 1]);
    const last = start === end ? first : Array.from(lines[end - 1]);
    if (col > first.length + 1 || endCol > last.length + 1 || (end === start && col >= endCol)) return { at, source: null };
    const source = start === end ? first.slice(col - 1, endCol - 1).join("")
      : [first.slice(col - 1).join(""), ...lines.slice(start, end - 1), last.slice(0, endCol - 1).join("")].join("\n");
    // Remove indentation before the item's starting column, but preserve indentation inside its body.
    const indent = first.slice(0, col - 1).join("");
    return { at, source: /^\s+$/.test(indent) ? source.split("\n").map((line, i) => i && line.startsWith(indent) ? line.slice(indent.length) : line).join("\n") : source };
  };
}

function extract(doc, sourceOf) {
  const { index, paths } = doc;
  const crate = index[doc.root].name;
  const types = [], impls = [];
  const ref = (id) => index[id]?.crate_id === 0 ? { id: String(id) } : paths[id]?.path ? { path: paths[id].path.join("::") } : null;
  const modulePaths = new Map();
  const walk = (id, path) => {
    const items = index[id]?.inner?.module?.items;
    if (!items || modulePaths.has(String(id))) return;
    modulePaths.set(String(id), path);
    for (const child of items) {
      const item = index[child];
      if (!item?.name || item.crate_id !== 0) continue;
      if (item.inner?.module) walk(child, [...path, item.name]);
      else modulePaths.set(String(child), [...path, item.name]);
    }
  };
  walk(doc.root, [crate]);
  const fullPath = (id) => (paths[id]?.path ?? modulePaths.get(id) ?? [crate, index[id].name]).join("::");
  const member = (id, pos) => {
    const field = index[id];
    return { name: pos == null ? field?.name : String(pos), ty: field?.inner.struct_field };
  };
  const fieldsOf = (shape) => {
    if (shape?.tuple) return shape.tuple.map(member);
    return (shape?.plain?.fields ?? shape?.struct?.fields ?? []).map((id) => member(id));
  };
  for (const [id, it] of Object.entries(index)) {
    if (it.crate_id !== 0 || !it.inner) continue;
    const [kind, item] = Object.entries(it.inner)[0];
    if (kind === "impl") {
      if (item.is_synthetic || item.blanket_impl) continue;
      const owner = item.for.resolved_path && ref(item.for.resolved_path.id);
      const trait = item.trait && ref(item.trait.id);
      if (!owner?.id && !trait?.id) continue;
      const derived = (it.attrs ?? []).some((a) => JSON.stringify(a).includes("automatically_derived"));
      const traitName = item.trait && renderPath(item.trait);
      const subject = renderTy(item.for);
      const label = `${item.is_unsafe ? "unsafe " : ""}impl ${traitName ? `${item.is_negative ? "!" : ""}${traitName} for ` : ""}${subject}`;
      impls.push({ owner, trait, traitName, label, derived, negative: item.is_negative, ...(derived ? {} : sourceOf(it.span)) });
      continue;
    }
    if (!["struct", "enum", "union", "type_alias", "trait"].includes(kind)) continue;
    const path = fullPath(id);
    const vis = renderVis(it.visibility, "::" + path.split("::").slice(1, -1).join("::"));
    const decl = `${vis === "private" ? "" : vis + " "}${kind === "type_alias" ? "type" : kind} ${it.name}`;
    const relations = [];
    const add = (ty, via, label) => {
      for (const id of pathIds(ty)) {
        const to = ref(id);
        if (to) relations.push({ to, via, label });
      }
    };
    let signature = decl;
    const tuple = (fields) => `(${fields.map((f) => f.ty ? renderTy(f.ty) : "…").join(", ")})`;
    const named = (fields) => fields.map((f) => `${f.name}: ${renderTy(f.ty)}`);
    const block = (items) => ` {\n${items.map((s) => `    ${s},\n`).join("")}}`;
    if (kind === "struct" || kind === "union") {
      const fs = kind === "union" ? item.fields.map((id) => member(id)) : fieldsOf(item.kind);
      for (const f of fs) add(f.ty, "field", item.kind?.tuple ? `.${f.name}` : f.name);
      signature += item.kind === "unit" ? ";" : item.kind?.tuple ? `${tuple(fs)};` : block(named(fs));
    } else if (kind === "enum") {
      signature += block(item.variants.map((vid) => {
        const v = index[vid];
        const shape = v.inner.variant.kind;
        const fs = fieldsOf(shape);
        for (const f of fs) add(f.ty, "variant", `${v.name}.${f.name}`);
        return v.name + (shape?.tuple ? tuple(fs) : shape?.struct ? ` { ${named(fs).join(", ")} }` : "");
      }));
    } else if (kind === "type_alias") {
      add(item.type, "alias", "alias of");
      signature += ` = ${renderTy(item.type)};`;
    }
    types.push({ id, name: it.name, path, kind: kind === "type_alias" ? "alias" : kind, signature, relations, ...sourceOf(it.span) });
  }
  return { crate, types, impls };
}
