import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  filterSkills,
  loadModes,
  parseModesText,
  restoreTools,
  selectTools,
  toolMatches,
  validateMode,
} from "../pi/modes.mjs";

test("multiple files merge by mode name; project replaces a global mode", () => {
  const root = mkdtempSync(join(tmpdir(), "modes-test-"));
  try {
    const agentDir = join(root, "agent");
    const cwd = join(root, "project");
    mkdirSync(agentDir);
    mkdirSync(join(cwd, ".pi"), { recursive: true });
    writeFileSync(join(agentDir, "modes.json"), JSON.stringify({
      defaultSkills: ["!aws-*"],
      modes: {
        plan: { tools: ["read", "grep"] },
        review: { tools: ["read"] },
      },
    }));
    writeFileSync(join(cwd, ".pi", "modes.json"), JSON.stringify({
      defaultSkills: ["git"],
      modes: {
        plan: { tools: ["read", "bash"], appendSystemPrompt: "project plan" },
        release: { skills: ["git"] },
      },
    }));

    const trusted = loadModes({ agentDir, cwd, projectTrusted: true });
    assert.deepEqual(Object.keys(trusted.modes).sort(), ["plan", "release", "review"]);
    assert.deepEqual(trusted.modes.plan, { tools: ["read", "bash"], appendSystemPrompt: "project plan" });
    assert.deepEqual(trusted.defaultSkills, ["git"]);
    assert.deepEqual(trusted.warnings, []);

    const untrusted = loadModes({ agentDir, cwd, projectTrusted: false });
    assert.deepEqual(Object.keys(untrusted.modes).sort(), ["plan", "review"]);
    assert.deepEqual(untrusted.modes.plan, { tools: ["read", "grep"] });
    assert.deepEqual(untrusted.defaultSkills, ["!aws-*"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("invalid JSON is a warning and does not throw", () => {
  const parsed = parseModesText("{ nope", "/tmp/modes.json");
  assert.deepEqual(parsed.modes, {});
  assert.match(parsed.warnings[0], /invalid JSON/);
});

test("malformed modes are skipped while valid siblings load", () => {
  const parsed = parseModesText(JSON.stringify({
    modes: {
      good: { tools: ["read"] },
      badTools: { tools: "read" },
      badMcp: { mcpServers: { jira: { exposure: "direct" } } },
      badName: { tools: ["read"] },
      typo: { tool: ["read"] },
    },
  }).replace('"badName"', '"bad name"'), "test");
  assert.deepEqual(Object.keys(parsed.modes).sort(), ["good", "typo"]);
  assert.equal(parsed.modes.typo.tool, undefined);
  assert.ok(parsed.warnings.some((w) => w.includes('unknown field "tool"')));
  assert.ok(parsed.warnings.some((w) => w.includes('"badTools"')));
  assert.ok(parsed.warnings.some((w) => w.includes('MCP server "jira"')));
});

test("mode validation keeps empty tools and skills lists distinct from omitted fields", () => {
  const both = validateMode({ tools: [], skills: [] });
  assert.deepEqual(both.mode, { tools: [], skills: [] });
  const omitted = validateMode({});
  assert.deepEqual(omitted.mode, {});
  assert.equal("tools" in omitted.mode, false);
  assert.equal("skills" in omitted.mode, false);
});

test("tool entries match exact names and * patterns", () => {
  assert.equal(toolMatches("read", "read"), true);
  assert.equal(toolMatches("read", "readme"), false);
  assert.equal(toolMatches("mcp__jira__*", "mcp__jira__search"), true);
  assert.equal(toolMatches("mcp__jira__*", "mcp__github__search"), false);
  assert.equal(toolMatches("a+b*", "a+bcd"), true);
  assert.equal(toolMatches("a.b", "axb"), false);
  assert.equal(toolMatches("*", "anything"), true);
  assert.deepEqual(selectTools(["mcp__jira__*", "read", "read", "bash*"], [
    "bash", "read", "mcp__jira__search", "mcp__jira__get", "mcp__github__search",
  ]), ["mcp__jira__search", "mcp__jira__get", "read", "bash"]);
});

test("defaultSkills parses at the top level and rejects malformed filters", () => {
  const parsed = parseModesText(JSON.stringify({
    defaultSkills: ["!aws-*", "!amazon-bedrock", "*"],
    modes: { cloud: { skills: ["*"] } },
  }), "test");
  assert.deepEqual(parsed.defaultSkills, ["!aws-*", "!amazon-bedrock", "*"]);
  assert.deepEqual(parsed.modes.cloud.skills, ["*"]);
  assert.deepEqual(parsed.warnings, []);

  const bad = parseModesText(JSON.stringify({ defaultSkills: ["!"], modes: {} }), "test");
  assert.equal(bad.defaultSkills, undefined);
  assert.match(bad.warnings[0], /defaultSkills/);
});

test("skill filtering keeps all when omitted and none for an empty list", () => {
  const skills = [{ name: "git" }, { name: "explainer" }, { name: "andragogy" }];
  assert.deepEqual(filterSkills(skills, undefined), skills);
  assert.deepEqual(filterSkills(skills, []), []);
  assert.deepEqual(filterSkills(skills, ["git", "andragogy"]), [{ name: "git" }, { name: "andragogy" }]);
});

test("skill filters support wildcards and order-sensitive ! exclusions", () => {
  const skills = [
    { name: "aws-cdk" },
    { name: "aws-iam" },
    { name: "amazon-bedrock" },
    { name: "git" },
    { name: "explainer" },
    { name: "herdr-core" },
  ];
  const names = (entries) => filterSkills(skills, entries).map((skill) => skill.name);
  assert.deepEqual(names(["aws-*", "!aws-iam"]), ["aws-cdk"]);
  assert.deepEqual(names(["!aws-*", "!amazon-bedrock"]), ["git", "explainer", "herdr-core"]);
  assert.deepEqual(names(["*", "!aws-*", "!amazon-bedrock"]), ["git", "explainer", "herdr-core"]);
  assert.deepEqual(names(["git", "!git", "aws-*"]), ["aws-cdk", "aws-iam"]);
  assert.deepEqual(names(["!aws-*", "aws-iam"]), ["aws-iam"]);
  assert.deepEqual(names(["*"]), skills.map((skill) => skill.name));
});

test("restoring tools keeps the baseline and currently direct MCP tools only", () => {
  const baseline = ["read", "bash", "edit", "write"];
  const all = [
    { name: "read", exposure: "direct" },
    { name: "mcp__jira__search", exposure: "direct" },
    { name: "mcp__old__gone", exposure: "hidden" },
    { name: "mcp__codemode__tool", exposure: "codemode" },
    { name: "list_mcp_resources", exposure: "direct" },
    { name: "web", exposure: "direct" },
  ];
  assert.deepEqual(restoreTools(baseline, all), [
    "read", "bash", "edit", "write", "mcp__jira__search", "list_mcp_resources",
  ]);
  assert.deepEqual(restoreTools(["read"], []), ["read"]);
});
