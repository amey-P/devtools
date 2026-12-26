// In-memory LIFO parked-draft stack. Nothing here touches disk.
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

export const MAX_DRAFTS = 100;
export const MAX_DRAFT_BYTES = 256 * 1024;
export const STATUS_KEY = "prompt-palette";

/**
 * Canonicalize a working directory so sessions opened through symlinks share a stack.
 * @param {string} cwd
 * @returns {string}
 */
export function canonicalCwd(cwd) {
  if (typeof cwd !== "string" || cwd === "") return "";
  const absolute = resolve(cwd);
  try {
    return realpathSync(absolute);
  } catch {
    return absolute;
  }
}

/**
 * @typedef {{
 *   maxDrafts?: number,
 *   maxDraftBytes?: number,
 *   canonicalize?: (cwd: string) => string,
 *   now?: () => number,
 * }} DraftStashOptions
 */

/**
 * @typedef {{
 *   ok: true,
 *   count: number,
 * }} PushOk
 *
 * @typedef {{
 *   ok: false,
 *   reason: "empty" | "invalid" | "oversize" | "full",
 *   count: number,
 *   maxDrafts?: number,
 *   maxBytes?: number,
 *   bytes?: number,
 * }} PushRefusal
 */

/**
 * @typedef {PushOk | PushRefusal} PushResult
 */

/**
 * Create an isolated parked-draft stash. Tests create their own; the Pi adapter keeps one
 * module-scoped instance for the process.
 * @param {DraftStashOptions} [options]
 */
export function createDraftStash(options = {}) {
  const maxDrafts = options.maxDrafts ?? MAX_DRAFTS;
  const maxDraftBytes = options.maxDraftBytes ?? MAX_DRAFT_BYTES;
  const canonicalize = options.canonicalize ?? canonicalCwd;
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  let nextId = 0;
  /** @type {Map<string, { id: string, text: string, createdAt: number }[]>} */
  const stacks = new Map();

  /** @param {string} cwd */
  function keyOf(cwd) {
    return canonicalize(cwd);
  }

  /** @param {string} cwd */
  function count(cwd) {
    return stacks.get(keyOf(cwd))?.length ?? 0;
  }

  /**
   * Push a draft onto the stack (newest at the end). Whitespace-only drafts are refused;
   * a non-blank draft is stored exactly as given, including surrounding whitespace.
   * @param {string} cwd
   * @param {string} text
   * @returns {PushResult}
   */
  function push(cwd, text) {
    if (typeof text !== "string") {
      return { ok: false, reason: "invalid", count: count(cwd) };
    }
    if (text.trim() === "") {
      return { ok: false, reason: "empty", count: count(cwd) };
    }
    const bytes = Buffer.byteLength(text, "utf8");
    if (bytes > maxDraftBytes) {
      return { ok: false, reason: "oversize", count: count(cwd), maxBytes: maxDraftBytes, bytes };
    }
    const key = keyOf(cwd);
    const stack = stacks.get(key) ?? [];
    if (stack.length >= maxDrafts) {
      return { ok: false, reason: "full", count: stack.length, maxDrafts };
    }
    const id = `stash:${++nextId}`;
    stack.push({ id, text, createdAt: now() });
    stacks.set(key, stack);
    return { ok: true, count: stack.length };
  }

  /**
   * Remove and return the newest draft, or undefined when the stack is empty.
   * @param {string} cwd
   * @returns {string | undefined}
   */
  function take(cwd) {
    const key = keyOf(cwd);
    const stack = stacks.get(key);
    if (!stack || stack.length === 0) return undefined;
    const entry = stack.pop();
    if (!entry) return undefined;
    if (stack.length === 0) stacks.delete(key);
    return entry.text;
  }

  /**
   * Return the newest draft without removing it.
   * @param {string} cwd
   * @returns {string | undefined}
   */
  function peek(cwd) {
    const stack = stacks.get(keyOf(cwd));
    return stack?.[stack.length - 1]?.text;
  }

  /**
   * Return drafts newest first, as a copy.
   * @param {string} cwd
   * @returns {string[]}
   */
  function list(cwd) {
    const stack = stacks.get(keyOf(cwd));
    return stack ? [...stack].reverse().map((entry) => entry.text) : [];
  }

  /**
   * Return drafts with stable ids and creation times, newest first.
   * @param {string} cwd
   * @returns {{ id: string, text: string, createdAt: number }[]}
   */
  function entries(cwd) {
    const stack = stacks.get(keyOf(cwd));
    return stack
      ? [...stack].reverse().map((entry) => ({ id: entry.id, text: entry.text, createdAt: entry.createdAt }))
      : [];
  }

  /**
   * Return one draft by id without removing it.
   * @param {string} cwd
   * @param {string} id
   * @returns {{ id: string, text: string, createdAt: number } | undefined}
   */
  function getById(cwd, id) {
    const stack = stacks.get(keyOf(cwd));
    const entry = stack?.find((item) => item.id === id);
    return entry ? { id: entry.id, text: entry.text, createdAt: entry.createdAt } : undefined;
  }

  /**
   * Remove one draft by id. Returns true when a draft was removed.
   * @param {string} cwd
   * @param {string} id
   * @returns {boolean}
   */
  function removeById(cwd, id) {
    const key = keyOf(cwd);
    const stack = stacks.get(key);
    if (!stack) return false;
    const index = stack.findIndex((item) => item.id === id);
    if (index === -1) return false;
    stack.splice(index, 1);
    if (stack.length === 0) stacks.delete(key);
    return true;
  }

  /**
   * Clear one cwd's stack, or every stack when cwd is omitted.
   * @param {string} [cwd]
   */
  function clear(cwd) {
    if (cwd === undefined) {
      stacks.clear();
      return;
    }
    stacks.delete(keyOf(cwd));
  }

  return { push, take, peek, list, entries, getById, removeById, count, clear };
}
