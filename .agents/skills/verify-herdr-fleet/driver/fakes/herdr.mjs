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

// Controllable fake clock: Fleet reads Date.now() for durations, activity buckets, expiry and
// message timestamps. Existing scenarios keep real time unless they call clock.set/advance.
const realNow = Date.now.bind(Date);
let clockNow = realNow();
export const clock = {
  now: () => clockNow,
  set(ms) { clockNow = Number(ms); return clockNow; },
  advance(ms) { clockNow += Number(ms); return clockNow; },
};
Date.now = () => clockNow;

/** @type {Map<string, (args: string[]) => any>} */
const hcHooks = new Map();
/** @type {{ ms: number, fn: (cx: any) => any, cancelled: boolean }[]} */
let timerList = [];
/** @type {any} */
let activeCx = null;

/** Configure a controllable reply for one hc command (`ls` or `read`); return a Promise or response. */
export function setHcHook(kind, fn) { hcHooks.set(kind, fn); }
/** Remove one hc reply hook, or all when omitted. */
export function clearHcHook(kind) { if (kind === undefined) hcHooks.clear(); else hcHooks.delete(kind); }

/** Let Fleet register timers on a callable list instead of the driver's private list. */
export function installTimers(cx) {
  timerList = [];
  activeCx = cx;
  cx.timer = {
    every(ms, fn) {
      const t = { ms, fn, cancelled: false };
      timerList.push(t);
      return { cancel() { t.cancelled = true; } };
    },
  };
  return timerList;
}

/** Wrap the Fleet class passed to a Run so init() installs callable timers on its context. */
export function instrumentRun(run) {
  const Base = run.Fleet;
  if (Base.__verifyTimerWrapped) return Base;
  class TimerInstrumentedFleet extends Base {
    init(props, cx) {
      installTimers(cx);
      return super.init(props, cx);
    }
  }
  Object.defineProperty(TimerInstrumentedFleet, "__verifyTimerWrapped", { value: true });
  run.Fleet = TimerInstrumentedFleet;
  return run.Fleet;
}

/** Fire every non-cancelled registered timer with this interval once; returns how many fired. */
export async function fireTimers(ms) {
  const matching = timerList.filter((t) => !t.cancelled && (ms === undefined || t.ms === ms));
  for (const t of matching) await t.fn(activeCx);
  return matching.length;
}

/** @type {any} */
export let state = {
  terminals: [],
  agents: [],
  spaces: [],
  panes: [],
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
  state.panes = next.panes ?? [];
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
  timerList = [];
  activeCx = null;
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
export const panes = () => state.panes;
export const machines = () => state.machines;
export const settings = () => state.settings;
export const theme = () => state.theme;
export const props = () => state.props;
export const home = () => state.home;

/** @param {string} cmd @param {Record<string, any>} [args] */
export function run(cmd, args) {
  state.runs.push({ cmd, args: args ?? null });
}

/** @param {string[]} args returns a Promise, like the real host. Hooks can delay or fail replies. */
export function hc(args) {
  state.hcCalls.push(args);
  const hook = hcHooks.get(args[0]);
  if (hook) {
    try {
      return Promise.resolve(hook(args));
    } catch (e) {
      return Promise.reject(e);
    }
  }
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
