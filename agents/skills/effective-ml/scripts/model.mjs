#!/usr/bin/env node
// model.mjs: one crate's data model as plain facts, from rustdoc JSON.
//
//   node model.mjs --crate <name> [--manifest-path <Cargo.toml>] --out <model.json>
//   node model.mjs --rustdoc-json <file> [--package <name>] --out <model.json>   (reuse an existing rustdoc JSON)
//
// Builds rustdoc JSON on stable with RUSTC_BOOTSTRAP=1, private items included. Exit 2 on a build failure or
// an unsupported rustdoc format_version (set EFFECTIVE_ML_ANY_FORMAT=1 to try anyway).

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  die, parseArgs, readJson, writeJson, renderTy, renderVis, pathIds, primitivesIn, attrSource, attrName, INVARIANT_RE, LAW_RE,
} from "./lib.mjs";

const TOOL = "model";
const SUPPORTED_FORMATS = new Set([56, 57, 58, 59, 60, 61]);
// Traits whose impls say something about a type's interface (I2). Others (Borrow, Into, Any…) are noise.
const MEANINGFUL = new Set([
  "Debug", "Display", "FromStr", "Clone", "Copy", "PartialEq", "Eq", "PartialOrd", "Ord", "Hash", "Default",
  "From", "TryFrom", "Serialize", "Deserialize", "Error", "AsRef", "Deref", "DerefMut", "Add", "Sub", "Mul",
  "Div", "Neg", "AddAssign", "SubAssign", "Sum", "Iterator", "IntoIterator", "Send", "Sync",
]);

const args = parseArgs(process.argv.slice(2));
if (!args.out || !(args.crate || args["rustdoc-json"])) {
  die(TOOL, "usage: model.mjs --crate <name> [--manifest-path P] --out <model.json> | --rustdoc-json F --out <model.json>");
}

const built = args["rustdoc-json"] ? { path: args["rustdoc-json"], package: args.package } : build(args.crate, args["manifest-path"]);
const doc = readJson(built.path);
if (!SUPPORTED_FORMATS.has(doc.format_version) && !process.env.EFFECTIVE_ML_ANY_FORMAT) {
  die(TOOL, `rustdoc format_version ${doc.format_version} is not in the tested set ` +
    `{${[...SUPPORTED_FORMATS].join(",")}}; check the extraction, then add it to SUPPORTED_FORMATS`);
}
writeJson(args.out, extract(doc, built.package));

function build(crate, manifest) {
  const m = manifest ? ["--manifest-path", manifest] : [];
  const meta = JSON.parse(execFileSync("cargo", ["metadata", "--format-version", "1", "--no-deps", ...m], {
    encoding: "utf8", maxBuffer: 1 << 28,
  }));
  const pkg = meta.packages.find((p) => p.name === crate);
  if (!pkg) die(TOOL, `no package '${crate}' in this workspace`);
  const lib = pkg.targets.find((t) => t.kind.some((k) => k === "lib" || k === "rlib" || k === "cdylib"));
  if (!lib) die(TOOL, `package '${crate}' has no lib target`);
  try {
    execFileSync("cargo", ["rustdoc", "-p", crate, "--lib", ...m, "--",
      "-Zunstable-options", "--output-format", "json", "--document-private-items"],
    { env: { ...process.env, RUSTC_BOOTSTRAP: "1" }, stdio: ["ignore", "ignore", "pipe"] });
  } catch (e) {
    die(TOOL, `cargo rustdoc failed:\n${e.stderr?.toString().slice(-4000)}`);
  }
  const out = join(meta.target_directory, "doc", `${lib.name.replace(/-/g, "_")}.json`);
  if (!existsSync(out)) die(TOOL, `rustdoc JSON not found at ${out}`);
  return { path: out, package: pkg.name };
}

/** `pkg` is the cargo package name (`norma-py` when the lib is `_norma`); the rustdoc crate name stays `crate`. */
function extract(doc, pkg) {
  const { index, paths } = doc;
  const local = (id) => index[id] && index[id].crate_id === 0;
  const fullPath = (id) => (paths[id]?.path ?? [index[id]?.name ?? `#${id}`]).join("::");
  const where = (it) => it.span ? `${it.span.filename}:${it.span.begin[0]}` : null;
  const invariantLines = (docs) => (docs ?? "").split("\n").map((l) => l.trim()).filter((l) => INVARIANT_RE.test(l));
  const lawLines = (docs) => (docs ?? "").split("\n").map((l) => l.trim()).filter((l) => LAW_RE.test(l));

  // Types from other crates, by full path, so a workspace graph can link crates (std and deps never match).
  const extern = (t) => [...new Set(pathIds(t).filter((id) => !local(id) && paths[id]?.path).map((id) => paths[id].path.join("::")))];
  const modOf = (id) => "::" + (paths[id]?.path ?? []).slice(1, -1).join("::");
  const field = (fid, owner) => {
    const f = index[fid];
    const t = f.inner.struct_field;
    return { name: f.name, ty: renderTy(t), vis: renderVis(f.visibility, modOf(owner)), refs: pathIds(t).filter(local).map(String),
      ext: extern(t), prims: primitivesIn(t), invariants: invariantLines(f.docs), at: where(f) };
  };
  const fieldsOf = (kind, owner) => {
    if (kind === "unit" || kind === "plain" || kind == null) return [];
    if (kind.plain) return kind.plain.fields.map((f) => field(f, owner));
    if (kind.tuple) return kind.tuple.map((fid, i) => (fid == null ? { name: String(i), ty: "<stripped>", vis: "private", refs: [], prims: [], invariants: [] }
      : { ...field(fid, owner), name: String(i) }));
    if (kind.struct) return kind.struct.fields.map((f) => field(f, owner));
    return [];
  };

  const fn = (id, owner) => {
    const it = index[id];
    const { sig } = it.inner.function;
    const params = sig.inputs.map(([name, t]) => ({ name, ty: renderTy(t), prims: primitivesIn(t),
      refs: pathIds(t).filter(local).map(String) }));
    const selfKind = params[0]?.name === "self" ? params[0].ty : null;
    return { id: String(id), owner: owner ?? null, name: it.name, path: owner ? `${owner}::${it.name}` : fullPath(id), vis: renderVis(it.visibility, owner ? null : modOf(id)),
      params: selfKind ? params.slice(1) : params, self: selfKind, ret: renderTy(sig.output),
      retRefs: pathIds(sig.output).filter(local).map(String),
      laws: lawLines(it.docs), at: where(it) };
  };

  const types = [];
  const fns = [];
  for (const [id, it] of Object.entries(index)) {
    if (it.crate_id !== 0 || !it.inner) continue;
    const [kind] = Object.keys(it.inner);
    if (kind === "function" && paths[id]) fns.push(fn(id)); // free function (methods come from impls)
    if (!["struct", "enum", "type_alias"].includes(kind)) continue;

    const attrs = (it.attrs ?? []).map(attrSource);
    const t = {
      id, name: it.name, path: fullPath(id), kind: kind === "type_alias" ? "alias" : kind, vis: renderVis(it.visibility, modOf(id)),
      at: where(it), attrs, nonExhaustive: attrs.some((a) => attrName(a) === "non_exhaustive"),
      mustUse: attrs.some((a) => attrName(a) === "must_use"), doc: (it.docs ?? "").split("\n")[0],
      invariants: invariantLines(it.docs), laws: lawLines(it.docs),
      fields: [], variants: [], derives: [], impls: [], ctors: [], methods: [], consts: [],
    };
    if (kind === "type_alias") {
      t.target = renderTy(it.inner.type_alias.type);
      t.refs = pathIds(it.inner.type_alias.type).filter(local).map(String);
      t.ext = extern(it.inner.type_alias.type);
      t.prims = primitivesIn(it.inner.type_alias.type);
    }
    if (kind === "struct") t.fields = fieldsOf(it.inner.struct.kind, id);
    if (kind === "enum") {
      t.variants = it.inner.enum.variants.map((vid) => ({
        name: index[vid].name, fields: fieldsOf(index[vid].inner.variant.kind, id).map((f) => ({ ...f, vis: renderVis(it.visibility) })), at: where(index[vid]),
      }));
    }
    for (const iid of it.inner[kind].impls ?? []) {
      const imp = index[iid]?.inner?.impl;
      if (!imp || imp.is_synthetic || imp.blanket_impl) continue;
      for (const mid of imp.items) if (index[mid]?.inner?.assoc_const) t.consts.push(index[mid].name);
      if (imp.trait) {
        const name = imp.trait.path.split("::").pop();
        const derived = (index[iid].attrs ?? []).map(attrSource).some((a) => attrName(a) === "automatically_derived");
        if (name === "StructuralPartialEq") continue;
        if (!MEANINGFUL.has(name) && !local(imp.trait.id)) continue;
        (derived ? t.derives : t.impls).push(name);
        continue;
      }
      for (const mid of imp.items) {
        if (!index[mid]?.inner?.function) continue;
        const m = fn(mid, t.path);
        const constructs = !m.self && /^(Self|Option<Self>|Result<Self(, .*)?>)$/.test(m.ret.replace(it.name, "Self"));
        (constructs ? t.ctors : t.methods).push(m);
        fns.push(m);
      }
    }
    types.push(t);
  }

  // A method can also appear as a free item in `paths`; keep the copy that knows its owner type.
  const fnById = new Map();
  for (const f of fns) if (!fnById.has(f.id) || f.owner) fnById.set(f.id, f);
  const uniqueFns = [...fnById.values()];

  const byId = new Map(types.map((t) => [t.id, t]));
  const edges = [];
  for (const t of types) {
    const add = (to, via, label) => { if (byId.has(to) && to !== t.id) edges.push({ from: t.id, to, via, label }); };
    for (const f of t.fields) for (const r of f.refs) add(r, "field", f.name);
    for (const v of t.variants) for (const f of v.fields) for (const r of f.refs) add(r, "variant", v.name);
    for (const r of t.refs ?? []) add(r, "alias", "=");
  }
  for (const f of uniqueFns) for (const p of f.params) for (const r of p.refs) if (byId.has(r)) edges.push({ from: f.path, to: r, via: "param", label: p.name });
  for (const f of uniqueFns) for (const r of f.retRefs) if (byId.has(r)) edges.push({ from: f.path, to: r, via: "ret", label: "->" });

  const crate = doc.index[doc.root]?.name;
  return { crate, package: pkg ?? crate, format_version: doc.format_version, types, fns: uniqueFns, edges };
}
