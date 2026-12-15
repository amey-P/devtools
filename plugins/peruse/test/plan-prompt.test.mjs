// pi's plan-mode prompt selection (pi/plan-prompt.mjs), and its lock to the defaults JSON.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { choosePlanPrompt, FULL_PLAN_PROMPT, MINIMAL_PLAN_PROMPT } from "../pi/plan-prompt.mjs";

const DEFAULTS = JSON.parse(readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "herdr-peruse", "mod", "config.defaults.json"), "utf8"));
const norm = (v) => (Array.isArray(v) ? v.join("\n") : String(v)).replace(/\r\n/g, "\n").trim();

test("minimal is the default prompt and stays light", () => {
  assert.equal(choosePlanPrompt({ tool: "submit_plan" }), choosePlanPrompt({ prompting: "minimal", tool: "submit_plan" }));
  assert.equal(choosePlanPrompt({ prompting: "minimal", full: "FULL CUSTOM", tool: "submit_plan" }),
    MINIMAL_PLAN_PROMPT.replaceAll("{tool}", "submit_plan"));
  const minimal = choosePlanPrompt({ tool: "submit_plan" });
  assert.match(minimal, /PLAN MODE/);
  assert.match(minimal, /submit_plan/);
  assert.match(minimal, /markdown plan files inside the working directory/);
  for (const word of ["beads", "Bead:", "handoff", "demo", "scout", "reviewer", "template"]) {
    assert.ok(!minimal.toLowerCase().includes(word.toLowerCase()), `minimal prompt should not mention ${word}`);
  }
});

test("full uses the configured prompt when non-empty and falls back to FULL_PLAN_PROMPT otherwise", () => {
  assert.equal(choosePlanPrompt({ prompting: "full", full: "MY FULL {tool}", tool: "submit_plan" }), "MY FULL submit_plan");
  assert.equal(choosePlanPrompt({ prompting: "full", full: ["LINE 1", "LINE 2 {tool}"], tool: "submit_plan" }),
    "LINE 1\nLINE 2 submit_plan");
  assert.equal(choosePlanPrompt({ prompting: "full", full: "   ", tool: "submit_plan" }),
    FULL_PLAN_PROMPT.replaceAll("{tool}", "submit_plan"));
  assert.equal(choosePlanPrompt({ prompting: "full", full: "", tool: "submit_plan" }),
    FULL_PLAN_PROMPT.replaceAll("{tool}", "submit_plan"));
});

test("the {tool} placeholder is filled in both prompts", () => {
  for (const p of [MINIMAL_PLAN_PROMPT, FULL_PLAN_PROMPT]) {
    assert.match(p, /\{tool\}/);
    const filled = choosePlanPrompt({ prompting: p === MINIMAL_PLAN_PROMPT ? "minimal" : "full", tool: "my_plan_tool" });
    assert.ok(!filled.includes("{tool}"));
    assert.match(filled, /my_plan_tool/);
  }
});

test("FULL_PLAN_PROMPT is locked to config.defaults.json prompts.pi.planMode", () => {
  const pi = DEFAULTS.prompts.pi;
  assert.ok(["minimal", "full"].includes(DEFAULTS.plan.prompting));
  assert.equal(DEFAULTS.plan.prompting, "minimal");
  assert.equal(norm(pi.planMode), norm(FULL_PLAN_PROMPT));
  assert.equal(norm(choosePlanPrompt({ prompting: "full", full: pi.planMode, tool: "submit_plan" })),
    norm(choosePlanPrompt({ prompting: "full", full: FULL_PLAN_PROMPT, tool: "submit_plan" })));
  assert.ok(!norm(FULL_PLAN_PROMPT).includes(["approval", "message", "describes"].join(" ")));
  for (const word of ["beads", "Bead:", "handoff", "demo"]) {
    assert.ok(norm(FULL_PLAN_PROMPT).toLowerCase().includes(word.toLowerCase()), `full prompt should mention ${word}`);
  }
});
