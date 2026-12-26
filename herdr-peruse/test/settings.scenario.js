// The three settings tabs as their own floating window, played by scripts/harness/lab.mjs (--still) in real frames.
//   node scripts/harness/lab.mjs herdr-peruse/mod --name peruse --still --scenario herdr-peruse/test/settings.scenario.js#wide
// Herdr gives a script no way to set a scroll position, so the "lower" steps lift a tab's content by a margin: the
// widths, and so the layout, are those of the same tab scrolled down.
// No imports: the lab copies this file alone into its dev mod.
//   [ms from the start, name, (view, cx, files) => …]

/** Shows a tab, `up` px above where it starts. @param {string} tab @param {number} [up] */
const show = (tab, up = 0) => (/** @type {any} */ view, /** @type {any} */ cx) => {
  const s = view.settingsWindow;
  const method = tab === "window" ? "renderWindow" : tab === "ui" ? "renderUi" : "renderPrompts";
  const own = Object.getPrototypeOf(s)[method];
  s[method] = up ? (/** @type {any} */ t) => own.call(s, t).mt(-up) : (/** @type {any} */ t) => own.call(s, t);
  s.appear.forget(`tab-${tab}`);
  s.tab = tab;
  s.fontOpen = false;
  cx.notify();
};

const props = { settings: true, float: true, overlay: "o" };
/** @typedef {import("../../scripts/harness/host.mjs").Step[]} Steps */
const steps = /** @type {Steps} */ ([
  [0, "window", () => {}],
  [1100, "window-lower", show("window", 300)],
  [2200, "appearance", show("ui")],
  [3300, "appearance-lower", show("ui", 300)],
  [4400, "agent-text", show("prompts")],
  // Plan prompting and Mode after approval are the two segmented rows of this tab, far down.
  [5500, "agent-text-prompting", show("prompts", 1900)],
  [6600, "agent-text-claude", show("prompts", 3050)],
]);

export const wide = { size: { width: 680, height: 800 }, props, steps };
export const narrow = { size: { width: 440, height: 800 }, props, steps };
