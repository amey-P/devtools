// Runs the real view against a stand-in for Herdr: elements are recorded, not
// laid out, and exec, watches and timers are driven by the test.
import module from "node:module";
import { AsyncLocalStorage } from "node:async_hooks";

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
  export const InputState = { new: () => h.input() };
  const call = (name) => (...a) => globalThis.beadsHost[name](...a);
  export const props = call("props"), run = call("run"), exec = call("exec"), readTextFile = call("readTextFile"),
    watchFolder = call("watchFolder"), panes = call("panes"), terminals = call("terminals"), spaces = call("spaces"), focused = call("focused"),
    openOverlay = call("openOverlay"), closeOverlay = call("closeOverlay"), home = () => "/home/me",
    nextCommand = () => new Promise(() => {}), checking = () => false, theme = () => ({}), settings = () => ({ zoom: 1 }),
    window = call("window"), layoutOptions = call("layoutOptions"), notify = call("notify");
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

/** The copy whose code is running, kept across awaits. */
const running = new AsyncLocalStorage();
/** @type {any} */
let latest = null;
const me = () => running.getStore() ?? latest;
const pend = () => new Promise(() => {});
/** What Herdr does to the tasks of a closed copy: nothing they wait for ever comes. */
const kept = (m, promise) => promise.then((v) => (m.gone ? pend() : v), (e) => (m.gone ? pend() : Promise.reject(e)));

/** A text field. As in Herdr, focus, blur and a set text fire their events, a moment later. */
host.input = () => {
  const m = me(), on = {};
  const fire = (name) => queueMicrotask(() => { if (!m.gone) m.in(() => on[name]?.({}, m.cx)); });
  return {
    text: "", on(name, fn) { on[name] = fn; }, value() { return this.text; },
    set_value(v) { if (v !== this.text) { this.text = v; fire("change"); } },
    focus() { m.keys(this); }, blur() { if (m.owner === this) m.keys(null); },
    got() { fire("focus"); }, lost() { fire("blur"); },
    /** What a person types. */
    type(v) { this.text = v; m.in(() => on.change?.({}, m.cx)); },
  };
};
Object.assign(host, {
  props: () => me().props,
  run: (...a) => { me().ran.push(a); },
  exec(cmd, args, options) {
    const m = me();
    if (m.gone) m.late.push([cmd, ...args]);
    return kept(m, (async () => m.exec([cmd, ...args], options))());
  },
  readTextFile: async () => null,
  watchFolder(dir) {
    let done;
    const w = new Promise((resolve) => { done = resolve; });
    me().watches.push({ dir, fire: done });
    return Object.assign(w, { cancel: () => done([]) });
  },
  terminals: () => [],
  panes: () => me().panes ?? [{ pane: "p1", tab: "t1", terminal: me().address, cwd: me().folder, program: null, status: null, focused: true }],
  spaces: () => me().spaces ?? [{ id: "s1", active: true, folder: me().folder, machine: me().machine, tabs: [{ id: "t1" }] }],
  /** `keyboard` may be a function, for one that depends on what has the keyboard now. */
  focused: () => (typeof me().keyboard === "function" ? me().keyboard(me()) : me().keyboard) ?? (me().focus ? { tab: "t1", pane: "p1", terminal: me().address, cwd: me().folder } : { tab: "t1", pane: null, terminal: null, cwd: null }),
  window: () => ({ visible: me().visible }),
  layoutOptions: () => me()?.options ?? {},
  notify: (n) => { me().notes.push(n); return "n1"; },
  openOverlay: (spec) => { me().overlays.push(spec); return "o1"; },
  closeOverlay: (id) => { me().closed.push(id); },
});

/**
 * A mounted view. `exec(argv, options)` answers every program. Several can be
 * mounted at once; each keeps its own props, terminal and window.
 * @param {{ props?: any, exec: (argv: string[], options: any) => any, folder?: string, fresh?: boolean, machine?: string | null, more?: any }} setup
 */
export async function mount({ props = {}, exec, folder = "/repo", fresh = true, machine = null, more = {} }) {
  // Copies share what was last read, as in Herdr; a test starts without it.
  if (fresh) forget();
  const m = latest = { props, exec, folder, machine, address: (machine ? machine + "/" : "") + "t1", focus: true, visible: true, options: {}, spaces: null, panes: null, keyboard: null,
    timers: [], watches: [], ran: [], overlays: [], notes: [], closed: [], /** Commands started after the copy closed. */ late: [],
    gone: false, clipboard: "", view: null, root: null, /** The field or handle with the keyboard. */ owner: null, ...more };
  m.in = (fn) => running.run(m, fn);
  m.keys = (to) => { if (m.owner === to) return; const before = m.owner; m.owner = to; before?.lost?.(); to?.got?.(); };
  const cx = m.cx = {
    focus_handle: () => { const handle = { focus() { m.keys(handle); }, is_focused: () => m.owner === handle }; return (m.handle = handle); },
    notify() {}, stop_propagation() {}, sleep: (ms) => kept(m, new Promise((fn) => { m.timers.push({ ms, fn }); })),
    write_to_clipboard(s) { m.clipboard = s; }, read_from_clipboard: () => m.clipboard,
    timer: { every: (ms, fn) => m.timers.push({ ms, fn, every: true }), after: (ms, fn) => m.timers.push({ ms, fn }) },
    spawn: (fn) => { m.in(() => { fn(cx); }); },
  };
  const view = m.view = m.in(() => new Beads());
  m.in(() => view.init(props, cx));
  return Object.assign(m, {
    /** Lets every pending read finish, then draws. */
    async draw() {
      for (let i = 0; i < 40; i++) await tick();
      return m.gone ? m.root : (m.root = m.in(() => view.render(cx)));
    },
    /** Runs the timers with this delay. @param {number} ms */
    fire(ms) {
      for (const t of [...m.timers]) if (t.ms === ms) { if (!t.every) m.timers.splice(m.timers.indexOf(t), 1); m.in(() => t.fn(cx)); }
    },
    /** The copy goes, as when its window closes. */
    close() { m.in(() => view.close()); m.gone = true; },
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
