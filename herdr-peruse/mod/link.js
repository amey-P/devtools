// Cmd/Ctrl-click on an existing .md/.markdown/.mdx path in a terminal opens it in a peruse file view.
import { readTextFile, appHome, run } from "herdr";
import { decideLink } from "./links.js";
import { fileKey, openWindow } from "./spool.js";

/** window.place/width/height and ui.wide from the peruse config (defaults: float).
 *  @returns {Promise<{ window: { place: string, width: number, height: number }, ui: { wide: boolean } }>} */
async function windowCfg() {
  /** @type {{place?: string, width?: number, height?: number}} */
  let w = {}, wide = false;
  try {
    const raw = JSON.parse((await readTextFile(`${appHome()}/data/peruse/config.json`)) ?? "{}");
    w = raw?.window ?? {};
    wide = raw?.ui?.wide === true;
  } catch { w = {}; }
  return { window: { place: w.place ?? "float", width: w.width ?? 0.6, height: w.height ?? 0.8 }, ui: { wide } };
}

/** @param {import("herdr").LinkClick} click @returns {Promise<"handled" | "pass">} */
export async function handleLink(click) {
  const { source } = click;
  return decideLink(click, {
    exists: async (p) => (await readTextFile(p)) !== null,
    open: async (file) => {
      const cfg = await windowCfg(), { place } = cfg.window;
      const props = { kind: "file", file, pane: source.pane, tab: source.tab };
      if (place === "tab") run("tab.new", { space: source.space, mod: "peruse", props, name: "Peruse" });
      else if (place === "right" || place === "down") run("pane.split", { direction: place, mod: "peruse", props });
      else openWindow(fileKey(file), props, cfg);
    },
  });
}
