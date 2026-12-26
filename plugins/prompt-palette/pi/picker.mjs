// Prompt palette overlay component. Pure ES module: host helpers from
// @earendil-works/pi-tui are injected by pi/index.ts, with conservative fallbacks
// so Node-only tests can render it without a real terminal.

import { dedupePrompts } from "./history.mjs";
import { firstLine, rankCandidates } from "./rank.mjs";
import {
  COMMANDS_PARTIAL_MESSAGE,
  COMMANDS_UNAVAILABLE_MESSAGE,
  commandSourceLabel,
} from "./commands.mjs";

export const MAX_RESULT_ROWS = 8;
export const MAX_PREVIEW_LINES = 8;
export const PICKER_OVERLAY_OPTIONS = {
  anchor: "center",
  width: "90%",
  maxHeight: "80%",
};
export const PICKER_BLOCKED = { kind: "question", message: "Prompt palette" };

const ANSI_SEQUENCE_RE =
  /\u001B(?:\][^\u0007\u001B]*(?:\u0007|\u001B\\)|_[^\u0007\u001B]*(?:\u0007|\u001B\\)|\[[0-?]*[ -/]*[@-~]|[@-Z\\-_])/g;
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const INLINE_CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]/g;

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** @param {string} text */
function defaultStripTerminalSequences(text) {
  if (typeof text !== "string") return "";
  return text.replace(ANSI_SEQUENCE_RE, "");
}

/** @param {number} cp */
function isCombining(cp) {
  return (
    (cp >= 0x0300 && cp <= 0x036f) ||
    (cp >= 0x0483 && cp <= 0x0489) ||
    (cp >= 0x0591 && cp <= 0x05bd) ||
    (cp >= 0x0610 && cp <= 0x061a) ||
    (cp >= 0x064b && cp <= 0x065f) ||
    (cp >= 0x1ab0 && cp <= 0x1aff) ||
    (cp >= 0x1dc0 && cp <= 0x1dff) ||
    (cp >= 0x20d0 && cp <= 0x20ff) ||
    (cp >= 0xfe00 && cp <= 0xfe0f) ||
    (cp >= 0xfe20 && cp <= 0xfe2f) ||
    (cp >= 0xe0100 && cp <= 0xe01ef)
  );
}

/** @param {number} cp */
function isWideCodePoint(cp) {
  return (
    cp >= 0x1100 &&
    (cp <= 0x115f ||
      cp === 0x2329 ||
      cp === 0x232a ||
      (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6) ||
      (cp >= 0x1f000 && cp <= 0x1faff) ||
      (cp >= 0x20000 && cp <= 0x3fffd))
  );
}

/** @param {string} grapheme */
function graphemeWidth(grapheme) {
  let width = 0;
  let hasWide = false;
  let hasBase = false;
  for (const char of grapheme) {
    const cp = char.codePointAt(0) ?? 0;
    if (cp === 0 || cp === 0x200d || isCombining(cp)) continue;
    if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) continue;
    hasBase = true;
    if (isWideCodePoint(cp)) hasWide = true;
  }
  if (!hasBase) return 0;
  if (hasWide) return 2;
  width = 1;
  return width;
}

/** @param {string} text */
function defaultVisibleWidth(text) {
  if (typeof text !== "string" || text === "") return 0;
  const plain = defaultStripTerminalSequences(text);
  let width = 0;
  for (const { segment } of graphemeSegmenter.segment(plain)) {
    width += graphemeWidth(segment);
  }
  return width;
}

/**
 * @param {string} text
 * @returns {string[]}
 */
function stripAnsiPreservingText(text) {
  const parts = [];
  let last = 0;
  ANSI_SEQUENCE_RE.lastIndex = 0;
  let match;
  while ((match = ANSI_SEQUENCE_RE.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** @param {string} text @param {number} width @param {string} ellipsis */
function defaultTruncateToWidth(text, width, ellipsis = "…", pad = false) {
  if (typeof text !== "string") text = "";
  const maxWidth = Math.floor(width);
  if (maxWidth <= 0) return "";
  const total = defaultVisibleWidth(text);
  if (total <= maxWidth) {
    return pad ? text + " ".repeat(maxWidth - total) : text;
  }
  const ellipsisWidth = defaultVisibleWidth(ellipsis);
  const budget = Math.max(0, maxWidth - ellipsisWidth);
  const plainParts = stripAnsiPreservingText(text);
  let out = "";
  let used = 0;
  let cut = false;
  for (const part of plainParts) {
    for (const { segment } of graphemeSegmenter.segment(part)) {
      const w = graphemeWidth(segment);
      if (used + w > budget) {
        cut = true;
        break;
      }
      out += segment;
      used += w;
    }
    if (cut) break;
  }
  let result = out + ellipsis;
  if (result.length > maxWidth && defaultVisibleWidth(result) > maxWidth) {
    result = result.slice(0, Math.max(0, maxWidth));
  }
  if (pad) {
    const w = defaultVisibleWidth(result);
    if (w < maxWidth) result += " ".repeat(maxWidth - w);
  }
  return result;
}

/** @param {string} text @param {number} width */
function defaultWrapTextWithAnsi(text, width) {
  if (typeof text !== "string") text = "";
  const maxWidth = Math.max(1, Math.floor(width));
  /** @type {string[]} */
  const lines = [];
  for (const logical of text.split(/\r?\n/)) {
    if (logical === "") {
      lines.push("");
      continue;
    }
    const parts = stripAnsiPreservingText(logical);
    let line = "";
    let used = 0;
    for (const part of parts) {
      for (const { segment } of graphemeSegmenter.segment(part)) {
        const w = graphemeWidth(segment);
        if (used > 0 && used + w > maxWidth) {
          lines.push(line);
          line = "";
          used = 0;
        }
        if (used + w > maxWidth) {
          // Single grapheme wider than the viewport; keep it on its own line.
          lines.push(segment);
          continue;
        }
        line += segment;
        used += w;
      }
    }
    if (line !== "" || lines.length === 0) lines.push(line);
  }
  return lines;
}

/** @param {string} data @param {string} keyId */
function defaultMatchesKey(data, keyId) {
  if (typeof data !== "string") return false;
  switch (keyId) {
    case "up":
      return data === "\u001B[A" || data === "\u001BOA" || data === "\u001B[1;1A";
    case "down":
      return data === "\u001B[B" || data === "\u001BOB" || data === "\u001B[1;1B";
    case "left":
      return data === "\u001B[D" || data === "\u001BOD" || data === "\u001B[1;1D";
    case "right":
      return data === "\u001B[C" || data === "\u001BOC" || data === "\u001B[1;1C";
    case "pageUp":
      return data === "\u001B[5~";
    case "pageDown":
      return data === "\u001B[6~";
    case "home":
      return data === "\u001B[H" || data === "\u001B[1~" || data === "\u001BOH";
    case "end":
      return data === "\u001B[F" || data === "\u001B[4~" || data === "\u001BOF";
    case "enter":
    case "return":
      return data === "\r" || data === "\n";
    case "escape":
    case "esc":
      return data === "\u001B";
    case "backspace":
      return data === "\u007F" || data === "\u0008";
    case "delete":
      return data === "\u001B[3~";
    case "ctrl+c":
      return data === "\u0003";
    case "ctrl+x":
      return data === "\u0018";
    case "ctrl+a":
      return data === "\u0001";
    case "ctrl+e":
      return data === "\u0005";
    default:
      return false;
  }
}

/** @param {string} data */
function defaultDecodePrintableKey(data) {
  if (typeof data !== "string" || data === "" || data.includes("\u001B")) return undefined;
  const cleaned = data.replace(INLINE_CONTROL_RE, "");
  return cleaned === "" ? undefined : cleaned;
}

export const defaultPrimitives = {
  truncateToWidth: defaultTruncateToWidth,
  visibleWidth: defaultVisibleWidth,
  wrapTextWithAnsi: defaultWrapTextWithAnsi,
  stripTerminalSequences: defaultStripTerminalSequences,
  matchesKey: defaultMatchesKey,
  decodePrintableKey: defaultDecodePrintableKey,
  CURSOR_MARKER: "\u001B_pi:c\u0007",
  renderFakeCursor: (/** @type {string} */ text) => `\u001B_pi:fc\u0007${text}\u001B_pi:/fc\u0007`,
};

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
function clamp(value, min, max) {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/** @param {number | undefined} time @param {number} now */
export function formatAge(time, now) {
  if (typeof time !== "number" || !Number.isFinite(time)) return "";
  const elapsed = Math.max(0, now - time);
  const seconds = Math.floor(elapsed / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

/** @param {string} text @param {number} cursor */
function previousBoundary(text, cursor) {
  if (cursor <= 0) return 0;
  let index = cursor - 1;
  const code = text.charCodeAt(index);
  if (code >= 0xdc00 && code <= 0xdfff && index > 0) {
    const prev = text.charCodeAt(index - 1);
    if (prev >= 0xd800 && prev <= 0xdbff) index -= 1;
  }
  return index;
}

/** @param {string} text @param {number} cursor */
function nextBoundary(text, cursor) {
  if (cursor >= text.length) return text.length;
  const code = text.charCodeAt(cursor);
  if (code >= 0xd800 && code <= 0xdbff && cursor + 1 < text.length) {
    const next = text.charCodeAt(cursor + 1);
    if (next >= 0xdc00 && next <= 0xdfff) return cursor + 2;
  }
  return cursor + 1;
}

/**
 * @typedef {{
 *   id: string,
 *   text: string,
 *   createdAt: number,
 * }} StashEntry
 *
 * @typedef {{
 *   truncateToWidth: (text: string, maxWidth: number, ellipsis?: string, pad?: boolean) => string,
 *   visibleWidth: (text: string) => number,
 *   wrapTextWithAnsi: (text: string, width: number) => string[],
 *   stripTerminalSequences: (text: string) => string,
 *   matchesKey: (data: string, keyId: string) => boolean,
 *   decodePrintableKey: (data: string) => string | undefined,
 *   CURSOR_MARKER: string,
 *   renderFakeCursor: (text: string) => string,
 * }} PickerPrimitives
 *
 * @typedef {{
 *   getStashes?: () => StashEntry[],
 *   deleteStash?: (id: string) => boolean,
 *   currentPrompts?: import("./rank.mjs").Candidate[],
 *   loadCommands?: () => unknown | Promise<unknown>,
 *   loadOlderPrompts?: (options: { signal: AbortSignal }) => unknown | Promise<unknown>,
 *   rank?: typeof rankCandidates,
 *   primitives?: Partial<PickerPrimitives>,
 *   tui?: { requestRender?: () => void, terminal?: { rows?: number, columns?: number } },
 *   theme?: any,
 *   done: (result: import("./rank.mjs").CandidateAction | undefined) => void,
 *   now?: () => number,
 *   pageSize?: number,
 * }} PickerOptions
 */

/**
 * Create the picker overlay component.
 * @param {PickerOptions} options
 */
export function createPicker(options) {
  const primitives = { ...defaultPrimitives, ...(options.primitives ?? {}) };
  const getStashes = typeof options.getStashes === "function" ? options.getStashes : () => [];
  const deleteStash = typeof options.deleteStash === "function" ? options.deleteStash : undefined;
  const currentPrompts = Array.isArray(options.currentPrompts) ? options.currentPrompts : [];
  const loadCommands = options.loadCommands;
  const loadOlderPrompts = options.loadOlderPrompts;
  const rank = options.rank ?? rankCandidates;
  const tui = options.tui;
  const theme = options.theme ?? {};
  const done = typeof options.done === "function" ? options.done : () => {};
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const pageSize = Number.isFinite(options.pageSize) ? Math.max(1, Math.floor(Number(options.pageSize))) : MAX_RESULT_ROWS;

  let query = "";
  let cursor = 0;
  let ranked = /** @type {import("./rank.mjs").RankedEntry[]} */ ([]);
  let selectedIndex = 0;
  let selectedId = /** @type {string | null} */ (null);
  let armedDeleteId = /** @type {string | null} */ (null);
  let notice = /** @type {string | null} */ (null);
  let closed = false;
  let disposed = false;
  let rankSeq = 0;

  let commands = /** @type {import("./commands.mjs").CommandCandidate[]} */ ([]);
  let commandsStatus = typeof loadCommands === "function" ? "loading" : "ok";
  let commandsMessage = "";
  let commandsLoading = typeof loadCommands === "function";

  let olderPrompts = /** @type {import("./rank.mjs").Candidate[]} */ ([]);
  let historyLoading = typeof loadOlderPrompts === "function";
  let historyPartial = false;

  const controller = new AbortController();
  let pendingOps = 0;
  /** @type {(() => void)[]} */
  let idleWaiters = [];

  /** @param {string} data @param {string} key */
  function isKey(data, key) {
    try {
      if (primitives.matchesKey(data, key)) return true;
    } catch {
      // Fall back to the local matcher below.
    }
    return defaultMatchesKey(data, key);
  }

  function requestRender() {
    try {
      tui?.requestRender?.();
    } catch {
      // Rendering is best effort from a component callback.
    }
  }

  function beginOp() {
    pendingOps++;
  }

  function endOp() {
    pendingOps = Math.max(0, pendingOps - 1);
    if (pendingOps === 0) {
      const waiters = idleWaiters;
      idleWaiters = [];
      for (const resolve of waiters) resolve();
    }
  }

  function resolveIdleWaiters() {
    const waiters = idleWaiters;
    idleWaiters = [];
    for (const resolve of waiters) resolve();
  }

  /** @returns {Promise<void>} */
  function whenIdle() {
    if (closed || pendingOps === 0) return Promise.resolve();
    return new Promise((resolve) => {
      idleWaiters.push(resolve);
    });
  }

  const fg = (/** @type {string} */ token, /** @type {string} */ text) => {
    try {
      return typeof theme.fg === "function" ? theme.fg(token, text) : text;
    } catch {
      return text;
    }
  };
  const bold = (/** @type {string} */ text) => {
    try {
      return typeof theme.bold === "function" ? theme.bold(text) : text;
    } catch {
      return text;
    }
  };

  function stripPayload(/** @type {unknown} */ value) {
    if (typeof value !== "string") return "";
    try {
      return primitives.stripTerminalSequences(value);
    } catch {
      return defaultStripTerminalSequences(value);
    }
  }

  function safeInline(/** @type {unknown} */ value) {
    return stripPayload(value).replace(INLINE_CONTROL_RE, " ").replace(/\s+/g, " ").trim();
  }

  function safeMultiline(/** @type {unknown} */ value) {
    return stripPayload(value)
      .replace(/\r\n?/g, "\n")
      .replace(CONTROL_RE, " ")
      .replace(/\t/g, "    ");
  }

  function safeQuery(/** @type {string} */ value) {
    return stripPayload(value).replace(/[\r\n\t]/g, " ").replace(INLINE_CONTROL_RE, "");
  }

  /** @param {StashEntry} entry */
  function stashCandidate(entry) {
    const text = typeof entry.text === "string" ? entry.text : "";
    return {
      id: entry.id,
      kind: /** @type {"stash"} */ ("stash"),
      title: firstLine(text).trim(),
      text,
      detail: "",
      source: "here",
      time: entry.createdAt,
    };
  }

  function currentEntry() {
    if (ranked.length === 0) return undefined;
    if (selectedId !== null) {
      const found = ranked.find((entry) => entry.id === selectedId);
      if (found) return found;
    }
    return ranked[clamp(selectedIndex, 0, ranked.length - 1)];
  }

  /** @param {unknown} result */
  function applyCommandResult(result) {
    if (Array.isArray(result)) {
      commands = /** @type {import("./commands.mjs").CommandCandidate[]} */ (result);
      commandsStatus = "ok";
      commandsMessage = "";
      return;
    }
    if (result && typeof result === "object") {
      const record = /** @type {{ status?: unknown, commands?: unknown, message?: unknown }} */ (result);
      commands = Array.isArray(record.commands)
        ? /** @type {import("./commands.mjs").CommandCandidate[]} */ (record.commands)
        : [];
      if (record.status === "ok" || record.status === "partial" || record.status === "unavailable") {
        commandsStatus = record.status;
      } else {
        commandsStatus = commands.length > 0 ? "ok" : "unavailable";
      }
      commandsMessage = typeof record.message === "string" ? record.message : "";
    } else {
      commands = [];
      commandsStatus = "unavailable";
      commandsMessage = "";
    }
    if (commandsStatus === "partial" && commandsMessage === "") commandsMessage = COMMANDS_PARTIAL_MESSAGE;
    if (commandsStatus === "unavailable" && commandsMessage === "") {
      commandsMessage = COMMANDS_UNAVAILABLE_MESSAGE;
    }
  }

  async function recompute() {
    beginOp();
    const seq = ++rankSeq;
    const activeQuery = query;
    try {
      /** @type {StashEntry[]} */
      let rawStashes = [];
      try {
        rawStashes = getStashes() ?? [];
      } catch {
        rawStashes = [];
      }
      const stashes = (Array.isArray(rawStashes) ? rawStashes : [])
        .filter((entry) => entry && typeof entry === "object" && typeof entry.id === "string")
        .map(stashCandidate);
      const prompts = dedupePrompts([...currentPrompts, ...olderPrompts]);
      const rankOptions = {
        query: activeQuery,
        stashes,
        prompts,
        commands,
      };
      /** @type {import("./rank.mjs").RankedEntry[] | unknown} */
      let result;
      try {
        result = await rank(rankOptions);
      } catch {
        try {
          result = await rank({ ...rankOptions, fzfModule: null, loadFzf: async () => null });
        } catch {
          result = [];
        }
      }
      if (closed || seq !== rankSeq || activeQuery !== query) return;
      const previousId = selectedId;
      const previousIndex = selectedIndex;
      ranked = Array.isArray(result) ? /** @type {import("./rank.mjs").RankedEntry[]} */ (result) : [];
      if (previousId !== null) {
        const at = ranked.findIndex((entry) => entry && entry.id === previousId);
        if (at !== -1) {
          selectedIndex = at;
          selectedId = previousId;
        } else {
          notice = "Selected item is no longer available";
          selectedIndex = clamp(previousIndex, 0, Math.max(0, ranked.length - 1));
          selectedId = ranked[selectedIndex]?.id ?? null;
        }
      } else {
        selectedIndex = clamp(previousIndex, 0, Math.max(0, ranked.length - 1));
        selectedId = ranked[selectedIndex]?.id ?? null;
      }
      requestRender();
    } finally {
      endOp();
    }
  }

  /** @param {string} next @param {number} nextCursor */
  function setQuery(next, nextCursor) {
    const sanitized = safeQuery(next);
    const nextPos = clamp(nextCursor, 0, sanitized.length);
    if (sanitized === query && nextPos === cursor) return;
    query = sanitized;
    cursor = nextPos;
    selectedIndex = 0;
    selectedId = null;
    armedDeleteId = null;
    notice = null;
    void recompute();
    requestRender();
  }

  /** @param {string} text */
  function insertQueryText(text) {
    const clean = safeQuery(text);
    if (clean === "") return;
    const before = query.slice(0, cursor);
    const after = query.slice(cursor);
    setQuery(before + clean + after, cursor + clean.length);
  }

  function moveSelection(/** @type {number} */ delta, wrap = true) {
    if (ranked.length === 0) return;
    let next;
    if (wrap && (delta === 1 || delta === -1)) {
      next = (selectedIndex + delta + ranked.length) % ranked.length;
    } else {
      next = clamp(selectedIndex + delta, 0, ranked.length - 1);
    }
    if (next === selectedIndex && selectedId === (ranked[next]?.id ?? null)) return;
    selectedIndex = next;
    selectedId = ranked[next]?.id ?? null;
    armedDeleteId = null;
    notice = null;
    requestRender();
  }

  function close(/** @type {import("./rank.mjs").CandidateAction | undefined} */ result) {
    if (closed) return;
    closed = true;
    try {
      controller.abort();
    } catch {
      // Already aborted.
    }
    resolveIdleWaiters();
    try {
      done(result);
    } catch {
      // The host closes the overlay even if done throws.
    }
  }

  function handleDelete() {
    const entry = currentEntry();
    if (!entry || entry.kind !== "stash") {
      armedDeleteId = null;
      requestRender();
      return;
    }
    if (armedDeleteId !== entry.id) {
      armedDeleteId = entry.id;
      notice = "Press Ctrl+X again to delete this draft · any other key cancels";
      requestRender();
      return;
    }
    const id = entry.id;
    armedDeleteId = null;
    let removed = false;
    if (deleteStash) {
      try {
        removed = deleteStash(id) !== false;
      } catch {
        removed = false;
      }
    }
    if (!removed) {
      notice = "Selected draft is no longer available";
      selectedId = null;
      void recompute();
      requestRender();
      return;
    }
    notice = "Draft deleted";
    // Keep the same row position (clamped) after the selected draft disappears.
    selectedId = null;
    void recompute();
    requestRender();
  }

  function submit() {
    if (ranked.length === 0) return;
    const entry = currentEntry();
    if (!entry) {
      notice = "Selected item is no longer available";
      void recompute();
      requestRender();
      return;
    }
    if (entry.kind === "stash") {
      /** @type {StashEntry[]} */
      let stashes = [];
      try {
        stashes = getStashes() ?? [];
      } catch {
        stashes = [];
      }
      const stashId = entry.action?.stashId ?? entry.id;
      const exists = (Array.isArray(stashes) ? stashes : []).some((item) => item && item.id === stashId);
      if (!exists) {
        notice = "Selected draft is no longer available";
        selectedId = null;
        void recompute();
        requestRender();
        return;
      }
    }
    if (entry.action) close(entry.action);
  }

  /** @param {string} data */
  function handleInput(data) {
    if (closed || disposed || typeof data !== "string" || data === "") return;

    if (data.includes("\u001B[200~") || data.includes("\u001B[201~")) {
      const pasted = data.replace(/\u001B\[200~|\u001B\[201~/g, "");
      if (armedDeleteId !== null) {
        armedDeleteId = null;
        notice = null;
      }
      insertQueryText(pasted);
      return;
    }

    if (isKey(data, "ctrl+x")) {
      handleDelete();
      return;
    }

    if (armedDeleteId !== null) {
      if (isKey(data, "escape") || isKey(data, "ctrl+c")) {
        armedDeleteId = null;
        notice = null;
        requestRender();
        return;
      }
      armedDeleteId = null;
      notice = null;
    }

    if (isKey(data, "escape") || isKey(data, "ctrl+c")) {
      close(undefined);
      return;
    }
    if (isKey(data, "enter") || isKey(data, "return")) {
      submit();
      return;
    }
    if (isKey(data, "up")) {
      moveSelection(-1);
      return;
    }
    if (isKey(data, "down")) {
      moveSelection(1);
      return;
    }
    if (isKey(data, "pageUp")) {
      moveSelection(-pageSize, false);
      return;
    }
    if (isKey(data, "pageDown")) {
      moveSelection(pageSize, false);
      return;
    }
    if (isKey(data, "left")) {
      cursor = previousBoundary(query, cursor);
      requestRender();
      return;
    }
    if (isKey(data, "right")) {
      cursor = nextBoundary(query, cursor);
      requestRender();
      return;
    }
    if (isKey(data, "home") || isKey(data, "ctrl+a")) {
      cursor = 0;
      requestRender();
      return;
    }
    if (isKey(data, "end") || isKey(data, "ctrl+e")) {
      cursor = query.length;
      requestRender();
      return;
    }
    if (isKey(data, "backspace")) {
      if (cursor > 0) {
        const prev = previousBoundary(query, cursor);
        setQuery(query.slice(0, prev) + query.slice(cursor), prev);
      }
      return;
    }
    if (isKey(data, "delete")) {
      if (cursor < query.length) {
        const next = nextBoundary(query, cursor);
        setQuery(query.slice(0, cursor) + query.slice(next), cursor);
      }
      return;
    }

    let printable;
    try {
      printable = primitives.decodePrintableKey(data);
    } catch {
      printable = undefined;
    }
    if (printable === undefined) {
      if (data.includes("\u001B")) return;
      printable = defaultDecodePrintableKey(data);
    }
    if (typeof printable === "string" && printable !== "") {
      insertQueryText(printable);
    }
  }

  /** @param {string} text @param {Set<number>} marked */
  function highlightAt(text, marked) {
    if (marked.size === 0) return text;
    let out = "";
    let run = "";
    let runMarked = false;
    const flush = () => {
      if (run === "") return;
      out += runMarked ? fg("accent", run) : run;
      run = "";
    };
    for (let i = 0; i < text.length; i++) {
      const isMarked = marked.has(i);
      if (run !== "" && isMarked !== runMarked) {
        flush();
      }
      runMarked = isMarked;
      run += text[i];
    }
    flush();
    return out;
  }

  /** @param {import("./rank.mjs").RankedEntry} entry */
  function titleText(entry) {
    if (entry.kind === "command") return `/${entry.title}`;
    const text = safeInline(entry.title || firstLine(entry.text));
    return text === "" ? "(blank)" : text;
  }

  /** @param {import("./rank.mjs").RankedEntry} entry @param {boolean} selected */
  function styledTitle(entry, selected) {
    const rawTitle = entry.kind === "command" ? entry.title : firstLine(entry.text);
    const positions = Array.isArray(entry.positions) ? entry.positions : [];
    const safeRaw = safeInline(rawTitle);
    let styled;
    if (
      positions.length > 0 &&
      rawTitle === safeRaw &&
      typeof entry.matchText === "string" &&
      (entry.matchText === rawTitle || entry.matchText.startsWith(`${rawTitle}\n`) || entry.matchText.startsWith(`${rawTitle} `))
    ) {
      const marked = new Set(positions.filter((position) => position >= 0 && position < rawTitle.length));
      styled = highlightAt(rawTitle, marked);
    } else {
      styled = safeInline(entry.title || firstLine(entry.text));
    }
    if (entry.kind === "command") styled = `/${styled === "" ? safeInline(entry.title) : styled}`;
    if (styled === "") styled = "(blank)";
    return selected ? bold(fg("accent", styled)) : styled;
  }

  /** @param {import("./rank.mjs").RankedEntry} entry */
  function badgeOf(entry) {
    if (entry.kind === "stash") return "parked";
    if (entry.kind === "prompt") return "prompt";
    return commandSourceLabel(entry.source);
  }

  /** @param {import("./rank.mjs").RankedEntry} entry */
  function metadataOf(entry) {
    if (entry.kind === "command") return safeInline(entry.detail);
    /** @type {string[]} */
    const parts = [];
    const age = formatAge(entry.time, now());
    if (age !== "") parts.push(age);
    if (entry.kind === "prompt" && entry.source && entry.source !== "here") {
      parts.push(safeInline(entry.source));
    }
    const lines = safeMultiline(entry.text).split("\n").length;
    parts.push(lines === 1 ? "1 line" : `${lines} lines`);
    return parts.join(" · ");
  }

  /** @param {import("./rank.mjs").RankedEntry} entry */
  function highlightedPreview(entry) {
    const raw = typeof entry.text === "string" ? entry.text : "";
    const positions = Array.isArray(entry.positions) ? entry.positions : [];
    const safe = safeMultiline(raw);
    if (positions.length === 0) return safe;
    if (entry.matchText !== raw || raw !== safe) return safe;
    const marked = new Set(positions.filter((position) => Number.isInteger(position) && position >= 0 && position < raw.length));
    if (marked.size === 0) return safe;
    return highlightAt(raw, marked);
  }

  /** @param {import("./rank.mjs").RankedEntry} entry @param {number} width */
  function previewLines(entry, width) {
    if (entry.kind === "command") {
      const lines = [];
      const name = safeInline(entry.title);
      const positions = Array.isArray(entry.positions) ? entry.positions : [];
      let invocation = `/${name}`;
      if (
        positions.length > 0 &&
        entry.title === name &&
        typeof entry.matchText === "string" &&
        entry.matchText.startsWith(entry.title)
      ) {
        const marked = new Set(positions.filter((position) => position >= 0 && position < entry.title.length));
        invocation = `/${highlightAt(entry.title, marked)}`;
      }
      lines.push(invocation);
      const detail = safeInline(entry.detail);
      lines.push(detail === "" ? "No description" : detail);
      lines.push(`source: ${commandSourceLabel(entry.source)}`);
      return lines;
    }
    const text = highlightedPreview(entry);
    if (text.trim() === "") return ["(blank)"];
    const wrapped = primitives.wrapTextWithAnsi(text, Math.max(1, width));
    return Array.isArray(wrapped) ? wrapped : [String(wrapped ?? "")];
  }

  function terminalRows() {
    const rows = Number(tui?.terminal?.rows);
    return Number.isFinite(rows) && rows > 0 ? rows : undefined;
  }

  /** @param {number} width */
  function render(width) {
    const w = Math.floor(Number(width));
    if (!Number.isFinite(w) || w <= 0) return [];
    /** @type {string[]} */
    const lines = [];
    const push = (/** @type {string} */ line) => {
      const truncated = primitives.truncateToWidth(line, w);
      lines.push(typeof truncated === "string" ? truncated : String(truncated ?? ""));
    };

    /** @type {StashEntry[]} */
    let stashes = [];
    try {
      stashes = getStashes() ?? [];
    } catch {
      stashes = [];
    }
    const parkedCount = Array.isArray(stashes) ? stashes.length : 0;

    // Query line with hardware/fake cursor support.
    const querySafe = safeQuery(query);
    const safeCursor = clamp(cursor, 0, querySafe.length);
    const before = querySafe.slice(0, safeCursor);
    const cursorChar = querySafe.slice(safeCursor, nextBoundary(querySafe, safeCursor)) || " ";
    const after = querySafe.slice(safeCursor + (cursorChar === " " && safeCursor >= querySafe.length ? 0 : cursorChar.length));
    const queryStyled = focused
      ? `${before}${primitives.CURSOR_MARKER}${primitives.renderFakeCursor(cursorChar)}${after}`
      : querySafe;
    const leftStyled = `${fg("accent", " > ")}${queryStyled}`;
    const rightPlain = `agentctl · parked ${parkedCount}`;
    const rightStyled = fg("dim", rightPlain);
    const leftWidth = primitives.visibleWidth(leftStyled);
    const rightWidth = primitives.visibleWidth(rightStyled);
    if (leftWidth + rightWidth + 1 <= w) {
      push(`${leftStyled}${" ".repeat(w - leftWidth - rightWidth)}${rightStyled}`);
    } else {
      push(leftStyled);
    }

    const rows = terminalRows();
    const maxVisible = Math.max(
      1,
      Math.min(MAX_RESULT_ROWS, rows === undefined ? MAX_RESULT_ROWS : Math.max(1, Math.floor(rows * 0.8) - 6)),
    );
    const showMetadata = w >= 72;
    const showPreview = w >= 76 && (rows === undefined || rows >= 18);

    if (ranked.length === 0) {
      push(fg("dim", "No matches"));
    } else {
      const start = clamp(selectedIndex - Math.floor(maxVisible / 2), 0, Math.max(0, ranked.length - maxVisible));
      const end = Math.min(ranked.length, start + maxVisible);
      for (let i = start; i < end; i++) {
        const entry = ranked[i];
        if (!entry) continue;
        const selected = entry.id === selectedId || (selectedId === null && i === selectedIndex);
        const prefix = selected ? " ▸ " : "   ";
        const badge = badgeOf(entry).slice(0, 10).padEnd(10, " ");
        const title = styledTitle(entry, selected);
        const meta = showMetadata ? metadataOf(entry) : "";
        let row = `${selected ? fg("accent", prefix) : prefix}${fg(selected ? "accent" : "muted", badge)} ${title}`;
        if (meta !== "") row += `  ${fg("dim", meta)}`;
        push(row);
      }
    }

    if (showPreview && ranked.length > 0) {
      const entry = currentEntry();
      if (entry) {
        push(fg("dim", "─".repeat(w)));
        const preview = previewLines(entry, Math.max(1, w - 1));
        for (const line of preview.slice(0, MAX_PREVIEW_LINES)) push(line);
      }
    }

    if (notice) push(fg("warning", safeInline(notice)));
    if (commandsLoading) push(fg("dim", "loading commands…"));
    if (commandsStatus === "unavailable") {
      push(fg("warning", safeInline(commandsMessage || COMMANDS_UNAVAILABLE_MESSAGE)));
    } else if (commandsStatus === "partial") {
      push(fg("dim", safeInline(commandsMessage || COMMANDS_PARTIAL_MESSAGE)));
    }
    if (historyLoading) push(fg("dim", "loading older prompts…"));
    if (historyPartial) push(fg("dim", "older prompts not shown"));

    const hints = w >= 52 ? "Enter insert · Ctrl+X delete · Esc close" : "Enter · Ctrl+X · Esc";
    push(fg("dim", hints));

    return lines;
  }

  let focused = false;

  // Start loading commands and older history after the initial synchronous snapshot.
  if (typeof loadCommands === "function") {
    beginOp();
    Promise.resolve()
      .then(() => loadCommands())
      .then(
        async (result) => {
          if (closed) return;
          applyCommandResult(result);
          commandsLoading = false;
          await recompute();
        },
        () => {
          if (closed) return;
          commands = [];
          commandsStatus = "unavailable";
          commandsMessage = COMMANDS_UNAVAILABLE_MESSAGE;
          commandsLoading = false;
          requestRender();
        },
      )
      .finally(() => {
        endOp();
      });
  }

  if (typeof loadOlderPrompts === "function") {
    beginOp();
    Promise.resolve()
      .then(() => loadOlderPrompts({ signal: controller.signal }))
      .then(
        async (result) => {
          if (closed || controller.signal.aborted) return;
          if (result && typeof result === "object") {
            const record = /** @type {{ prompts?: unknown, partial?: unknown }} */ (result);
            olderPrompts = Array.isArray(record.prompts)
              ? /** @type {import("./rank.mjs").Candidate[]} */ (record.prompts)
              : [];
            historyPartial = record.partial === true;
          } else {
            olderPrompts = [];
            historyPartial = false;
          }
          historyLoading = false;
          await recompute();
        },
        (error) => {
          if (closed || controller.signal.aborted) return;
          if (error && typeof error === "object" && /** @type {{ name?: unknown }} */ (error).name === "AbortError") {
            return;
          }
          historyLoading = false;
          historyPartial = true;
          requestRender();
        },
      )
      .finally(() => {
        endOp();
      });
  }

  void recompute();

  return {
    get focused() {
      return focused;
    },
    set focused(value) {
      focused = Boolean(value);
      requestRender();
    },
    render,
    handleInput,
    invalidate() {
      // Rendering reads state and theme every frame, so there is no cache to drop.
    },
    dispose() {
      disposed = true;
      closed = true;
      try {
        controller.abort();
      } catch {
        // Already aborted.
      }
      resolveIdleWaiters();
    },
    cancel() {
      close(undefined);
    },
    whenIdle,
    /** Test/inspection helper. */
    getState() {
      return {
        query,
        cursor,
        selectedId,
        selectedIndex,
        ranked,
        armedDeleteId,
        notice,
        commandsStatus,
        commandsMessage,
        commandsLoading,
        historyLoading,
        historyPartial,
      };
    },
  };
}
