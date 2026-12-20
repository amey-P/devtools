#!/usr/bin/env node
// scope.mjs: what a run covers, as JSON {mode, base, root, crates:[{name, dir}], files:[...]}.
//
//   node scope.mjs --crate <name>        audit one crate
//   node scope.mjs --path <file|dir>     the crate owning a path
//   node scope.mjs --diff [<base>]       crates touched by `git diff <base>` (default: merge-base with main)
//   node scope.mjs --workspace           every crate with a library target
//
// Run from inside the workspace.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { die, parseArgs } from "./lib.mjs";

const TOOL = "scope";
const args = parseArgs(process.argv.slice(2), ["workspace"]);
const sh = (cmd, argv, cwd) => execFileSync(cmd, argv, { encoding: "utf8", cwd, maxBuffer: 1 << 28 }).trim();

const meta = JSON.parse(sh("cargo", ["metadata", "--format-version", "1", "--no-deps"]));
const root = meta.workspace_root;
const crates = meta.packages
  .map((p) => ({ name: p.name, dir: p.manifest_path.replace(/[\\/]Cargo\.toml$/, ""),
    lib: p.targets.some((t) => t.kind.some((k) => ["lib", "rlib", "cdylib"].includes(k))) }))
  .sort((a, b) => b.dir.length - a.dir.length); // nested crates win
const owner = (abs) => crates.find((c) => abs === c.dir || abs.startsWith(c.dir + sep));

let mode, base, picked, files = [];
if (args.workspace) {
  mode = "workspace";
  picked = crates.filter((c) => c.lib).sort((a, b) => a.name.localeCompare(b.name));
} else if (args.crate) {
  mode = "crate";
  picked = crates.filter((c) => c.name === args.crate);
  if (!picked.length) die(TOOL, `no crate '${args.crate}' (have: ${crates.map((c) => c.name).join(", ")})`);
} else if (args.path) {
  mode = "path";
  const abs = resolve(args.path);
  if (!existsSync(abs)) die(TOOL, `no such path: ${args.path}`);
  const c = owner(abs);
  if (!c) die(TOOL, `${args.path} is in no workspace crate`);
  picked = [c];
  if (abs.endsWith(".rs")) files = [relative(root, abs)];
} else if ("diff" in args || process.argv.includes("--diff")) {
  mode = "diff";
  base = args.diff ?? (() => {
    for (const b of ["main", "master"]) { try { return sh("git", ["merge-base", "HEAD", b], root); } catch { /* next */ } }
    die(TOOL, "no main/master to diff against; pass --diff <base>");
  })();
  files = sh("git", ["diff", "--name-only", base, "--", "*.rs"], root).split("\n").filter(Boolean);
  if (!files.length) die(TOOL, `no .rs changes since ${base}`);
  picked = [...new Map(files.map((f) => owner(resolve(root, f))).filter(Boolean).map((c) => [c.name, c])).values()];
} else {
  die(TOOL, "usage: scope.mjs --crate <name> | --path <p> | --diff [<base>] | --workspace");
}

process.stdout.write(JSON.stringify({ mode, base, root, crates: picked.map(({ lib, ...c }) => ({ ...c, dir: relative(root, c.dir) || "." })), files }, null, 2) + "\n");
