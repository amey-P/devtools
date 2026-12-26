// Shared by recon.mjs and prove.mjs. No dependencies: the skill runs in any repo.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SKILL = dirname(dirname(fileURLToPath(import.meta.url)));

/** @param {string} cmd @param {string[]} args @param {string} cwd */
export function sh(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, found: !r.error, out: r.stdout ?? "", err: r.stderr ?? "" };
}

/**
 * Flatten the one-line `key = value` pairs of a TOML text to dotted paths with raw values. Enough for
 * lint and tool tables; a multi-line value keeps only its first line.
 * @param {string} text @returns {Map<string, string>}
 */
export function flatToml(text) {
  const out = new Map();
  let table = "";
  for (const line of text.split(/\r?\n/)) {
    const head = /^\s*\[([^[\]]+)\]\s*(?:#.*)?$/.exec(line);
    if (head) { table = clean(head[1]); out.set(table, ""); continue; }
    if (/^\s*\[\[/.test(line)) { table = "[[array]]"; continue; }
    const kv = /^\s*([\w."'-]+)\s*=\s*(.+?)\s*$/.exec(line);
    if (kv) out.set(table ? `${table}.${clean(kv[1])}` : clean(kv[1]), stripComment(kv[2]));
  }
  return out;
}
/** @param {string} key */
const clean = (key) => key.replace(/["'\s]/g, "");
/** @param {string} v */
const stripComment = (v) => /^((?:"(?:\\.|[^"\\])*"|'[^']*'|[^#"'])*)/.exec(v)?.[1].trim() ?? v;

/** @param {string} file */
export const readToml = (file) => flatToml(existsSync(file) ? readFileSync(file, "utf8") : "");

/** Entries under `prefix.`, with the prefix removed. @param {Map<string, string>} toml @param {string} prefix */
export const under = (toml, prefix) =>
  new Map([...toml].filter(([k, v]) => k.startsWith(`${prefix}.`) && v !== "").map(([k, v]) => [k.slice(prefix.length + 1), v]));

/** The level in `"warn"` or `{ level = "warn", .. }`. @param {string} raw */
export const levelOf = (raw) => /level\s*=\s*["'](\w+)/.exec(raw)?.[1] ?? raw.replace(/["']/g, "");

/** The first toml block of a reference file: the one list of what this skill sets. @param {string} name */
export function wanted(name) {
  const md = readFileSync(join(SKILL, "references", name), "utf8");
  return flatToml(/```toml\n(.*?)```/s.exec(md)?.[1] ?? "");
}

/** Tracked and new files, without ignored ones. @param {string} repo @returns {string[]} */
export function files(repo) {
  const r = sh("git", ["ls-files", "-co", "--exclude-standard", "-z"], repo);
  if (!r.ok) throw new Error(`${repo} is not a git repository`);
  return [...new Set(r.out.split("\0"))].filter((f) => f && existsSync(join(repo, f)));
}

/**
 * Each crate with the lint table that applies to it.
 * @param {string} repo @param {string[]} all
 */
export function crates(repo, all) {
  /** @type {Map<string, { name: string, manifest: string, lints: "workspace" | "own" | "none", table: Map<string, string> }>} */
  const out = new Map();
  /** @type {string[]} */
  const errors = [];
  for (const f of all.filter((p) => /(^|\/)Cargo\.toml$/.test(p))) {
    const manifest = join(repo, f);
    if (out.has(manifest)) continue;
    const r = sh("cargo", ["metadata", "--no-deps", "--offline", "--format-version", "1", "--manifest-path", manifest], repo);
    if (!r.ok) { errors.push(`${f}: ${r.found ? r.err.trim().split("\n")[0] : "cargo is not installed"}`); continue; }
    const meta = JSON.parse(r.out);
    const shared = under(readToml(join(meta.workspace_root, "Cargo.toml")), "workspace.lints");
    for (const p of meta.packages) {
      const toml = readToml(p.manifest_path);
      const own = under(toml, "lints");
      const inherits = own.get("workspace") === "true";
      out.set(p.manifest_path, {
        name: p.name, manifest: p.manifest_path,
        lints: inherits ? "workspace" : own.size ? "own" : "none",
        table: inherits ? shared : own,
      });
    }
  }
  return { list: [...out.values()], errors };
}
