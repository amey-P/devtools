// The Claude ExitPlanMode hook (bin/claude-plan.mjs) against a stub bridge: what it prints for each decision.
//   node --test plugins/peruse/test
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HOOK = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "claude-plan.mjs");

/** A herdr-app home whose bridge answers `result`, records the plan it was shown and what it was asked to type.
 *  `extra` adds stale prompt fields to the stub, to check the hook ignores them. */
function home(result, mode = "acceptEdits", extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), "peruse-plan-"));
  mkdirSync(join(dir, "mods", "peruse", "bin"), { recursive: true });
  writeFileSync(join(dir, "mods", "peruse", "bin", "bridge.mjs"), `
import { writeFileSync } from "node:fs";
const dir = ${JSON.stringify(dir)};
export async function requestReview(o) { writeFileSync(dir + "/shown.txt", o.plan); return ${JSON.stringify(result)}; }
export function prompts({ path } = {}) { return { deny: "DENY:", approvedWithNotes: "NOTES:", ...${JSON.stringify(extra)} }; }
export function claudePlanMode() { return ${JSON.stringify(mode)}; }
export function sendLater(terminal, text) { writeFileSync(dir + "/sent.txt", terminal + "|" + text); }
`);
  return dir;
}

function run(dir, toolInput, env = { HC_TERMINAL_ID: "t1" }) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: JSON.stringify({ tool_input: toolInput, cwd: dir, session_id: "s" }),
    env: { PATH: process.env.PATH, HERDR_APP_HOME: dir, ...env }, encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
}
const read = (dir, f) => { try { return readFileSync(join(dir, f), "utf8"); } catch { return null; } };

test("approve allows ExitPlanMode into the configured mode and queues only the notes", () => {
  const dir = home({ decision: "approve", notes: "keep it small" });
  const out = run(dir, { plan: "# Plan" });
  assert.equal(out.hookEventName, "PermissionRequest");
  assert.equal(out.decision.behavior, "allow");
  assert.deepEqual(out.decision.updatedInput, { plan: "# Plan" });
  assert.deepEqual(out.decision.updatedPermissions, [{ type: "setMode", mode: "acceptEdits", destination: "session" }]);
  assert.equal(read(dir, "sent.txt"), "t1|NOTES:keep it small");
});

test("approve without notes queues nothing", () => {
  const dir = home({ decision: "approve" });
  const out = run(dir, { plan: "# Plan" });
  assert.equal(out.decision.behavior, "allow");
  assert.equal(read(dir, "sent.txt"), null);
});

test("a stale claudeApproved prompt field is ignored", () => {
  const dir = home({ decision: "approve", notes: "fix the tests" }, "acceptEdits", { claudeApproved: "STEPS" });
  run(dir, { plan: "# Plan" });
  assert.equal(read(dir, "sent.txt"), "t1|NOTES:fix the tests");
  const plain = home({ decision: "approve" }, "acceptEdits", { claudeApproved: "STEPS" });
  run(plain, { plan: "# Plan" });
  assert.equal(read(plain, "sent.txt"), null);
});

test("an unknown mode from the bridge falls back to auto", () => {
  const dir = home({ decision: "approve" }, "plan");
  assert.equal(run(dir, { plan: "# Plan" }).decision.updatedPermissions[0].mode, "auto");
});

test("deny sends the feedback back", () => {
  const dir = home({ decision: "deny", feedback: "  split phase 2 \n" });
  assert.deepEqual(run(dir, { plan: "# Plan" }).decision, { behavior: "deny", message: "DENY:split phase 2" });
  assert.equal(read(dir, "sent.txt"), null);
});

test("dismissed prints nothing, so Claude's own dialog shows", () => {
  assert.equal(run(home({ decision: "dismissed" }), { plan: "# Plan" }), null);
  assert.equal(run(home(null), { plan: "# Plan" }), null);
});

test("the plan file wins over the inline plan", () => {
  const dir = home({ decision: "approve", notes: "use the file" });
  const file = join(dir, "plan.md");
  writeFileSync(file, "# From the file");
  run(dir, { plan: "# Inline", planFilePath: file });
  assert.equal(read(dir, "shown.txt"), "# From the file");
  assert.equal(read(dir, "sent.txt"), "t1|NOTES:use the file");
  run(dir, { plan: "# Inline", planFilePath: join(dir, "missing.md") });
  assert.equal(read(dir, "shown.txt"), "# Inline");
});

test("outside Herdr (no HC_TERMINAL_ID) it steps aside", () => {
  const dir = home({ decision: "approve" });
  assert.equal(run(dir, { plan: "# Plan" }, {}), null);
  assert.equal(read(dir, "shown.txt"), null);
});
