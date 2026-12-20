#!/usr/bin/env node
// gather.mjs: one command from scope to explorer. Runs scope → model → smells → graph for every crate in scope.
//
//   node gather.mjs --diff [<base>] | --crate <name> | --path <p>  [--run <dir>] [--no-clippy]
//
// Writes into the run dir (default target/effective-ml/<yyyymmdd-hhmm>):
//   scope.json, model.json, smells.jsonl, smells-{S,I,B,R}.jsonl, graph/explorer.html, graph/facts.md
// With several crates in scope each gets <run>/<crate>/ and the top-level files are for the first one.
// Prints the run dir and the explorer path. Run from the workspace root.

import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { die, parseArgs, readJsonl, writeText } from "./lib.mjs";

const TOOL = "gather";
const args = parseArgs(process.argv.slice(2), ["no-clippy"]);
const here = (s) => new URL(s, import.meta.url).pathname;
const node = (script, argv) => execFileSync(process.execPath, [here(script), ...argv], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1 << 28 });

const scopeArgs = args.crate ? ["--crate", args.crate] : args.path ? ["--path", args.path]
  : process.argv.includes("--diff") ? ["--diff", ...(args.diff ? [args.diff] : [])] : null;
if (!scopeArgs) die(TOOL, "usage: gather.mjs --diff [<base>] | --crate <name> | --path <p> [--run <dir>] [--no-clippy]");

const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 13);
const run = resolve(args.run ?? join("target", "effective-ml", stamp));

let scope;
try { scope = JSON.parse(node("scope.mjs", scopeArgs)); } catch { die(TOOL, "scope failed (see above)"); }
writeText(join(run, "scope.json"), JSON.stringify(scope, null, 2) + "\n");

const explorers = [];
scope.crates.forEach((c, i) => {
  const dir = i === 0 ? run : join(run, c.name);
  const crateDir = resolve(scope.root, c.dir);
  try {
    node("model.mjs", ["--crate", c.name, "--manifest-path", join(crateDir, "Cargo.toml"), "--out", join(dir, "model.json")]);
    node("smells.mjs", [crateDir, "--model", join(dir, "model.json"), "--out", join(dir, "smells.jsonl"), ...(args["no-clippy"] ? ["--no-clippy"] : [])]);
  } catch { die(TOOL, `${c.name}: model or smells failed (see above); --no-clippy helps if the build is broken`); }
  const smells = readJsonl(join(dir, "smells.jsonl"));
  for (const L of "SIBR") writeText(join(dir, `smells-${L}.jsonl`), smells.filter((s) => s.lens === L).map((s) => JSON.stringify(s) + "\n").join(""));
  node("graph.mjs", [join(dir, "model.json"), "--out", join(dir, "graph"), "--smells", join(dir, "smells.jsonl")]);
  explorers.push(join(dir, "graph", "explorer.html"));
  process.stderr.write(`${TOOL}: ${c.name}: ${smells.length} smells\n`);
});

process.stdout.write(`RUN=${run}\n${explorers.map((e) => `explorer: ${e}`).join("\n")}\n`);
