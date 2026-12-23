import test from "node:test";
import assert from "node:assert/strict";
import { bd, flatten, mount, row } from "./host.mjs";

// Already loaded by host.mjs, which stands in for Herdr while it is.
const { boardKey } = await import("../board.js");

const beads = [
  row("demo-a", { status: "in_progress" }),
  row("demo-b"),
  row("demo-c", { dependencies: [{ issue_id: "demo-c", depends_on_id: "demo-a", type: "blocks" }] }),
  ...[1, 2, 3, 4, 5, 6].map((n) => row("demo-z" + n, { status: "closed", closed_at: `2026-01-0${n}T00:00:00Z` })),
];

async function open(width = 1400) {
  const m = await mount({ exec: bd({ "/repo": { beads, ready: ["demo-b"] } }).exec });
  await m.draw();
  m.view.size = { width, height: 900 };
  await m.draw();
  const copied = [];
  m.press = async (key, more = {}) => {
    let stopped = false;
    boardKey(m.view, { key, key_char: key.length === 1 ? key : undefined, modifiers: {}, ...more },
      { ...m.cx, stop_propagation() { stopped = true; }, write_to_clipboard: (s) => copied.push(s) });
    await m.draw();
    return stopped;
  };
  m.copied = copied;
  return m;
}
const has = (m, text) => m.texts().some((s) => s === text);

test("the board draws its columns, cards and the closed tail", async () => {
  const m = await open();
  for (const text of ["In progress", "Ready", "Blocked", "Closed", "Title of demo-a", "Waits on a", "Show 2 more · 6 total", "All work"]) {
    assert.ok(has(m, text), text);
  }
  assert.ok(m.get("card-demo-a"));
  assert.ok(!m.get("card-demo-z1"));
  m.get("more").handlers.on_click({}, { ...m.cx });
  await m.draw();
  assert.ok(m.get("card-demo-z1"));
});

test("narrow: four count buttons over one list", async () => {
  const m = await open(1000);
  for (const column of ["run", "ready", "blocked", "closed"]) assert.ok(m.get("tab-" + column), column);
  assert.ok(m.get("stack"));
  assert.ok(!m.get("list-run"));
});

test("keys move, jump, copy and back out", async () => {
  const m = await open(), v = m.view;
  assert.equal(v.sel, "demo-a");
  await m.press("l");
  assert.equal(v.sel, "demo-b");
  await m.press("3");
  assert.equal(v.sel, "demo-c");
  await m.press("y");
  assert.deepEqual(m.copied, ["demo-c"]);
  assert.ok(has(m, "Copied demo-c"));
  await m.press("tab");
  assert.equal(v.focus, "detail");
  await m.press("escape");
  assert.equal(v.focus, "list");
  await m.press("?");
  assert.ok(m.get("keys-menu"));
  await m.press("h");
  assert.equal(v.sel, "demo-c", "a menu owns the keys");
  await m.press("escape");
  assert.equal(v.menu, null);
  assert.equal(await m.press("c"), false, "claim is not a key yet");
});

test("no board key acts while searching, and Escape hands the keys back", async () => {
  const m = await open(), v = m.view;
  await m.press("/");
  assert.equal(v.typing, true);
  await m.press("l");
  assert.equal(v.sel, "demo-a");
  await m.press("escape");
  assert.equal(v.typing, false);
});

test("Escape clears a filter before it closes the board", async () => {
  const m = await open(), v = m.view;
  v.setFilter({ readyOnly: true }, m.cx);
  await m.draw();
  assert.ok(has(m, "0 of 1 match"));
  await m.press("escape");
  assert.equal(v.filter.readyOnly, false);
});

test("a closed panel gives the keys back", async () => {
  const m = await open(), v = m.view;
  await m.press("tab");
  v.panel = false;
  await m.press("l");
  assert.equal(v.sel, "demo-b");
});

test("nothing drawn is a control that writes", async () => {
  const m = await open();
  const ids = flatten(m.root).map((n) => n?.fields?.id).filter((id) => typeof id === "string");
  assert.deepEqual(ids.filter((id) => /claim|close-bead|reopen|pri-|paste/.test(id)), []);
});
