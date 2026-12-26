// The settings window's tabs, and opened agent texts, played by scripts/harness/lab.mjs (--still) in real frames, at
// three widths:
//   node scripts/harness/lab.mjs herdr-peruse/mod --name peruse --still --scenario herdr-peruse/test/settings.scenario.js#narrow
// (also #mid and #wide). A "lower" step scrolls the page to one of its blocks. Nothing here saves.
// No imports: the lab copies this file alone into its dev mod.
//   [ms from the start, name, (view, cx, files) => …]

/** Shows a tab with `open` texts opened, scrolled to block `to` of the page.
 *  @param {string} tab @param {number} [to] @param {string[]} [open] */
const show = (tab, to = 0, open = []) => (/** @type {any} */ view, /** @type {any} */ cx) => {
  const s = view.settingsWindow;
  if (s.tab !== tab) s.showTab(tab);
  s.open = new Set(open);
  s.scroll.scroll_to_item(to);
  cx.notify();
};

const props = { settings: true, float: true, overlay: "o" };
/** @typedef {import("../../scripts/harness/host.mjs").Step[]} Steps */
const steps = /** @type {Steps} */ ([
  [0, "window", () => {}],
  [1100, "window-lower", show("window", 1)],
  [2200, "reading", show("ui")],
  [3300, "reading-lower", show("ui", 1)],
  [4400, "agent-text", show("prompts")],
  // Agent text's blocks: the note, then plan, decisions, feedback, sections, approve, pi, claude.
  [5500, "agent-text-feedback", show("prompts", 3)],
  [6600, "agent-text-end", show("prompts", 7)],
  [7700, "agent-text-open", show("prompts", 1, ["prompts.deny"])],
  [8800, "agent-text-long", show("prompts", 6, ["prompts.pi.planMode"])],
  // Scrolling on to the next block shows where the long text ends.
  [9900, "agent-text-long-end", show("prompts", 7, ["prompts.pi.planMode"])],
  [11000, "reset-asks", (view, cx) => { view.settingsWindow.confirming = true; cx.notify(); }],
]);

export const narrow = { size: { width: 440, height: 800 }, props, steps };
export const mid = { size: { width: 680, height: 800 }, props, steps };
export const wide = { size: { width: 1000, height: 800 }, props, steps };
