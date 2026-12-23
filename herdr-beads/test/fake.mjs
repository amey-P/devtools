// A bd that can be written to, and a board opened on it.
import assert from "node:assert/strict";
import { mount, row } from "./host.mjs";
const { boardKey } = await import("../keys.js");

export const ok = (value) => ({ code: 0, stdout: typeof value === "string" ? value : JSON.stringify(value), stderr: "" });
export const no = (stderr) => ({ code: 1, stdout: "", stderr });

export const start = () => [
  row("demo-a", { status: "in_progress" }),
  row("demo-b", { priority: 1 }),
  row("demo-c", { dependencies: [{ type: "blocks", depends_on_id: "demo-a" }] }),
  row("demo-d"),
  row("demo-e", { issue_type: "epic", title: "Finished epic" }),
  row("demo-e.1", { status: "closed", parent: "demo-e", closed_at: "2026-01-03T00:00:00Z" }),
];

/** A made-up bd that keeps beads, one folder each, and fails the test when two commands overlap. */
export function fake(folders = { "/repo": start() }) {
  const io = { folders, writes: [], /** The machine of each command. */ on: [], /** Where the database of a folder is. */ paths: {}, running: 0, overlap: false, /** Answers the next write instead. */ answer: null, /** Runs before a write. */ hold: null, readFails: false };
  io.exec = async (argv, { cwd, on = null }) => {
    if (argv[0] === "git") return no("fatal: not a git repository");
    io.on.push(on);
    if (++io.running > 1) io.overlap = true;
    try {
      await new Promise((r) => setImmediate(r));
      return await io.bd(argv, folders[cwd], cwd);
    } finally { io.running--; }
  };
  io.bd = async (argv, beads, cwd) => {
    const [, verb, id] = argv;
    if (verb === "--version") return ok("bd 1.3.4");
    if (verb === "where") return ok({ path: io.paths[cwd] ?? cwd + "/.beads", prefix: "demo" });
    if (verb === "list" || verb === "ready") {
      if (io.readFails) return no("Error: database is locked");
      if (verb === "list") return ok(argv.includes("--id") ? beads.filter((b) => b.id === argv[argv.indexOf("--id") + 1]) : beads);
      const shut = new Set(beads.filter((b) => b.status === "closed").map((b) => b.id));
      return ok(beads.filter((b) => b.status === "open" && (b.dependencies ?? []).every((d) => shut.has(d.depends_on_id))).map((b) => ({ id: b.id })));
    }
    io.writes.push(argv);
    if (io.hold) await io.hold;
    if (io.answer) return io.answer();
    const bead = beads.find((b) => b.id === id);
    if (verb === "close") Object.assign(bead, { status: "closed", close_reason: argv[3].slice(9) });
    else if (verb === "reopen") Object.assign(bead, { status: "open" });
    else if (argv.includes("--claim")) bead.status = "in_progress";
    else bead.priority = Number(argv.at(-1));
    return ok("");
  };
  return io;
}

export async function open(io = fake(), { sel = "demo-a", folder = "/repo", ...more } = {}) {
  const m = await mount({ exec: io.exec, folder, props: { sel, overlay: "o1" }, ...more });
  await m.draw();
  m.view.size = { width: 1400, height: 900 };
  await m.draw();
  const drawn = m.get, whole = /^(claim|close-bead|close-confirm|close-cancel|reopen|paste|pri-\d)$/;
  /** The controls of the bead shown go by their short name. */
  m.get = (id) => drawn(whole.test(id) ? `${id}-${m.view.shown}` : id);
  /** Presses a key and draws nothing more than the board would at once. */
  m.key = (key, more = {}) => m.in(() => boardKey(m.view, { key, keystroke: key, key_char: key.length === 1 ? key : undefined, modifiers: {}, ...more }, m.cx));
  m.press = async (...keys) => { for (const k of keys) { m.key(k); await m.draw(); } };
  /** A click as Herdr delivers it: the press, then the click. */
  m.click = async (id) => {
    const el = m.get(id);
    assert.ok(el, "no " + id);
    m.in(() => { el.handlers.on_mouse_down?.({}, m.cx); el.handlers.on_click?.({}, m.cx); });
    await m.draw();
  };
  m.type = async (text) => { m.view.reason.type(text); await m.draw(); };
  m.has = (text) => m.texts().includes(text);
  m.off = (id) => !m.get(id).handlers.on_click;
  return m;
}
