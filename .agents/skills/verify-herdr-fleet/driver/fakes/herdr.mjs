// Fake "herdr" host module for the Fleet headless harness.
// State is replaced per run by the driver; every exported function reads the current state.
import { el } from "../element.mjs";

export const THEME = {
  background: "#1e1e2e",
  foreground: "#cdd6f4",
  muted: "#7f849c",
  dim: "#585b70",
  blocked: "#f38ba8",
  hover: "#313244",
};

/** @type {any} */
export let state = {
  terminals: [],
  agents: [],
  spaces: [],
  machines: [],
  settings: { font_family: "JetBrains Mono" },
  theme: THEME,
  props: { overlay: { id: "fleet" } },
  home: "/home/verify",
  finished: [],
  screens: {},
  hcCalls: [],
  runs: [],
  closed: [],
  paintPaths: [],
  paintFrame: 0,
  paintTotals: { frames: 0, paths: 0, ops: 0, strokes: 0, fills: 0 },
};

/** @param {Partial<typeof state>} next */
export function reset(next) {
  state.terminals = next.terminals ?? [];
  state.agents = next.agents ?? [];
  state.spaces = next.spaces ?? [];
  state.machines = next.machines ?? [];
  state.settings = next.settings ?? { font_family: "JetBrains Mono" };
  state.theme = THEME;
  state.props = next.props ?? { overlay: { id: "fleet" } };
  state.home = next.home ?? "/home/verify";
  state.finished = next.finished ?? [];
  state.screens = next.screens ?? {};
  state.hcCalls = [];
  state.runs = [];
  state.closed = [];
  state.paintPaths = [];
  state.paintFrame = 0;
  state.paintTotals = { frames: 0, paths: 0, ops: 0, strokes: 0, fills: 0 };
}

/** Mark the start of a render frame: keep per-frame paint paths separate from cumulative totals. */
export function beginFrame() {
  state.paintFrame++;
  state.paintPaths = [];
  state.paintTotals.frames++;
  return state.paintFrame;
}

/** The harness never runs under herdr-app check; its shim reports a normal host run. */
export const checking = () => false;

export const terminals = () => state.terminals;
export const agents = () => state.agents;
export const spaces = () => state.spaces;
export const machines = () => state.machines;
export const settings = () => state.settings;
export const theme = () => state.theme;
export const props = () => state.props;
export const home = () => state.home;

/** @param {string} cmd @param {Record<string, any>} [args] */
export function run(cmd, args) {
  state.runs.push({ cmd, args: args ?? null });
}

/** @param {string[]} args returns a Promise, like the real host. */
export function hc(args) {
  state.hcCalls.push(args);
  if (args[0] === "ls") {
    return Promise.resolve({ code: 0, stdout: JSON.stringify({ terminals: state.finished }), stderr: "" });
  }
  if (args[0] === "read") {
    const address = args[1];
    return Promise.resolve({ code: 0, stdout: state.screens[address] ?? "", stderr: "" });
  }
  return Promise.resolve({ code: 0, stdout: "", stderr: "" });
}

/** @param {any} overlay */
export function closeOverlay(overlay) {
  state.closed.push(overlay ?? null);
}

/** Never resolves; the driver drives commands explicitly. */
export function nextCommand() {
  return new Promise(() => {});
}

// Host global used by main.js for arrow paths.
globalThis.window = {
  paint_path(/** @type {any} */ path, /** @type {string} */ color) {
    state.paintPaths.push({ path, color });
    state.paintTotals.paths++;
    state.paintTotals.ops += path.ops.length;
    if (path.kind === "fill") state.paintTotals.fills++;
    else state.paintTotals.strokes++;
    return el("path").src(path);
  },
};
