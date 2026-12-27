// The settings: reading and writing config.json, and applying them to what is drawn. config-core.js has the rules;
// bin/config.mjs reads the same files for Node.
/** @import { ReviewConfig } from "./types"
 *  @import { Element } from "gpui-kit" */
import * as fs from "fs/promises";
import { appHome, readTextFile, writeTextFile } from "herdr";
import * as core from "./config-core.js";
import { setReducedMotion } from "./kit.js";
import { readJson } from "./util.js";

// Only if config.defaults.json can't be read: enough to open a window.
/** @type {ReviewConfig} */
const FALLBACK = { window: { place: "float", width: 0.6, height: 0.8, focus: true, arrive: "auto" },
  ui: { font: "", textSize: 0, contentWidth: 720, sidebarWidth: 320, sidebar: "auto", readingTime: true,
    codeFont: "", codeSize: 0, codeTheme: "herdr", codeWrap: true }, prompts: null };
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
/** Text sizes scaled by the `ui.textSize` setting: sizes are designed for 13px text; 0 (the default) leaves them.
 *  @param {ReviewConfig | null} cfg @returns {(n: number) => number} */
export const scaler = (cfg) => { const r = (cfg?.ui?.textSize || 13) / 13; return (n) => Math.round(n * r * 2) / 2; };
/** Applies `ui.font` to an element (text styles inherit, so everything inside follows).
 *  @param {Element} el @param {ReviewConfig | null} cfg @returns {Element} */
export const withFont = (el, cfg) => (cfg?.ui?.font ? el.font_family(cfg.ui.font) : el);
