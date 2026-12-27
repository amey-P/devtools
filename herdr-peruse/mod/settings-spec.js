// What the settings window shows, as data: tabs, their sections and fields. settings.js draws it. The rules a value
// must pass are config-core.js's; `range` here is what a stepper stops at and what a number field hints.

/** `options`: stacked list with every description. `segmented`: a row of short labels, the picked one's description
 *  under it. `line`: one-line text (Enter saves). `text`: many lines.
 *  @typedef {"options" | "segmented" | "toggle" | "number" | "stepper" | "font" | "line" | "text"} Control */
/** @typedef {{ value: string, label: string, description: string }} Option */
/** @typedef {{ path: string, label: string, control: Control, hint?: string, options?: Option[], unit?: string,
 *    range?: [number, number] }} Field */
/** `preview`: which live preview goes under this section.
 *  @typedef {{ id: string, title: string, note?: string, preview?: "text" | "code", fields: Field[] }} Section */
/** `collapsed`: its text fields show their first line until opened. A tab with no sections isn't shown.
 *  @typedef {{ id: string, label: string, note?: string, collapsed?: boolean, sections: Section[] }} Tab */

/** @param {string} value @param {string} label @param {string} description @returns {Option} */
const option = (value, label, description) => ({ value, label, description });
/** @param {string} path @param {string} label @param {string} [hint] @returns {Field} */
const line = (path, label, hint) => ({ path, label, hint, control: "line" });
/** @param {string} path @param {string} label @param {string} [hint] @returns {Field} */
const text = (path, label, hint) => ({ path, label, hint, control: "text" });

/** @type {Tab[]} */
export const TABS = [
  { id: "window", label: "Window", sections: [
    { id: "open", title: "Where reviews open",
      note: "Agents can still ask for a place per review, and $HERDR_PERUSE_PLACE overrides this for a session.", fields: [
        { path: "window.place", label: "Open reviews as", control: "segmented", options: [
          option("float", "Floating", "A floating window. If it can't open, it falls back to a split, then a tab."),
          option("right", "Split right", "A split to the right of the agent that asked."),
          option("down", "Split down", "A split below the agent that asked."),
          option("tab", "Tab", "A tab beside the agent that asked."),
        ] },
        { path: "window.arrive", label: "When a review arrives", control: "options", options: [
          option("auto", "Open here, pill elsewhere", "On the review's workspace it opens quietly, without taking the keyboard (a split or tab opens beside the agent and gives focus back). On another workspace only a pill appears; the review opens, just as quietly, once you switch to its workspace."),
          option("pill", "Show a pill", "Always wait on the pill; click it or press ctrl-shift-r."),
          option("open", "Open at once", "Opens immediately in the review's workspace and takes the keyboard, as “Take the keyboard” says."),
          option("inbox", "Wait in the inbox", "A toast instead (ctrl-shift-i opens the inbox)."),
        ] },
        { path: "window.focus", label: "Take the keyboard", control: "toggle",
          hint: "Reviews you open yourself (the pill, the inbox, ctrl-shift-r) get keyboard focus. Ones that arrive on their own never take it, except with “Open at once” (arrive open)." },
      ] },
    { id: "size", title: "Floating window size",
      note: "Pixels (200 or more), or a share of the Herdr window (0 to 1, e.g. 0.6). Applies to the next window that opens.", fields: [
        { path: "window.width", label: "Width", control: "number", unit: "px or 0–1" },
        { path: "window.height", label: "Height", control: "number", unit: "px or 0–1" },
      ] },
  ] },
  { id: "ui", label: "Reading", sections: [
    { id: "text", title: "Text", preview: "text", fields: [
      { path: "ui.font", label: "Font", control: "font", hint: "For the document, notes and controls. Code blocks have their own font, on the Code tab." },
      { path: "ui.textSize", label: "Text size", control: "stepper", unit: "px", range: [9, 24],
        hint: "The document text. Notes and the sidebar scale with it; “reset” goes back to the default (15px)." },
    ] },
    { id: "layout", title: "Layout", fields: [
      { path: "ui.contentWidth", label: "Document width", control: "number", unit: "px", range: [400, 4000], hint: "The widest the document column gets." },
      { path: "ui.sidebarWidth", label: "Sidebar width", control: "number", unit: "px", range: [200, 800], hint: "The annotations sidebar." },
      { path: "ui.sidebar", label: "Show the sidebar", control: "segmented", hint: "Until you toggle it with the sidebar button, which is remembered.", options: [
        option("auto", "When wide", "Open when the window has room for it."),
        option("open", "Open", "Open in every window."),
        option("closed", "Closed", "Closed until you open it."),
      ] },
      { path: "ui.readingTime", label: "Reading time", control: "toggle", hint: "The “N min read” above the document." },
      { path: "ui.wide", label: "Wide by default", control: "toggle", hint: "Reviews open in wide mode: the text fills the window." },
    ] },
  ] },
  { id: "code", label: "Code", sections: [
    { id: "code", title: "Code blocks", preview: "code", fields: [
      { path: "ui.codeFont", label: "Font", control: "font", hint: "Monospace fonts are listed first." },
      { path: "ui.codeSize", label: "Text size", control: "stepper", unit: "px", range: [9, 24],
        hint: "By default a little smaller than the document text, and it follows it." },
      { path: "ui.codeTheme", label: "Colours", control: "segmented", options: [
        option("herdr", "Herdr", "The colours of Herdr's own theme."),
        option("github", "GitHub", "GitHub's, light or dark with Herdr."),
        option("one", "One", "Atom's One, light or dark with Herdr."),
        option("catppuccin", "Catppuccin", "Latte when Herdr is light, Mocha when it is dark."),
        option("grey", "Grey", "Shades of the text colour only."),
      ] },
      { path: "ui.codeWrap", label: "Wrap long lines", control: "toggle", hint: "Off, and in code over 500 lines, they scroll sideways." },
    ] },
  ] },
  { id: "prompts", label: "Agent text", collapsed: true,
    note: "What the agent receives. Words in {braces} are filled in. Changes apply to the next review or decision; pi picks them up on its next turn.", sections: [
      { id: "plan", title: "Plan decisions", fields: [
        text("prompts.deny", "Plan sent back", "Goes before your feedback when you request changes on a plan."),
        text("prompts.approvedWithNotes", "Plan approved, with notes", "Goes before your notes when you approve a plan that has notes."),
      ] },
      { id: "decisions", title: "Decisions", fields: [
        text("prompts.clarify", "Explain first", "Sent when you press Explain first on a decision: the agent explains the options, then asks again in a document. {tool}: the tool that asked"),
      ] },
      { id: "feedback", title: "Feedback", fields: [
        text("prompts.feedback.intro", "Intro", "{subject}: what was reviewed · {count}: e.g. “3 pieces”"),
        line("prompts.feedback.plan.heading", "Heading for a plan"),
        line("prompts.feedback.plan.subject", "Subject for a plan", "Fills {subject} in the intro."),
        line("prompts.feedback.reply.heading", "Heading for an agent reply"),
        line("prompts.feedback.reply.subject", "Subject for an agent reply"),
        line("prompts.feedback.file.heading", "Heading for a file or request", "{name}: the file name, or the review's title"),
        line("prompts.feedback.file.subject", "Subject for a file or request", "{path}: the file path, or the title in quotes · {name}"),
        line("prompts.feedback.doc.heading", "Heading for an agent's document", "A long answer or write-up the agent sent you to read. {name}: the file name, or its title"),
        line("prompts.feedback.doc.subject", "Subject for an agent's document", "{path}: the file path, or the title in quotes · {name}"),
      ] },
      { id: "parts", title: "Feedback sections", fields: [
        line("prompts.feedback.sections.on", "A comment", "{quote}: the start of the annotated text"),
        line("prompts.feedback.sections.decision", "A pick in a choice block", "{quote}: the question"),
        line("prompts.feedback.sections.remove", "A deletion"),
        line("prompts.feedback.sections.change", "A replacement"),
        line("prompts.feedback.sections.general", "Global comments, after the others"),
        line("prompts.feedback.sections.generalOnly", "Global comments, alone"),
      ] },
      { id: "notes", title: "Approve with notes", fields: [
        line("prompts.notes.plan.heading", "Heading for a plan"),
        text("prompts.notes.plan.intro", "Intro for a plan"),
        line("prompts.notes.other.heading", "Heading for anything else"),
        text("prompts.notes.other.intro", "Intro for anything else"),
      ] },
      { id: "pi", title: "pi plan mode", fields: [
        // pi's plan mode chooses between the light prompt and the full workflow.
        { path: "plan.prompting", label: "Plan prompting", control: "segmented", options: [
          option("minimal", "Minimal", "The read-only gate, write the plan file and call submit_plan."),
          option("full", "Full", "Adds sizing, scouts/reviewers, the template, .plans/ layout and workflow guidance (beads, branch, handoff, demo)."),
        ] },
        text("prompts.pi.planMode", "When plan mode starts", "{tool}: the submit tool (submit_plan)"),
        text("prompts.pi.planOff", "When plan mode ends"),
      ] },
      { id: "claude", title: "Claude plan mode", fields: [
        { path: "plan.claudeMode", label: "Mode after approval", control: "segmented",
          hint: "The permission mode Claude switches to when you approve its plan here.", options: [
            option("auto", "Auto", "Claude's auto mode."),
            option("acceptEdits", "Accept edits", "File edits are accepted without asking."),
            option("default", "Ask", "Claude's default mode: it asks before edits."),
            option("bypassPermissions", "Bypass", "Permission checks are skipped."),
          ] },
      ] },
    ] },
];

/** Every field, in the order drawn. @type {Field[]} */
export const FIELDS = TABS.flatMap((t) => t.sections.flatMap((s) => s.fields));
