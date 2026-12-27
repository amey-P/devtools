// The review view on fixed files, in the test host: shared by trees.test.mjs and reader.test.mjs.
import { fileURLToPath } from "node:url";
import { load, walk } from "../../scripts/harness/host.mjs";

export const MOD = process.env.HARNESS_MOD ?? fileURLToPath(new URL("../mod", import.meta.url));
const MIN = 60_000;
export const PLAN = `# Move search

Keep the old index until the new one is **checked**. See [notes](notes.md).

## Steps

1. Build the index
   - One shard at a time
2. Switch the readers

| Part | Owner |
|---|---|
| Index | data |

> It must not go down.

\`\`\`js
const a = 1;
\`\`\`

\`\`\`choice
When do we switch?
- Now: at once
- Later
\`\`\`

\`\`\`choice multi
Which checks?
- Errors
- Speed
\`\`\`

---

Done.
`;
export const QS = [
  { question: "Which database?", header: "DB", options: [{ label: "Postgres", description: "Run already.", preview: "**One** thing" }, { label: "SQLite" }] },
  { question: "Which checks?", multiSelect: true, options: [{ label: "Errors" }, { label: "Speed" }] },
];
export const ago = (min) => 1_800_000_000_000 - min * MIN;
/** One of each note on PLAN, one whose text is gone, and one on a linked page. */
export const notes = (host) => [
  { id: "n1", block: 1, type: "comment", quote: "old index", text: "Which one?", created: ago(9) },
  { id: "n2", block: 1, type: "comment", quote: "Keep the old index until the new one is **checked**. See [notes](notes.md).", text: "All of it.", created: ago(8) },
  { id: "n3", block: 3, type: "delete", quote: "1. Build the index", text: "", created: ago(7) },
  { id: "n4", block: 5, type: "replace", quote: "2. Switch the readers", text: "2. Switch *half* the readers", created: ago(6) },
  { id: "n5", block: 7, type: "replace", quote: "not go", text: "never go", created: ago(5) },
  { id: "n6", block: null, type: "general", text: "Too fast.", created: ago(4) },
  { id: "n7", block: null, type: "comment", quote: "Text that has gone", text: "Still sent.", stale: true, created: ago(3) },
  { id: "n8", block: 9, type: "choice", quote: "", question: "When do we switch?", picked: ["Later"], text: "Later", created: ago(2) },
  { id: "n9", block: 1, type: "comment", quote: "A linked page.", text: "From there.", file: host.at("docs/notes.md"), created: ago(1) },
];
export const AGENT = { address: "term1", program: { name: "Pi", icon: "pi.svg", tint: true, color: "#123456" }, status: "idle", focused: true, seq: 2,
  pane: "p1", tab: "t1", tab_name: "export", space: "s1", space_name: "studio", title: "Working on search" };

/** Opens a review. `req`: over a plan's request.json (null: none; `props` says what to show). `files`: beside it, or a
 *  function of the host. `width`: the window's.
 *  It is a split unless `props` make it float. `name`: its window's key; `options`, `mounts`: host.mjs load(). */
export async function openReader({ req = {}, files = {}, props = {}, agents = [AGENT], width = 1200, wait = 600, herdr = {}, options, mounts, name, before } = {}) {
  const host = await load(MOD, { name: "peruse", options, mounts, herdr: { agents: () => agents, ...herdr } });
  const dir = "data/peruse/rv-a";
  host.write("docs/notes.md", "# Notes\n\nA linked page.\n");
  host.write("docs/plan.md", PLAN);
  before?.(host);
  for (const [name, v] of Object.entries(typeof files === "function" ? files(host) : files)) host.write(`${dir}/${name}`, v);
  if (req) {
    const more = typeof req === "function" ? req(host) : req;
    host.write(`${dir}/request.json`, { id: "rv-a", kind: "plan", mode: "decision", agent: "pi", terminal: "term1", target: null, title: "Move search",
      content: PLAN, file: null, cwd: host.at("docs"), session: "s", version: 2, created: ago(32), space: "s1", tab: "t1", parent: { app: "pi", space_name: "studio", tab_name: "export", name: null }, ...more });
  }
  const own = typeof props === "function" ? props(host) : props;
  const copy = await host.open({ overlay: null, ...(req ? { id: "rv-a" } : {}), ...own }, name);
  if (width && copy.get("review")?.handlers.some((h) => h.event === "on_size_change")) await copy.send("review", "on_size_change", { width, height: 800 });
  await host.advance(wait);
  return { host, copy, read: (name) => { const s = host.read(`${dir}/${name}`); return s === null ? null : JSON.parse(s); },
    /** Everything with this id or tag. */
    all: (what) => walk(copy.tree).map((n) => n.node).filter((n) => n.tag === what || n.id === what),
    /** Calls a TextView's link handler. @param {string} id @param {string} url */
    async link(id, url) {
      const tv = walk(copy.tree).map((n) => n.node).find((n) => n.tag.startsWith("TextView") && n.styles.new[0] === id);
      copy.within(tv.handlers.find((h) => h.event === "on_link_click").fn, url, copy.cx);
      await host.advance(200);
    },
  };
}
