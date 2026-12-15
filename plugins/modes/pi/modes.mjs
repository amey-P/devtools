// Mode config parsing, validation and pure matching helpers for the pi modes plugin.
// Nothing here touches pi, so it can be tested without a pi process.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

/** Fields a mode may set. Anything else is reported as a warning. */
export const MODE_FIELDS = new Set([
  "description",
  "tools",
  "mcpServers",
  "skills",
  "skillPaths",
  "appendSystemPrompt",
]);

const MODE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const MCP_SERVER_NAME = /^[A-Za-z0-9_-]+$/;

/** @param {unknown} value @returns {value is Record<string, any>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validate a skills filter list: non-empty names or `*` patterns, optionally prefixed with `!`.
 * @param {unknown} raw
 * @param {string} field
 * @param {string} label
 * @param {string[]} errors
 * @returns {string[] | undefined}
 */
function validateSkillList(raw, field, label, errors) {
  if (!Array.isArray(raw)) {
    errors.push(`${label}: "${field}" must be an array of skill names or patterns`);
    return undefined;
  }
  /** @type {string[]} */
  const entries = [];
  for (const entry of raw) {
    if (typeof entry !== "string" || entry.trim() === "" || entry.trim() === "!") {
      errors.push(`${label}: every "${field}" entry must be a non-empty skill name, pattern, or !exclusion`);
      return undefined;
    }
    entries.push(entry.trim());
  }
  return [...new Set(entries)];
}

/**
 * Validate a list of skill paths: non-empty strings, trimmed and deduplicated.
 * @param {unknown} raw
 * @param {string} field
 * @param {string} label
 * @param {string[]} errors
 * @returns {string[] | undefined}
 */
function validatePathList(raw, field, label, errors) {
  if (!Array.isArray(raw)) {
    errors.push(`${label}: "${field}" must be an array of paths`);
    return undefined;
  }
  /** @type {string[]} */
  const paths = [];
  for (const entry of raw) {
    if (typeof entry !== "string" || entry.trim() === "") {
      errors.push(`${label}: every "${field}" entry must be a non-empty path`);
      return undefined;
    }
    paths.push(entry.trim());
  }
  return [...new Set(paths)];
}

/**
 * Validate one mode object.
 * @param {unknown} raw
 * @param {string} label
 * @returns {{ mode: Record<string, any> | undefined, warnings: string[], errors: string[] }}
 */
export function validateMode(raw, label = "mode") {
  /** @type {string[]} */
  const warnings = [];
  /** @type {string[]} */
  const errors = [];

  if (!isRecord(raw)) {
    return { mode: undefined, warnings, errors: [`${label}: must be an object`] };
  }

  for (const key of Object.keys(raw)) {
    if (!MODE_FIELDS.has(key)) warnings.push(`${label}: unknown field "${key}" ignored`);
  }

  /** @type {Record<string, any>} */
  const mode = {};

  if (raw.description !== undefined) {
    if (typeof raw.description !== "string") errors.push(`${label}: "description" must be a string`);
    else mode.description = raw.description;
  }

  if (raw.tools !== undefined) {
    if (!Array.isArray(raw.tools)) errors.push(`${label}: "tools" must be an array of tool names or patterns`);
    else {
      /** @type {string[]} */
      const tools = [];
      for (const tool of raw.tools) {
        if (typeof tool !== "string" || tool.trim() === "") {
          errors.push(`${label}: every "tools" entry must be a non-empty string`);
          break;
        }
        tools.push(tool.trim());
      }
      if (!errors.length) mode.tools = [...new Set(tools)];
    }
  }

  if (raw.skills !== undefined) {
    const before = errors.length;
    const skills = validateSkillList(raw.skills, "skills", label, errors);
    if (skills !== undefined && errors.length === before) mode.skills = skills;
  }

  if (raw.skillPaths !== undefined) {
    const before = errors.length;
    const skillPaths = validatePathList(raw.skillPaths, "skillPaths", label, errors);
    if (skillPaths !== undefined && errors.length === before) mode.skillPaths = skillPaths;
  }

  if (raw.appendSystemPrompt !== undefined) {
    if (typeof raw.appendSystemPrompt !== "string") errors.push(`${label}: "appendSystemPrompt" must be a string`);
    else mode.appendSystemPrompt = raw.appendSystemPrompt;
  }

  if (raw.mcpServers !== undefined) {
    if (!isRecord(raw.mcpServers)) errors.push(`${label}: "mcpServers" must be an object keyed by server name`);
    else {
      /** @type {Record<string, any>} */
      const servers = {};
      for (const [name, config] of Object.entries(raw.mcpServers)) {
        if (!MCP_SERVER_NAME.test(name)) {
          errors.push(`${label}: MCP server name "${name}" may contain only letters, digits, _ and -`);
          continue;
        }
        if (!isRecord(config)) {
          errors.push(`${label}: MCP server "${name}" must be an object`);
          continue;
        }
        if (typeof config.command !== "string" && typeof config.url !== "string") {
          errors.push(`${label}: MCP server "${name}" needs a string "command" or "url"`);
          continue;
        }
        servers[name] = { ...config };
      }
      if (!errors.length) mode.mcpServers = servers;
    }
  }

  if (errors.length) return { mode: undefined, warnings, errors };
  return { mode, warnings, errors };
}

/**
 * Parse one modes.json document: `{ "modes": { "<name>": { ... } } }`.
 * @param {string} text
 * @param {string} source file path or label for diagnostics
 * @returns {{ modes: Record<string, Record<string, any>>, warnings: string[] }}
 */
export function parseModesText(text, source = "modes.json") {
  /** @type {string[]} */
  const warnings = [];
  /** @type {Record<string, Record<string, any>>} */
  const modes = {};

  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    return { modes, warnings: [`${source}: invalid JSON: ${error instanceof Error ? error.message : String(error)}`] };
  }

  if (!isRecord(data) || !isRecord(data.modes)) {
    return { modes, warnings: [`${source}: expected an object with a "modes" object`] };
  }

  for (const key of Object.keys(data)) {
    if (key !== "modes") warnings.push(`${source}: unknown top-level field "${key}" ignored`);
  }

  for (const [name, raw] of Object.entries(data.modes)) {
    const label = `${source}: mode "${name}"`;
    if (!MODE_NAME.test(name)) {
      warnings.push(`${label}: invalid mode name (use letters, digits, ., _ and -)`);
      continue;
    }
    if (name === "default") {
      warnings.push(`${label}: "default" is reserved for pi's base layer`);
      continue;
    }
    const result = validateMode(raw, label);
    warnings.push(...result.warnings, ...result.errors);
    if (result.mode) modes[name] = result.mode;
  }

  return { modes, warnings };
}

/**
 * Resolve a mode's skill paths against the directory holding its modes file.
 * @param {string[]} paths
 * @param {string} baseDir
 * @returns {string[]}
 */
function resolveSkillPaths(paths, baseDir) {
  return [
    ...new Set(
      paths.map((entry) => {
        if (entry === "~") return homedir();
        if (entry.startsWith("~/")) return resolve(homedir(), entry.slice(2));
        return isAbsolute(entry) ? entry : resolve(baseDir, entry);
      }),
    ),
  ];
}

/**
 * Resolve relative skill paths for every mode loaded from one file.
 * @param {Record<string, Record<string, any>>} modes
 * @param {string} baseDir
 * @returns {Record<string, Record<string, any>>}
 */
function resolveModeSkillPaths(modes, baseDir) {
  /** @type {Record<string, Record<string, any>>} */
  const resolved = {};
  for (const [name, mode] of Object.entries(modes)) {
    resolved[name] = mode.skillPaths
      ? { ...mode, skillPaths: resolveSkillPaths(mode.skillPaths, baseDir) }
      : { ...mode };
  }
  return resolved;
}

/**
 * Load global and project modes. Project modes replace a global mode of the same name and are
 * only read when the project is trusted.
 * @param {{
 *   agentDir: string,
 *   cwd: string,
 *   configDirName?: string,
 *   projectTrusted?: boolean,
 *   readFile?: (path: string) => string,
 *   fileExists?: (path: string) => boolean,
 * }} options
 * @returns {{ modes: Record<string, Record<string, any>>, warnings: string[], globalPath: string, projectPath: string }}
 */
export function loadModes({
  agentDir,
  cwd,
  configDirName = ".pi",
  projectTrusted = false,
  readFile = (path) => readFileSync(path, "utf8"),
  fileExists = existsSync,
}) {
  const globalPath = join(agentDir, "modes.json");
  const projectPath = join(cwd, configDirName, "modes.json");
  /** @type {string[]} */
  const warnings = [];
  let globalModes = {};
  let projectModes = {};

  if (fileExists(globalPath)) {
    try {
      const parsed = parseModesText(readFile(globalPath), globalPath);
      globalModes = resolveModeSkillPaths(parsed.modes, dirname(globalPath));
      warnings.push(...parsed.warnings);
    } catch (error) {
      warnings.push(`${globalPath}: could not read: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (projectTrusted && fileExists(projectPath)) {
    try {
      const parsed = parseModesText(readFile(projectPath), projectPath);
      projectModes = resolveModeSkillPaths(parsed.modes, dirname(projectPath));
      warnings.push(...parsed.warnings);
    } catch (error) {
      warnings.push(`${projectPath}: could not read: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    modes: { ...globalModes, ...projectModes },
    warnings,
    globalPath,
    projectPath,
  };
}

/** @param {string} pattern @param {string} name */
function wildcardMatches(pattern, name) {
  if (pattern === name) return true;
  if (!pattern.includes("*")) return false;
  const escaped = pattern
    .split("*")
    .map((part) => part.replace(/[|\\{}()[\]^$+?.]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped}$`).test(name);
}

/**
 * Whether a tool name matches one mode tool entry. An entry is an exact name or a pattern where
 * `*` matches any characters.
 * @param {string} pattern
 * @param {string} name
 */
export function toolMatches(pattern, name) {
  return wildcardMatches(pattern, name);
}

/**
 * Whether a skill name matches one mode skill entry. An entry is an exact name or a pattern where
 * `*` matches any characters; a leading `!` is handled by the caller.
 * @param {string} pattern
 * @param {string} name
 */
export function skillMatches(pattern, name) {
  return wildcardMatches(pattern, name);
}

/**
 * Resolve mode tool entries against registered tool names, keeping entry order and deduplicating.
 * @param {string[]} patterns
 * @param {string[]} names
 * @returns {string[]}
 */
export function selectTools(patterns, names) {
  /** @type {string[]} */
  const selected = [];
  for (const pattern of patterns) {
    for (const name of names) {
      if (!selected.includes(name) && toolMatches(pattern, name)) selected.push(name);
    }
  }
  return selected;
}

/**
 * Filter skills advertised to the model with an ordered list of names/patterns and `!` exclusions.
 * A positive-only or mixed list starts from none; a negation-only list starts from all skills.
 * `undefined` keeps every skill; an empty list keeps none.
 * @param {{ name: string }[]} skills
 * @param {string[] | undefined} entries
 */
export function filterSkills(skills, entries) {
  if (entries === undefined) return skills;
  if (entries.length === 0) return [];
  const hasPositive = entries.some((entry) => !entry.startsWith("!"));
  return skills.filter((skill) => {
    let included = !hasPositive;
    for (const entry of entries) {
      const negated = entry.startsWith("!");
      const pattern = negated ? entry.slice(1) : entry;
      if (skillMatches(pattern, skill.name)) included = !negated;
    }
    return included;
  });
}

/** @param {string} name */
function isMcpToolName(name) {
  return (
    name.startsWith("mcp__") ||
    name === "list_mcp_resources" ||
    name === "list_mcp_resource_templates" ||
    name === "read_mcp_resource"
  );
}

/**
 * The tool set to return to after leaving a mode: the session's baseline tools plus direct MCP
 * tools that are still registered (for example servers from mcp.json that connected after
 * startup). Hidden MCP tools from unregistered mode servers are left out.
 * @param {string[]} baseline
 * @param {{ name: string, exposure?: string }[]} allTools
 * @returns {string[]}
 */
export function restoreTools(baseline, allTools) {
  /** @type {string[]} */
  const tools = [...new Set(baseline)];
  for (const tool of allTools ?? []) {
    if (
      tool.exposure === "direct" &&
      isMcpToolName(tool.name) &&
      !tools.includes(tool.name)
    ) {
      tools.push(tool.name);
    }
  }
  return tools;
}
