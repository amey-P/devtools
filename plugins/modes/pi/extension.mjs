// The pi modes extension state machine. Kept as plain ESM with JSDoc types so the tests can drive
// it with a fake pi API without loading pi itself.
import { filterSkills, loadModes, selectTools } from "./modes.mjs";

const DEFAULT_MODE = "default";

/** @param {unknown} error */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/** @param {unknown} value */
function isDefaultChoice(value) {
  return value === DEFAULT_MODE || value === "none";
}

/**
 * @param {string[] | undefined} left
 * @param {string[] | undefined} right
 */
function skillPathsDiffer(left, right) {
  const a = [...new Set(left ?? [])].sort();
  const b = [...new Set(right ?? [])].sort();
  return a.length !== b.length || a.some((value, index) => value !== b[index]);
}

/**
 * @param {import("@earendil-works/pi-coding-agent").ExtensionAPI} pi
 * @param {{ agentDir: string, configDirName?: string }} options
 */
export function createModesExtension(pi, { agentDir, configDirName = ".pi" }) {
  /** @type {Record<string, Record<string, any>>} */
  let modes = {};
  /** @type {string | undefined} */
  let activeName;
  /** @type {Record<string, any> | undefined} */
  let activeMode;
  /** @type {Set<string>} */
  let ownedMcpServers = new Set();
  /** @type {string[]} Discovery tools Pi enabled when registering mode-owned servers. */
  let ownedDiscoveryTools = [];
  /** @type {Set<string>} */
  let warned = new Set();
  /** @type {Set<string>} */
  let shownConfigWarnings = new Set();

  const MODES_STATE = "modes-state";
  const PROMPT_SECTION = "agentctl_mode";
  const STATUS_KEY = "modes";

  /** @param {any} ctx */
  function projectTrusted(ctx) {
    return typeof ctx.isProjectTrusted === "function" ? ctx.isProjectTrusted() === true : false;
  }

  /** @param {any} ctx */
  function refreshModes(ctx) {
    const loaded = loadModes({
      agentDir,
      cwd: ctx.cwd,
      configDirName,
      projectTrusted: projectTrusted(ctx),
    });
    modes = loaded.modes;
    for (const warning of loaded.warnings) {
      if (shownConfigWarnings.has(warning)) continue;
      shownConfigWarnings.add(warning);
      ctx.ui.notify(warning, "warning");
    }
    return loaded;
  }

  function unregisterOwnedMcp() {
    for (const name of ownedMcpServers) {
      try {
        pi.unregisterMcpServer(name);
      } catch (error) {
        // The server may already be gone, for example after a failed connection or reload.
        // Nothing else to release for this name.
        void error;
      }
    }
    ownedMcpServers = new Set();
    // Pi carries the active tool list across reloads even after removing the servers.
    if (ownedDiscoveryTools.length) {
      /** @type {string[]} */
      const active = pi.getActiveTools();
      const keep = active.filter((name) => !ownedDiscoveryTools.includes(name));
      if (keep.length !== active.length) pi.setActiveTools(keep);
      ownedDiscoveryTools = [];
    }
  }

  /** @param {string} key @param {string} message @param {any} ctx */
  function warnOnce(key, message, ctx) {
    if (warned.has(key)) return;
    warned.add(key);
    ctx.ui.notify(message, "warning");
  }

  /**
   * @param {string[]} entries
   * @param {string[]} names
   * @param {any} ctx
   * @param {string} modeName
   */
  function warnMissingTools(entries, names, ctx, modeName) {
    const available = new Set(names);
    const missing = entries.filter((entry) => !entry.includes("*") && !available.has(entry));
    if (missing.length > 0) {
      warnOnce(
        `tools:${modeName}:${missing.join(",")}`,
        `Mode "${modeName}": unknown tool${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`,
        ctx,
      );
    }
  }

  /**
   * @param {string[]} entries
   * @param {Set<string>} available
   * @param {any} ctx
   * @param {string} modeName
   */
  function warnMissingSkills(entries, available, ctx, modeName) {
    const missing = entries.filter(
      (entry) => !entry.startsWith("!") && !entry.includes("*") && !available.has(entry),
    );
    if (missing.length === 0) return;
    warnOnce(
      `skills:${modeName}:${missing.join(",")}`,
      `Mode "${modeName}": unknown skill${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`,
      ctx,
    );
  }

  /** @param {string} modeName @param {any} ctx */
  function registerModeMcp(modeName, ctx) {
    const mode = modes[modeName];
    if (!mode.mcpServers) return;
    const before = pi.getActiveTools();
    for (const [serverName, config] of Object.entries(mode.mcpServers)) {
      try {
        pi.registerMcpServer(serverName, config);
        ownedMcpServers.add(serverName);
      } catch (error) {
        ctx.ui.notify(`Mode "${modeName}": MCP server "${serverName}" was not registered: ${messageOf(error)}`, "error");
      }
    }
    // Registration is asynchronous: discovery can turn on after this handler returns.
    const exposures = new Set([...ownedMcpServers].flatMap((name) => {
      const config = mode.mcpServers[name];
      if (config.enabled === false) return [];
      return [config.exposure ?? "codemode", ...Object.values(config.toolExposure ?? {})];
    }));
    if (exposures.has("codemode") && !before.includes("codemode")) ownedDiscoveryTools.push("codemode");
    if (exposures.has("deferred") && !before.includes("tool_search")) ownedDiscoveryTools.push("tool_search");
  }

  /**
   * Apply a configured mode in the current process, without reloading resources.
   * @param {string} name
   * @param {any} ctx
   * @param {{ persist?: boolean }} [options]
   */
  function applyModeState(name, ctx, { persist = true } = {}) {
    const mode = modes[name];
    if (!mode) return false;

    unregisterOwnedMcp();
    activeName = name;
    activeMode = mode;
    warned = new Set();
    registerModeMcp(name, ctx);

    ctx.ui.setStatus(STATUS_KEY, `modes: ${name}`);
    if (persist) pi.appendEntry(MODES_STATE, { name });
    return true;
  }

  /**
   * Return to pi's default base layer in the current process.
   * @param {any} ctx
   * @param {{ persist?: boolean }} [options]
   */
  function clearModeState(ctx, { persist = true } = {}) {
    unregisterOwnedMcp();
    activeName = undefined;
    activeMode = undefined;
    warned = new Set();
    ctx.ui.setStatus(STATUS_KEY, `modes: ${DEFAULT_MODE}`);
    if (persist) pi.appendEntry(MODES_STATE, { name: null });
  }

  /** @param {any} ctx */
  function storedModeName(ctx) {
    const manager = ctx.sessionManager;
    const entries =
      manager && typeof manager.getBranch === "function"
        ? manager.getBranch()
        : manager && typeof manager.getEntries === "function"
          ? manager.getEntries()
          : [];
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index];
      if (entry?.type === "custom" && entry.customType === MODES_STATE) {
        return entry.data?.name;
      }
    }
    return undefined;
  }

  function availableList() {
    return [DEFAULT_MODE, ...Object.keys(modes).sort()].join(", ");
  }

  /**
   * Switch to default or a configured mode. Uses a pi reload when the set of mode-owned skill
   * paths changes, and applies the mode live otherwise.
   * @param {string} name
   * @param {any} ctx
   */
  async function switchMode(name, ctx) {
    const targetMode = name === DEFAULT_MODE ? undefined : modes[name];
    const currentPaths = activeMode?.skillPaths;
    const targetPaths = targetMode?.skillPaths;

    if (skillPathsDiffer(currentPaths, targetPaths)) {
      const previousState = activeName ? { name: activeName } : { name: null };
      const nextState = targetMode ? { name } : { name: null };
      let appended = false;
      try {
        if (typeof ctx.waitForIdle === "function") await ctx.waitForIdle();
        pi.appendEntry(MODES_STATE, nextState);
        appended = true;
        if (typeof ctx.reload !== "function") throw new Error("reload is not available in this context");
        await ctx.reload();
      } catch (error) {
        if (appended) pi.appendEntry(MODES_STATE, previousState);
        ctx.ui.notify(`Could not switch to mode "${name}": ${messageOf(error)}`, "error");
      }
      return;
    }

    if (!targetMode) {
      clearModeState(ctx, { persist: true });
      ctx.ui.notify(`Mode "${DEFAULT_MODE}" active`, "info");
      return;
    }
    applyModeState(name, ctx, { persist: true });
    ctx.ui.notify(`Mode "${name}" active`, "info");
  }

  pi.registerFlag("agent-mode", {
    description: "Start the session in a named mode (or default)",
    type: "string",
  });

  pi.on("session_start", async (event, ctx) => {
    unregisterOwnedMcp();
    activeName = undefined;
    activeMode = undefined;
    warned = new Set();
    refreshModes(ctx);
    ctx.ui.setStatus(STATUS_KEY, `modes: ${DEFAULT_MODE}`);

    const reason = event?.reason;
    if (reason !== "reload") {
      const flag = pi.getFlag("agent-mode");
      if (typeof flag === "string" && flag.trim() !== "") {
        const choice = flag.trim();
        if (isDefaultChoice(choice)) {
          clearModeState(ctx, { persist: true });
          return;
        }
        if (modes[choice]) {
          applyModeState(choice, ctx, { persist: true });
          ctx.ui.notify(`Mode "${choice}" active`, "info");
        } else {
          ctx.ui.notify(`Unknown mode "${choice}". Available: ${availableList()}`, "warning");
          clearModeState(ctx, { persist: false });
        }
        return;
      }
    }

    const stored = storedModeName(ctx);
    if (stored !== undefined) {
      if (stored === null || isDefaultChoice(stored) || stored === "") {
        clearModeState(ctx, { persist: false });
      } else if (typeof stored === "string" && modes[stored]) {
        applyModeState(stored, ctx, { persist: false });
      } else if (typeof stored === "string") {
        ctx.ui.notify(`Stored mode "${stored}" is not defined; using default`, "warning");
        clearModeState(ctx, { persist: false });
      }
    }
  });

  pi.on("session_shutdown", async () => {
    unregisterOwnedMcp();
  });

  pi.on("resources_discover", async () => {
    const skillPaths = activeMode?.skillPaths ?? [];
    return skillPaths.length > 0 ? { skillPaths: [...skillPaths] } : {};
  });

  pi.on("before_agent_start", async (event, ctx) => {
    const options = event.systemPromptOptions;
    const mode = activeMode;
    if (!mode) {
      delete options.sections[PROMPT_SECTION];
      return;
    }

    if (mode.tools !== undefined) {
      const all = pi.getAllTools().filter((tool) => tool.exposure !== "hidden");
      const names = all.map((tool) => tool.name);
      options.selectedTools = selectTools(mode.tools, names);
      warnMissingTools(mode.tools, names, ctx, activeName ?? "mode");
    }

    if (mode.skills !== undefined) {
      const available = new Set(options.skills.map((skill) => skill.name));
      warnMissingSkills(mode.skills, available, ctx, activeName ?? "mode");
      options.skills = filterSkills(options.skills, mode.skills);
    }

    if (typeof mode.appendSystemPrompt === "string" && mode.appendSystemPrompt !== "") {
      options.sections[PROMPT_SECTION] = mode.appendSystemPrompt;
    } else {
      delete options.sections[PROMPT_SECTION];
    }
  });

  pi.registerCommand("mode", {
    description: "Pick a mode layered over pi's default setup",
    handler: async (args, ctx) => {
      refreshModes(ctx);
      const requested = typeof args === "string" ? args.trim() : "";

      if (requested !== "") {
        if (isDefaultChoice(requested)) {
          await switchMode(DEFAULT_MODE, ctx);
          return;
        }
        if (!modes[requested]) {
          ctx.ui.notify(`Unknown mode "${requested}". Available: ${availableList()}`, "error");
          return;
        }
        await switchMode(requested, ctx);
        return;
      }

      if (!ctx.hasUI) {
        ctx.ui.notify(`Available modes: ${availableList()}`, "info");
        return;
      }

      const names = Object.keys(modes).sort();
      const labels = [];
      labels.push(`${!activeName ? "(active) " : ""}${DEFAULT_MODE} — Pi defaults (no mode)`);
      for (const name of names) {
        const mode = modes[name];
        const marker = name === activeName ? "(active) " : "";
        const description = mode.description ? ` — ${mode.description}` : "";
        labels.push(`${marker}${name}${description}`);
      }
      const choice = await ctx.ui.select("Select mode", labels);

      if (choice === undefined) return;
      const index = labels.indexOf(choice);
      if (index === -1) return;
      const target = index === 0 ? DEFAULT_MODE : names[index - 1];
      await switchMode(target, ctx);
    },
  });
}
