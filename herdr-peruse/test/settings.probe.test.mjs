// What a left press on a settings field does today (mod/settings.js), next to a decision form's field (mod/choice.js).
// The test host has no native fields: this shows which of the mod's own handlers a press reaches, bubbling from the
// field, and where they leave the keyboard. It doesn't show what Herdr's Input does with a press itself.
//   node --test herdr-peruse/test/settings.probe.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { load, walk } from "../../scripts/harness/host.mjs";

const MOD = fileURLToPath(new URL("../mod", import.meta.url));
const host = await load(MOD, { name: "peruse" });
after(() => host.close());

/** Presses the first element with `tag` under the element `under`, bubbling until a handler stops it, with the
 *  keyboard starting on the field (not on any of the mod's handles).
 *  @returns {{ reached: (string | null)[], keyboard: unknown }} the ids (or tags) of the elements whose handler ran */
function press(copy, under, tag) {
  const root = walk(copy.tree).find((n) => n.node.id === under);
  const hit = walk(copy.tree).find((n) => n.node.tag === tag && n.around.includes(root.node));
  assert.ok(hit, `no ${tag} under ${under}`);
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

test("a settings number field and text field: the press reaches #settings-body, which takes the keyboard for the window", async () => {
  const copy = await host.open({ settings: true, float: true });
  const win = copy.view.settingsWindow;
  for (const [tab, tag] of [["window", "Input.new"], ["prompts", "Textarea.new"]]) {
    win.tab = tab;
    copy.draw();
    const got = press(copy, "settings-body", tag);
    assert.deepEqual(got.reached, ["settings-body"], tag);
    assert.equal(got.keyboard, win.h, `${tag}: the window's handle has the keyboard`);
  }
  copy.close();
});

test("for comparison, a decision form's text field stops the press before anything around it", async () => {
  host.write("data/peruse/rv-ask/meta.json", { pill: false, pane: null });
  host.write("data/peruse/rv-ask/request.json", { id: "rv-ask", kind: "choice", mode: "decision", agent: "pi", terminal: "term1",
    title: "Pick", content: "", file: null, session: null, version: 1, created: host.state.now,
    questions: [{ question: "Which?", options: [{ label: "A" }, { label: "B" }] }] });
  const copy = await host.open({ id: "rv-ask" });
  copy.view.reader.choice.toggleOther(0, copy.cx); // picks Other, which makes its field
  await host.advance(500);
  copy.draw();
  const field = walk(copy.tree).find((n) => n.node.tag === "Input.new");
  assert.ok(field, "the Other field is drawn");
  const got = press(copy, copy.tree.id, "Input.new");
  assert.equal(got.reached.length, 1, `only the field's own wrapper: ${got.reached}`);
  assert.equal(got.keyboard, null, "nothing moved the keyboard off the field");
  copy.close();
});
