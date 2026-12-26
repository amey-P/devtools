// Shared by the review (main.js) and the inbox (inbox.js): theme helpers, config, spool reads. The widgets are in kit.js.
/** @import { Theme, ReviewConfig, ReviewRequest, ReviewRecord, ReviewState } from "./types"
 *  @import { Color, Element } from "gpui-kit" */
import * as fs from "fs/promises";
import { appHome, readTextFile, writeTextFile, openOverlay, agents, panes, spaces, focused, run, terminals } from "herdr";
import * as core from "./config-core.js";
export { roles, TYPE, RADIUS, FILL, FILL_HOVER, kindColor } from "./tokens.js";
import { safe } from "./links.js";
import { setReducedMotion } from "./kit.js";
export { ICONS, tint, stopPress, icon, motionNow, floatIn, Appear, fadeIn, dot, kindIcon, kbd, rail, pressable, btn, chevron, segmented, choiceChip } from "./kit.js";
export { SOFT, QUICK, ENTER, EXIT, INSTANT, SPRING, SPRING_SNAPPY } from "./motion.js";
export { safe };
/** Display names by agent app. Looked up with any app name, so a miss is undefined. @type {Record<string, string | undefined>} */
export const AGENT_NAMES = { claude: "Claude Code", "claude-code": "Claude Code", pi: "pi", codex: "Codex" };
/** Last path segment of `f` (a file path; null/undefined give ""). `split` always yields at least one
 *  element, so the pop is always a string — the callers (main.js fillText vars) need one.
 *  @param {string | null | undefined} f @returns {string} */
export const base = (f) => /** @type {string} */ ((f ?? "").split(/[\\/]/).pop());

/** Approve / replacement green: the theme's ANSI green (its `done` is blue in some themes).
 *  @param {Theme} t @returns {Color} */
export const green = (t) => t.ansi2 ?? t.done;

/** @param {string} s @param {number} n @returns {string} */
export const clip = (s, n) => { const o = s.replace(/\s+/g, " ").trim(); return o.length > n ? o.slice(0, n - 1) + "…" : o; };
/** Parses the JSON file at `p` (any JSON value); null when it can't be read or parsed.
 *  @param {string} p @returns {Promise<any | null>} */
export const readJson = async (p) => { try { return JSON.parse(await fs.readFile(p, "utf8")); } catch { return null; } };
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
// ---- settings (config-core.js has the rules; bin/config.mjs reads the same files for node) -----------------

// Only if config.defaults.json can't be read: enough to open a window.
/** @type {ReviewConfig} */
const FALLBACK = { window: { place: "float", width: 0.6, height: 0.8, focus: true, arrive: "auto" },
  ui: { font: "", textSize: 0, contentWidth: 720, sidebarWidth: 320, sidebar: "auto", readingTime: true }, prompts: null };
// Read on every call, never cached: in the Herdr runtime a task spawned in a new window's init stalls forever if its
// first await settles without a host call while another window closes in the same turn. A cached value made
// `await readConfig()` exactly that.
export async function configDefaults() {
  return (await readJson(`${appHome()}/mods/peruse/config.defaults.json`)) ?? FALLBACK;
}
export const configPath = () => `${appHome()}/data/peruse/config.json`;
/** config.json as written (an empty object when missing). */
export const readConfigFile = async () => (await readJson(configPath())) ?? {};
/** The settings in effect: {window, ui, prompts} (prompts is null without the defaults file).
 *  @returns {Promise<ReviewConfig>} */
export async function readConfig() {
  const [d, raw] = await Promise.all([configDefaults(), readConfigFile()]);
  const cfg = /** @type {ReviewConfig} */ (core.merge(d, raw));
  setReducedMotion(raw.ui?.motion === "reduced");
  return cfg;
}
/** Saves settings `cfg` (keeping only what differs from the defaults, and keys this version doesn't know).
 *  @param {ReviewConfig} cfg */
export async function writeConfig(cfg) {
  const d = await configDefaults();
  let text = null;
  try { text = await fs.readFile(configPath(), "utf8"); } catch {}
  let raw = {};
  if (text !== null && text.trim()) {
    try { raw = JSON.parse(text); } catch { throw new Error("config.json isn't valid JSON: fix it or delete it, then save again"); }
  }
  const next = core.toFile(d, core.merge(d, cfg), raw);
  await fs.mkdir(`${appHome()}/data/peruse`, { recursive: true }).catch(() => {});
  await fs.writeFile(configPath(), JSON.stringify(next, null, 2) + "\n");
  return next;
}
/** config.json as it stands, for writing over: its text (null: no file) and contents. Throws rather than let a file
 *  that can't be read or parsed be replaced.
 *  @returns {Promise<{ text: string | null, raw: Record<string, any> }>} */
export async function readConfigForWrite() {
  const text = await readTextFile(configPath());
  if (!text?.trim()) return { text, raw: {} };
  let raw = null;
  try { raw = JSON.parse(text); } catch {}
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${configPath()} isn't valid JSON: nothing is saved until you fix or delete it`);
  return { text, raw };
}
/** How often a write starts over because the file changed under it. */
const WRITE_TRIES = 5;
/** The settings screen's writes. Each re-reads config.json, changes it and writes it only if it is still as read, one
 *  after another, so a change made elsewhere (another window, the CLI) is kept. Each resolves to the settings then in
 *  effect. The queue belongs to the caller: a closed window's pending calls never settle, and would stall a shared one. */
export function configWriter() {
  /** @type {Promise<unknown>} */
  let tail = Promise.resolve();
  /** @param {(defaults: any, raw: any) => any} change the file's new contents, from its current ones
   *  @returns {Promise<ReviewConfig>} */
  const write = (change) => {
    const done = tail.then(async () => {
      const d = await configDefaults();
      // Without the defaults every prompt would look like "not different from the default" and be dropped.
      if (!d.prompts) throw new Error("config.defaults.json can't be read: reinstall the mod");
      for (let tries = 1; ; tries++) {
        const { text, raw } = await readConfigForWrite();
        const next = change(d, raw);
        await fs.mkdir(`${appHome()}/data/peruse`, { recursive: true }).catch(() => {});
        try { await writeTextFile(configPath(), JSON.stringify(next, null, 2) + "\n", text); }
        catch (e) { if (tries < WRITE_TRIES) continue; throw e; }
        return /** @type {ReviewConfig} */ (core.merge(d, next));
      }
    });
    tail = done.catch(() => {});
    return done;
  };
  return {
    /** Sets one setting and leaves the rest of the file as written. A default is not stored; text that reads like the
     *  default's is one.
     *  @param {string} path @param {unknown} value */
    save: (path, value) => write((d, raw) => {
      const def = core.get(d, path);
      const isText = typeof def === "string" || Array.isArray(def);
      const v = isText && core.text(/** @type {any} */ (value)) === core.text(def) ? def : value;
      const why = core.problem(d, path, v);
      if (why) throw new Error(why);
      const out = core.migrate(raw);
      if (JSON.stringify(v) === JSON.stringify(def)) core.unset(out, path);
      else core.set(out, path, v);
      return { $schema: core.SCHEMA_REF, ...out };
    }),
    /** Every setting back to its default. */
    reset: () => write((d, raw) => core.toFile(d, core.merge(d, {}), raw)),
    /** Resolves once everything asked for so far is done. */
    idle: () => tail,
  };
}
export const fillText = core.text;
/** Text sizes scaled by the `ui.textSize` setting: sizes are designed for 13px text; 0 (the default) leaves them.
 *  @param {ReviewConfig | null} cfg @returns {(n: number) => number} */
export const scaler = (cfg) => { const r = (cfg?.ui?.textSize || 13) / 13; return (n) => Math.round(n * r * 2) / 2; };
/** Applies `ui.font` to an element (text styles inherit, so everything inside follows).
 *  @param {Element} el @param {ReviewConfig | null} cfg @returns {Element} */
export const withFont = (el, cfg) => (cfg?.ui?.font ? el.font_family(cfg.ui.font) : el);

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

// ---- spool -------------------------------------------------------------------

export const spool = () => `${appHome()}/data/peruse`;
/** @param {string} n @returns {boolean} */
export const isReviewId = (n) => /^(rv|pr)-[\w-]+$/.test(n);
/** The reviews in the spool: real folders directly in it, never a link. Rejects when it can't be read.
 *  @returns {Promise<string[]>} */
export const reviewIds = async () => (await fs.readdir(spool(), { withFileTypes: true })).filter((e) => e.isDirectory() && isReviewId(e.name)).map((e) => e.name);
export const openInboxAction = { name: "mod.open", args: { name: "peruse-inbox" } };

/** Writes review `id`'s meta.json (where it opened, or what the launcher should do with it). Every writer writes the
 *  whole object, so meta never keeps stale fields from an earlier open.
 *  @param {string} id @param {Record<string, unknown>} meta */
async function writeMeta(id, meta) {
  await fs.writeFile(`${spool()}/${id}/meta.json`, JSON.stringify(meta)).catch(() => {});
}

/** The name a review's tab gets. @param {ReviewRequest | null} req @returns {string} */
const tabName = (req) => req?.kind === "plan" ? "Plan review" : req?.kind === "choice" ? "Decision" : "Peruse";

/** Opens (or reopens) review `id` as a floating window, one spot per agent, and records where it is
 *  so the bridge can close it after a decision. `extra`: more props ({gentle: true}: fade in, leave the keyboard).
 *  Reopening with the same key replaces the window in place (no duplicate).
 *  Returns the overlay id.
 *  @param {string} id @param {ReviewRequest | null} req @param {ReviewConfig} cfg
 *  @param {{ gentle?: boolean }} extra @returns {Promise<string>} */
export async function openReviewWindow(id, req, cfg, extra = {}) {
  const overlay = openOverlay({ kind: "window", mod: "peruse", props: { id, float: true, ...extra },
    key: `peruse-${safe(req?.terminal ?? id)}`, width: cfg.window.width, height: cfg.window.height });
  await writeMeta(id, { overlay, pane: null });
  return overlay;
}

/** Shows the space, then the tab, then `focus` (an agent terminal, else a pane). pane.focus and agent.focus don't
 *  select a space or tab of their own, so select them first, in that order. Missing ones are skipped.
 *  @param {{ space?: string | null, tab?: string | null }} at @param {{ terminal?: string | null, pane?: string | null }} focus */
function goTo(at, focus) {
  if (at.space && spaces().some((s) => s.id === at.space)) run("space.select", { id: at.space });
  if (at.tab && spaces().some((s) => s.tabs.some((t) => t.id === at.tab))) run("tab.select", { id: at.tab });
  if (focus.terminal) run("agent.focus", { terminal: focus.terminal });
  else if (focus.pane) run("pane.focus", { pane: focus.pane });
}

/** Opens review `id` at `target`, reusing a surface it is already open in (never duplicating it). Two steps: where
 *  it goes, then which surface shows it.
 *  Where: `"origin"` is the review's own place (req: its space, tab and the agent that asked); unless `gentle`, go
 *  there first (left click, ctrl-shift-r, inbox), focusing the review's pane if it is open, else the agent.
 *  `"here"` is where the person is (right click): never switches space or tab.
 *  Surface: a pane it is open in is reused (origin only); a float opens (or replaces its same-key window in
 *  place); a split opens beside the place's pane, else a tab in its space. `gentle` or `"here"`: it fades in without
 *  the keyboard; `gentle` (an arrival) also gives focus back to the pane the person was in after a split.
 *  A split or tab can't report its pane here (run() returns nothing): meta {opening} tells the bridge it is handled,
 *  and the review records its pane itself (main.js recordOwnPane).
 *  @param {string} id @param {ReviewRequest | null} req @param {ReviewConfig} cfg
 *  @param {{ target?: "origin" | "here", gentle?: boolean }} opts @returns {Promise<string | null>} */
export async function openReviewPlaced(id, req, cfg, { target = "origin", gentle = false } = {}) {
  const here = target === "here";
  const quiet = here || gentle;
  const f = focused();
  const at = here
    ? { space: f?.space ?? null, tab: f?.tab ?? null, pane: f?.pane ?? null }
    : { space: req?.space ?? null, tab: req?.tab ?? null, pane: agents().find((a) => a.address === req?.terminal)?.pane ?? null };
  const meta = here ? null : await readJson(`${spool()}/${id}/meta.json`);
  const open = meta?.pane ? panes().find((p) => p.pane === meta.pane) : null;
  if (!here && !gentle) {
    if (open) goTo({ space: spaces().find((s) => s.tabs.some((t) => t.id === open.tab))?.id, tab: open.tab }, { pane: open.pane });
    else goTo(at, { terminal: req?.terminal, pane: at.pane });
  }
  if (open) return null;
  if (cfg.window.place === "float") return openReviewWindow(id, req, cfg, quiet ? { gentle: true } : {});
  const props = quiet ? { id, gentle: true } : { id };
  await writeMeta(id, { pane: null, opening: Date.now() });
  if (cfg.window.place !== "tab" && at.pane) {
    run("pane.split", { pane: at.pane, direction: cfg.window.place === "down" ? "down" : "right", mod: "peruse", props });
    if (gentle && f?.pane) run("pane.focus", { pane: f.pane });
  } else run("tab.new", { space: at.space, mod: "peruse", props, name: tabName(req) });
  return null;
}

/** Whether an agent may still wait there: its terminal runs, whether or not the program in it reports to Herdr.
 *  @param {string} terminal @returns {boolean} */
export const running = (terminal) => agents().some((a) => a.address === terminal) || terminals().some((a) => a.address === terminal);

/** Where review `id` stands, from its spool files (see bin/bridge.mjs):
 *  pending (an agent waits for a decision) · draft (send mode, unsent notes) · open (send mode, nothing unsent)
 *  · approved · changes · answered (a choice) · clarify (a choice sent back: Explain first) · sent · read (Done reading) · dismissed · replaced · interrupted. Null when it has no request.
 *  @param {string} id @returns {Promise<ReviewRecord | null>} */
export async function readReview(id) {
  const dir = `${spool()}/${id}`;
  const req = await readJson(`${dir}/request.json`);
  if (!req) return null;
  const [decision, sent, draft, seen] = await Promise.all(["decision", "sent", "draft", "seen"].map((n) => readJson(`${dir}/${n}.json`)));
  let cancelled = null;
  try { cancelled = (await fs.readFile(`${dir}/cancelled`, "utf8")).trim() || "interrupted"; } catch {}
  const notes = Array.isArray(draft) ? draft.length : 0;
  /** @type {ReviewState} */
  let state;
  // The agent looks for `cancelled` first: an answer that came after it stopped waiting never reached it.
  if (cancelled && req.mode !== "send" && decision?.decision !== "dismissed") state = cancelled === "replaced" ? "replaced" : "interrupted";
  else if (decision?.decision === "approve") state = "approved";
  else if (decision?.decision === "answer") state = "answered";
  else if (decision?.decision === "clarify") state = "clarify";
  else if (decision?.decision === "read") state = "read";
  else if (decision?.decision === "deny") state = req.mode === "send" ? "sent" : "changes";
  else if (decision?.decision === "dismissed") state = "dismissed";
  else if (cancelled) state = cancelled === "replaced" ? "replaced" : "interrupted";
  else if (req.mode === "send") state = notes ? "draft" : sent ? "sent" : "open";
  else state = "pending";
  const at = decision?.at ?? sent?.at ?? req.created;
  return { id, dir, req, state, decision, sent, seen, notes, at, needsYou: state === "pending" || state === "draft" || state === "open" };
}
