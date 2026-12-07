// The tool sets for pi's plan mode (pi/index.ts): what the model has while planning, and what comes back after.
// Pure, so it can be tested without pi (test/plan-tools.test.mjs).

/** Tools the model keeps while planning, when they exist. write/edit stay so it can write the plan file: the
 *  tool_call gate in index.ts limits them to markdown inside the working directory. */
export const PLAN_TOOLS = ["read", "bash", "grep", "find", "ls", "write", "edit", "ask_user", "peruse", "submit_plan", "subagent"];
/** Tools that only make sense while planning: never restored. */
export const PLAN_ONLY = ["submit_plan"];
/** What normal mode needs at least, when no tool set was saved on entry. */
export const NORMAL_TOOLS = ["read", "bash", "edit", "write"];

/** The plan-mode tool set: PLAN_TOOLS that exist, plus tools that were active and declare themselves read-only
 *  (an MCP read tool, say).
 *  @param {string[]} before the active tools when plan mode started
 *  @param {{ name: string, annotations?: { readOnlyHint?: boolean } }[]} all every configured tool (pi.getAllTools())
 *  @returns {string[]} */
export function planTools(before, all) {
  const names = new Set(all.map((t) => t.name));
  const readOnly = new Set(all.filter((t) => t.annotations?.readOnlyHint === true).map((t) => t.name));
  const keep = PLAN_TOOLS.filter((n) => names.has(n));
  for (const n of before) if (readOnly.has(n) && !keep.includes(n)) keep.push(n);
  return keep;
}

/** The tool set to return to when plan mode ends: the one saved on entry, or (nothing saved, e.g. an older
 *  session) the current set without the plan-only tools, plus the normal basics.
 *  @param {string[] | undefined} before @param {string[]} current @returns {string[]} */
export function restoreTools(before, current) {
  const base = before ?? [...NORMAL_TOOLS, ...current];
  return [...new Set(base)].filter((n) => !PLAN_ONLY.includes(n));
}
