// Small helpers every Peruse window uses: names, short texts, JSON files, remembered choices.
/** @import { ReviewRequest } from "./types"
 *  @import { AsyncContext } from "gpui-kit" */
import * as fs from "fs/promises";

/** Display names by agent app. Looked up with any app name, so a miss is undefined. @type {Record<string, string | undefined>} */
const AGENT_NAMES = { claude: "Claude Code", "claude-code": "Claude Code", pi: "pi", codex: "Codex" };
/** The name of the agent that asked, when its app is a known one.
 *  @param {Pick<ReviewRequest, "agent" | "parent"> | null | undefined} req @returns {string | undefined} */
export const agentNameOf = (req) => AGENT_NAMES[req?.agent] ?? AGENT_NAMES[req?.parent?.app];
/** Last path segment of `f` (a file path; null/undefined give "").
 *  @param {string | null | undefined} f @returns {string} */
export const base = (f) => /** @type {string} */ ((f ?? "").split(/[\\/]/).pop());

/** The directory part of path `f`. @param {string} f @returns {string} */
export const dirOf = (f) => f.replace(/[\\/][^\\/]*$/, "") || "/";

/** @param {string} s @param {number} n @returns {string} */
export const clip = (s, n) => { const o = s.replace(/\s+/g, " ").trim(); return o.length > n ? o.slice(0, n - 1) + "…" : o; };
/** Parses the JSON file at `p` (any JSON value); null when it can't be read or parsed.
 *  @param {string} p @returns {Promise<any | null>} */
export const readJson = async (p) => { try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return null; } };
/** How long a window waits for a save or a send before it goes on without. */
const PATIENCE = 5000;
/** What `p` gives, or `late()` when that takes too long: a call that never settles must not hold a window for good.
 *  @template T, L @param {AsyncContext | null} acx its window's (null: no clock yet, so no limit) @param {Promise<T>} p @param {() => L} late
 *  @returns {Promise<T | L>} */
export const soon = (acx, p, late) => (acx ? Promise.race([p, new Promise((r) => { acx.timer.after(PATIENCE, () => r(late())); })]) : p);
/** Why, then. */
export const LATE = "it is taking too long";
/** @param {number} n @param {string} w @returns {string} */
export const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
/** Rough age of a timestamp, for labels ("3h").
 *  @param {number} ms @returns {string} */
export const ago = (ms) => {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
};

/** Kept between windows (which agent to send to, the sidebar). */
export const store = {
  /** @param {string} k @returns {string | null} */
  get(k) { try { return localStorage.getItem(k) ?? null; } catch { return null; } },
  /** @param {string} k @param {string} v */
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};

/** How long the notch takes to retract before its window can go. */
export const NOTCH_GONE = 320;
/** The notch's grain (one 256px square tile). */
export const NOISE = "mods/peruse/noise.png";
