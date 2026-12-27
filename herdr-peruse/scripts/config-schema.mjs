// Regenerates mod/config.schema.json from mod/config.defaults.json (run after adding or changing a setting):
//   node scripts/config-schema.mjs
/** @import { RawTree, Text } from "../mod/types.js" */

/** A JSON-Schema node for one setting or heading (config.schema.json): a heading's object schema, or a leaf's
 *  type/enum/anyOf constraints. Carries the description, the default and the legacy-key metadata too. */
/** @typedef {object} Schema
 *  @property {string} [type]
 *  @property {boolean} [additionalProperties]
 *  @property {{ [k: string]: Schema }} [properties]
 *  @property {{ type: string }} [items]
 *  @property {Schema[]} [anyOf]
 *  @property {number} [const]
 *  @property {number} [minimum]
 *  @property {number} [maximum]
 *  @property {number} [exclusiveMinimum]
 *  @property {string[]} [enum]
 *  @property {string} [description]
 *  @property {Text | number | boolean} [default]
 *  @property {string} [$schema]
 *  @property {string} [title]
 *  @property {boolean} [deprecated] */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "mod");
const d = JSON.parse(readFileSync(join(dir, "config.defaults.json"), "utf8"));
const core = await import(join(dir, "config-core.js"));
const text = { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] };
const size = { type: "number", anyOf: [{ exclusiveMinimum: 0, maximum: 1 }, { minimum: 200 }] };
/** @type {Record<string, string>} */
const DESC = {
  window: "Where and how a review opens.",
  "window.place": "float: a floating window · right / down: a split beside the agent · tab: a new tab. $HERDR_PERUSE_PLACE and a per-review place override it.",
  "window.width": "Floating window width: px (200 or more), or a share of the Herdr window (0 to 1).",
  "window.height": "Floating window height: px (200 or more), or a share of the Herdr window (0 to 1).",
  "window.focus": "The review takes the keyboard when it opens.",
  "window.arrive": "auto: a review sent to the workspace you're on opens quietly there (a floating window fades in; a split or tab opens beside the agent and focus stays with you), while one from another workspace waits as a pill at the top of the window, and opens the same quiet way once you switch to that workspace (unless you are answering it in the pill) · pill: always the pill (click it, or ctrl-shift-r, to open) · open: opens at once in the review's workspace and takes the keyboard per window.focus (a floating window over the current one; a split or tab beside the agent) · inbox: a toast, and it waits in the review inbox. With pill, open and inbox, switching workspaces never opens a waiting review.",
  ui: "How the review and the inbox look.",
  "ui.font": "Font family for the review and inbox (\"\" = the theme's). Code blocks have their own, ui.codeFont.",
  "ui.textSize": "Document text size in px (0 = the theme's). Notes and the sidebar scale with it.",
  "ui.contentWidth": "The widest the document column gets, in px.",
  "ui.sidebarWidth": "Width of the annotations sidebar, in px.",
  "ui.sidebar": "Whether the sidebar shows, until toggled (the toggle is remembered): auto opens it when the window is wide.",
  "ui.readingTime": "Show \"N min read\" above the document.",
  "ui.wide": "Reviews open in wide mode: the text fills the window.",
  "ui.codeFont": "Font family for code blocks (\"\" = Herdr's code font).",
  "ui.codeSize": "Code block text size in px (0 = follows ui.textSize).",
  "ui.codeTheme": "Code colours: herdr (from Herdr's theme), github, one, catppuccin or grey. Each follows light and dark.",
  "ui.codeWrap": "Wrap long lines in code blocks. false: they scroll sideways.",
  plan: "Plan mode.",
  "plan.claudeMode": "The mode Claude Code switches to when you approve its plan in Herdr: auto · acceptEdits · default (asks before edits) · bypassPermissions.",
  "plan.prompting": "How much guidance pi gets in plan mode: minimal (default) = the read-only gate plus write the plan file and call submit_plan · full = adds sizing, scouts/reviewers, the template, .plans/ layout and workflow guidance (beads, branch, handoff, demo).",
  web: "Peruse in the browser: a small server on 127.0.0.1 that shows the same reviews (reach it from elsewhere with `peruse.mjs web --tailscale`).",
  "web.enabled": "Start the web server when a review opens.",
  "web.port": "Its port on 127.0.0.1 (and on the tailnet, through tailscale serve).",
  prompts: "What the agent is told. Text may be a string or an array of lines; {placeholders} are filled in.",
  "prompts.deny": "Before your feedback when a plan is sent back.",
  "prompts.approvedWithNotes": "Before your notes when a plan is approved with notes.",
  "prompts.clarify": "What the agent is told when you press Explain first on a decision. {tool}: the tool that asked (AskUserQuestion, ask_user).",
  "prompts.feedback": "The feedback markdown.",
  "prompts.feedback.intro": "{subject}: what was reviewed · {count}: e.g. \"3 pieces\".",
  "prompts.feedback.plan": "For a plan.", "prompts.feedback.reply": "For an agent's last reply.",
  "prompts.feedback.file": "For a file or an agent's review request. {name}: file name or title · {path}: file path.",
  "prompts.feedback.doc": "For a document an agent published for you to read (a long answer, a write-up). {name}: file name or title · {path}: file path.",
  "prompts.feedback.sections": "Section headings, one per annotation.",
  "prompts.feedback.sections.on": "A comment. {quote}: the start of the annotated text.",
  "prompts.feedback.sections.decision": "A pick in a ```choice block. {quote}: its question.",
  "prompts.notes": "Approve with notes: the notes' heading and intro.",
  "prompts.pi": "pi's plan mode.",
  "prompts.pi.planMode": "Told to pi when plan mode starts. {tool}: the submit tool.",
  "prompts.pi.planOff": "Told to pi when plan mode ends.",
};
/** @type {Record<string, string[]>} */
const ENUMS = { "window.place": core.PLACES, "window.arrive": core.ARRIVALS, "ui.sidebar": core.SIDEBARS, "ui.codeTheme": core.CODE_THEMES, "plan.claudeMode": core.CLAUDE_MODES, "plan.prompting": core.PLAN_PROMPTINGS };
/** @type {Record<string, Schema>} */
const RANGES = { "ui.textSize": { anyOf: [{ const: 0 }, { minimum: 9, maximum: 24 }] }, "ui.codeSize": { anyOf: [{ const: 0 }, { minimum: 9, maximum: 24 }] }, "ui.contentWidth": { minimum: 400, maximum: 4000 }, "ui.sidebarWidth": { minimum: 200, maximum: 800 }, "web.port": { minimum: 1024, maximum: 65535 } };
/** Builds the schema subtree for a defaults value: headings recurse, leaves get their type, enum, range and
 *  description.
 *  @param {string | string[] | number | boolean | RawTree} v
 *  @param {string} path
 *  @returns {Schema} */
function node(v, path) {
  /** @type {Schema} */
  let s;
  if (v && typeof v === "object" && !Array.isArray(v)) {
    s = { type: "object", additionalProperties: false, properties: {} };
    for (const [k, c] of Object.entries(v)) if (!k.startsWith("$")) s.properties[k] = node(c, path ? `${path}.${k}` : k);
  } else if (typeof v === "string" && (ENUMS[path] || path.startsWith("ui."))) s = { type: "string" };
  else if (typeof v === "string" || Array.isArray(v)) s = { ...text };
  else if (path === "window.width" || path === "window.height") s = { ...size };
  else s = { type: path === "web.port" ? "integer" : typeof v, ...(RANGES[path] ?? {}) };
  if (ENUMS[path]) s.enum = ENUMS[path];
  if (DESC[path]) s.description = DESC[path];
  if (!(v && typeof v === "object" && !Array.isArray(v))) s.default = /** @type {Text | number | boolean} */ (v);
  return s;
}
const root = node(d, "");
root.$schema = "http://json-schema.org/draft-07/schema#";
root.title = "herdr-peruse settings";
root.description = "<herdr-app home>/data/peruse/config.json. Holds only what differs from mods/peruse/config.defaults.json; the ⚙ Settings screen writes it.";
root.additionalProperties = true;
root.properties.$schema = { type: "string" };
for (const [flat, path] of Object.entries(core.LEGACY)) {
  const [g, k] = path.split(".");
  root.properties[flat] = { ...root.properties[g].properties[k], deprecated: true, description: `Old name for ${path}.` };
}
root.properties.ui.properties.motion = { type: "string", deprecated: true, description: 'Now "Reduce motion" in Settings > Look. An old "reduced" still counts; delete the line to go by that switch.' };
const ordered = { $schema: root.$schema, title: root.title, description: root.description, ...root };
writeFileSync(join(dir, "config.schema.json"), JSON.stringify(ordered, null, 2) + "\n");
console.log("ok");
