// node --test scripts/test/   Needs git, cargo with clippy, and uvx.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { flatToml, levelOf } from "../lib.mjs";

const SKILL = fileURLToPath(new URL("../..", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "strict-setup-test-"));
after(() => rmSync(root, { recursive: true, force: true }));

/** @param {string} name @param {Record<string, string>} tree */
function repo(name, tree) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(tree)) {
    mkdirSync(dirname(join(dir, f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  assert.equal(spawnSync("git", ["init", "-q"], { cwd: dir }).status, 0);
  return dir;
}
/** @param {string} script @param {string} dir */
const run = (script, dir) => spawnSync(process.execPath, [join(SKILL, "scripts", script), dir], { encoding: "utf8" });
/** @param {string} dir */
const recon = (dir) => { const r = run("recon.mjs", dir); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
/** @param {string} name */
const block = (name) => /```toml\n(.*?)```/s.exec(readFileSync(join(SKILL, "references", name), "utf8"))?.[1] ?? "";
/** @param {string} n @param {string} rest */
const pkg = (n, rest) => `[package]\nname = "${n}"\nversion = "0.0.0"\nedition = "2021"\n${rest}`;

const workspace = (/** @type {string} */ lints) => ({
  "Cargo.toml": `[workspace]\nresolver = "2"\nmembers = ["a", "b", "c"]\n${lints}`,
  "a/Cargo.toml": pkg("a", "[lints]\nworkspace = true\n"), "a/src/lib.rs": "",
  "b/Cargo.toml": pkg("b", '[lints.clippy]\nindexing_slicing = "allow" # plots\nunwrap_used = "deny"\n'), "b/src/lib.rs": "",
  "c/Cargo.toml": pkg("c", ""), "c/src/lib.rs": "",
});

test("flatToml reads tables, dotted keys, inline tables and comments", () => {
  const t = flatToml('[lints]\nclippy.x = { level = "deny", priority = -1 } # why\n[a."b"]\nc = "has # inside"\n');
  assert.equal(levelOf(t.get("lints.clippy.x") ?? ""), "deny");
  assert.equal(t.get("a.b.c"), '"has # inside"');
});

test("recon tells inheriting, own-table and unlinted crates apart", () => {
  const r = recon(repo("ws", workspace(block("rust.md"))));
  const by = Object.fromEntries(r.rust.crates.map((/** @type {{name: string}} */ c) => [c.name, c]));
  assert.deepEqual([by.a.lints, by.b.lints, by.c.lints], ["workspace", "own", "none"]);
  assert.deepEqual(by.a.missing, []);
  assert.ok(by.b.missing.includes("clippy.wildcard_enum_match_arm"));
  assert.ok(!by.b.missing.includes("clippy.unwrap_used"), "a stricter level is not missing");
  assert.deepEqual(by.b.allowed, ["clippy.indexing_slicing"]);
  assert.ok(by.c.missing.length > 0);
});

test("recon handles a mixed repo and an existing gate", () => {
  const r = recon(repo("mixed", {
    "Cargo.toml": pkg("m", ""), "src/lib.rs": "", "justfile": "x := 'y'\ncheck: lint\nlint *args:\n    true\n",
    "py/pyproject.toml": '[project]\nname = "p"\nversion = "0"\nrequires-python = ">=3.12"\n[tool.mypy]\nstrict = true\n',
    "py/ruff.toml": "", "AGENTS.md": "", ".claude/settings.json": '{"hooks":{"Stop":[]}}',
  }));
  assert.equal(r.rust.crates[0].lints, "none");
  assert.deepEqual(r.python[0].otherCheckers, ["mypy"]);
  assert.deepEqual(r.python[0].overriddenBy, ["ruff.toml"]);
  assert.deepEqual(r.gate.just[0].recipes, ["check", "lint"]);
  assert.deepEqual(r.hooks.claude[0].events, ["Stop"]);
  assert.deepEqual(r.agentFiles, ["AGENTS.md"]);
});

test("recon handles an empty repo", () => {
  const r = recon(repo("empty", {}));
  assert.deepEqual([r.rust.crates, r.python, r.ci], [[], [], []]);
});

test("the Rust block catches both violations, and prove fails without it", () => {
  const single = block("rust.md").replaceAll("[workspace.lints", "[lints");
  const good = run("prove.mjs", repo("rust-on", { "Cargo.toml": pkg("on", single), "src/lib.rs": "" }));
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.match(good.stdout, /ok {3}on: wildcard_enum_match_arm\nok {3}on: partial_pub_fields/);
  const off = run("prove.mjs", repo("rust-off", { "Cargo.toml": pkg("off", ""), "src/lib.rs": "" }));
  assert.equal(off.status, 1);
  assert.match(off.stdout, /FAIL off: wildcard_enum_match_arm/);
});

test("the Python block catches a missing case, and prove fails without it", () => {
  const project = '[project]\nname = "p"\nversion = "0"\nrequires-python = ">=3.12"\n';
  const dir = repo("py-on", { "pyproject.toml": project + block("python.md") });
  assert.deepEqual(recon(dir).python[0].missing, []);
  const good = run("prove.mjs", dir);
  assert.equal(good.status, 0, good.stdout + good.stderr);
  assert.equal(run("prove.mjs", repo("py-off", { "pyproject.toml": project })).status, 1);
});

test("the Claude Code hook passes, blocks once, and skips when already active", () => {
  const md = readFileSync(join(SKILL, "references/enforce.md"), "utf8");
  const hook = /## Claude Code hook.*?```sh\n(.*?)```/s.exec(md)?.[1] ?? "";
  const dir = repo("hook", { "a.rs": "", "justfile": "lint:\n    @echo broken; exit 1\n", "gate.sh": hook });
  const go = (/** @type {string} */ input) =>
    spawnSync("sh", [join(dir, "gate.sh")], { input, encoding: "utf8", env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });
  const blocked = go('{"stop_hook_active":false}');
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /broken/);
  assert.equal(go('{"stop_hook_active":true}').status, 0);
  writeFileSync(join(dir, "justfile"), "lint:\n    @true\n");
  assert.equal(go('{"stop_hook_active":false}').status, 0);
});
