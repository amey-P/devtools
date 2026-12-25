// How the tree and the rail move, the real view in Node (scripts/harness/host.mjs).
//   node --test herdr-sidebar/space-tree/test/
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "../../../scripts/harness/host.mjs";

const MOD = fileURLToPath(new URL("..", import.meta.url));
const tab = (id, active, status = null) => ({ id, index: 1, name: id, named: true, active, status, zoomed: false });
const agent = (address, tab, status) => ({ address, tab, status, app: "pi", since: null });

/** Everything that moves, at `width`, before and after the other space is shown. */
export async function moving(width, options, mod = MOD) {
  let shown = "a";
  const space = (id, status, tabs) => ({ id, name: id, active: id === shown, status, tabs, branch: "main", machine: null });
  const host = await load(mod, { name: "space-tree", options, herdr: {
    spaces: () => [space("a", "working", [tab("a1", true, "working"), tab("a2", false)]), space("b", "blocked", [tab("b1", true, "blocked")])],
    agents: () => [agent("x", "a1", "working"), agent("y", "b1", "blocked"), agent("z", "b1", "idle")],
  } });
  try {
    const copy = await host.open();
    await copy.send("root", "on_size_change", { width, height: 900 });
    const seen = [];
    for (shown of ["a", "b"]) { copy.draw(); seen.push({ moving: host.moving(), tree: copy.tree }); await host.advance(500); }
    return seen;
  } finally { host.close(); }
}
const kinds = (frames) => [...new Set(frames.flatMap((f) => f.moving).map((m) => `${m.kind} ${m.prop}`))].sort();

test("full motion: the tree folds and slides, the rail springs, waiting dots pulse", async () => {
  assert.deepEqual(kinds(await moving(248, {})), ["loop opacity", "transition height", "transition opacity", "transition top"]);
  assert.deepEqual(kinds(await moving(60, {})), ["loop opacity", "spring height", "spring top", "spring width", "transition height", "transition opacity"]);
});

test("reduced motion: brief fades only", async () => {
  for (const width of [248, 60]) {
    const frames = await moving(width, { reduce_motion: true });
    assert.deepEqual(kinds(frames), ["transition opacity"]);
    assert.ok(frames.flatMap((f) => f.moving).every((m) => m.policy.duration <= 90));
  }
});

test("the harness keeps what a mod writes beside itself (its icons) out of the repo", async () => {
  await moving(248, {});
  assert.equal(existsSync(join(MOD, "geo")), false);
});
