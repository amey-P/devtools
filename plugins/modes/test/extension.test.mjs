import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
    writeGlobal(modes) {
      writeFileSync(join(agentDir, "modes.json"), JSON.stringify({ modes }));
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
  reloadError,
  waitForIdleError,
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
    reloadError,
    waitForIdleError,
  };
  const calls = {
    setActiveTools: [],
    registerMcp: [],
    unregisterMcp: [],
    appended: [],
    notify: [],
    status: [],
    select: [],
    waitForIdle: 0,
    reload: 0,
    order: [],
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
    async waitForIdle() {
      calls.waitForIdle++;
      calls.order.push("waitForIdle");
      if (state.waitForIdleError) throw state.waitForIdleError;
    },
    async reload() {
      calls.reload++;
      calls.order.push("reload");
      if (state.reloadError) throw state.reloadError;
    },
  };

  createModesExtension(pi, { agentDir, configDirName: ".pi" });

  async function emit(event, payload) {
    for (const handler of handlers.get(event) ?? []) {
      await handler(payload, ctx);
    }
    return payload;
  }

  async function resourcesDiscover() {
    /** @type {Record<string, any>} */
    let result = {};
    for (const handler of handlers.get("resources_discover") ?? []) {
      const value = await handler({ type: "resources_discover", cwd, reason: "startup" }, ctx);
      if (value) result = { ...result, ...value };
    }
    return result;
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

  async function sessionStart(reason = "startup") {
    await emit("session_start", { type: "session_start", reason });
  }

  async function sessionShutdown(reason = "reload") {
    await emit("session_shutdown", { type: "session_shutdown", reason });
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
    resourcesDiscover,
    addTool,
    setEntries,
    status,
    sessionStart,
    sessionShutdown,
    runCommand,
  };
}

test("session start registers /mode and --agent-mode, shows default and leaves the base untouched", async () => {
  const dirs = makeDirs();
  try {
    const h = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd });
    assert.ok(h.commands.has("mode"));
    assert.ok(h.registeredFlags.has("agent-mode"));
    await h.sessionStart();
    assert.deepEqual(h.state.active, ["read", "bash", "edit", "write"]);
    assert.equal(h.status(), "modes: default");
    assert.deepEqual(h.calls.appended, []);
    assert.deepEqual(h.calls.setActiveTools, []);
    assert.deepEqual(await h.resourcesDiscover(), {});

    const event = await h.emit("before_agent_start", h.promptEvent());
    assert.deepEqual(event.systemPromptOptions.selectedTools, ["read", "bash", "edit", "write"]);
    assert.deepEqual(
      event.systemPromptOptions.skills.map((skill) => skill.name),
      ["git", "explainer", "andragogy"],
    );
    assert.equal(event.systemPromptOptions.sections.agentctl_mode, undefined);

    await h.runCommand("");
    assert.match(h.calls.notify.at(-1)[0], /Available modes: default/);
  } finally {
    dirs.cleanup();
  }
});

test("a mode layers tools, MCP servers, skills and prompt; switching and default undo it", async () => {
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
    assert.deepEqual(h.state.active, ["read", "bash", "edit", "write"]);
    assert.deepEqual(h.calls.setActiveTools, []);
    assert.deepEqual([...h.mcpServers.keys()], ["jira"]);
    assert.equal(h.status(), "modes: plan");
    assert.deepEqual(h.calls.appended.at(-1), ["modes-state", { name: "plan" }]);
    assert.equal(h.calls.reload, 0);

    let event = await h.emit("before_agent_start", h.promptEvent());
    let options = event.systemPromptOptions;
    assert.deepEqual(options.selectedTools, ["read", "grep"]);
    assert.deepEqual(options.skills.map((skill) => skill.name), ["git"]);
    assert.equal(options.sections.agentctl_mode, "You are planning.");
    assert.match(h.calls.notify.at(-1)[0], /Mode "plan" active/);

    await h.runCommand("review");
    assert.deepEqual(h.calls.unregisterMcp.at(-1), "jira");
    assert.deepEqual([...h.mcpServers.keys()], ["docs"]);
    event = await h.emit("before_agent_start", h.promptEvent());
    options = event.systemPromptOptions;
    assert.deepEqual(options.selectedTools, ["read"]);
    assert.deepEqual(options.skills, []);
    assert.equal(options.sections.agentctl_mode, "Review carefully.");
    assert.equal(h.status(), "modes: review");

    await h.runCommand("default");
    assert.deepEqual(h.calls.unregisterMcp.at(-1), "docs");
    assert.equal(h.mcpServers.size, 0);
    assert.deepEqual(h.state.active, ["read", "bash", "edit", "write"]);
    assert.equal(h.status(), "modes: default");
    assert.deepEqual(h.calls.appended.at(-1), ["modes-state", { name: null }]);
    event = await h.emit("before_agent_start", h.promptEvent());
    options = event.systemPromptOptions;
    assert.deepEqual(options.selectedTools, ["read", "bash", "edit", "write"]);
    assert.deepEqual(options.skills.map((skill) => skill.name), ["git", "explainer", "andragogy"]);
    assert.equal(options.sections.agentctl_mode, undefined);

    await h.runCommand("none");
    assert.equal(h.status(), "modes: default");
    assert.deepEqual(h.calls.appended.at(-1), ["modes-state", { name: null }]);
  } finally {
    dirs.cleanup();
  }
});

test("MCP tool patterns resolve each turn without mutating pi's active tools", async () => {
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
    assert.deepEqual(h.state.active, ["read", "bash", "edit", "write"]);

    h.addTool({ name: "mcp__jira__search", exposure: "direct" });
    h.addTool({ name: "mcp__other__secret", exposure: "direct" });
    h.addTool({ name: "mcp__jira__old", exposure: "hidden" }, { activate: false });

    let event = await h.emit("before_agent_start", h.promptEvent());
    assert.deepEqual(event.systemPromptOptions.selectedTools, ["read", "mcp__jira__search"]);

    await h.runCommand("default");
    event = await h.emit("before_agent_start", h.promptEvent());
    assert.ok(event.systemPromptOptions.selectedTools.includes("mcp__jira__search"));
    assert.ok(event.systemPromptOptions.selectedTools.includes("mcp__other__secret"));
    assert.equal(event.systemPromptOptions.selectedTools.includes("read"), true);
  } finally {
    dirs.cleanup();
  }
});

test("omitted fields inherit the base and warnings appear once", async () => {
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
    let event = await h.emit("before_agent_start", h.promptEvent());
    assert.deepEqual(event.systemPromptOptions.selectedTools, ["read"]);

    await h.runCommand("chat");
    event = await h.emit("before_agent_start", h.promptEvent());
    assert.deepEqual(event.systemPromptOptions.selectedTools, ["read", "bash", "edit", "write"]);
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

test("skillPaths switch waits for idle, persists, reloads, and resources_discover follows the active mode", async () => {
  const dirs = makeDirs();
  try {
    dirs.writeGlobal({
      cloud: {
        description: "AWS work",
        skills: ["*"],
        skillPaths: ["cloud-skills"],
        mcpServers: { aws: { url: "https://example.test/aws" } },
      },
      justgit: { skills: ["git"] },
    });
    const cloudPath = resolve(dirs.agentDir, "cloud-skills");
    const allSkills = [{ name: "aws-cdk" }, { name: "git" }, { name: "explainer" }];
    const h = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd });
    await h.sessionStart();

    let event = await h.emit("before_agent_start", h.promptEvent(allSkills));
    assert.deepEqual(event.systemPromptOptions.skills.map((skill) => skill.name), ["aws-cdk", "git", "explainer"]);
    assert.deepEqual(await h.resourcesDiscover(), {});

    await h.runCommand("justgit");
    event = await h.emit("before_agent_start", h.promptEvent(allSkills));
    assert.deepEqual(event.systemPromptOptions.skills.map((skill) => skill.name), ["git"]);
    assert.equal(h.calls.reload, 0);

    await h.runCommand("cloud");
    assert.equal(h.calls.waitForIdle, 1);
    assert.equal(h.calls.reload, 1);
    assert.deepEqual(h.calls.order, ["waitForIdle", "reload"]);
    assert.deepEqual(h.calls.appended.at(-1), ["modes-state", { name: "cloud" }]);

    await h.sessionShutdown("reload");
    await h.sessionStart("reload");
    assert.equal(h.status(), "modes: cloud");
    assert.deepEqual([...h.mcpServers.keys()], ["aws"]);
    assert.deepEqual(await h.resourcesDiscover(), { skillPaths: [cloudPath] });
    event = await h.emit("before_agent_start", h.promptEvent(allSkills));
    assert.deepEqual(event.systemPromptOptions.skills.map((skill) => skill.name), ["aws-cdk", "git", "explainer"]);

    await h.runCommand("default");
    assert.equal(h.calls.waitForIdle, 2);
    assert.equal(h.calls.reload, 2);
    assert.deepEqual(h.calls.appended.at(-1), ["modes-state", { name: null }]);
    await h.sessionShutdown("reload");
    await h.sessionStart("reload");
    assert.equal(h.status(), "modes: default");
    assert.equal(h.mcpServers.size, 0);
    assert.deepEqual(await h.resourcesDiscover(), {});
  } finally {
    dirs.cleanup();
  }
});

test("reload ignores --agent-mode and restores the stored switch", async () => {
  const dirs = makeDirs();
  try {
    dirs.writeGlobal({
      cloud: { skillPaths: ["cloud-skills"] },
    });
    const h = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd, flag: "cloud" });
    await h.sessionStart();
    assert.equal(h.status(), "modes: cloud");
    assert.deepEqual(h.calls.appended.at(-1), ["modes-state", { name: "cloud" }]);

    await h.runCommand("default");
    assert.equal(h.calls.reload, 1);
    assert.deepEqual(h.calls.appended.at(-1), ["modes-state", { name: null }]);
    await h.sessionStart("reload");
    assert.equal(h.status(), "modes: default");
  } finally {
    dirs.cleanup();
  }
});

test("failed reload rolls the stored state back and keeps the old mode", async () => {
  const dirs = makeDirs();
  try {
    dirs.writeGlobal({
      cloud: { skillPaths: ["cloud-skills"], mcpServers: { aws: { url: "https://example.test/aws" } } },
    });
    const h = createHarness({
      agentDir: dirs.agentDir,
      cwd: dirs.cwd,
      reloadError: new Error("reload rejected"),
    });
    await h.sessionStart();
    await h.runCommand("cloud");
    assert.equal(h.calls.reload, 1);
    assert.deepEqual(h.calls.appended.slice(-2), [
      ["modes-state", { name: "cloud" }],
      ["modes-state", { name: null }],
    ]);
    assert.equal(h.status(), "modes: default");
    assert.equal(h.mcpServers.size, 0);
    assert.match(h.calls.notify.at(-1)[0], /Could not switch to mode "cloud": reload rejected/);

    const h2 = createHarness({
      agentDir: dirs.agentDir,
      cwd: dirs.cwd,
      waitForIdleError: new Error("busy"),
    });
    await h2.sessionStart();
    await h2.runCommand("cloud");
    assert.equal(h2.calls.reload, 0);
    assert.deepEqual(h2.calls.appended, []);
    assert.equal(h2.status(), "modes: default");
    assert.match(h2.calls.notify.at(-1)[0], /Could not switch to mode "cloud": busy/);
  } finally {
    dirs.cleanup();
  }
});

test("the picker includes default with an active marker and applies the chosen mode", async () => {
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
    assert.ok(options.some((option) => option.startsWith("default — Pi defaults")));
    assert.ok(options.some((option) => option.startsWith("(active) plan") && option.includes("Read-only planning")));
    assert.equal(options.includes("(none)"), false);
    assert.equal(h.status(), "modes: review");
    const event = await h.emit("before_agent_start", h.promptEvent());
    assert.deepEqual(event.systemPromptOptions.selectedTools, ["read", "grep"]);
  } finally {
    dirs.cleanup();
  }
});

test("session state restores from the branch and --agent-mode overrides it", async () => {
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
    assert.deepEqual(restored.state.active, ["read", "bash", "edit", "write"]);
    assert.deepEqual([...restored.mcpServers.keys()], ["jira"]);
    assert.deepEqual(restored.calls.appended, []);

    const flagged = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd, entries, flag: "review" });
    await flagged.sessionStart();
    assert.equal(flagged.status(), "modes: review");
    assert.deepEqual([...flagged.mcpServers.keys()], ["docs"]);
    assert.deepEqual(flagged.calls.appended, [["modes-state", { name: "review" }]]);

    const forcedNone = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd, entries, flag: "none" });
    await forcedNone.sessionStart();
    assert.equal(forcedNone.status(), "modes: default");
    assert.equal(forcedNone.mcpServers.size, 0);
    assert.deepEqual(forcedNone.calls.appended, [["modes-state", { name: null }]]);

    const forcedDefault = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd, entries, flag: "default" });
    await forcedDefault.sessionStart();
    assert.equal(forcedDefault.status(), "modes: default");
    assert.deepEqual(forcedDefault.calls.appended, [["modes-state", { name: null }]]);

    const storedDefault = createHarness({
      agentDir: dirs.agentDir,
      cwd: dirs.cwd,
      entries: [{ type: "custom", customType: "modes-state", data: { name: null } }],
    });
    await storedDefault.sessionStart();
    assert.equal(storedDefault.status(), "modes: default");
    assert.equal(storedDefault.mcpServers.size, 0);

    const unknownStored = createHarness({
      agentDir: dirs.agentDir,
      cwd: dirs.cwd,
      entries: [{ type: "custom", customType: "modes-state", data: { name: "gone" } }],
    });
    await unknownStored.sessionStart();
    assert.match(unknownStored.calls.notify.at(-1)[0], /not defined/);
    assert.equal(unknownStored.status(), "modes: default");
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
    assert.equal(h.status(), "modes: review");

    h.setEntries([]);
    await h.sessionStart();
    assert.deepEqual(h.calls.unregisterMcp, ["jira", "docs"]);
    assert.equal(h.mcpServers.size, 0);
    assert.equal(h.status(), "modes: default");
    assert.deepEqual(h.state.active, ["read", "bash", "edit", "write"]);
  } finally {
    dirs.cleanup();
  }
});

test("session shutdown releases mode-owned MCP servers", async () => {
  const dirs = makeDirs();
  try {
    dirs.writeGlobal({ plan: { mcpServers: { jira: { url: "https://example.test/jira" } } } });
    const h = createHarness({ agentDir: dirs.agentDir, cwd: dirs.cwd });
    await h.sessionStart();
    await h.runCommand("plan");
    assert.deepEqual([...h.mcpServers.keys()], ["jira"]);
    await h.sessionShutdown("quit");
    assert.equal(h.mcpServers.size, 0);
    assert.deepEqual(h.calls.unregisterMcp, ["jira"]);
  } finally {
    dirs.cleanup();
  }
});
