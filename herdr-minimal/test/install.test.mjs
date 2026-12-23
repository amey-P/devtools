// The minimal layout shows the beads mod, which only the beads target installs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const installer = fileURLToPath(new URL("../../install.mjs", import.meta.url));

test("minimal without the beads mod says to install beads", (t) => {
  const home = mkdtempSync(join(tmpdir(), "herdr-home-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  // No PATH: the installer must not find or call the real herdr-app.
  const run = (...args) => spawnSync(process.execPath, [installer, ...args],
    { encoding: "utf8", env: { HERDR_APP_HOME: home, HOME: home, PATH: "" } });
  const hint = /needs mods\/beads, which isn't installed: node install\.mjs install beads/;

  const install = run("install", "minimal");
  assert.equal(install.status, 0, install.stderr);
  assert.match(install.stderr, hint);
  assert.ok(!existsSync(join(home, "mods", "beads")), "install minimal copies no more than before");
  const status = run("status", "minimal");
  assert.equal(status.status, 2);
  assert.match(status.stderr, hint);

  assert.equal(run("install", "beads").status, 0);
  const after = run("status", "minimal");
  assert.equal(after.status, 0, after.stdout + after.stderr);
  assert.doesNotMatch(run("install", "minimal").stderr, hint);
});
