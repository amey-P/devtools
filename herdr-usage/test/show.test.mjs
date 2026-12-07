// Phase 9 (agentctl-yt2) slice 3: agent-usage shows/scans unless layoutOptions().show_usage === false.
import { test } from "node:test";
import assert from "node:assert/strict";
import { usageShown } from "../agent-usage/show.js";

test("show_usage false means hidden (no scans)", () => {
  assert.equal(usageShown({ show_usage: false }), false);
});
test("show_usage true means shown", () => {
  assert.equal(usageShown({ show_usage: true }), true);
});
test("undefined show_usage (other layouts) counts as shown", () => {
  assert.equal(usageShown({}), true);
  assert.equal(usageShown({ compact: true }), true);
});
test("missing or null options count as shown", () => {
  assert.equal(usageShown(undefined), true);
  assert.equal(usageShown(null), true);
});
test("only a literal false hides", () => {
  assert.equal(usageShown({ show_usage: 0 }), true);
  assert.equal(usageShown({ show_usage: "false" }), true);
});
