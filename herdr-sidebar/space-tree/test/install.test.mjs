// Upgrading the old space tree through the real installer, in a temporary Herdr home.
//   node --test herdr-sidebar/space-tree/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const installer = fileURLToPath(new URL("../../../install.mjs", import.meta.url));
const source = (name) => readFileSync(new URL(`../${name}`, import.meta.url));

// What the old mod left behind, all to be removed.
const OBSOLETE = [
  "age.js", "geo.js", "geocache.js", "glyphs.js", "motion.js", "overrides.json",
  "icons/LICENSE", "icons/anchor.svg", "icons/apple.svg",
  "geo/one.svg", "geo/two.svg",
  "old/first/a.js", "old/first/b.js", "old/second/c.js",
  "keep/stale.js",
];
// Excluded from mirroring: never removed, nor the folder that holds them.
const PROTECTED = ["gpui-kit.d.ts", "jsconfig.json", "keep/main.js.bak"];

/** Every file and folder (with a trailing slash) under dir. */
const tree = (dir, under = "") => readdirSync(join(dir, under), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? [`${under}${e.name}/`, ...tree(dir, `${under}${e.name}/`)] : [under + e.name]))
  .sort();

test("install sidebar upgrades an old space tree, and does it again unchanged", (t) => {
  const home = mkdtempSync(join(tmpdir(), "herdr-home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  // No PATH: the installer must not find or call the real herdr-app.
  const run = (...args) => spawnSync(process.execPath, [installer, ...args],
    { encoding: "utf8", env: { HERDR_APP_HOME: home, HOME: home, PATH: "" } });
  const said = (r) => `exit ${r.status}\n${r.stdout}\n${r.stderr}`;
  const write = (path, text) => {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(join(home, path), text);
  };

  const preflight = run("status", "sidebar");
  assert.ok(preflight.stdout.split(/\r?\n/).includes(`herdr home: ${home}`), said(preflight));

  const mod = join(home, "mods", "space-tree");
  write("mods/space-tree/main.js", "// the old view\n");
  for (const f of [...OBSOLETE, ...PROTECTED]) write(`mods/space-tree/${f}`, `old ${f}\n`);
  write("mods/space-icons/geo/keep.svg", "another mod's\n");
  const before = run("status", "sidebar");
  assert.equal(before.status, 2, said(before));
  assert.match(before.stdout, /differs/);

  for (const round of ["first", "second"]) {
    const install = run("install", "sidebar");
    assert.equal(install.status, 0, `${round} install: ${said(install)}`);
    const status = run("status", "sidebar");
    assert.equal(status.status, 0, `${round} status: ${said(status)}`);
    assert.match(status.stdout, /current/);

    assert.deepEqual(tree(mod), ["gpui-kit.d.ts", "jsconfig.json", "keep/", "keep/main.js.bak", "main.js", "mod.json"], round);
    for (const f of ["main.js", "mod.json"]) assert.deepEqual(readFileSync(join(mod, f)), source(f), `${round} ${f}`);
    for (const f of PROTECTED) assert.equal(readFileSync(join(mod, f), "utf8"), `old ${f}\n`, `${round} ${f}`);
    assert.equal(readFileSync(join(home, "mods/space-icons/geo/keep.svg"), "utf8"), "another mod's\n", round);
  }
});
