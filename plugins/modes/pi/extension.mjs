// The pi modes extension state machine. Kept as plain ESM with JSDoc types so the tests can drive
// it with a fake pi API without loading pi itself.
import { filterSkills, loadModes, restoreTools, selectTools } from "./modes.mjs";

/** @param {unknown} error */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error);
}

/**
 * @param {import("@earendil-works/pi-coding-agent").ExtensionAPI} pi
 * @param {{ agentDir: string, configDirName?: string }} options
 */
export function createModesExtension(pi, { agentDir, configDirName = ".pi" }) {
  /** @type {Record<string, Record<string, any>>} */
  let modes = {};
  /** @type {string[] | undefined} */
  let defaultSkills;
  /** @type {string | undefined} */
  let activeName;
  /** @type {Record<string, any> | undefined} */
  let activeMode;
  /** @type {string[]} */
  let baselineTools = [];
  /** @type {Set<string>} */
  let ownedMcpServers = new Set();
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
    defaultSkills = loaded.defaultSkills;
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
   * @param {string} sourceName
   * @param {boolean} isDefault
   */
  function warnMissingSkills(entries, available, ctx, sourceName, isDefault) {
    const missing = entries.filter(
      (entry) => !entry.startsWith("!") && !entry.includes("*") && !available.has(entry),
    );
    if (missing.length === 0) return;
    const prefix = isDefault ? "Default skills" : `Mode "${sourceName}"`;
    warnOnce(
      `skills:${isDefault ? "defaults" : sourceName}:${missing.join(",")}`,
      `${prefix}: unknown skill${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}`,
      ctx,
    );
  }

  /**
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

    if (mode.tools !== undefined) {
      const all = pi.getAllTools().filter((tool) => tool.exposure !== "hidden");
      const names = all.map((tool) => tool.name);
      pi.setActiveTools(selectTools(mode.tools, names));
      warnMissingTools(mode.tools, names, ctx, name);
    } else {
      pi.setActiveTools(restoreTools(baselineTools, pi.getAllTools()));
    }

    for (const [serverName, config] of Object.entries(mode.mcpServers ?? {})) {
      try {
        pi.registerMcpServer(serverName, config);
        ownedMcpServers.add(serverName);
      } catch (error) {
        ctx.ui.notify(`Mode "${name}": MCP server "${serverName}" was not registered: ${messageOf(error)}`, "error");
      }
    }

    ctx.ui.setStatus(STATUS_KEY, `modes: ${name}`);
    if (persist) pi.appendEntry(MODES_STATE, { name });
    return true;
  }

  /**
   * @param {any} ctx
   * @param {{ persist?: boolean, restore?: boolean }} [options]
   */
  function clearModeState(ctx, { persist = true, restore = true } = {}) {
    unregisterOwnedMcp();
    activeName = undefined;
    activeMode = undefined;
    warned = new Set();
    if (restore) pi.setActiveTools(restoreTools(baselineTools, pi.getAllTools()));
    ctx.ui.setStatus(STATUS_KEY, undefined);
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

  /** @param {any} ctx */
  function availableList() {
    const names = Object.keys(modes).sort();
    return names.length > 0 ? names.join(", ") : "(none defined)";
  }

  pi.registerFlag("agent-mode", {
    description: "Start the session in a named mode (or none)",
    type: "string",
  });

  pi.on("session_start", async (_event, ctx) => {
    const hadMode = activeName !== undefined;
    const previousBaseline = baselineTools;
    unregisterOwnedMcp();
    activeName = undefined;
    activeMode = undefined;
    warned = new Set();
    ctx.ui.setStatus(STATUS_KEY, undefined);
    if (hadMode) pi.setActiveTools(restoreTools(previousBaseline, pi.getAllTools()));

    refreshModes(ctx);
    baselineTools = pi.getActiveTools();

    const flag = pi.getFlag("agent-mode");
    if (typeof flag === "string" && flag.trim() !== "") {
      const choice = flag.trim();
      if (choice === "none") {
        clearModeState(ctx, { persist: true, restore: false });
        return;
      }
      if (modes[choice]) {
        applyModeState(choice, ctx, { persist: true });
        ctx.ui.notify(`Mode "${choice}" active`, "info");
      } else {
        ctx.ui.notify(`Unknown mode "${choice}". Available: ${availableList()}`, "warning");
        clearModeState(ctx, { persist: false, restore: false });
      }
      return;
    }

    const stored = storedModeName(ctx);
    if (typeof stored === "string" && stored !== "") {
      if (modes[stored]) {
        applyModeState(stored, ctx, { persist: false });
      } else {
        ctx.ui.notify(`Stored mode "${stored}" is not defined; starting without a mode`, "warning");
        clearModeState(ctx, { persist: false, restore: false });
      }
    }
  });

  pi.on("before_agent_start", async (event, ctx) => {
    const options = event.systemPromptOptions;
    const mode = activeMode;
    const useDefaultSkills = !mode || mode.skills === undefined;
    const skillFilter = useDefaultSkills ? defaultSkills : mode.skills;

    if (skillFilter !== undefined) {
      const available = new Set(options.skills.map((skill) => skill.name));
      warnMissingSkills(
        skillFilter,
        available,
        ctx,
        useDefaultSkills ? "defaults" : activeName ?? "mode",
        useDefaultSkills,
      );
      options.skills = filterSkills(options.skills, skillFilter);
    }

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

    if (typeof mode.appendSystemPrompt === "string" && mode.appendSystemPrompt !== "") {
      options.sections[PROMPT_SECTION] = mode.appendSystemPrompt;
    } else {
      delete options.sections[PROMPT_SECTION];
    }
  });

  pi.registerCommand("mode", {
    description: "Pick a mode (tools, MCP servers, skills and appended prompt)",
    handler: async (args, ctx) => {
      refreshModes(ctx);
      const requested = typeof args === "string" ? args.trim() : "";

      if (requested !== "") {
        if (requested === "none") {
          clearModeState(ctx, { persist: true, restore: true });
          ctx.ui.notify("Mode cleared", "info");
          return;
        }
        if (!modes[requested]) {
          ctx.ui.notify(`Unknown mode "${requested}". Available: ${availableList()}`, "error");
          return;
        }
        applyModeState(requested, ctx, { persist: true });
        ctx.ui.notify(`Mode "${requested}" active`, "info");
        return;
      }

      const names = Object.keys(modes).sort();
      if (names.length === 0) {
        ctx.ui.notify("No modes defined. Add them to ~/.pi/agent/modes.json or .pi/modes.json", "warning");
        return;
      }

      if (!ctx.hasUI) {
        ctx.ui.notify(`Available modes: ${availableList()}`, "info");
        return;
      }

      const labels = names.map((name) => {
        const mode = modes[name];
        const marker = name === activeName ? "(active) " : "";
        const description = mode.description ? ` — ${mode.description}` : "";
        return `${marker}${name}${description}`;
      });
      const choice = await ctx.ui.select("Select mode", [...labels, "(none)"]);

      if (choice === undefined) return;
      if (choice === "(none)") {
        clearModeState(ctx, { persist: true, restore: true });
        ctx.ui.notify("Mode cleared", "info");
        return;
      }

      const index = labels.indexOf(choice);
      if (index === -1) return;
      const name = names[index];
      applyModeState(name, ctx, { persist: true });
      ctx.ui.notify(`Mode "${name}" active`, "info");
    },
  });
}
