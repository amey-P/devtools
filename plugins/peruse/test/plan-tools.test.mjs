// pi's plan-mode tool sets (pi/plan-tools.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { planTools, restoreTools } from "../pi/plan-tools.mjs";

const tool = (name, readOnly) => ({ name, ...(readOnly ? { annotations: { readOnlyHint: true } } : {}) });

test("plan mode keeps the plan tools that exist, in order", () => {
  const all = ["read", "bash", "edit", "write", "grep", "ls", "peruse", "ask_user", "submit_plan", "deploy"].map((n) => tool(n));
  assert.deepEqual(planTools(["read", "bash", "edit", "write", "deploy"], all),
    ["read", "bash", "grep", "ls", "write", "edit", "ask_user", "peruse", "submit_plan"]);
});

test("active tools that say they're read-only stay too; inactive ones don't", () => {
  const all = [tool("read"), tool("mcp_search", true), tool("mcp_docs", true), tool("mcp_write")];
  assert.deepEqual(planTools(["read", "mcp_search", "mcp_write"], all), ["read", "mcp_search"]);
});

test("ending plan mode restores the saved set exactly", () => {
  const before = ["read", "bash", "edit", "write", "deploy"];
  assert.deepEqual(restoreTools(before, ["read", "submit_plan"]), before);
});

test("with nothing saved, the basics come back and the plan-only tools go", () => {
  assert.deepEqual(restoreTools(undefined, ["read", "grep", "submit_plan", "peruse"]),
    ["read", "bash", "edit", "write", "grep", "peruse"]);
});
