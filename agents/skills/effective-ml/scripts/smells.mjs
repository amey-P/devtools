#!/usr/bin/env node
// smells.mjs: mechanical leads for the lenses. Each line names the principle it may break; a lens agent
// confirms or drops it. A smell is a lead, not a finding.
//
//   node smells.mjs <crate-dir> --model <model.json> [--only S1,S4] [--no-clippy] [--out smells.jsonl]
//
// Run from the workspace root. Output: JSONL {id, lens, file, line, what, source: model|clippy|rg|toml}.
// Clippy runs on the crate with the lens lints switched on (the precise source for S3, I3, B1, S5);
// --no-clippy falls back to ripgrep for those, marked source "rg".

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { die, parseArgs, readJson, writeText, BARE, enumOf } from "./lib.mjs";

const TOOL = "smells";
const args = parseArgs(process.argv.slice(2), ["no-clippy"]);
const [crateDir] = args._;
if (!crateDir || !args.model) die(TOOL, "usage: smells.mjs <crate-dir> --model <model.json> [--only S1,S4] [--no-clippy] [--out F]");
if (!existsSync(join(crateDir, "Cargo.toml"))) die(TOOL, `${crateDir} has no Cargo.toml`);

const model = readJson(args.model);
const only = args.only ? new Set(args.only.split(",")) : null;
const out = [];
/** `extra` adds fields a consumer can use: `enum` (S3: the enum matched) and `weight` ("low": a lead to skip). */
const emit = (id, file, line, what, source, extra = {}) => {
  if (only && !only.has(id)) return;
  out.push({ id, lens: id[0], file, line, what, source, ...extra });
};
const testStart = new Map(); // file → first line of its #[cfg(test)] region
const at = (loc) => { const [file, line] = (loc ?? "?:0").split(":"); return [file, Number(line)]; };

/** Clippy lint → principle. These are switched on for the run whatever the workspace config says. */
const CLIPPY = {
  wildcard_enum_match_arm: "S3", match_wildcard_for_single_variants: "S3",
  wildcard_imports: "I3", enum_glob_use: "I3",
  unwrap_used: "B1", expect_used: "B1", panic: "B1", indexing_slicing: "B1", missing_panics_doc: "B1",
  unwrap_in_result: "B1",
  as_conversions: "S5", cast_possible_truncation: "S5", cast_sign_loss: "S5", cast_precision_loss: "S5",
  struct_excessive_bools: "S1", fn_params_excessive_bools: "S1",
};

/** Lints the lenses expect a workspace to enforce (R4: encode lessons as lints). Group → lints it covers. */
const REQUIRED_LINTS = {
  wildcard_enum_match_arm: "S3", unwrap_used: "B1", expect_used: "B1", panic: "B1", as_conversions: "S5",
};
const GROUP_COVERS = { pedantic: ["wildcard_imports", "enum_glob_use", "must_use_candidate", "missing_panics_doc"] };

modelSmells();
lawSmells();
lintConfigSmells();
if (args["no-clippy"]) rgSmells(); else clippySmells();

const text = out.map((s) => JSON.stringify(s)).join("\n") + (out.length ? "\n" : "");
if (args.out) writeText(args.out, text); else process.stdout.write(text);
process.stderr.write(`${TOOL}: ${out.length} smells (${summary()})\n`);

function summary() {
  const by = {};
  for (const s of out) by[s.id] = (by[s.id] ?? 0) + 1;
  return Object.entries(by).sort().map(([k, v]) => `${k}×${v}`).join(" ") || "none";
}

function modelSmells() {
  const isError = (t) => /Error$/.test(t.name) || t.impls.includes("Error") || t.derives.includes("Error");
  const traits = (t) => new Set([...t.derives, ...t.impls]);
  const snake = (s) => s.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
  const localNames = new Map(model.types.filter((t) => t.kind !== "alias").map((t) => [snake(t.name), t.name]));

  for (const t of model.types) {
    const [file, line] = at(t.at);
    const pubFields = t.fields.filter((f) => f.vis === "pub");
    const tr = traits(t);

    // S4: a public alias to a bare primitive gives a name but no type.
    if (t.kind === "alias" && t.vis === "pub" && t.prims.length === 1 && BARE.has(t.target)) {
      const users = model.edges.filter((e) => e.to === t.id && e.via !== "param");
      const holders = new Set(users.map((e) => model.types.find((u) => u.id === e.from)?.name));
      emit("S4", file, line, `pub type ${t.name} = ${t.target}: an alias, not a type; held by ${holders.size} types (${[...holders].slice(0, 6).join(", ")}${holders.size > 6 ? ", …" : ""})`, "model");
    }
    if (t.kind !== "struct" || isError(t)) continue;

    // S4: public fields holding a bare primitive directly.
    const bare = pubFields.filter((f) => BARE.has(f.ty) || /^Option<(\w+)>$/.test(f.ty) && BARE.has(f.ty.slice(7, -1)));
    if (bare.length) emit("S4", file, line, `${t.name}: pub fields of bare type: ${bare.map((f) => `${f.name}: ${f.ty}`).join(", ")}`, "model");

    // S1: a bool beside an Option often means "Some only when the flag is set".
    const bools = t.fields.filter((f) => f.ty === "bool");
    const opts = t.fields.filter((f) => f.ty.startsWith("Option<"));
    if (bools.length && opts.length) emit("S1", file, line, `${t.name}: bool (${bools.map((f) => f.name).join(", ")}) beside Option (${opts.map((f) => f.name).join(", ")}): does one decide the other?`, "model");

    // S1: a stated invariant with public fields means anyone can break it.
    if (t.invariants.length && pubFields.length) emit("S1", file, line, `${t.name}: doc states an invariant but ${pubFields.length}/${t.fields.length} fields are pub ("${t.invariants[0]}")`, "model");

    // S6: a constructor that cannot check anything, or Default on a type with an invariant.
    for (const c of t.ctors) {
      if (c.ret === "Self" && /^(new|try_new|from_parts)$/.test(c.name) && (t.invariants.length || pubFields.length === t.fields.length) && t.fields.length) {
        const [cf, cl] = at(c.at);
        emit("S6", cf, cl, `${t.name}::${c.name} returns Self ${t.invariants.length ? "on a type with a stated invariant" : "and every field is pub"}: the name suggests checking it cannot do`, "model");
      }
    }
    if (tr.has("Default") && t.invariants.length) emit("S6", file, line, `${t.name}: Default on a type whose doc states an invariant; is the default value valid?`, "model");
    const checked = t.ctors.some((c) => /^(Result|Option)</.test(c.ret));
    if (tr.has("Default") && t.fields.length > 1 && pubFields.length === t.fields.length && !checked) {
      emit("S6", file, line, `${t.name}: built by Default + assigning pub fields; no constructor where a check could run`, "model");
    }
  }

  for (const t of model.types) {
    if (t.kind === "alias" || isError(t)) continue;
    const tr = traits(t);
    const [file, line] = at(t.at);
    // I2: half of a round trip, or an order/hash that disagrees with equality.
    if (tr.has("Display") !== tr.has("FromStr")) emit("I2", file, line, `${t.name}: ${tr.has("Display") ? "Display without FromStr" : "FromStr without Display"}; is the text form meant to round-trip?`, "model");
    if (tr.has("Ord") && !tr.has("Eq")) emit("I2", file, line, `${t.name}: Ord without Eq`, "model");
    if (tr.has("Hash") && !tr.has("Eq")) emit("I2", file, line, `${t.name}: Hash without Eq`, "model");
  }

  // I6: a public fn takes raw text or a number where the crate has a parsed type of the same name.
  for (const f of model.fns) {
    if (f.vis !== "pub") continue;
    for (const p of f.params) {
      const raw = p.ty.replace(/^&('\w+ )?/, "");
      const ty = localNames.get(p.name);
      if (ty && (raw === "str" || BARE.has(raw)) && !f.name.startsWith("parse") && f.name !== "from_str") {
        const [file, line] = at(f.at);
        emit("I6", file, line, `${f.path}(${p.name}: ${p.ty}): the crate has \`${ty}\`; parse at the edge and take that`, "model");
      }
    }
  }
}

function lawSmells() {
  // "non-canonical value" in an error list describes rejection, not a law the item claims.
  const isClaim = (l) => !/non-canonical|Error::/.test(l);
  const seen = new Set();
  const claims = [
    ...model.types.filter((t) => !/Error$/.test(t.name)).flatMap((t) => t.laws.filter(isClaim).map((l) => [t.at, t.name, l])),
    ...model.fns.flatMap((f) => f.laws.filter(isClaim).map((l) => [f.at, f.path, l])),
  ].filter(([loc, who]) => !seen.has(`${loc}${who}`) && seen.add(`${loc}${who}`));
  if (!claims.length) return;
  const harness = rg(["-l", "-e", "proptest!", "-e", "#\\[kani::proof\\]", "-e", "quickcheck", "-e", "bolero", crateDir]);
  if (harness.length) return; // there is property testing; which claim it covers is the B lens's call
  for (const [loc, who, line] of claims) {
    const [file, l] = at(loc);
    emit("B5", file, l, `${who} claims a law ("${line}") and the crate has no proptest/kani/quickcheck harness`, "model");
  }
}

function lintConfigSmells() {
  const root = findWorkspaceRoot(resolve(crateDir));
  const text = [join(root, "Cargo.toml"), join(crateDir, "Cargo.toml")].filter(existsSync).map((p) => readFileSync(p, "utf8")).join("\n");
  const on = new Set([...text.matchAll(/^\s*([a-z_]+)\s*=\s*(?:"(?:warn|deny|forbid)"|\{[^}]*level\s*=\s*"(?:warn|deny|forbid)")/gm)].map((m) => m[1]));
  for (const [group, lints] of Object.entries(GROUP_COVERS)) if (on.has(group)) lints.forEach((l) => on.add(l));
  const file = relative(process.cwd(), join(root, "Cargo.toml"));
  for (const [lint, principle] of Object.entries(REQUIRED_LINTS)) {
    if (!on.has(lint)) emit("R4", file, 0, `clippy::${lint} is not on in [workspace.lints]/[lints]; it enforces ${principle} mechanically`, "toml");
  }
}

function findWorkspaceRoot(dir) {
  let best = dir;
  for (let d = dir; d !== resolve(d, ".."); d = resolve(d, "..")) {
    const p = join(d, "Cargo.toml");
    if (existsSync(p) && /^\[workspace\]/m.test(readFileSync(p, "utf8"))) best = d;
  }
  return best;
}

function clippySmells() {
  const pkg = readFileSync(join(crateDir, "Cargo.toml"), "utf8").match(/^name\s*=\s*"([^"]+)"/m)?.[1];
  const flags = Object.keys(CLIPPY).flatMap((l) => ["-W", `clippy::${l}`]);
  let stdout;
  try {
    stdout = execFileSync("cargo", ["clippy", "-p", pkg, "--lib", "--message-format=json", "--", ...flags],
      { encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"] });
  } catch (e) {
    stdout = e.stdout ?? "";
    if (!stdout) die(TOOL, "cargo clippy failed; fix the build or pass --no-clippy");
  }
  const seen = new Set();
  for (const line of stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    const m = JSON.parse(line);
    const code = m.message?.code?.code?.replace(/^clippy::/, "");
    const id = CLIPPY[code];
    const span = m.message?.spans?.find((s) => s.is_primary);
    if (!id || !span) continue;
    const key = `${code}:${span.file_name}:${span.line_start}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const extra = {};
    if (id === "S3") { const en = enumOf(m.message); if (en) extra.enum = en; }
    if (code.startsWith("cast_")) extra.weight = "low"; // numeric glue: kept for the lens agent, low in rankings
    emit(id, span.file_name, span.line_start, `clippy::${code}: ${m.message.message}`, "clippy", extra);
  }
}

function rgSmells() {
  const pats = [
    ["S3", "^\\s*_\\s*=>", "wildcard arm: is the scrutinee a crate-local enum?"],
    ["I3", "^\\s*(pub )?use .*::\\*;", "glob import"],
    ["B1", "\\.unwrap\\(\\)|\\.expect\\(|panic!\\(", "panic in library code"],
  ];
  for (const [id, re, what] of pats) {
    for (const hit of rg(["-n", "--no-heading", "-g", "*.rs", "-g", "!tests/**", "-g", "!benches/**", "-g", "!examples/**", "-e", re, join(crateDir, "src")])) {
      const [, file, line, text] = hit.match(/^(.*?):(\d+):(.*)$/) ?? [];
      if (!file || inTestRegion(file, Number(line))) continue;
      if (id === "I3" && /prelude::\*|super::\*/.test(text)) continue;
      emit(id, relative(process.cwd(), file), Number(line), `${what}: ${text.trim()}`, "rg");
    }
  }
}

/** True after the first `#[cfg(test)]` in the file, or in a tests.rs / *_test.rs file (heuristic). */
function inTestRegion(file, line) {
  if (/(^|\/)tests?\.rs$|_tests?\.rs$/.test(file)) return true;
  if (!testStart.has(file)) {
    const i = readFileSync(file, "utf8").split("\n").findIndex((l) => l.includes("#[cfg(test)]"));
    testStart.set(file, i < 0 ? Infinity : i + 1);
  }
  return line > testStart.get(file);
}

function rg(argv) {
  try {
    return execFileSync("rg", argv, { encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").filter(Boolean);
  } catch (e) {
    if (e.status === 1) return []; // no matches
    die(TOOL, `rg failed: ${e.message}`);
  }
}
