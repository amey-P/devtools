// Reads and write commands for bd, no herdr imports: IO comes in as `exec`.
// Parsers and argv builders are pure. Never `bd show`: it touches
// .beads/last-touched, which the board watches.

/** @import { Bead, BeadDetail, BeadsState, Exec, ExecResult, Failure, Snapshot, Where } from "./types" */

/** @typedef {{ kind: "ok", snap: Snapshot } | { kind: "no-repo" } | { kind: "no-beads" } | { kind: "error", why: Failure, error: string }} LoadResult */

const READ = ["--readonly", "--json"];
// waits-for is a gate on the target's children; the target itself stands for it.
const BLOCKING = new Set(["blocks", "conditional-blocks", "waits-for"]);

/** The bd to run, or null. An app started from the desktop may lack Homebrew on PATH.
 * @param {Exec} exec @param {{ home?: string, cwd?: string }} [opts] @returns {Promise<string | null>} */
export async function findBd(exec, { home, cwd = "/" } = {}) {
  const paths = ["bd", "/opt/homebrew/bin/bd", "/usr/local/bin/bd"];
  if (home) paths.push(home.replace(/\/+$/, "") + "/.local/bin/bd");
  for (const bd of paths) {
    try {
      if ((await exec([bd, "--version"], cwd)).code === 0) return bd;
    } catch { /* not there: try the next */ }
  }
  return null;
}

/** @param {string} text @returns {any} */
function json(text) {
  try { return JSON.parse(text); } catch { return undefined; }
}

/** @param {string} text @returns {Record<string, any>[]} */
function rows(text) {
  const data = json(text);
  if (!Array.isArray(data)) throw new Error("Unexpected output from bd");
  return data;
}

/** @param {unknown} value @returns {number | null} */
const seconds = (value) => {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
};

/** @param {string} text @returns {Where} */
export function parseWhere(text) {
  const data = json(text);
  if (typeof data?.path !== "string") throw new Error("Unexpected output from bd");
  return { path: data.path, prefix: String(data.prefix ?? "") };
}

/** @param {string} text @returns {Bead[]} */
export function parseList(text) {
  return rows(text).map((r) => {
    /** @type {{ type: string, depends_on_id: string }[]} */
    const deps = r.dependencies ?? [];
    return {
      id: r.id,
      title: r.title ?? "",
      status: r.status,
      priority: r.priority ?? 2,
      type: r.issue_type ?? "task",
      assignee: r.assignee || null,
      labels: r.labels ?? [],
      created: seconds(r.created_at) ?? 0,
      updated: seconds(r.updated_at) ?? 0,
      started: seconds(r.started_at),
      closed: seconds(r.closed_at),
      parent: r.parent || deps.find((d) => d.type === "parent-child")?.depends_on_id || null,
      waitsOn: deps.filter((d) => BLOCKING.has(d.type)).map((d) => d.depends_on_id),
      comments: r.comment_count ?? 0,
      closeReason: r.close_reason || null,
    };
  });
}

/** @param {string} text @returns {Set<string>} */
export const parseReady = (text) => new Set(rows(text).map((r) => r.id));

/** @param {string} text @returns {BeadDetail | null} null when the bead is gone */
export function parseDetail(text) {
  const [r] = rows(text);
  if (!r) return null;
  return {
    id: r.id,
    description: r.description ?? "",
    design: r.design ?? "",
    acceptance: r.acceptance_criteria ?? "",
    notes: r.notes ?? "",
    closeReason: r.close_reason || null,
  };
}

/** bd's failure as one message, each thing it said once.
 * @param {ExecResult} result @returns {string} */
export function refusal(result) {
  const said = [];
  for (const text of [result.stderr, result.stdout]) {
    const data = json(text);
    if (data?.failed?.length) said.push(...data.failed.map((/** @type {{ error: string }} */ f) => f.error));
    else if (data?.error) said.push(data.message || data.error);
    else if (data === undefined) said.push(...text.split(/\r?\n/));
    if (said.some((line) => line.trim())) break;
  }
  const clean = said.map((line) => line.trim()
    .replace(/^Error: \d+ of \d+ issues failed to update$/, "")
    .replace(/^Error (?:updating|closing|reopening|resolving) [^\s:]+: /, "")
    .replace(/^[^\s:]+: (?:updating|closing|reopening|resolving) issue: /, "")
    .replace(/^(?:updating|closing|reopening|resolving) issue: /, "")
    .replace(/^Error: /, "")).filter(Boolean);
  const errors = clean.filter((line) => !/^warning:/i.test(line));
  return [...new Set(errors.length ? errors : clean)].join("\n") || `bd failed (exit ${result.code})`;
}

/** @param {Exec} exec @param {string} bd @param {string[]} args @param {string} cwd @returns {Promise<string>} */
async function read(exec, bd, args, cwd) {
  const result = await exec([bd, ...args, ...READ], cwd);
  if (result.code !== 0) throw new Error(refusal(result));
  return result.stdout;
}

/** Where `cwd` keeps its beads, or null when it has none. Throws on any other failure.
 * @param {Exec} exec @param {string} bd @param {string} cwd @returns {Promise<Where | null>} */
export async function where(exec, bd, cwd) {
  const result = await exec([bd, "where", ...READ], cwd);
  if (result.code === 0) return parseWhere(result.stdout);
  if ([result.stdout, result.stderr].some((text) => json(text)?.error === "no_beads_directory")) return null;
  throw new Error(refusal(result));
}

/** @param {Exec} exec @param {string} bd @param {string} cwd @param {Where} at where() of `cwd`
 * @param {() => number} [now] @returns {Promise<Snapshot>} */
export async function loadSnapshot(exec, bd, cwd, at, now = Date.now) {
  // One after the other: bd locks its database, so two at once wait on each other and take longer.
  const list = await read(exec, bd, ["list", "--all", "--brief", "--limit", "0"], cwd);
  const ready = await loadReady(exec, bd, cwd);
  return { where: at, beads: parseList(list), ready, at: now() };
}

/** @param {Exec} exec @param {string} bd @param {string} cwd @param {string} id @returns {Promise<BeadDetail | null>} */
export async function loadDetail(exec, bd, cwd, id) {
  return parseDetail(await read(exec, bd, ["list", "--all", "--id", checkId(id)], cwd));
}

/** One bead as bd has it now, or null. bd takes a part of an ID for the whole one when it writes, so only the very same ID counts.
 * @param {Exec} exec @param {string} bd @param {string} cwd @param {string} id @returns {Promise<Bead | null>} */
export async function loadBead(exec, bd, cwd, id) {
  const found = parseList(await read(exec, bd, ["list", "--all", "--id", checkId(id)], cwd));
  return found.length === 1 && found[0].id === id ? found[0] : null;
}

/** @param {Exec} exec @param {string} bd @param {string} cwd */
export const loadReady = async (exec, bd, cwd) => parseReady(await read(exec, bd, ["ready", "--brief", "--limit", "0"], cwd));

/** The next state. A failed read keeps the last good one, marked stale.
 * @param {BeadsState} previous @param {LoadResult} result @returns {BeadsState} */
export function settle(previous, result) {
  if (result.kind === "ok") return { kind: "ready", snap: result.snap };
  if (result.kind !== "error") return result;
  const { why, error } = result;
  return previous.kind === "ready" || previous.kind === "stale"
    ? { kind: "stale", snap: previous.snap, why, error }
    : { kind: "error", why, error };
}

/** An ID that bd can't take for a flag or a list. @param {string} id */
function checkId(id) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) throw new Error("Not a bead ID: " + JSON.stringify(id));
  return id;
}

/** @param {string} bd @param {string} id @returns {string[]} */
export const claimArgv = (bd, id) => [bd, "update", checkId(id), "--claim"];

/** @param {string} bd @param {string} id @param {number} priority @returns {string[]} */
export function priorityArgv(bd, id, priority) {
  if (!Number.isInteger(priority) || priority < 0 || priority > 4) throw new Error("Priority must be 0 to 4");
  return [bd, "update", checkId(id), "--priority", String(priority)];
}

/** bd accepts an empty reason, so it is refused here.
 * @param {string} bd @param {string} id @param {string} reason @returns {string[]} */
export function closeArgv(bd, id, reason) {
  if (!reason.trim()) throw new Error("A close reason is required");
  return [bd, "close", checkId(id), "--reason=" + reason.trim()];
}

/** @param {string} bd @param {string} id @returns {string[]} */
export const reopenArgv = (bd, id) => [bd, "reopen", checkId(id)];
