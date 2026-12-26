#!/usr/bin/env node
// Resolve workspace library crates for gather.mjs. A path selects its owning crate, not individual items.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import { die, isLib, metadata, parseArgs } from "./lib.mjs";

const TOOL = "scope";
const args = parseArgs(process.argv.slice(2), ["workspace"], ["diff"]);
const meta = metadata();
const root = meta.workspace_root;
const crates = meta.packages.filter((p) => p.targets.some(isLib) && meta.workspace_members.includes(p.id))
  .map((p) => ({ name: p.name, dir: resolve(p.manifest_path, "..") })).sort((a, b) => b.dir.length - a.dir.length);
const owner = (abs) => crates.find((c) => abs === c.dir || abs.startsWith(c.dir + sep));
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

let picked = crates;
if (args.crate) {
  picked = crates.filter((c) => c.name === args.crate);
  if (!picked.length) die(TOOL, `no library crate '${args.crate}' (have: ${crates.map((c) => c.name).sort().join(", ")})`);
} else if (args.path) {
  const abs = resolve(args.path);
  if (!existsSync(abs)) die(TOOL, `no such path: ${args.path}`);
  const c = owner(abs);
  if (!c) die(TOOL, `${args.path} is in no workspace library crate`);
  picked = [c];
} else if (args.diff) {
  const base = args.diff === true ? mergeBase() : args.diff;
  const files = git("diff", "--name-only", "-z", base, "--", "*.rs").split("\0").filter(Boolean);
  // Git reports diff paths relative to the repo root, which can be above the Cargo workspace.
  const repo = git("rev-parse", "--show-toplevel").trim();
  picked = [...new Set(files.map((f) => owner(resolve(repo, f))).filter(Boolean))];
  if (!picked.length) die(TOOL, `no library crate has .rs changes since ${base}`);
}
console.log(JSON.stringify({ root, target: meta.target_directory, crates: picked
  .map((c) => ({ name: c.name, dir: relative(root, c.dir) || "." })).sort((a, b) => a.name.localeCompare(b.name)) }));

function mergeBase() {
  for (const b of ["main", "master"]) {
    try { return execFileSync("git", ["merge-base", "HEAD", b], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
    catch { /* try the other default branch */ }
  }
  die(TOOL, "no main/master to diff against; pass --diff BASE");
}
