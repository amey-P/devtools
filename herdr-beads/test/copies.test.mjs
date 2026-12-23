// herdr-beads/git/ holds copies of herdr-git's modules, because a mod can't import from another mod's folder.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const name of ["discover", "paths", "load", "scan", "worktrees", "ui", "visible"]) {
  test(`git/${name}.js matches herdr-git`, () => {
    const read = (/** @type {string} */ path) => readFileSync(new URL(path, import.meta.url));
    assert.ok(read(`../git/${name}.js`).equals(read(`../../herdr-git/${name}.js`)),
      `herdr-beads/git/${name}.js has drifted. Make the change in herdr-git, then from the repo root: cp herdr-git/${name}.js herdr-beads/git/`);
  });
}
