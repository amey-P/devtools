// Shared command-line and rustdoc helpers.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

/** Prints `<tool>: <msg>` to stderr and exits with `code` (2 = bad input or environment). */
export function die(tool, msg, code = 2) {
  process.stderr.write(`${tool}: ${msg}\n`);
  process.exit(code);
}

/** Options in `optional` accept either `--key value` or `--key` (true). */
export function parseArgs(argv, bools = [], optional = []) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { out._.push(a); continue; }
    const key = a.slice(2);
    const hasValue = argv[i + 1] != null && !argv[i + 1].startsWith("--");
    if (bools.includes(key) || (optional.includes(key) && !hasValue)) out[key] = true;
    else out[key] = hasValue ? argv[++i] : undefined;
  }
  return out;
}

export const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

export function writeText(p, text) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
}

export const writeJson = (p, v) => writeText(p, JSON.stringify(v, null, 2) + "\n");

export const isLib = (target) => target.kind.some((k) => ["lib", "rlib", "dylib", "cdylib", "staticlib", "proc-macro"].includes(k));
export const metadata = (args = []) => JSON.parse(execFileSync("cargo", ["metadata", "--locked", "--format-version", "1", "--no-deps", ...args], {
  encoding: "utf8", maxBuffer: 1 << 28,
}));

/** Renders a rustdoc JSON `Type` as Rust source text. */
export function renderTy(t) {
  if (t == null) return "()";
  const [kind] = Object.keys(t);
  const v = t[kind];
  switch (kind) {
    case "primitive": return v;
    case "generic": return v;
    case "resolved_path": return renderPath(v);
    case "borrowed_ref": return `&${v.lifetime ? v.lifetime + " " : ""}${v.is_mutable ? "mut " : ""}${renderTy(v.type)}`;
    case "raw_pointer": return `*${v.is_mutable ? "mut" : "const"} ${renderTy(v.type)}`;
    case "tuple": return `(${v.map(renderTy).join(", ")})`;
    case "slice": return `[${renderTy(v)}]`;
    case "array": return `[${renderTy(v.type)}; ${v.len}]`;
    case "qualified_path": return `<${renderTy(v.self_type)}>::${v.name}`;
    case "dyn_trait": return "dyn " + v.traits.map((p) => p.trait.path + renderArgs(p.trait.args)).join(" + ");
    case "impl_trait": return "impl " + v.map((b) => b.trait_bound?.trait?.path ?? "?").join(" + ");
    case "function_pointer": return "fn(..)";
    case "infer": return "_";
    default: return t === "unit" ? "()" : `?${kind}`;
  }
}

export const renderPath = (p) => p.path + renderArgs(p.args);

function renderArgs(args) {
  if (!args?.angle_bracketed) return "";
  const parts = args.angle_bracketed.args.map((a) => (a.type ? renderTy(a.type) : a.lifetime ?? a.const?.expr ?? "?"));
  return parts.length ? `<${parts.join(", ")}>` : "";
}

/** Every path a rustdoc type mentions, including through generics and trait objects. */
export function pathIds(t, acc = new Set()) {
  if (t != null && typeof t === "object") {
    if (typeof t.path === "string" && t.id != null) acc.add(t.id);
    for (const v of Object.values(t)) pathIds(v, acc);
  }
  return acc;
}

/** rustdoc visibility → Rust source spelling. Restricted to the item's own module (`ownModule`, e.g.
 *  "::value::candle") or default/inherited → "private". */
export function renderVis(v, ownModule) {
  if (v === "public") return "pub";
  // At the crate root, private and pub(crate) are the same visibility; rustdoc reports both as "crate".
  if (v === "crate") return ownModule === "::" ? "private" : "pub(crate)";
  if (v?.restricted) {
    // rustdoc writes `pub(crate)` as "crate"; a restriction to the item's own module is plain privacy.
    const p = v.restricted.path;
    if (p === ownModule) return "private";
    return p === "::" || p === "crate" ? "pub(crate)" : `pub(in ${p})`;
  }
  return "private";
}
