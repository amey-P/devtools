import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModesExtension } from "../pi/extension.mjs";

const DEFAULT_TOOLS = [
  { name: "read", exposure: "direct" },
  { name: "bash", exposure: "direct" },
  { name: "edit", exposure: "direct" },
  { name: "write", exposure: "direct" },
  { name: "grep", exposure: "direct" },
];

const DEFAULT_SKILLS = [
  { name: "git" },
  { name: "explainer" },
  { name: "andragogy" },
];

function makeDirs() {
  const root = mkdtempSync(join(tmpdir(), "modes-ext-"));
  const agentDir = join(root, "agent");
  const cwd = join(root, "project");
  mkdirSync(agentDir, { recursive: true });
  mkdirSync(join(cwd, ".pi"), { recursive: true });
  return {
    agentDir,
    cwd,
    writeGlobal(modes, { defaultSkills } = {}) {
      const config = { modes };
      if (defaultSkills !== undefined) config.defaultSkills = defaultSkills;
      writeFileSync(join(agentDir, "modes.json"), JSON.stringify(config));
    },
    writeProject(modes) {
      writeFileSync(join(cwd, ".pi", "modes.json"), JSON.stringify({ modes }));
    },
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function createHarness({
  agentDir,
  cwd,
  trusted = true,
  flag,
  entries = [],
  active = ["read", "bash", "edit", "write"],
  hasUI = false,
  selectResult,
} = {}) {
  const handlers = new Map();
  const commands = new Map();
  const registeredFlags = new Map();
  const mcpServers = new Map();
  const state = {
    active: [...active],
    tools: DEFAULT_TOOLS.map((tool) => ({ ...tool })),
    entries: [...entries],
    flag,
    selectResult,
  };
  const calls = {
    setActiveTools: [],
    registerMcp: [],
    unregisterMcp: [],
    appended: [],
    notify: [],
    status: [],
    select: [],
  };

  const pi = {
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(handler);
    },
    registerCommand(name, definition) {
      commands.set(name, definition);
    },
    registerFlag(name, definition) {
      registeredFlags.set(name, definition);
    },
    getFlag(name) {
      return name === "agent-mode" ? state.flag : undefined;
    },
    getActiveTools() {
      return [...state.active];
    },
    getAllTools() {
      return state.tools.map((tool) => ({ ...tool }));
    },
    setActiveTools(names) {
      calls.setActiveTools.push([...names]);
      const byName = new Map(state.tools.map((tool) => [tool.name, tool]));
      state.active = [...new Set(names)].filter(
        (name) => byName.has(name) && byName.get(name).exposure !== "hidden",
      );
    },
    registerMcpServer(name, config) {
      mcpServers.set(name, config);
      calls.registerMcp.push([name, config]);
    },
    unregisterMcpServer(name) {
      mcpServers.delete(name);
      calls.unregisterMcp.push(name);
    },
    appendEntry(customType, data) {
      calls.appended.push([customType, data]);
      state.entries.push({ type: "custom", customType, data });
    },
  };

  const ctx = {
    cwd,
    hasUI,
    ui: {
      notify(message, type) {
        calls.notify.push([message, type]);
      },
      setStatus(key, text) {
        calls.status.push([key, text]);
      },
      async select(title, options) {
        calls.select.push({ title, options });
        return typeof state.selectResult === "function"
          ? state.selectResult(options)
          : state.selectResult;
      },
    },
    isProjectTrusted() {
      return trusted;
    },
    sessionManager: {
      getBranch() {
        return state.entries;
      },
      getEntries() {
        return state.entries;
      },
    },
  };

  createModesExtension(pi, { agentDir, configDirName: ".pi" });

  async function emit(event, payload) {
    for (const handler of handlers.get(event) ?? []) {
      await handler(payload, ctx);
    }
    return payload;
  }

  function promptEvent(skills = DEFAULT_SKILLS) {
    return {
      type: "before_agent_start",
      messageType: "user",
      prompt: "hello",
      systemPrompt: "",
      systemPromptOptions: {
        selectedTools: [...state.active],
        hiddenTools: [],
        toolSnippets: {},
        toolGuidelines: {},
        promptGuidelines: [],
        appendSystemPrompt: "",
        sections: {},
        contextFiles: [],
        cwd,
        skills: skills.map((skill) => ({
          description: "",
          filePath: "",
          baseDir: "",
          sourceInfo: {},
          disableModelInvocation: false,
          ...skill,
        })),
      },
    };
  }

  function addTool(tool, { activate = tool.exposure === "direct" } = {}) {
    state.tools.push({ ...tool });
    if (activate) state.active.push(tool.name);
  }

  function setEntries(entries) {
    state.entries = [...entries];
  }

  function status() {
    const last = [...calls.status].reverse().find(([key]) => key === "modes");
    return last?.[1];
  }

  async function sessionStart() {
    await emit("session_start", { type: "session_start", reason: "startup" });
  }

  async function runCommand(args) {
    const command = commands.get("mode");
    assert.ok(command, "/mode command registered");
    await command.handler(args, ctx);
  }

  return {
    pi,
    ctx,
    calls,
    state,
    handlers,
    commands,
    registeredFlags,
    mcpServers,
    emit,
    promptEvent,
    addTool,
    setEntries,
    status,
    sessionStart,
    runCommand,
  };
}

test("session start registers /mode and --agent-mode and leaves tools alone without a mode", async () => {
  const dirs = makeDirs();
  try {
    const h = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd });
    assert.ok(h.commands.has("mode"));
    assert.ok(h.registeredFlags.has("agent-mode"));
    await h.sessionStart();
    assert.deepEqual(h.state.active, ["read", "bash", "edit", "write"]);
    assert.equal(h.status(), undefined);
    assert.deepEqual(h.calls.appended, []);

    await h.runCommand("");
    assert.match(h.calls.notify.at(-1)[0], /No modes defined/);
  } finally {
    dirs.cleanup();
  }
});

test("a mode applies tools, MCP servers, skills and prompt; switching and clearing undo them", async () => {
  const dirs = makeDirs();
  try {
    dirs.writeGlobal({
      plan: {
        description: "Read-only planning",
        tools: ["read", "grep"],
        mcpServers: { jira: { url: "https://example.test/jira", exposure: "direct" } },
        skills: ["git"],
        appendSystemPrompt: "You are planning.",
      },
      review: {
        tools: ["read"],
        mcpServers: { docs: { command: "docs-mcp", args: [] } },
        skills: [],
        appendSystemPrompt: "Review carefully.",
      },
    });
    const h = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd });
    await h.sessionStart();

    await h.runCommand("plan");
    assert.deepEqual(h.state.active, ["read", "grep"]);
    assert.deepEqual([...h.mcpServers.keys()], ["jira"]);
    assert.equal(h.status(), "modes: plan");
    assert.deepEqual(h.calls.appended.at(-1), ["modes-state", { name: "plan" }]);

    let event = await h.emit("before_agent_start", h.promptEvent());
    let options = event.systemPromptOptions;
    assert.deepEqual(options.selectedTools, ["read", "grep"]);
    assert.deepEqual(options.skills.map((skill) => skill.name), ["git"]);
    assert.equal(options.sections.agentctl_mode, "You are planning.");
    assert.match(h.calls.notify.at(-1)[0], /Mode "plan" active/);

    await h.runCommand("review");
    assert.deepEqual(h.calls.unregisterMcp.at(-1), "jira");
    assert.deepEqual([...h.mcpServers.keys()], ["docs"]);
    assert.deepEqual(h.state.active, ["read"]);
    event = await h.emit("before_agent_start", h.promptEvent());
    options = event.systemPromptOptions;
    assert.deepEqual(options.skills, []);
    assert.equal(options.sections.agentctl_mode, "Review carefully.");
    assert.equal(h.status(), "modes: review");

    await h.runCommand("none");
    assert.deepEqual(h.calls.unregisterMcp.at(-1), "docs");
    assert.equal(h.mcpServers.size, 0);
    assert.deepEqual(h.state.active, ["read", "bash", "edit", "write"]);
    assert.equal(h.status(), undefined);
    assert.deepEqual(h.calls.appended.at(-1), ["modes-state", { name: null }]);
    event = await h.emit("before_agent_start", h.promptEvent());
    options = event.systemPromptOptions;
    assert.deepEqual(options.skills.map((skill) => skill.name), ["git", "explainer", "andragogy"]);
    assert.equal(options.sections.agentctl_mode, undefined);
  } finally {
    dirs.cleanup();
  }
});

test("MCP tool patterns resolve each turn and exclude direct tools outside the mode", async () => {
  const dirs = makeDirs();
  try {
    dirs.writeGlobal({
      jira: {
        tools: ["read", "mcp__jira__*"],
        mcpServers: { jira: { url: "https://example.test/jira" } },
      },
    });
    const h = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd });
    await h.sessionStart();
    await h.runCommand("jira");
    assert.deepEqual(h.state.active, ["read"]);

    h.addTool({ name: "mcp__jira__search", exposure: "direct" });
    h.addTool({ name: "mcp__other__secret", exposure: "direct" });
    h.addTool({ name: "mcp__jira__old", exposure: "hidden" }, { activate: false });

    const event = await h.emit("before_agent_start", h.promptEvent());
    assert.deepEqual(event.systemPromptOptions.selectedTools, ["read", "mcp__jira__search"]);
  } finally {
    dirs.cleanup();
  }
});

test("omitting tools restores the baseline; omitted skills stay all and warnings appear once", async () => {
  const dirs = makeDirs();
  try {
    dirs.writeGlobal({
      plan: { tools: ["read"] },
      chat: { appendSystemPrompt: "Chat mode." },
      odd: { tools: ["read", "missing-tool"], skills: ["git", "missing-skill"] },
    });
    const h = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd });
    await h.sessionStart();
    await h.runCommand("plan");
    assert.deepEqual(h.state.active, ["read"]);

    await h.runCommand("chat");
    assert.deepEqual(h.state.active, ["read", "bash", "edit", "write"]);
    let event = await h.emit("before_agent_start", h.promptEvent());
    assert.deepEqual(
      event.systemPromptOptions.skills.map((skill) => skill.name),
      ["git", "explainer", "andragogy"],
    );
    assert.equal(event.systemPromptOptions.sections.agentctl_mode, "Chat mode.");

    await h.runCommand("odd");
    await h.emit("before_agent_start", h.promptEvent());
    await h.emit("before_agent_start", h.promptEvent());
    const toolWarnings = h.calls.notify.filter(([msg]) => msg.includes("missing-tool"));
    const skillWarnings = h.calls.notify.filter(([msg]) => msg.includes("missing-skill"));
    assert.equal(toolWarnings.length, 1);
    assert.equal(skillWarnings.length, 1);
  } finally {
    dirs.cleanup();
  }
});

test("defaultSkills hide AWS skills with no mode or an omitting mode; cloud restores all skills", async () => {
  const dirs = makeDirs();
  try {
    dirs.writeGlobal({
      cloud: { description: "AWS work", skills: ["*"] },
      other: { description: "No skill field" },
      justgit: { skills: ["git"] },
    }, {
      defaultSkills: [
        "!aws-*",
        "!amazon-bedrock",
        "!launch-with-aws",
        "!ocr-document-processing-skill",
        "!signing-in-to-aws",
      ],
    });
    const allSkills = [
      { name: "aws-cdk" },
      { name: "aws-iam" },
      { name: "amazon-bedrock" },
      { name: "launch-with-aws" },
      { name: "ocr-document-processing-skill" },
      { name: "signing-in-to-aws" },
      { name: "git" },
      { name: "explainer" },
    ];
    const h = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd });
    await h.sessionStart();

    let event = await h.emit("before_agent_start", h.promptEvent(allSkills));
    assert.deepEqual(event.systemPromptOptions.skills.map((skill) => skill.name), ["git", "explainer"]);

    await h.runCommand("other");
    event = await h.emit("before_agent_start", h.promptEvent(allSkills));
    assert.deepEqual(event.systemPromptOptions.skills.map((skill) => skill.name), ["git", "explainer"]);

    await h.runCommand("justgit");
    event = await h.emit("before_agent_start", h.promptEvent(allSkills));
    assert.deepEqual(event.systemPromptOptions.skills.map((skill) => skill.name), ["git"]);

    await h.runCommand("cloud");
    event = await h.emit("before_agent_start", h.promptEvent(allSkills));
    assert.deepEqual(
      event.systemPromptOptions.skills.map((skill) => skill.name),
      allSkills.map((skill) => skill.name),
    );
    await h.runCommand("none");
    event = await h.emit("before_agent_start", h.promptEvent(allSkills));
    assert.deepEqual(event.systemPromptOptions.skills.map((skill) => skill.name), ["git", "explainer"]);
    assert.equal(h.calls.notify.some(([msg]) => msg.includes("unknown skill")), false);
  } finally {
    dirs.cleanup();
  }
});

test("the picker shows descriptions and active marker, and applies the chosen mode", async () => {
  const dirs = makeDirs();
  try {
    dirs.writeGlobal({
      plan: { description: "Read-only planning", tools: ["read"] },
      review: { description: "Review changes", tools: ["read", "grep"] },
    });
    const h = createHarness({
      agentDir: dirs.agentDir,
      cwd: dirs.cwd,
      hasUI: true,
      selectResult: (options) => options.find((option) => option.startsWith("review")),
    });
    await h.sessionStart();
    await h.runCommand("plan");
    await h.runCommand("");
    assert.equal(h.calls.select.length, 1);
    const options = h.calls.select[0].options;
    assert.ok(options.some((option) => option.startsWith("(active) plan") && option.includes("Read-only planning")));
    assert.ok(options.includes("(none)"));
    assert.equal(h.status(), "modes: review");
    assert.deepEqual(h.state.active, ["read", "grep"]);
  } finally {
    dirs.cleanup();
  }
});

test("session state restores from the branch; --agent-mode overrides it", async () => {
  const dirs = makeDirs();
  try {
    dirs.writeGlobal({
      plan: { tools: ["read"], mcpServers: { jira: { url: "https://example.test/jira" } } },
      review: { tools: ["grep"], mcpServers: { docs: { url: "https://example.test/docs" } } },
    });
    const entries = [
      { type: "message", role: "user" },
      { type: "custom", customType: "modes-state", data: { name: "plan" } },
    ];

    const restored = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd, entries });
    await restored.sessionStart();
    assert.equal(restored.status(), "modes: plan");
    assert.deepEqual(restored.state.active, ["read"]);
    assert.deepEqual([...restored.mcpServers.keys()], ["jira"]);
    assert.deepEqual(restored.calls.appended, []);

    const flagged = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd, entries, flag: "review" });
    await flagged.sessionStart();
    assert.equal(flagged.status(), "modes: review");
    assert.deepEqual(flagged.state.active, ["grep"]);
    assert.deepEqual([...flagged.mcpServers.keys()], ["docs"]);
    assert.deepEqual(flagged.calls.appended, [["modes-state", { name: "review" }]]);

    const forcedNone = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd, entries, flag: "none" });
    await forcedNone.sessionStart();
    assert.equal(forcedNone.status(), undefined);
    assert.deepEqual(forcedNone.state.active, ["read", "bash", "edit", "write"]);
    assert.equal(forcedNone.mcpServers.size, 0);
    assert.deepEqual(forcedNone.calls.appended, [["modes-state", { name: null }]]);

    const unknownStored = createHarness({
      agentDir: dirs.agentDir,
      cwd: dirs.cwd,
      entries: [{ type: "custom", customType: "modes-state", data: { name: "gone" } }],
    });
    await unknownStored.sessionStart();
    assert.match(unknownStored.calls.notify.at(-1)[0], /not defined/);
    assert.equal(unknownStored.status(), undefined);
  } finally {
    dirs.cleanup();
  }
});

test("session replacement releases old MCP servers and applies the new session's mode", async () => {
  const dirs = makeDirs();
  try {
    dirs.writeGlobal({
      plan: { tools: ["read"], mcpServers: { jira: { url: "https://example.test/jira" } } },
      review: { tools: ["grep"], mcpServers: { docs: { url: "https://example.test/docs" } } },
    });
    const h = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd });
    await h.sessionStart();
    await h.runCommand("plan");
    assert.deepEqual([...h.mcpServers.keys()], ["jira"]);

    h.setEntries([{ type: "custom", customType: "modes-state", data: { name: "review" } }]);
    await h.sessionStart();
    assert.deepEqual(h.calls.unregisterMcp, ["jira"]);
    assert.deepEqual([...h.mcpServers.keys()], ["docs"]);
    assert.deepEqual(h.state.active, ["grep"]);
    assert.equal(h.status(), "modes: review");

    h.setEntries([]);
    await h.sessionStart();
    assert.deepEqual(h.calls.unregisterMcp, ["jira", "docs"]);
    assert.equal(h.mcpServers.size, 0);
    assert.equal(h.status(), undefined);
    assert.deepEqual(h.state.active, ["read", "bash", "edit", "write"]);
  } finally {
    dirs.cleanup();
  }
});
