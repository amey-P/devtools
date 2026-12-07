// Claude Code PermissionRequest hook for ExitPlanMode: the plan opens in the Herdr app (peruse) to approve or send
// back. Prints nothing (Claude's own plan dialog shows) when not inside herdr-app, when the bridge is missing, or when
// the person dismisses the review. Closing the window (✕, Esc) only puts it off: the hook keeps waiting.
//
// Approve leaves plan mode into the mode the settings name (`plan.claudeMode`, default auto), then types the
// approved-plan steps (`prompts.claude.approved`) and any notes into Claude's terminal. Request changes denies
// ExitPlanMode with the feedback, so Claude revises the plan and calls it again.
/** Claude's stdin payload for a PermissionRequest hook: `tool_input` is ExitPlanMode's input bag (`plan`, and
 *  `planFilePath` on newer versions), `cwd` / `session_id` identify the asking session. */
/** @typedef {{ tool_input?: { plan?: unknown; planFilePath?: unknown; [k: string]: unknown }; cwd?: string; session_id?: string }} ClaudeHook */

/** What this hook prints to stdout (the hookSpecificOutput payload Claude reads). */
/** @typedef {{ behavior: "deny" | "allow"; message?: string; updatedInput?: { [k: string]: unknown };
 *             updatedPermissions?: { type: string; mode: string; destination: string }[] }} HookOut */

import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";

const MODES = ["auto", "acceptEdits", "default", "bypassPermissions"];
const MAX_PLAN = 2 * 1024 * 1024;

const terminal = process.env.HC_TERMINAL_ID;
if (!terminal) process.exit(0);
const appHome = process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");
const bridgePath = join(appHome, "mods", "peruse", "bin", "bridge.mjs");

let input = "";
for await (const chunk of process.stdin) input += chunk;

/** @type {ClaudeHook} */
let hook = {};
try { hook = JSON.parse(input); } catch { process.exit(0); }
const toolInput = hook.tool_input ?? {};

/** The plan file when ExitPlanMode names one we can read: it carries an edit made in the same message, which the
 *  inline `plan` may not. Else the inline plan.
 *  @returns {string} */
function readPlan() {
  const file = toolInput.planFilePath;
  if (typeof file === "string" && isAbsolute(file) && /\.mdx?$/i.test(file)) {
    try {
      const st = existsSync(file) ? statSync(file) : null;
      if (st?.isFile() && st.size <= MAX_PLAN) {
        const text = readFileSync(file, "utf8");
        if (text.trim()) return text;
      }
    } catch {}
  }
  return typeof toolInput.plan === "string" ? toolInput.plan : "";
}
const plan = readPlan();
if (!plan.trim()) process.exit(0);

let bridge;
try { bridge = await import(pathToFileURL(bridgePath).href); } catch { process.exit(0); }
if (typeof bridge.requestReview !== "function") process.exit(0);

/** @param {HookOut} decision */
const out = (decision) => process.stdout.write(JSON.stringify({
  hookSpecificOutput: { hookEventName: "PermissionRequest", decision },
}));

let result = null;
try {
  result = await bridge.requestReview({ agent: "claude", plan, cwd: hook.cwd, session: hook.session_id, handleSignals: true });
} catch { process.exit(0); }
if (!result || (result.decision !== "approve" && result.decision !== "deny")) process.exit(0);

const planFile = typeof toolInput.planFilePath === "string" ? toolInput.planFilePath : "the approved plan";
// What the agent is told comes from the review settings; the constants are the fallback for older bridges.
const said = bridge.prompts?.({ path: planFile }) ?? { deny: bridge.DENY_PREFIX ?? "", approvedWithNotes: bridge.NOTES_PREFIX ?? "" };

if (result.decision === "approve") {
  let mode = "auto";
  try { const m = bridge.claudePlanMode?.(); if (MODES.includes(m)) mode = m; } catch {}
  // ExitPlanMode needs updatedInput with "allow", or Claude still shows its own plan dialog.
  out({ behavior: "allow", updatedInput: toolInput, updatedPermissions: [{ type: "setMode", mode, destination: "session" }] });
  // An allow carries no message: queue the approved-plan steps and the notes as the next prompt.
  const steps = (said.claudeApproved ?? "").trim();
  const notes = result.notes?.trim() ? (said.approvedWithNotes ?? "") + result.notes.trim() : "";
  const next = [steps, notes].filter(Boolean).join("\n\n");
  if (next && typeof bridge.sendLater === "function") bridge.sendLater(terminal, next);
} else {
  out({ behavior: "deny", message: (said.deny ?? "") + (result.feedback ?? "").trim() });
}
