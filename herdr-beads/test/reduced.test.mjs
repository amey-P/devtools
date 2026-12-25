// Reduced motion: bars, rows and folds jump instead of easing.
//   node --test herdr-beads/test/reduced.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { bd, flatten, mount, row } from "./host.mjs";

const beads = [row("demo-0", { issue_type: "epic" }), row("demo-1", { status: "in_progress", parent: "demo-0" }), row("demo-2", { parent: "demo-0" }),
  row("demo-3", { dependencies: [{ type: "blocks", depends_on_id: "demo-1" }] })];

/** The ids of what eases, in the board with a bead open and in the sidebar. */
async function easing(options) {
  const ids = [];
  for (const props of [{}, { sidebar: true, block: "board" }]) {
    const ui = await mount({ exec: bd({ "/repo": { beads, ready: ["demo-2"] } }).exec, props, more: { options } });
    await ui.draw();
    if (props.sidebar) ui.view.size = { width: 248, height: 700 };
    else { ui.view.size = { width: 1200, height: 800 }; ui.view.sel = "demo-1"; }
    await ui.draw();
    ids.push(...flatten(ui.root).filter((n) => n?.fields?.transition || n?.fields?.spring || n?.fields?.loop).map((n) => n.fields.id.replace(/-.*/, "")));
  }
  return [...new Set(ids)].sort();
}

test("the board and the sidebar ease, and under reduced motion nothing does", async () => {
  assert.deepEqual(await easing({}), ["epic", "fill", "fold", "reason", "slot"]);
  assert.deepEqual(await easing({ reduce_motion: true }), []);
});
