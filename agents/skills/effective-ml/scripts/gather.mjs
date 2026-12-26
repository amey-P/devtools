#!/usr/bin/env node
// From a Cargo workspace: node gather.mjs [--workspace | --crate NAME | --path PATH | --diff [BASE]] [--run DIR]

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { die, parseArgs } from "./lib.mjs";

const TOOL = "gather";
const argv = process.argv.slice(2);
const args = parseArgs(argv, ["workspace", "help"], ["diff"]);
const scopes = ["workspace", "crate", "path", "diff"].filter((key) => Object.hasOwn(args, key));
const usage = "usage: gather.mjs [--workspace | --crate NAME | --path PATH | --diff [BASE]] [--run DIR]";
if (args.help) { console.log(usage); process.exit(0); }
if (scopes.length > 1 || args._.length || Object.keys(args).some((key) => !["_", "run", ...scopes].includes(key) || args[key] == null)) die(TOOL, usage);
const node = (script, argv) => execFileSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...argv], {
  encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 1 << 28,
});
const flag = scopes[0] ?? "workspace";
let scope;
try { scope = JSON.parse(node("scope.mjs", [`--${flag}`, ...(typeof args[flag] === "string" ? [args[flag]] : [])])); }
catch { die(TOOL, "could not resolve scope (see above)"); }
if (!scope.crates.length) die(TOOL, "no library crates in scope");

const run = join(scope.target, "effective-ml");
if (!args.run) mkdirSync(run, { recursive: true });
const out = args.run ? resolve(args.run) : mkdtempSync(join(run, "map-"));
const models = [], skipped = [];
for (const c of scope.crates) {
  const dest = join(out, `${c.name}.json`);
  try {
    node("model.mjs", ["--crate", c.name, "--manifest-path", join(scope.root, c.dir, "Cargo.toml"), "--out", dest]);
    models.push(dest);
  } catch {
    skipped.push(c.name);
    process.stderr.write(`${TOOL}: skipped ${c.name} (see above)\n`);
  }
}
if (!models.length) die(TOOL, "no crate could be mapped");
try { node("graph.mjs", [...models, "--out", join(out, "graph"), ...(skipped.length ? ["--skipped", skipped.join(", ")] : [])]); }
catch { die(TOOL, "could not generate the explorer (see above)"); }
console.log(`explorer: ${join(out, "graph", "explorer.html")}`);
