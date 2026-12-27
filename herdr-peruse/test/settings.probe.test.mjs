// A left press on a settings field must stay with the field: if it reaches a handler that focuses the window, the
// keyboard leaves the field and nothing can be typed. Over every field in the spec, plus the font search.
// The test host has no native fields: this shows which of the mod's own handlers a press reaches, bubbling from the
// field, and where they leave the keyboard. It doesn't show what Herdr's Input does with a press itself.
//   node --test herdr-peruse/test/settings.probe.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { load, walk } from "../../scripts/harness/host.mjs";
import { TABS } from "../mod/settings-spec.js";

const MOD = fileURLToPath(new URL("../mod", import.meta.url));
const host = await load(MOD, { name: "peruse" });
after(() => host.close());

/** Presses the first Input or Textarea under the element `under`, bubbling until a handler stops it, with the keyboard
 *  starting on the field (not on any of the mod's handles).
 *  @returns {{ reached: (string | null)[], keyboard: unknown }} the ids (or tags) of the elements whose handler ran */
function press(copy, under) {
  const root = walk(copy.tree).find((n) => n.node.id === under);
  assert.ok(root, `${under} is drawn`);
  const hit = walk(copy.tree).find((n) => /^(Input|Textarea)\.new$/.test(n.node.tag) && (n.node === root.node || n.around.includes(root.node)));
  assert.ok(hit, `no field under ${under}`);
  host.state.keyboard = null;
  const reached = [];
  let stopped = false;
  for (const node of [hit.node, ...hit.around.toReversed()]) {
    for (const h of node.handlers.filter((h) => h.event === "on_mouse_down" && h.button === "left")) {
      reached.push(node.id ?? node.tag);
      copy.within(h.fn, { button: "left" }, { stop_propagation: () => { stopped = true; } });
    }
    if (stopped) break;
  }
  return { reached, keyboard: host.state.keyboard };
}

const typed = TABS.flatMap((tab) => tab.sections.flatMap((s) => s.fields
  .filter((f) => ["number", "line", "text"].includes(f.control)).map((f) => ({ tab, path: f.path }))));

for (const float of [true, false]) test(`${float ? "its own window" : "inside a review"}: a press on any field stays with the field`, async () => {
  const copy = await host.open(float ? { settings: true, float: true } : { settings: true, float: true, overlay: "o" });
  const win = copy.view.settingsWindow;
  if (!float) win.onClose = () => {};
  assert.ok(typed.length > 25, "the spec has its fields");
  for (const { tab, path } of typed) {
    win.tab = tab.id;
    if (tab.collapsed) win.open.add(path);
    copy.draw();
    const got = press(copy, `st-${path}`);
    assert.deepEqual(got.reached, [`st-${path}`], path);
    assert.equal(got.keyboard, null, `${path}: the keyboard moved`);
  }
  win.tab = "ui";
  win.fontOpen = "ui.font";
  copy.draw();
  assert.deepEqual(press(copy, "st-ui.font-search").reached, ["st-ui.font-search"]);
  copy.close();
});

test("for comparison, a press beside the fields does give the window the keyboard", async () => {
  const copy = await host.open({ settings: true, float: true });
  const win = copy.view.settingsWindow;
  host.state.keyboard = null;
  await copy.click("st-section-open");
  assert.equal(host.state.keyboard, win.h);
  copy.close();
});
