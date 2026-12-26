// A long review going wide in a pane, played by scripts/harness/lab.mjs in real frames, and by wide.test.mjs in Node:
//   node scripts/harness/lab.mjs herdr-peruse/mod --name peruse --still --scenario herdr-peruse/test/wide.scenario.js#stills
//   node scripts/harness/lab.mjs herdr-peruse/mod --name peruse --scenario herdr-peruse/test/wide.scenario.js#change
// A floating window goes wide by opening another, which the lab doesn't allow.
// No imports: the lab copies this file alone into its dev mod.
//   [ms from the start, name, (view, cx, files) => …]

const LINE = "The importer reads each file once, checks every row against the schema, and writes what it could not place to a separate table, so a bad row never stops the rest. ";
const section = (/** @type {number} */ n) => `## Part ${n}

${LINE.repeat(3)}

1. Read the files of part ${n}
2. ${LINE}

| Table | Rows | Owner |
|---|---|---|
| orders_${n} | ${n * 1200} | data |
| refunds_${n} | ${n * 90} | billing |

\`\`\`js
export const part${n} = (rows) => rows.filter((row) => row.part === ${n}).map((row) => ({ ...row, checked: true }));
\`\`\`

> ${LINE}
`;
export const LONG = `# Move the importer\n\n${LINE.repeat(2)}\n\n${Array.from({ length: 14 }, (_, i) => section(i + 1)).join("\n")}`;

/** @param {{ at: (path: string) => string, write: (path: string, value: unknown) => unknown }} files */
const seed = (files) => files.write("data/peruse/rv-wide/request.json", { id: "rv-wide", kind: "plan", mode: "decision", agent: "pi", terminal: "t-demo", target: "t-demo",
  title: "Move the importer", content: LONG, file: null, cwd: "/demo", session: "demo", version: 1, created: Date.now() - 300_000, space: "s-demo", tab: "tb-demo",
  parent: { app: "pi", space_name: "data", tab_name: "import", name: null }, place: "right" });
const agents = () => /** @type {unknown[]} */ ([]);

/** @typedef {any} Any */
const side = (/** @type {string} */ on) => (/** @type {Any} */ view, /** @type {Any} */ cx) => { view.reader.side = on; cx.notify(); };
const toggle = (/** @type {Any} */ view, /** @type {Any} */ cx) => view.reader.toggleWide(cx);
const to = (/** @type {number} */ block) => (/** @type {Any} */ view, /** @type {Any} */ cx) => { view.reader.docTarget = { block }; cx.notify(); };
const all = (/** @type {((view: Any, cx: Any) => void)[]} */ ...acts) => (/** @type {Any} */ view, /** @type {Any} */ cx) => { for (const act of acts) act(view, cx); };

/** The lab's stage is a window; this review is to act as in a pane. */
const inPane = (/** @type {Any} */ view) => { view.reader.floating = false; };
// gentle: it leaves the keyboard alone.
const common = { size: { width: 1200, height: 800 }, props: { id: "rv-wide", gentle: true }, seed, agents };
/** @typedef {import("../../scripts/harness/host.mjs").Step[]} Steps */
export const stills = { ...common, steps: /** @type {Steps} */ ([
  [0, "open", all(inPane, side("1"))],
  [1200, "normal-sidebar", () => {}],
  [2400, "normal", side("0")],
  [3600, "wide", toggle],
  [4800, "wide-sidebar", side("1")],
  // Further down: the same block stays at the top.
  [6000, "lower-normal-sidebar", all(toggle, to(50))],
  [7200, "lower-wide-sidebar", toggle],
  [8400, "lower-normal-again", toggle],
]) };
/** Without the sidebar, some way down the document. */
export const change = { ...common, steps: /** @type {Steps} */ ([
  [0, "open", all(inPane, side("0"))],
  [500, "lower", to(50)],
  [900, "widen", toggle],
  [1500, "narrow", toggle],
]) };
