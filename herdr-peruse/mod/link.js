// Cmd/Ctrl-click on an existing .md/.markdown/.mdx path in a terminal opens it in a peruse file view.
import { readTextFile, appHome, openOverlay, run } from "herdr";
import { decideLink, fileDraftDir } from "./links.js";

/** window.place/width/height from the peruse config (defaults: float). @returns {Promise<{place: string, width: number, height: number}>} */
async function windowCfg() {
  /** @type {{place?: string, width?: number, height?: number}} */
  let w = {};
  try { w = JSON.parse((await readTextFile(`${appHome()}/data/peruse/config.json`)) ?? "{}")?.window ?? {}; } catch { w = {}; }
  return { place: w.place ?? "float", width: w.width ?? 0.6, height: w.height ?? 0.8 };
}

/** @param {import("herdr").LinkClick} click @returns {Promise<"handled" | "pass">} */
export async function handleLink(click) {
  const { source } = click;
  return decideLink(click, {
    exists: async (p) => (await readTextFile(p)) !== null,
    open: async (file) => {
      const cfg = await windowCfg();
      const props = { kind: "file", file, pane: source.pane, tab: source.tab };
      if (cfg.place === "tab") run("tab.new", { space: source.space, mod: "peruse", props, name: "Peruse" });
      else if (cfg.place === "right" || cfg.place === "down") run("pane.split", { direction: cfg.place, mod: "peruse", props });
      else openOverlay({ kind: "window", mod: "peruse", props: { ...props, float: true }, key: `peruse-file-${fileDraftDir("", file).split("/").pop()}`, width: cfg.width, height: cfg.height });
    },
  });
}
