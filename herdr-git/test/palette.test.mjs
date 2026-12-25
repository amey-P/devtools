// node --test 'herdr-*/**/test/*.test.mjs'   (dev-only; repo-level check of every mod.json "palette")
// node: built-ins only; this is not a mod module.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));

// Mods we ship that mod.open may target. Keep in step with install.mjs SPEC and
// herdr-peruse/install.mjs MODS.
const KNOWN_MODS = [
  "git", "beads", "space-icons", "space-tree", "agent-usage", "usage-settings",
  "peruse", "peruse-inbox", "peruse-settings", "review", "fleet",
];

function findModJsons(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".git" || e.name === "herdr-gleam" || e.name === ".orch") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) findModJsons(p, out);
    else if (e.name === "mod.json") out.push(p);
  }
  return out;
}

// [{ file: "herdr-git/mod.json", entries: [...] }] for each mod.json that has "palette"
function palettes() {
  const found = [];
  for (const p of findModJsons(root)) {
    const json = JSON.parse(readFileSync(p, "utf8"));
    if (json && !Array.isArray(json) && Array.isArray(json.palette)) {
      found.push({ file: relative(root, p).split(sep).join("/"), entries: json.palette });
    }
  }
  return found;
}

const all = () => palettes().flatMap((f) => f.entries.map((e) => ({ file: f.file, ...e })));

test("palette: the four expected entries exist", () => {
  const expected = {
    "herdr-git/mod.json": { title: "Git: worktrees and history", name: "git", group: "Git", words: "commit graph history worktree" },
    "herdr-usage/usage-settings/mod.json": { title: "Usage settings", name: "usage-settings", group: "Usage" },
    "herdr-peruse/mod-inbox/mod.json": { title: "Peruse inbox", name: "peruse-inbox", group: "Peruse" },
    "herdr-peruse/mod-settings/mod.json": { title: "Peruse settings", name: "peruse-settings", group: "Peruse" },
  };
  const byFile = new Map(palettes().map((f) => [f.file, f.entries]));
  for (const [file, want] of Object.entries(expected)) {
    const entries = byFile.get(file);
    assert.ok(entries, `${file} has a "palette" array`);
    assert.equal(entries.length, 1, `${file} has exactly one palette entry`);
    const [e] = entries;
    assert.equal(e.title, want.title, file);
    assert.equal(e.command, "mod.open", file);
    assert.deepEqual(e.args, { name: want.name }, file);
    assert.equal(e.group, want.group, file);
    if (want.words !== undefined) assert.equal(e.words, want.words, file);
  }
});

test("palette: every entry has nonempty title, command and group", () => {
  const entries = all();
  assert.ok(entries.length > 0, "at least one palette entry in the repo");
  for (const e of entries) {
    for (const k of ["title", "command", "group"]) {
      assert.equal(typeof e[k], "string", `${e.file}: ${k} is a string`);
      assert.ok(e[k].trim().length > 0, `${e.file}: ${k} is nonempty (${JSON.stringify(e.title)})`);
    }
  }
});

test("palette: no command+args pair appears twice", () => {
  const seen = new Map();
  for (const e of all()) {
    const key = JSON.stringify([e.command, e.args ?? null]);
    assert.ok(!seen.has(key), `${e.file} duplicates ${seen.get(key)}: ${key}`);
    seen.set(key, e.file);
  }
});

test("palette: mod.open args.name is a mod we ship", () => {
  for (const e of all()) {
    if (e.command !== "mod.open") continue;
    assert.ok(KNOWN_MODS.includes(e.args?.name), `${e.file}: unknown mod ${JSON.stringify(e.args?.name)}`);
  }
});

let hasHerdrApp = true;
let known = [];
try {
  known = JSON.parse(execFileSync("herdr-app", ["commands"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })).map((c) => c.name);
} catch {
  hasHerdrApp = false;
}

test("palette: every command is a herdr-app command", { skip: hasHerdrApp ? false : "herdr-app not on PATH" }, () => {
  for (const e of all()) assert.ok(known.includes(e.command), `${e.file}: ${e.command} not in herdr-app commands`);
});
