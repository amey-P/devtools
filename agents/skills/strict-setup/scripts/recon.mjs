#!/usr/bin/env node
// What lint tooling does this repo have, and what is missing? Read-only; builds nothing.
//   node recon.mjs [repo]
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { crates, files, levelOf, readToml, sh, under, wanted } from "./lib.mjs";

const top = sh("git", ["rev-parse", "--show-toplevel"], process.argv[2] ?? ".");
if (!top.ok) { console.error("not a git repository"); process.exit(1); }
const repo = realpathSync(top.out.trim());
const all = files(repo);
/** @param {string} p */
const rel = (p) => relative(repo, realpathSync(p));
/** @param {string} f */
const read = (f) => readFileSync(join(repo, f), "utf8");
/** @param {RegExp} re */
const match = (re) => all.filter((f) => re.test(f));

const rustWanted = under(wanted("rust.md"), "workspace.lints");
const found = crates(repo, all);
const rust = found.list.map((c) => ({
  name: c.name, manifest: rel(c.manifest), lints: c.lints,
  missing: [...rustWanted.keys()].filter((k) => !c.table.has(k)),
  allowed: [...rustWanted.keys()].filter((k) => c.table.has(k) && levelOf(c.table.get(k) ?? "") === "allow"),
}));

const pyWanted = under(wanted("python.md"), "tool");
const python = match(/(^|\/)pyproject\.toml$/).map((f) => {
  const toml = readToml(join(repo, f));
  const tool = under(toml, "tool");
  const dir = dirname(f);
  return {
    manifest: f,
    requires: toml.get("project.requires-python")?.replace(/"/g, "") ?? null,
    missing: [...pyWanted.keys()].filter((k) => !tool.has(k)),
    set: Object.fromEntries([...pyWanted.keys()].filter((k) => tool.has(k)).map((k) => [k, tool.get(k)])),
    overriddenBy: ["pyrightconfig.json", "ruff.toml", ".ruff.toml"].filter((n) => existsSync(join(repo, dir, n))),
    otherCheckers: ["pyright", "mypy", "ty"].filter((t) => [...toml.keys()].some((k) => k === `tool.${t}` || k.startsWith(`tool.${t}.`))),
    uvLock: existsSync(join(repo, dir, "uv.lock")) || existsSync(join(repo, "uv.lock")),
  };
});

const hooksDir = sh("git", ["rev-parse", "--git-path", "hooks"], repo).out.trim();
const hooksAbs = hooksDir.startsWith("/") ? hooksDir : join(repo, hooksDir);
const settings = [".claude/settings.json", ".claude/settings.local.json"].filter((f) => existsSync(join(repo, f)));

console.log(JSON.stringify({
  repo,
  rust: { crates: rust, clippyToml: match(/(^|\/)\.?clippy\.toml$/), toolchain: match(/(^|\/)rust-toolchain(\.toml)?$/), errors: found.errors },
  python,
  pythonFilesWithoutProject: python.length === 0 && match(/\.py$/).length > 0,
  gate: {
    just: match(/(^|\/)\.?justfile$/i).map((f) => ({ file: f, recipes: [...read(f).matchAll(/^@?([a-zA-Z_][\w-]*)[^:=\n]*:(?!=)/gm)].map((m) => m[1]) })),
    make: match(/^(GNUm|M|m)akefile$/),
    scripts: match(/^package\.json$/),
  },
  hooks: {
    path: sh("git", ["config", "core.hooksPath"], repo).out.trim() || null,
    installed: existsSync(hooksAbs) ? readdirSync(hooksAbs).filter((n) => !n.endsWith(".sample")) : [],
    managers: match(/^(\.pre-commit-config\.ya?ml|\.?lefthook\.ya?ml|\.husky\/.+)$/),
    claude: settings.map((f) => ({ file: f, events: Object.keys(JSON.parse(read(f)).hooks ?? {}) })),
  },
  ci: match(/^(\.github\/workflows\/.+\.ya?ml|\.gitlab-ci\.yml)$/),
  agentFiles: match(/(^|\/)(AGENTS|CLAUDE)\.md$/),
  tools: Object.fromEntries(["cargo", "cargo-clippy", "just", "uv", "basedpyright", "ruff"].map((t) => [t, sh(t, ["--version"], repo).found])),
}, null, 2));
