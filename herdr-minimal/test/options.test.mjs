// Phase 9 (agentctl-yt2) criterion 1: minimal.json's layout options.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const layout = JSON.parse(readFileSync(new URL("../layouts/minimal.json", import.meta.url), "utf8"));
const options = layout.options;

/** @param {any} node @param {string} id @returns {any} */
function find(node, id) {
  if (node.id === id) return node;
  for (const c of node.children ?? []) { const f = find(c, id); if (f) return f; }
  return null;
}

test("declares exactly the six options, in order", () => {
  assert.ok(options && typeof options === "object", "root has options");
  assert.deepEqual(Object.keys(options), ["show_board", "show_git", "show_usage", "fade_unfocused", "rounded", "reduce_motion"]);
});

test("option keys match the key pattern and have nonempty labels", () => {
  assert.ok(options);
  for (const [k, o] of Object.entries(options)) {
    assert.match(k, /^[a-z_][a-z0-9_]*$/);
    assert.ok(typeof o.label === "string" && o.label.length > 0, `${k} label`);
  }
});

for (const [key, id] of [["show_board", "board"], ["show_git", "git"], ["show_usage", "usage"]]) {
  test(`${key}: switch, default true, hides ${id} when off`, () => {
    const o = options?.[key];
    assert.ok(o, `${key} declared`);
    assert.equal(o.kind, "switch");
    assert.equal(o.default, true);
    assert.deepEqual(o.set?.on, { [id]: { hidden: false } });
    assert.deepEqual(o.set?.off, { [id]: { hidden: true } });
    assert.ok(find(layout, id), `node ${id} exists`);
  });
}

test("beads sits between spaces and git, and shares the room", () => {
  const { children } = find(layout, "sidebar");
  assert.deepEqual(children.map((c) => c.id), ["spaces-tree", "board", "git", "usage"]);
  assert.deepEqual(children[1].size, { weight: 1 });
  assert.deepEqual(children[1].content, { mod: "beads", props: { sidebar: true, block: "board" } });
});

test("fade_unfocused: choice off/subtle/strong, default off, sets main pane veil", () => {
  const o = options?.fade_unfocused;
  assert.ok(o, "declared");
  assert.equal(o.kind, "choice");
  assert.equal(o.default, "off");
  assert.deepEqual(o.choices.map((c) => c.value), ["off", "subtle", "strong"]);
  for (const c of o.choices) assert.ok(c.label);
  const veil = (v) => o.set?.[v]?.main?.content?.pane?.veil;
  assert.equal(veil("off"), 0);
  assert.equal(veil("subtle"), 0.25);
  assert.equal(veil("strong"), 0.5);
});

test("rounded: switch, default true, main pane radius 10 / 0", () => {
  const o = options?.rounded;
  assert.ok(o, "declared");
  assert.equal(o.kind, "switch");
  assert.equal(o.default, true);
  assert.deepEqual(o.set?.on, { main: { content: { pane: { radius: 10 } } } });
  assert.deepEqual(o.set?.off, { main: { content: { pane: { radius: 0 } } } });
});

test("reduce_motion: switch, off by default, for the mods to read", () => {
  const o = options?.reduce_motion;
  assert.deepEqual([o?.kind, o?.default, o?.set], ["switch", false, undefined]);
});

test("no option patch sets size or limits (herdr-git layout.resize stays valid)", () => {
  assert.ok(options);
  const bad = (v) => v && typeof v === "object" &&
    Object.entries(v).some(([k, x]) => k === "size" || k === "min" || k === "max" || bad(x));
  for (const o of Object.values(options)) assert.ok(!bad(o.set));
});

test("every set patch targets an existing node id", () => {
  assert.ok(options);
  for (const o of Object.values(options))
    for (const patch of Object.values(o.set ?? {}))
      for (const id of Object.keys(patch)) assert.ok(find(layout, id), `node ${id}`);
});
