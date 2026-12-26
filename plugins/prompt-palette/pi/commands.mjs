// Slash-command discovery for the prompt picker. The list comes from Pi's live
// autocomplete provider captured at session_start, joined by exact name with
// pi.getCommands() for source metadata. No Pi imports and no filesystem access;
// tests drive it with fake providers.

export const COMMAND_TIMEOUT_MS = 250;
export const COMMANDS_UNAVAILABLE_MESSAGE = "commands unavailable · use /";
export const COMMANDS_PARTIAL_MESSAGE = "commands partial · use /";

const VALID_NAME = /^[\p{L}\p{N}_:.-]+$/u;

/**
 * Remove ANSI/OSC/APC terminal sequences and neutralize remaining control chars.
 * @param {unknown} value
 * @param {boolean} [singleLine]
 * @returns {string}
 */
export function stripTerminalControl(value, singleLine = false) {
  if (typeof value !== "string") return "";
  let text = value
    .replace(/\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)/g, "")
    .replace(/\u001B_[^\u0007\u001B]*(?:\u0007|\u001B\\)/g, "")
    .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\u001B[@-Z\\-_]/g, "");
  if (singleLine) {
    text = text.replace(/[\r\n\t]+/g, " ");
  }
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, " ");
  return singleLine ? text.replace(/\s+/g, " ").trim() : text.trim();
}

/**
 * Normalize a Pi slash-command source into a rank candidate source.
 * @param {unknown} source
 * @returns {"built-in" | "extension" | "skill" | "template"}
 */
export function candidateSourceFromPi(source) {
  if (source === "extension") return "extension";
  if (source === "prompt" || source === "template") return "template";
  if (source === "skill") return "skill";
  return "built-in";
}

/**
 * Human label for the command source badge. Built-ins and unclassified items are
 * labelled "Pi command".
 * @param {unknown} source
 * @returns {string}
 */
export function commandSourceLabel(source) {
  if (source === "extension") return "extension";
  if (source === "template") return "template";
  if (source === "skill") return "skill";
  return "Pi command";
}

/**
 * Validate and normalize a command name: no slash, no whitespace, no control
 * characters or ANSI, no file-trigger/path forms. Returns "" when unusable.
 * @param {unknown} raw
 * @returns {string}
 */
export function normalizeCommandName(raw) {
  if (typeof raw !== "string") return "";
  if (/[\u0000-\u001F\u007F-\u009F]/.test(raw)) return "";
  let name = raw.trim();
  if (name === "") return "";
  if (name.startsWith("/")) name = name.slice(1);
  if (name === "") return "";
  if (name.startsWith("@")) return "";
  if (/\s/.test(name)) return "";
  if (name.includes("/")) return "";
  if (!VALID_NAME.test(name)) return "";
  return name;
}

/**
 * @typedef {{
 *   id: string,
 *   kind: "command",
 *   title: string,
 *   text: string,
 *   detail: string,
 *   source: string,
 * }} CommandCandidate
 *
 * @typedef {{
 *   name?: unknown,
 *   description?: unknown,
 *   source?: unknown,
 * }} PiCommandInfo
 *
 * @typedef {{
 *   status: "ok" | "partial" | "unavailable",
 *   commands: CommandCandidate[],
 *   message: string,
 *   reason?: "provider" | "empty" | "timeout" | "error" | "no-provider",
 * }} CommandDiscoveryResult
 */

/**
 * @param {unknown} name
 * @param {unknown} description
 * @param {unknown} source
 * @returns {CommandCandidate | null}
 */
function makeCandidate(name, description, source) {
  const normalized = normalizeCommandName(name);
  if (normalized === "") return null;
  return {
    id: `command:${normalized}`,
    kind: "command",
    title: normalized,
    text: `/${normalized} `,
    detail: stripTerminalControl(description, true),
    source: candidateSourceFromPi(source),
  };
}

/**
 * @param {unknown} rawCommands
 * @returns {PiCommandInfo[]}
 */
function safePiCommands(rawCommands) {
  if (!Array.isArray(rawCommands)) return [];
  return rawCommands.filter((entry) => entry && typeof entry === "object");
}

/**
 * Build fallback commands from pi.getCommands(): extensions, templates and skills only.
 * Built-ins are never guessed.
 * @param {PiCommandInfo[]} infos
 * @returns {CommandCandidate[]}
 */
function fallbackFromPiCommands(infos) {
  /** @type {CommandCandidate[]} */
  const out = [];
  const seen = new Set();
  for (const info of infos) {
    const source = candidateSourceFromPi(info.source);
    if (source !== "extension" && source !== "template" && source !== "skill") continue;
    const candidate = makeCandidate(info.name, info.description, info.source);
    if (!candidate || seen.has(candidate.title)) continue;
    seen.add(candidate.title);
    out.push(candidate);
  }
  return out;
}

/**
 * Convert provider autocomplete items into command candidates, preserving order.
 * @param {unknown} rawItems
 * @param {Map<string, PiCommandInfo>} metaByName
 * @returns {CommandCandidate[]}
 */
function commandsFromProviderItems(rawItems, metaByName) {
  if (!Array.isArray(rawItems)) return [];
  /** @type {CommandCandidate[]} */
  const out = [];
  const seen = new Set();
  for (const item of rawItems) {
    if (!item || typeof item !== "object") continue;
    const record = /** @type {{ value?: unknown, label?: unknown, description?: unknown, trigger?: unknown }} */ (
      item
    );
    if (record.trigger !== undefined && record.trigger !== null && record.trigger !== "") continue;
    const rawValue = typeof record.value === "string" && record.value !== "" ? record.value : record.label;
    if (typeof rawValue !== "string") continue;
    const rawTrim = rawValue.trim();
    if (rawTrim.startsWith("@")) continue;
    const name = normalizeCommandName(rawValue);
    if (name === "") continue;
    if (seen.has(name)) continue;
    seen.add(name);
    const meta = metaByName.get(name);
    const source = meta ? candidateSourceFromPi(meta.source) : "built-in";
    const detailRaw =
      typeof record.description === "string" && record.description !== ""
        ? record.description
        : meta?.description ?? "";
    const candidate = makeCandidate(name, detailRaw, meta?.source);
    if (!candidate) continue;
    candidate.source = source;
    out.push(candidate);
  }
  return out;
}

/**
 * @typedef {{
 *   timeoutMs?: number,
 *   getCommands?: () => PiCommandInfo[] | unknown,
 *   setTimeout?: (handler: () => void, ms: number) => any,
 *   clearTimeout?: (handle: any) => void,
 * }} CommandDiscoveryOptions
 */

/**
 * Create a command discovery controller. `captureProvider` is the identity wrapper
 * registered with ctx.ui.addAutocompleteProvider; `discover()` queries the live
 * provider with a bounded timeout and falls back to pi.getCommands() metadata.
 * @param {CommandDiscoveryOptions} [options]
 */
export function createCommandDiscovery(options = {}) {
  const timeoutMs = options.timeoutMs ?? COMMAND_TIMEOUT_MS;
  const getCommands =
    typeof options.getCommands === "function" ? options.getCommands : () => [];
  const setTimer = options.setTimeout ?? setTimeout;
  const clearTimer = options.clearTimeout ?? clearTimeout;
  /** @type {any} */
  let provider;

  /**
   * Identity wrapper for ctx.ui.addAutocompleteProvider. Stores the current
   * provider and returns it unchanged.
   * @param {any} current
   * @returns {any}
   */
  function captureProvider(current) {
    provider = current;
    return current;
  }

  function reset() {
    provider = undefined;
  }

  function currentProvider() {
    return provider;
  }

  /** @returns {PiCommandInfo[]} */
  function readPiCommands() {
    try {
      return safePiCommands(getCommands());
    } catch {
      return [];
    }
  }

  /**
   * Query the captured provider for "/" suggestions with a timeout.
   * @param {any} activeProvider
   * @returns {Promise<{ ok: true, items: unknown[] } | { ok: false, reason: "timeout" | "error" | "empty" }>}
   */
  function queryProvider(activeProvider) {
    return new Promise((resolve) => {
      const controller = new AbortController();
      let settled = false;
      const timer = setTimer(() => {
        if (settled) return;
        settled = true;
        try {
          controller.abort();
        } catch {
          // AbortController.abort is infallible in supported Node versions.
        }
        resolve({ ok: false, reason: "timeout" });
      }, timeoutMs);

      const finish = (
        /** @type {{ ok: true, items: unknown[] } | { ok: false, reason: "timeout" | "error" | "empty" }} */ result,
      ) => {
        if (settled) return;
        settled = true;
        try {
          clearTimer(timer);
        } catch {
          // Timer may already have fired.
        }
        resolve(result);
      };

      Promise.resolve()
        .then(() => activeProvider.getSuggestions(["/"], 0, 1, { signal: controller.signal }))
        .then(
          (suggestions) => {
            if (settled) return;
            const items =
              suggestions &&
              typeof suggestions === "object" &&
              Array.isArray(/** @type {{ items?: unknown }} */ (suggestions).items)
                ? /** @type {{ items: unknown[] }} */ (suggestions).items
                : [];
            if (items.length === 0) {
              finish({ ok: false, reason: "empty" });
              return;
            }
            finish({ ok: true, items });
          },
          () => {
            if (settled) return;
            finish({ ok: false, reason: "error" });
          },
        );
    });
  }

  /**
   * Discover commands from the captured provider, with fallback.
   * @returns {Promise<CommandDiscoveryResult>}
   */
  async function discover() {
    const infos = readPiCommands();
    /** @type {Map<string, PiCommandInfo>} */
    const metaByName = new Map();
    for (const info of infos) {
      const name = normalizeCommandName(info.name);
      if (name === "" || metaByName.has(name)) continue;
      metaByName.set(name, info);
    }

    const fallback = () => fallbackFromPiCommands(infos);
    const fallbackResult = (/** @type {CommandCandidate[]} */ commands, /** @type {CommandDiscoveryResult["reason"]} */ reason) => {
      if (commands.length > 0) {
        return {
          status: /** @type {"partial"} */ ("partial"),
          commands,
          message: COMMANDS_PARTIAL_MESSAGE,
          reason,
        };
      }
      return {
        status: /** @type {"unavailable"} */ ("unavailable"),
        commands: [],
        message: COMMANDS_UNAVAILABLE_MESSAGE,
        reason,
      };
    };

    const activeProvider = provider;
    if (!activeProvider || typeof activeProvider.getSuggestions !== "function") {
      return fallbackResult(fallback(), "no-provider");
    }

    const outcome = await queryProvider(activeProvider);
    if (!outcome.ok) {
      const reason =
        outcome.reason === "empty" ? /** @type {"empty"} */ ("empty") : outcome.reason;
      return fallbackResult(fallback(), reason);
    }
    const commands = commandsFromProviderItems(outcome.items, metaByName);
    if (commands.length === 0) {
      return fallbackResult(fallback(), "empty");
    }
    return { status: "ok", commands, message: "", reason: "provider" };
  }

  return { captureProvider, reset, currentProvider, discover };
}
