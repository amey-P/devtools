#!/usr/bin/env node
// Do the repo's lint settings catch a known violation? Copies the levels into a throwaway project in the
// temp folder and runs the tools there. Never lints the repo itself.
//   node prove.mjs [repo]      exit 1 if a tool misses its violation
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { crates, files, levelOf, readToml, sh, under } from "./lib.mjs";

const top = sh("git", ["rev-parse", "--show-toplevel"], process.argv[2] ?? ".");
if (!top.ok) { console.error("not a git repository"); process.exit(1); }
const repo = realpathSync(top.out.trim());
const all = files(repo);
const tmp = mkdtempSync(join(tmpdir(), "strict-setup-"));
let failed = false;
/** @param {boolean} ok @param {string} what */
const say = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) failed = true; };

/** One violation per lint, and the same code without it. @type {Record<string, { bad: string, good: string }>} */
const RUST = {
  wildcard_enum_match_arm: {
    bad: "pub enum Side { Buy, Sell, Hold }\npub fn f(s: &Side) -> i32 { match s { Side::Buy => 1, _ => 0 } }\n",
    good: "pub enum Side { Buy, Sell, Hold }\npub fn f(s: &Side) -> i32 { match s { Side::Buy => 1, Side::Sell | Side::Hold => 0 } }\n",
  },
  partial_pub_fields: {
    bad: "pub struct Bar { pub high: i32, low: i32 }\nimpl Bar { pub fn low(&self) -> i32 { self.low } }\n",
    good: "pub struct Bar { pub high: i32, pub low: i32 }\n",
  },
};

/** @param {Map<string, string>} table @param {string} cwd @param {string} code */
function clippy(table, cwd, code) {
  const dir = join(tmp, "rust");
  mkdirSync(join(dir, "src"), { recursive: true });
  const lints = [...table].map(([k, v]) => `lints.${k} = ${v}`).join("\n");
  writeFileSync(join(dir, "Cargo.toml"), `${lints}\n[package]\nname = "canary"\nversion = "0.0.0"\nedition = "2021"\n[workspace]\n`);
  writeFileSync(join(dir, "src/lib.rs"), code);
  // Run from the crate's folder, so its toolchain file applies.
  const r = sh("cargo", ["clippy", "--offline", "--message-format=json", "--manifest-path", join(dir, "Cargo.toml"), "--target-dir", join(tmp, "target")], cwd);
  const codes = r.out.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l).message?.code?.code).filter(Boolean);
  return { codes, ran: r.out.includes('"build-finished"'), err: r.err };
}

try {
  /** Crates that share a table are proved once. @type {Map<string, { names: string[], cwd: string, table: Map<string, string> }>} */
  const tables = new Map();
  const found = crates(repo, all);
  for (const e of found.errors) say(false, `rust: ${e}`);
  for (const c of found.list) {
    const key = JSON.stringify([...c.table].sort());
    const t = tables.get(key) ?? { names: [], cwd: dirname(c.manifest), table: c.table };
    t.names.push(c.name);
    tables.set(key, t);
  }
  for (const { names, cwd, table } of tables.values()) {
    const who = names.join(", ");
    for (const [lint, { bad, good }] of Object.entries(RUST)) {
      const raw = table.get(`clippy.${lint}`);
      if (raw && levelOf(raw) === "allow") { console.log(`skip ${who}: ${lint} is allowed by the repo`); continue; }
      const b = clippy(table, cwd, bad);
      if (!b.ran) { say(false, `${who}: clippy did not run: ${b.err.trim().split("\n")[0]}`); break; }
      if (b.codes.includes("unknown_lints")) say(false, `${who}: the lint table names a lint this toolchain doesn't know`);
      const g = clippy(table, cwd, good);
      say(b.codes.includes(`clippy::${lint}`) && !g.codes.includes(`clippy::${lint}`), `${who}: ${lint}`);
    }
  }

  const py = (/** @type {string} */ last) =>
    `from enum import Enum\n\n\nclass Side(Enum):\n    BUY = 1\n    SELL = 2\n\n\ndef f(s: Side) -> int:\n    r = 0\n    match s:\n        case Side.BUY:\n            r = 1\n${last}    return r\n`;
  for (const f of all.filter((p) => /(^|\/)pyproject\.toml$/.test(p))) {
    const home = join(repo, dirname(f));
    if (existsSync(join(home, "pyrightconfig.json"))) { console.log(`skip ${f}: pyrightconfig.json overrides it`); continue; }
    const conf = [...under(readToml(join(repo, f)), "tool.basedpyright")].filter(([k]) => k === "typeCheckingMode" || k.startsWith("report"));
    const dir = join(tmp, "py");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "pyproject.toml"), `[tool.basedpyright]\n${conf.map(([k, v]) => `${k} = ${v}`).join("\n")}\n`);
    writeFileSync(join(dir, "bad.py"), py(""));
    writeFileSync(join(dir, "good.py"), py("        case Side.SELL:\n            r = 2\n"));
    const local = [join(home, ".venv/bin/basedpyright"), join(repo, ".venv/bin/basedpyright")].find((p) => existsSync(p));
    const r = local ? sh(local, ["--outputjson", "-p", dir], dir) : sh("uvx", ["basedpyright", "--outputjson", "-p", dir], dir);
    if (!r.out.trimStart().startsWith("{")) { say(false, `${f}: basedpyright did not run: ${r.found ? r.err.trim().split("\n")[0] : "uvx is not installed"}`); continue; }
    /** @type {{ rule?: string, severity: string, file: string }[]} */
    const diags = JSON.parse(r.out).generalDiagnostics;
    const hits = diags.filter((d) => d.rule === "reportMatchNotExhaustive" && d.severity === "error").map((d) => relative(realpathSync(dir), realpathSync(d.file)));
    say(hits.length === 1 && hits[0] === "bad.py", `${f}: reportMatchNotExhaustive`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
