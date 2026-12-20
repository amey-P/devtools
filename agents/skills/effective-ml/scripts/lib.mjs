// Shared by the effective-ml scripts: argument parsing, JSON/JSONL I/O, and rendering rustdoc JSON types as
// Rust source text. Nothing here prints or exits except die().

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

/** Prints `<tool>: <msg>` to stderr and exits with `code` (2 = bad input or environment). */
export function die(tool, msg, code = 2) {
  process.stderr.write(`${tool}: ${msg}\n`);
  process.exit(code);
}

/** Parses `--key value`, `--flag` and positionals. Flags named in `bools` take no value. */
export function parseArgs(argv, bools = []) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) { out._.push(a); continue; }
    const key = a.slice(2);
    if (bools.includes(key)) out[key] = true;
    else out[key] = argv[++i];
  }
  return out;
}

export const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));

export function writeText(p, text) {
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
}

export const writeJson = (p, v) => writeText(p, JSON.stringify(v, null, 2) + "\n");

export const readJsonl = (p) =>
  readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

export const PRIMITIVES = new Set([
  "bool", "char", "str", "f32", "f64",
  "i8", "i16", "i32", "i64", "i128", "isize", "u8", "u16", "u32", "u64", "u128", "usize",
]);

/** Primitive-like types that carry no domain meaning on their own: the input to S4 and I6. */
export const BARE = new Set([...PRIMITIVES, "String"].filter((t) => t !== "char" && t !== "u8"));

/** Renders a rustdoc JSON `Type` as Rust source text. */
export function renderTy(t) {
  if (t == null) return "()";
  const [kind] = Object.keys(t);
  const v = t[kind];
  switch (kind) {
    case "primitive": return v;
    case "generic": return v;
    case "resolved_path": return v.path.split("::").pop() + renderArgs(v.args);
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

function renderArgs(args) {
  if (!args?.angle_bracketed) return "";
  const parts = args.angle_bracketed.args.map((a) => (a.type ? renderTy(a.type) : a.lifetime ?? a.const?.expr ?? "?"));
  return parts.length ? `<${parts.join(", ")}>` : "";
}

/**
 * One rustdoc attribute as the source text it came from. Older rustdoc wrote strings ("#[must_use]",
 * "non_exhaustive"); newer rustdoc writes objects: {other: "<text>"}, {non_exhaustive: null},
 * {must_use: {reason: "…"}}, {deprecated: {since, note}}. Rendering them all gives the lenses the same text.
 */
export function attrSource(a) {
  if (typeof a === "string") return a.startsWith("#") ? a : `#[${a}]`;
  const [name] = Object.keys(a ?? {});
  if (name === undefined) return "#[?]";
  const v = a[name];
  if (name === "other") return typeof v === "string" ? attrSource(v) : "#[other]";
  if (v == null || v === true) return `#[${name}]`;
  if (typeof v === "string") return `#[${name} = "${v}"]`;
  if (name === "must_use") return v.reason ? `#[must_use = "${v.reason}"]` : "#[must_use]";
  if (typeof v === "object") {
    const parts = Object.entries(v).filter(([, x]) => x != null && x !== false)
      .map(([k, x]) => (typeof x === "string" ? `${k} = "${x}"` : x === true ? k : `${k} = ${JSON.stringify(x)}`));
    return `#[${name}${parts.length ? `(${parts.join(", ")})` : ""}]`;
  }
  return `#[${name} = ${JSON.stringify(v)}]`;
}

/** The attribute's name from its rendered text: `#[non_exhaustive]` → `non_exhaustive`. */
export const attrName = (text) => text.match(/^#\[\s*([\w:]+)/)?.[1] ?? null;

/** Every resolved_path id a type mentions, recursively (for edges between local types). */
export function pathIds(t, acc = []) {
  if (t == null || typeof t !== "object") return acc;
  if (t.resolved_path) acc.push(t.resolved_path.id);
  for (const v of Object.values(t)) if (v && typeof v === "object") pathIds(v, acc);
  return acc;
}

/** Bare primitive names a type mentions, recursively (`Option<f64>` → ["f64"]). */
export function primitivesIn(t, acc = []) {
  if (t == null || typeof t !== "object") return acc;
  if (typeof t.primitive === "string") acc.push(t.primitive);
  if (t.resolved_path?.path === "String") acc.push("String");
  for (const v of Object.values(t)) if (v && typeof v === "object") primitivesIn(v, acc);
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

/** Words in a doc comment that state an invariant (input to `invariants.md` and S1/S6). */
/**
 * Whole sentences of a doc comment that match `re`. Paragraphs are joined and code fences dropped, then the text is
 * split at sentence ends (a full stop, `!` or `?` before a capital, backtick, bracket or star), so a sentence is never
 * cut mid-way. Duplicates are dropped. Pure.
 */
export function sentencesMatching(docs, re) {
  const text = (docs ?? "").replace(/```[\s\S]*?```/g, " ").replace(/\s+/g, " ").trim();
  const out = [];
  for (const raw of text.split(/(?<=[.!?])\s+(?=[A-Z`(\[*_])/)) {
    const s = raw.trim();
    if (s && re.test(s) && !out.includes(s)) out.push(s);
  }
  return out;
}

export const INVARIANT_RE = /\b(must|never|always|invariant|guarantee[sd]?|valid(ates)?|at least|at most|non-negative|positive|finite|not NaN)\b|<=|>=|≤|≥/i;

/**
 * The enum a clippy wildcard lint is about. Its suggestion lists the variants the wildcard stands for as
 * `Enum::Variant` (`Kind::Market | Kind::Stop`, or `crate::kind::Kind::Stop`), so the enum is the path before the
 * variant. Null when no suggestion names a variant.
 */
export function enumOf(message) {
  const replacements = [...(message?.spans ?? []), ...(message?.children ?? []).flatMap((c) => c.spans ?? [])]
    .map((s) => s.suggested_replacement).filter(Boolean);
  for (const text of replacements) {
    const m = text.match(/((?:[A-Za-z_]\w*::)*[A-Za-z_]\w*)::[A-Z]\w*/);
    if (m) return m[1];
  }
  return null;
}

/** Words in a doc comment that claim a law (input to B5). */
export const LAW_RE = /\b(round[- ]trip|canonical|associative|commutative|idempotent|identity|inverse)\b/i;
