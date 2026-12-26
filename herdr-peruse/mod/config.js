// The settings: reading and writing config.json, and applying them to what is drawn. config-core.js has the rules;
// bin/config.mjs reads the same files for Node.
/** @import { ReviewConfig } from "./types"
 *  @import { Element } from "gpui-kit" */
import * as fs from "fs/promises";
import { appHome } from "herdr";
import * as core from "./config-core.js";
import { setReducedMotion } from "./kit.js";
import { readJson } from "./util.js";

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
export const fillText = core.text;
/** Text sizes scaled by the `ui.textSize` setting: sizes are designed for 13px text; 0 (the default) leaves them.
 *  @param {ReviewConfig | null} cfg @returns {(n: number) => number} */
export const scaler = (cfg) => { const r = (cfg?.ui?.textSize || 13) / 13; return (n) => Math.round(n * r * 2) / 2; };
/** Applies `ui.font` to an element (text styles inherit, so everything inside follows).
 *  @param {Element} el @param {ReviewConfig | null} cfg @returns {Element} */
export const withFont = (el, cfg) => (cfg?.ui?.font ? el.font_family(cfg.ui.font) : el);
