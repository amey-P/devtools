// Runs the real view against a stand-in for Herdr: elements are recorded, not
// laid out, and exec, watches and timers are driven by the test.
import module from "node:module";

/** What the recorded views may call. Set by mount(). */
const host = (globalThis.beadsHost ??= {});

/** Records children, handlers and style calls. `new` makes it usable as a control's class. */
export function element(...args) {
  const node = { kids: [], handlers: {}, fields: { new: args } };
  const el = new Proxy(node, { get(target, key) {
    if (key in target || typeof key !== "string" || key === "then") return target[key];
    return (...args) => {
      if (key === "child" || key === "trigger" || key === "content") node.kids.push(args[0]);
      else if (key === "children") node.kids.push(...args[0]);
      else if (key === "when") { if (args[0]) args[1](el); }
      else if (key.startsWith("on_")) node.handlers[key] = args.at(-1);
      else node.fields[key] = args.length > 1 ? args : args[0] ?? true;
      return el;
    };
  } });
  return el;
}

/** @param {any} root @returns {any[]} */
export const flatten = (root) => [root, ...(root?.kids ?? []).flatMap(flatten)];
/** Every text drawn. @param {any} root @returns {string[]} */
export const texts = (root) => flatten(root).filter((n) => typeof n === "string");

const STUB = `
  const h = globalThis.beadsHost, el = h.element, control = { new: el };
  export class View {}
  export const div = el, svg = el, image = el, v_flex = el, h_flex = el, img = el;
  export const HoverCard = control, Popup = { new: (id, trigger) => el(id).child(trigger) }, Input = control, TextView = { markdown: el };
  export const Scrollbar = { vertical: el };
  export const ScrollHandle = { new: () => ({ scroll_to_item(i) { this.revealed = i; } }) };
  export const InputState = { new: () => ({ text: "", on(name, fn) { this["on_" + name] = fn; }, focus() {}, blur() {}, value() { return this.text; }, set_value(v) { this.text = v; } }) };
  const call = (name) => (...a) => globalThis.beadsHost[name](...a);
  export const props = call("props"), run = call("run"), exec = call("exec"), readTextFile = call("readTextFile"),
    watchFolder = call("watchFolder"), panes = call("panes"), terminals = call("terminals"), spaces = call("spaces"), focused = call("focused"),
    openOverlay = call("openOverlay"), closeOverlay = call("closeOverlay"), home = () => "/home/me",
    nextCommand = () => new Promise(() => {}), checking = () => false, theme = () => ({}), settings = () => ({ zoom: 1 }),
    window = () => ({ visible: true });
`;
host.element = element;

const hooks = module.registerHooks({
  resolve(id, context, next) {
    if (["gpui-kit", "gpui-base", "herdr"].includes(id)) return { url: "data:text/javascript," + encodeURIComponent(STUB), shortCircuit: true };
    return next(id, context);
  },
});
export const { default: Beads, forget } = await import("../main.js");
await import("../list.js");
hooks.deregister();

const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * A mounted view. `exec(argv, options)` answers every program.
 * @param {{ props?: any, exec: (argv: string[], options: any) => any, folder?: string }} setup
 */
export async function mount({ props = {}, exec, folder = "/repo", fresh = true }) {
  // Copies share what was last read, as in Herdr; a test starts without it.
  if (fresh) forget();
  const timers = [], watches = [], ran = [], overlays = [];
  const m = { folder, focus: true, timers, watches, ran, overlays, view: null, root: null, clipboard: "", closed: [], keyboard: null, panes: null };
  const cx = {
    focus_handle: () => ({ focus() { this.active = true; }, is_focused() { return !!this.active; } }),
    notify() {}, stop_propagation() {}, sleep: (ms) => new Promise((fn) => { timers.push({ ms, fn }); }),
    write_to_clipboard(s) { m.clipboard = s; }, read_from_clipboard: () => m.clipboard,
    timer: { every: (ms, fn) => timers.push({ ms, fn, every: true }), after: (ms, fn) => timers.push({ ms, fn }) },
    spawn: (fn) => { fn(cx); },
  };
  Object.assign(host, {
    props: () => props,
    run: (...a) => { ran.push(a); },
    exec: async (cmd, args, options) => exec([cmd, ...args], options),
    readTextFile: async () => null,
    watchFolder(dir) {
      let done;
      const w = new Promise((resolve) => { done = resolve; });
      watches.push({ dir, fire: done });
      return Object.assign(w, { cancel: () => done([]) });
    },
    terminals: () => [],
    panes: () => m.panes ?? [{ pane: "p1", tab: "t1", terminal: "t1", cwd: m.folder, program: null, status: null }],
    spaces: () => [{ id: "s1", active: true, folder: m.folder, machine: null, tabs: [{ id: "t1" }] }],
    focused: () => m.keyboard ?? ({ tab: "t1", pane: m.focus ? "p1" : null, cwd: m.focus ? m.folder : null }),
    openOverlay: (spec) => { overlays.push(spec); return "o1"; },
    closeOverlay: (id) => { m.closed.push(id); },
  });
  const view = m.view = new Beads();
  view.init(props, cx);
  return Object.assign(m, {
    cx,
    /** Lets every pending read finish, then draws. */
    async draw() {
      for (let i = 0; i < 40; i++) await tick();
      return (m.root = view.render(cx));
    },
    /** Runs the timers with this delay. @param {number} ms */
    fire(ms) {
      for (const t of [...timers]) if (t.ms === ms) { if (!t.every) timers.splice(timers.indexOf(t), 1); t.fn(cx); }
    },
    /** @param {string} id */
    get: (id) => flatten(m.root).find((n) => n?.fields?.id === id),
    texts: () => texts(m.root),
  });
}

const DAY = "2026-01-02T00:00:00Z";
/** One row of `bd list --json`. @param {string} id @param {Record<string, any>} [more] */
export const row = (id, more = {}) => ({ id, title: "Title of " + id, status: "open", priority: 2, issue_type: "task",
  created_at: DAY, updated_at: DAY, ...more });

/**
 * exec for one or more repos: folder → { beads, ready }, or null for a repo without beads.
 * @param {Record<string, { beads: any[], ready?: string[] } | null>} repos
 */
export function bd(repos) {
  const calls = [];
  const ok = (value) => ({ code: 0, stdout: typeof value === "string" ? value : JSON.stringify(value), stderr: "" });
  /** @param {string[]} argv @param {{ cwd: string }} options */
  const exec = async (argv, { cwd }) => {
    calls.push([...argv]);
    const root = Object.keys(repos).find((r) => cwd === r || cwd.startsWith(r + "/")), repo = repos[root];
    if (argv[0] === "git") {
      if (!root) return { code: 128, stdout: "", stderr: "fatal: not a git repository" };
      if (argv.includes("--show-toplevel")) return ok(root + "\n");
      if (argv.includes("rev-parse")) return ok(`false\ntrue\nfalse\n${root}/.git\n${root}/.git\n`);
      return ok("");
    }
    if (argv[1] === "--version") return ok("bd 1.3.4");
    if (argv[1] === "where") return repo ? ok({ path: root + "/.beads", prefix: "demo" })
      : { code: 1, stdout: JSON.stringify({ error: "no_beads_directory" }), stderr: "" };
    if (argv[1] === "ready") return ok((repo.ready ?? []).map((id) => ({ id })));
    const id = argv.includes("--id") && argv[argv.indexOf("--id") + 1];
    return ok(id ? repo.beads.filter((b) => b.id === id) : repo.beads);
  };
  return { exec, calls, count: (word) => calls.filter((c) => c.includes(word)).length };
}
