// Reduced motion in Peruse's windows (the notch: notch.test.mjs): the review, a decision, the inbox, the settings.
//   node --test herdr-peruse/test/reduced.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { load } from "../../scripts/harness/host.mjs";
import { arrive } from "./notch.scenario.js";

const MOD = fileURLToPath(new URL("../mod", import.meta.url));
export const WINDOWS = {
  review: { id: "rv-plan", float: true, overlay: "o" },
  decision: { id: "rv-ask", float: true, overlay: "o" },
  inbox: { inbox: true, float: true, overlay: "o" },
  settings: { settings: true, float: true, overlay: "o" },
};

/** Opens a window, then closes it: its trees, and all that moved. */
export async function film(props, { options, config, mod = MOD } = {}) {
  const host = await load(mod, { name: "peruse", options, mounts: () => false });
  try {
    if (config) host.write("data/peruse/config.json", config);
    arrive(host, "rv-plan", 1); arrive(host, "rv-ask", 2, "choice");
    const copy = await host.open(props), trees = [], moving = [];
    const look = () => { trees.push(copy.tree); moving.push(...host.moving()); };
    if (copy.get("review")) await copy.send("review", "on_size_change", { width: 1200, height: 800 });
    look();
    for (const ms of [20, 500]) { await host.advance(ms); look(); }
    const view = copy.view.inbox ?? copy.view.settingsWindow ?? copy.view.reader;
    copy.within(() => (copy.view.settingsWindow ? view.close() : view.closeWindow()));
    await host.advance(1);
    if (host.copy) look();
    await host.advance(200);
    return { trees, moving, closed: host.did.closed.length > 0 };
  } finally { host.close(); }
}

for (const [name, props] of Object.entries(WINDOWS)) test(`${name}: only brief fades, and it still closes`, async () => {
  const full = await film(props);
  assert.ok(full.moving.some((m) => m.kind === "spring" && m.prop === "top"), "it does move otherwise");
  for (const how of [{ options: { reduce_motion: true } }, { config: { ui: { motion: "reduced" } } }]) {
    const { moving, closed } = await film(props, how);
    // The setting is read from disk: what is drawn before that can't know it yet.
    const known = how.options ? moving : moving.slice(moving.findIndex((m) => m.policy?.duration === 90));
    assert.ok(known.length > 0);
    for (const m of known) assert.ok(m.kind === "transition" && m.prop === "opacity" && m.policy.duration <= 90, JSON.stringify(m));
    assert.ok(closed);
  }
});

test("saving the settings keeps an old motion line, which only the person deletes", async () => {
  const host = await load(MOD, { name: "peruse" });
  try {
    host.write("data/peruse/config.json", { ui: { motion: "reduced" } });
    const copy = await host.open(WINDOWS.settings);
    await host.advance(500);
    await copy.click("st-window.focus");
    await copy.click("st-save");
    await host.advance(50);
    assert.deepEqual((({ ui, window }) => ({ ui, window }))(JSON.parse(host.read("data/peruse/config.json"))), { ui: { motion: "reduced" }, window: { focus: false } });
  } finally { host.close(); }
});
