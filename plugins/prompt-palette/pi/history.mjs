// Prompt history extraction for the prompt picker. Reads Pi session data only:
// current-session entries supplied by the caller, and older same-cwd `.jsonl` files
// streamed read-only from a caller-supplied session directory. No Pi runtime imports,
// no writes anywhere, no SessionManager.open().

import { realpathSync } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";

export const MAX_OLDER_SESSIONS = 30;
export const MAX_OLDER_TOTAL_BYTES = 64 * 1024 * 1024;
export const MAX_OLDER_PROMPTS = 1000;
export const MAX_LINE_BYTES = 1024 * 1024;
const READ_CHUNK_BYTES = 64 * 1024;

/**
 * Pi-compatible skill block parser (same shape and pattern as Pi's parseSkillBlock,
 * implemented locally so this module never imports Pi at runtime).
 *
 * @param {string} text
 * @returns {{ name: string, location: string, content: string, userMessage?: string } | null}
 */
export function parseSkillBlock(text) {
  if (typeof text !== "string") return null;
  const match = text.match(
    /^<skill name="([^"]+)" location="([^"]+)">\n([\s\S]*?)\n<\/skill>(?:\n\n([\s\S]+))?$/,
  );
  if (!match) return null;
  return {
    name: match[1],
    location: match[2],
    content: match[3],
    userMessage: match[4]?.trim() || undefined,
  };
}

/**
 * @param {string} text
 * @returns {string}
 */
export function firstLine(text) {
  const value = typeof text === "string" ? text : "";
  const nl = value.search(/\r?\n/);
  return nl === -1 ? value : value.slice(0, nl);
}

/**
 * Extract the text of a user message: string content, or all text parts joined with
 * newlines (Pi's own behaviour). Image-only messages return "".
 * @param {any} message
 * @returns {string}
 */
function userTextFromMessage(message) {
  const content = message?.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  /** @type {string[]} */
  const parts = [];
  for (const part of content) {
    if (part && typeof part === "object" && part.type === "text" && typeof part.text === "string") {
      parts.push(part.text);
    }
  }
  return parts.join("\n");
}

/**
 * @param {string} text
 * @param {(text: string) => { name: string, userMessage?: string } | null} parse
 * @returns {string}
 */
function formatPromptText(text, parse) {
  const skill = parse(text);
  if (!skill || typeof skill.name !== "string") return text;
  const args = typeof skill.userMessage === "string" ? skill.userMessage.trim() : "";
  return args === "" ? `/skill:${skill.name}` : `/skill:${skill.name} ${args}`;
}

/**
 * @param {any} entry
 * @param {any} message
 * @returns {number}
 */
function timeOfEntry(entry, message) {
  if (typeof message?.timestamp === "number" && Number.isFinite(message.timestamp)) {
    return message.timestamp;
  }
  if (typeof entry?.timestamp === "number" && Number.isFinite(entry.timestamp)) {
    return entry.timestamp;
  }
  if (typeof entry?.timestamp === "string") {
    const parsed = Date.parse(entry.timestamp);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

/**
 * @param {any} entry
 * @param {number} index
 * @param {{
 *   source: string,
 *   sessionId?: string,
 *   parseSkillBlock: (text: string) => { name: string, userMessage?: string } | null,
 *   fallbackTime?: number,
 * }} options
 */
function candidateFromEntry(entry, index, options) {
  if (!entry || entry.type !== "message") return null;
  const message = entry.message;
  if (!message || message.role !== "user") return null;
  const raw = userTextFromMessage(message);
  if (raw.trim() === "") return null;
  const text = formatPromptText(raw, options.parseSkillBlock);
  if (text.trim() === "") return null;
  const entryId = typeof entry.id === "string" && entry.id !== "" ? entry.id : `i${index}`;
  const prefix = options.sessionId && options.sessionId !== "" ? options.sessionId : options.source;
  const time = timeOfEntry(entry, message);
  return {
    id: `prompt:${prefix}:${entryId}`,
    kind: /** @type {"prompt"} */ ("prompt"),
    title: firstLine(text).trim(),
    text,
    detail: "",
    source: options.source,
    time: time === 0 && typeof options.fallbackTime === "number" ? options.fallbackTime : time,
  };
}

/**
 * @typedef {{
 *   source?: string,
 *   sessionId?: string,
 *   parseSkillBlock?: (text: string) => { name: string, userMessage?: string } | null,
 *   fallbackTime?: number,
 * }} ExtractOptions
 */

/**
 * Extract prompt candidates from session entries (current session or any branch list).
 * Iterates every entry, so entries from all branches are included. Skill calls stored as
 * Pi's expanded `<skill ...>` block are shown as `/skill:name arguments`.
 *
 * @param {any[]} entries
 * @param {ExtractOptions} [options]
 * @returns {import("./rank.mjs").Candidate[]}
 */
export function extractSessionPrompts(entries, options = {}) {
  if (!Array.isArray(entries)) return [];
  const parse = options.parseSkillBlock ?? parseSkillBlock;
  const source = typeof options.source === "string" && options.source !== "" ? options.source : "here";
  /** @type {import("./rank.mjs").Candidate[]} */
  const prompts = [];
  for (let index = 0; index < entries.length; index++) {
    const candidate = candidateFromEntry(entries[index], index, {
      source,
      sessionId: options.sessionId,
      parseSkillBlock: parse,
      fallbackTime: options.fallbackTime,
    });
    if (candidate) prompts.push(candidate);
  }
  return prompts;
}

/**
 * @param {import("./rank.mjs").Candidate} candidate
 * @returns {number}
 */
function timeValue(candidate) {
  return typeof candidate.time === "number" && Number.isFinite(candidate.time)
    ? candidate.time
    : Number.NaN;
}

/**
 * @param {{ candidate: import("./rank.mjs").Candidate, order: number }[]} items
 * @returns {import("./rank.mjs").Candidate[]}
 */
function sortNewestFirst(items) {
  return [...items]
    .sort((a, b) => {
      const at = timeValue(a.candidate);
      const bt = timeValue(b.candidate);
      if (!Number.isNaN(at) && !Number.isNaN(bt) && at !== bt) return bt - at;
      return a.order - b.order;
    })
    .map((item) => item.candidate);
}

/**
 * Remove exact duplicate prompt texts, keeping the newest candidate by `time` (later
 * input wins on equal timestamps). Returns candidates newest first.
 *
 * @param {import("./rank.mjs").Candidate[]} prompts
 * @returns {import("./rank.mjs").Candidate[]}
 */
export function dedupePrompts(prompts) {
  if (!Array.isArray(prompts)) return [];
  /** @type {Map<string, { candidate: import("./rank.mjs").Candidate, order: number }>} */
  const byText = new Map();
  prompts.forEach((candidate, index) => {
    if (!candidate || typeof candidate !== "object") return;
    const text = typeof candidate.text === "string" ? candidate.text : "";
    if (text.trim() === "") return;
    const existing = byText.get(text);
    if (!existing) {
      byText.set(text, { candidate, order: index });
      return;
    }
    const at = timeValue(candidate);
    const bt = timeValue(existing.candidate);
    if (at > bt || (at === bt && index > existing.order)) {
      byText.set(text, { candidate, order: index });
    }
  });
  return sortNewestFirst([...byText.values()]);
}

/**
 * @param {string} path
 * @returns {string}
 */
function canonicalForCompare(path) {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/**
 * @param {string} left
 * @param {string} right
 * @returns {boolean}
 */
function pathsEqual(left, right) {
  let a = canonicalForCompare(left);
  let b = canonicalForCompare(right);
  if (process.platform === "win32") {
    a = a.toLowerCase();
    b = b.toLowerCase();
  }
  return a === b;
}

/**
 * Validate that a session header names the absolute expected cwd.
 * @param {unknown} headerCwd
 * @param {string} expectedCwd
 * @returns {boolean}
 */
function headerCwdMatches(headerCwd, expectedCwd) {
  if (typeof headerCwd !== "string" || headerCwd.trim() === "" || !isAbsolute(headerCwd)) {
    return false;
  }
  if (typeof expectedCwd !== "string" || expectedCwd.trim() === "") return false;
  return pathsEqual(headerCwd, resolve(expectedCwd));
}

/**
 * @param {AbortSignal | undefined} signal
 */
function throwIfAborted(signal) {
  if (signal?.aborted) {
    const error = new Error("The operation was aborted");
    error.name = "AbortError";
    throw error;
  }
}

/**
 * @typedef {{
 *   sessionDir: string,
 *   cwd: string,
 *   currentSessionFile?: string,
 *   currentSessionId?: string,
 *   signal?: AbortSignal,
 *   maxFiles?: number,
 *   maxTotalBytes?: number,
 *   maxPrompts?: number,
 *   maxLineBytes?: number,
 *   parseSkillBlock?: (text: string) => { name: string, userMessage?: string } | null,
 * }} ScanOlderOptions
 */

/**
 * @typedef {{
 *   prompts: import("./rank.mjs").Candidate[],
 *   partial: boolean,
 *   filesScanned: number,
 *   filesSkipped: number,
 *   bytesRead: number,
 * }} ScanOlderResult
 */

/**
 * Scan older session files in `sessionDir` read-only. Files are the newest `.jsonl` by
 * mtime (up to 30). A file is only read when its first non-empty line is a valid Pi
 * session header with an absolute `cwd` matching `options.cwd`; the current file and
 * current session id are skipped. Lines are streamed with a 1 MiB per-line cap, 64 MiB
 * total read cap and 1,000 unique-prompt cap. Corrupt JSON lines and a cut-off final
 * line are skipped. `partial` is true when any limit was hit. Cancellation via
 * `AbortSignal` rejects with an `AbortError`.
 *
 * @param {ScanOlderOptions} options
 * @returns {Promise<ScanOlderResult>}
 */
export async function scanOlderSessionPrompts(options) {
  const signal = options.signal;
  throwIfAborted(signal);
  const empty = {
    prompts: /** @type {import("./rank.mjs").Candidate[]} */ ([]),
    partial: false,
    filesScanned: 0,
    filesSkipped: 0,
    bytesRead: 0,
  };
  const sessionDir = options.sessionDir;
  const cwd = options.cwd;
  if (typeof sessionDir !== "string" || sessionDir === "" || typeof cwd !== "string" || cwd === "") {
    return empty;
  }
  const maxFiles = options.maxFiles ?? MAX_OLDER_SESSIONS;
  const maxTotalBytes = options.maxTotalBytes ?? MAX_OLDER_TOTAL_BYTES;
  const maxPrompts = options.maxPrompts ?? MAX_OLDER_PROMPTS;
  const maxLineBytes = options.maxLineBytes ?? MAX_LINE_BYTES;
  const parse = options.parseSkillBlock ?? parseSkillBlock;

  let dirEntries;
  try {
    dirEntries = await readdir(sessionDir, { withFileTypes: true });
  } catch {
    throwIfAborted(signal);
    return empty;
  }

  const currentPath = options.currentSessionFile ? canonicalForCompare(options.currentSessionFile) : null;
  /** @type {{ path: string, name: string, mtimeMs: number }[]} */
  const files = [];
  for (const dirent of dirEntries) {
    if (!dirent.name.endsWith(".jsonl")) continue;
    const path = join(sessionDir, dirent.name);
    try {
      const info = await stat(path);
      if (!info.isFile()) continue;
      files.push({ path, name: dirent.name, mtimeMs: info.mtimeMs });
    } catch {
      // Unreadable file: ignore for discovery.
    }
  }
  files.sort((a, b) => {
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
  const selected = files.slice(0, maxFiles);

  const state = {
    signal,
    cwd,
    currentSessionId: options.currentSessionId,
    parseSkillBlock: parse,
    maxTotalBytes,
    maxPrompts,
    maxLineBytes,
    totalBytes: 0,
    partial: false,
    stopAll: false,
    filesScanned: 0,
    filesSkipped: 0,
    /** @type {Map<string, import("./rank.mjs").Candidate>} */
    collected: new Map(),
  };

  /**
   * @param {import("./rank.mjs").Candidate} candidate
   */
  const addCandidate = (candidate) => {
    const existing = state.collected.get(candidate.text);
    if (existing === undefined) {
      if (state.collected.size >= maxPrompts) {
        state.partial = true;
        state.stopAll = true;
        return;
      }
      state.collected.set(candidate.text, candidate);
      return;
    }
    const at = timeValue(candidate);
    const bt = timeValue(existing);
    if (!Number.isNaN(at) && !Number.isNaN(bt) && at > bt) {
      state.collected.set(candidate.text, candidate);
    }
  };

  const scanFile = async (
    /** @type {{ path: string, name: string, mtimeMs: number }} */ file,
    /** @type {boolean} */ hasRemainingFiles,
  ) => {
    throwIfAborted(state.signal);
    if (state.totalBytes >= maxTotalBytes) {
      // Nothing can be read from this file without exceeding the cap.
      state.partial = true;
      state.stopAll = true;
      return;
    }
    /** @type {import("node:fs/promises").FileHandle | undefined} */
    let handle;
    try {
      handle = await open(file.path, "r");
    } catch {
      state.filesSkipped++;
      return;
    }
    try {
      let position = 0;
      /** @type {Buffer[]} */
      let pendingChunks = [];
      let pendingSize = 0;
      let discarding = false;
      let headerChecked = false;
      let headerValid = false;
      let headerId = "";
      let fileDone = false;
      let entryIndex = 0;

      const appendPiece = (/** @type {Buffer} */ piece) => {
        if (piece.length === 0 || discarding) return;
        if (pendingSize + piece.length > maxLineBytes) {
          discarding = true;
          pendingChunks = [];
          pendingSize = 0;
          state.partial = true;
          return;
        }
        pendingChunks.push(Buffer.from(piece));
        pendingSize += piece.length;
      };

      const finishLine = () => {
        if (discarding) {
          discarding = false;
          pendingChunks = [];
          pendingSize = 0;
          return null;
        }
        if (pendingSize === 0) {
          pendingChunks = [];
          return "";
        }
        const line = Buffer.concat(pendingChunks, pendingSize).toString("utf8");
        pendingChunks = [];
        pendingSize = 0;
        return line;
      };

      const processLine = (/** @type {string | null} */ line) => {
        if (line === null || line.trim() === "" || fileDone) return;
        if (!headerChecked) {
          headerChecked = true;
          let parsed;
          try {
            parsed = JSON.parse(line);
          } catch {
            fileDone = true;
            state.filesSkipped++;
            return;
          }
          if (
            !parsed ||
            typeof parsed !== "object" ||
            parsed.type !== "session" ||
            typeof parsed.id !== "string"
          ) {
            fileDone = true;
            state.filesSkipped++;
            return;
          }
          if (options.currentSessionId && parsed.id === options.currentSessionId) {
            fileDone = true;
            state.filesSkipped++;
            return;
          }
          if (!headerCwdMatches(parsed.cwd, cwd)) {
            fileDone = true;
            state.filesSkipped++;
            return;
          }
          headerValid = true;
          headerId = parsed.id;
          state.filesScanned++;
          return;
        }
        if (!headerValid) return;
        let entry;
        try {
          entry = JSON.parse(line);
        } catch {
          return; // Skip a corrupt line; keep reading the file.
        }
        const index = entryIndex++;
        const candidate = candidateFromEntry(entry, index, {
          source: "older session",
          sessionId: headerId,
          parseSkillBlock: parse,
          fallbackTime: file.mtimeMs,
        });
        if (candidate) addCandidate(candidate);
      };

      while (!fileDone && !state.stopAll) {
        throwIfAborted(state.signal);
        const remaining = maxTotalBytes - state.totalBytes;
        if (remaining <= 0) {
          state.partial = true;
          state.stopAll = true;
          break;
        }
        const toRead = Math.min(READ_CHUNK_BYTES, remaining);
        const buffer = Buffer.allocUnsafe(toRead);
        const { bytesRead } = await handle.read(buffer, 0, toRead, position);
        if (bytesRead === 0) break;
        position += bytesRead;
        state.totalBytes += bytesRead;
        const chunk = buffer.subarray(0, bytesRead);
        let start = 0;
        while (start < chunk.length && !fileDone && !state.stopAll) {
          const newline = chunk.indexOf(10, start);
          if (newline === -1) {
            appendPiece(chunk.subarray(start));
            start = chunk.length;
            break;
          }
          appendPiece(chunk.subarray(start, newline));
          const line = finishLine();
          processLine(line);
          start = newline + 1;
        }
        if (state.stopAll || fileDone) break;
        if (state.totalBytes >= maxTotalBytes) {
          // Check whether this file has more bytes past the cap.
          const probe = Buffer.allocUnsafe(1);
          const { bytesRead: moreInFile } = await handle.read(probe, 0, 1, position);
          if (moreInFile > 0 || hasRemainingFiles) {
            state.partial = true;
            state.stopAll = true;
          }
          break;
        }
      }

      if (!fileDone && !state.stopAll) {
        // EOF: process a non-newline-terminated (possibly cut-off) final line.
        if (discarding) {
          discarding = false;
          state.partial = true;
        } else if (pendingSize > 0) {
          processLine(finishLine());
        }
      }
    } finally {
      await handle.close();
    }
  };

  try {
    for (let i = 0; i < selected.length; i++) {
      throwIfAborted(state.signal);
      if (state.stopAll) break;
      const file = selected[i];
      if (currentPath !== null && pathsEqual(file.path, currentPath)) {
        state.filesSkipped++;
        continue;
      }
      const hasRemainingFiles = i < selected.length - 1;
      try {
        await scanFile(file, hasRemainingFiles);
      } catch (error) {
        if (state.signal?.aborted) throw error;
        state.filesSkipped++;
      }
    }
  } catch (error) {
    if (state.signal?.aborted) throw error;
    throw error;
  }

  const prompts = sortNewestFirst(
    [...state.collected.values()].map((candidate, order) => ({ candidate, order })),
  );
  return {
    prompts,
    partial: state.partial,
    filesScanned: state.filesScanned,
    filesSkipped: state.filesSkipped,
    bytesRead: state.totalBytes,
  };
}

/**
 * @typedef {ScanOlderOptions & {
 *   entries?: any[],
 *   sessionId?: string,
 * }} CollectHistoryOptions
 */

/**
 * Collect prompt history: current-session entries (all branches) plus older read-only
 * sessions, deduplicated by exact text keeping the newest. `partial` reflects the older
 * scan's limits only; current entries are always complete.
 *
 * @param {CollectHistoryOptions} options
 * @returns {Promise<ScanOlderResult & { partial: boolean }>}
 */
export async function collectPromptHistory(options) {
  throwIfAborted(options.signal);
  const current = extractSessionPrompts(options.entries ?? [], {
    source: "here",
    sessionId: options.sessionId,
    parseSkillBlock: options.parseSkillBlock,
  });
  const older = await scanOlderSessionPrompts({
    ...options,
    currentSessionId: options.currentSessionId ?? options.sessionId,
  });
  return {
    prompts: dedupePrompts([...current, ...older.prompts]),
    partial: older.partial,
    filesScanned: older.filesScanned,
    filesSkipped: older.filesSkipped,
    bytesRead: older.bytesRead,
  };
}
