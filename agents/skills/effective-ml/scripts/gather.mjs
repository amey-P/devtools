#!/usr/bin/env node
// gather.mjs: one command from scope to explorer. Runs scope → model → smells → graph for every crate in scope.
//
//   node gather.mjs --diff [<base>] | --crate <name> | --path <p> | --workspace  [--run <dir>] [--no-clippy] [--vendor <crate>]
//
// Writes into the run dir (default target/effective-ml/<yyyymmdd-hhmm>):
//   scope.json, model.json, smells.jsonl, smells-{S,I,B,R}.jsonl, graph/explorer.html, graph/facts.md
// With several crates in scope each gets <run>/<crate>/ and the top level holds all smells and one graph.
// Prints the run dir and the explorer path. Run from the workspace root.

import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { die, parseArgs, readJsonl, writeText } from "./lib.mjs";

const TOOL = "gather";
const args = parseArgs(process.argv.slice(2), ["no-clippy", "workspace"]);
const here = (s) => new URL(s, import.meta.url).pathname;
const node = (script, argv) => execFileSync(process.execPath, [here(script), ...argv], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1 << 28 });

const scopeArgs = args.workspace ? ["--workspace"] : args.crate ? ["--crate", args.crate] : args.path ? ["--path", args.path]
  : process.argv.includes("--diff") ? ["--diff", ...(args.diff ? [args.diff] : [])] : null;
if (!scopeArgs) die(TOOL, "usage: gather.mjs --diff [<base>] | --crate <name> | --path <p> | --workspace [--run <dir>] [--no-clippy]");

const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 13);
const run = resolve(args.run ?? join("target", "effective-ml", stamp));

let scope;
try { scope = JSON.parse(node("scope.mjs", scopeArgs)); } catch { die(TOOL, "scope failed (see above)"); }
writeText(join(run, "scope.json"), JSON.stringify(scope, null, 2) + "\n");

// One crate: everything at the top of the run dir. Several: each crate in <run>/<crate>/, and at the top the
// smells of all of them and one workspace graph. A crate whose model fails is skipped when there are several.
const many = scope.crates.length > 1;
const models = [];
let all = [];
for (const c of scope.crates) {
  const dir = many ? join(run, c.name) : run;
  const crateDir = resolve(scope.root, c.dir);
  try {
    node("model.mjs", ["--crate", c.name, "--manifest-path", join(crateDir, "Cargo.toml"), "--out", join(dir, "model.json")]);
    node("smells.mjs", [crateDir, "--model", join(dir, "model.json"), "--out", join(dir, "smells.jsonl"), ...(args["no-clippy"] ? ["--no-clippy"] : [])]);
  } catch {
    const msg = `${c.name}: model or smells failed (see above); --no-clippy helps if the build is broken`;
    if (!many) die(TOOL, msg);
    process.stderr.write(`${TOOL}: skipped ${msg}\n`);
    continue;
  }
  const smells = readJsonl(join(dir, "smells.jsonl"));
  if (many) splitSmells(dir, smells);
  models.push(join(dir, "model.json"));
  all = all.concat(smells);
  process.stderr.write(`${TOOL}: ${c.name}: ${smells.length} smells\n`);
}
if (!models.length) die(TOOL, "no crate could be modelled");
if (many) writeText(join(run, "smells.jsonl"), all.map((s) => JSON.stringify(s) + "\n").join(""));
splitSmells(run, all);
node("graph.mjs", [...models, "--out", join(run, "graph"), "--smells", join(run, "smells.jsonl"), ...(args.vendor ? ["--vendor", args.vendor] : [])]);
process.stdout.write(`RUN=${run}\nexplorer: ${join(run, "graph", "explorer.html")}\n`);

function splitSmells(dir, smells) {
  for (const L of "SIBR") writeText(join(dir, `smells-${L}.jsonl`), smells.filter((s) => s.lens === L).map((s) => JSON.stringify(s) + "\n").join(""));
}
