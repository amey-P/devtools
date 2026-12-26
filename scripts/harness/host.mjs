// Runs a real Herdr mod in Node, against a stand-in for Herdr: elements are recorded instead of drawn, time only
// moves when the test says so, and files live in a temp folder. Needs Node 22.15+ (module.registerHooks).
//
//   const host = await load("herdr-peruse/mod");          // its own copy of the mod's modules
//   const copy = await host.open({ pill: true });         // a mounted view; copy.draw() is what is on show
//   await host.advance(500);                              // timers fire in order, promises settle, it redraws
//   await copy.click("pill-more");                        // press and click, bubbling to the elements around it
//   await copy.send("root", "on_size_change", { width: 60, height: 900 });   // any other event
//   host.moves                                            // what really animated: which value, from, to, when
//   host.close();
//
// It proves what a view draws and what input does. It can't prove layout, what lies on top of what, or that a
// builder method exists: `npm run typecheck`, `herdr-app check` and scripts/harness/lab.mjs are for those.
import { AsyncLocalStorage } from "node:async_hooks";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as nodeFs from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** @typedef {{ kind: "transition" | "spring" | "loop" | "spin" | "frames", prop?: string, policy?: any }} Moving */
/** What one element was built with. `styles`: every plain builder call by name, with its arguments.
 *  @typedef {{ tag: string, id: string | null, styles: Record<string, any[]>, moving: Moving[], kids: (Node | string)[],
 *    handlers: { event: string, button: string | null, fn: Function }[] }} Node */
/** @typedef {{ props: Record<string, any>, name: string | undefined, cx: any, view: any, tree: Node, dirty: boolean, gone: boolean,
 *    stopped: boolean, within: (fn: Function, ...a: any[]) => any, draw: () => Node, get: (id: string) => Node | undefined,
 *    text: (node?: Node) => string, click: (id: string, o?: { button?: string, count?: number, inert?: boolean }) => Promise<void>,
 *    send: (id: string, event: string, value?: any) => Promise<void>,
 *    key: (keystroke: string, o?: { held?: boolean }) => Promise<boolean>, close: () => void }} Copy */
/** A value that has motion on it and changed from one draw to the next, which is all Herdr animates.
 *  @typedef {{ id: string | null, prop: string, from: any, to: any, at: number, kind: string, policy: any }} Move */
/** A step of a scenario: when (ms from the start), its name, and what it does. The lab plays the same ones.
 *  @typedef {[ms: number, name: string, act: (view: any, cx: any, files: { at: (path: string) => string, write: (path: string, value: unknown) => unknown, remove: (path: string) => unknown }) => unknown]} Step */

/** @type {WeakMap<object, Node>} */
const nodes = new WeakMap();
/** Elements that are a child already: Herdr takes each once. @type {WeakSet<object>} */
const placed = new WeakSet();
/** @type {Map<string, any>} */
const hosts = new Map();
/** @type {any} */ (globalThis).__herdrHosts = hosts;
const MODULES = ["herdr", "gpui-kit", "gpui-base", "fs/promises"];
const MOTION = ["transition", "spring", "loop", "spin", "frames"];

/** @param {string} tag @param {any[]} [args] @returns {any} */
function element(tag, args = []) {
  /** @type {Node} */
  const node = { tag, id: null, styles: args.length ? { new: args } : {}, moving: [], kids: [], handlers: [] };
  // Like Herdr's, a builder changes in place and every call returns it.
  /** @type {any} */
  const el = new Proxy({}, { get(_t, name) {
    if (typeof name !== "string" || name === "then") return undefined;
    return (/** @type {any[]} */ ...a) => {
      if (name === "id") node.id = String(a[0]);
      else if (name === "child" || name === "trigger" || name === "content") add(node, a[0]);
      else if (name === "children") for (const kid of a[0]) add(node, kid);
      else if (name === "when") { return a[0] ? a[1](el) : el; }
      else if (name.startsWith("on_")) node.handlers.push({ event: name, button: a.length > 1 ? a[0] : null, fn: a.at(-1) });
      else if (MOTION.includes(name)) node.moving.push(typeof a[0] === "string" ? { kind: /** @type {any} */ (name), prop: a[0], policy: a[1] } : { kind: /** @type {any} */ (name), policy: a });
      else node.styles[name] = a.map((v) => (typeof v === "function" ? plain(v) : v));
      return el;
    };
  } });
  nodes.set(el, node);
  return el;
}
/** The styles a hover or active callback sets. @param {Function} fn */
const plain = (fn) => { try { const s = element("style"); fn(s); return nodes.get(s).styles; } catch { return "fn"; } };
/** @param {Node} node @param {any} kid */
function add(node, kid) {
  if (kid === null || kid === undefined) throw new TypeError(`${node.id ?? node.tag}: child(${kid})`); // Herdr refuses it too
  if (typeof kid === "function") kid = kid();
  if (placed.has(kid)) throw new TypeError(`${node.id ?? node.tag}: child() of an element that is already a child`);
  if (nodes.has(kid)) placed.add(kid);
  node.kids.push(nodes.get(kid) ?? String(kid));
}

/** Every node under (and including) `node`, with the nodes around it, outermost first.
 *  @param {Node} node @param {Node[]} [around] @returns {{ node: Node, around: Node[] }[]} */
export const walk = (node, around = []) => [{ node, around },
  ...node.kids.flatMap((k) => (typeof k === "string" ? [] : walk(k, [...around, node])))];

/** What each value with motion on it is in this draw, by the element's place: its ids, or its position where it has none.
 *  @param {Node} node @param {string} [place] @param {Map<string, Omit<Move, "from" | "at">>} [out] */
function targets(node, place = "", out = new Map()) {
  const s = node.styles, now = { opacity: s.opacity ?? [1], width: s.w ?? s.size, height: s.h ?? s.size, left: s.left, top: s.top };
  for (const { kind, prop, policy } of node.moving) {
    if (kind === "transition" || kind === "spring") out.set(`${place} ${prop}`, { id: node.id, prop: String(prop), to: now[/** @type {keyof typeof now} */ (prop)]?.[0], kind, policy });
  }
  node.kids.forEach((k, i) => typeof k === "string" || targets(k, `${place}/${k.id ?? i}`, out));
  return out;
}

/** A handler that only keeps a press from what is around it. @param {Function} fn */
const stops = (fn) => /^\([\w, ]*\) => (\{ )?cx\.stop_propagation\(\);?( \})?$/.test(String(fn));

/** A tree as plain data, to compare two versions of a mod: handlers by name, never by function. @param {Node} node @returns {any} */
export const snapshot = (node) => JSON.parse(JSON.stringify({ ...node, handlers: node.handlers.map((h) => `${h.event}:${h.button ?? ""}`),
  kids: node.kids.map((k) => (typeof k === "string" ? k : snapshot(k))) }, (_k, v) => (v && typeof v === "object" && nodes.has(v) ? snapshot(nodes.get(v)) : typeof v === "function" ? "fn" : v)));

/** A path, as the calls that drew it, in order. @param {any[]} first */
const path = (...first) => {
  const calls = [first];
  /** @type {any} */
  const it = new Proxy({}, { get: (_t, k) => (/** @type {any[]} */ ...a) => (k === "build" ? calls : (calls.push([k, ...a]), it)) });
  return it;
};

/** An object that takes any call: a text field, a scroll handle. @param {Record<string, any>} [known] @returns {any} */
const anything = (known = {}) => {
  /** @type {any} */
  const it = new Proxy(known, { get: (t, k) => (k in t ? t[/** @type {string} */ (k)] : k === "then" || typeof k !== "string" ? undefined : () => it) });
  return it;
};

registerHooks({
  resolve(id, context, next) {
    const host = /[?&]host=(\w+)/.exec(context.parentURL ?? "")?.[1];
    if (!host) return next(id, context);
    if (MODULES.includes(id)) return { url: `data:text/javascript,${encodeURIComponent(hosts.get(host).source(id))}`, shortCircuit: true };
    const found = next(id, context);
    return found.url.startsWith("file:") ? { ...found, url: `${found.url}?host=${host}` } : found;
  },
});

/** The names a mod imports from each of Herdr's modules. @param {string} dir */
function imported(dir) {
  /** @type {Record<string, Set<string>>} */
  const names = Object.fromEntries(MODULES.map((m) => [m, new Set()]));
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".js"))) {
    for (const [, list, from] of readFileSync(join(dir, f), "utf8").matchAll(/import\s*\{([^}]*)\}\s*from\s*"([^"]+)"/g)) {
      for (const n of list.split(",")) if (n.trim()) names[from]?.add(n.trim().split(/\s+as\s+/)[0]);
    }
  }
  return names;
}

let count = 0;
/** The one that is open: the clock and `window` are global. @type {{ close(): void } | null} */
let open = null;
/** Loads a mod, closing the one loaded before. `options`: layoutOptions(). `herdr`: replaces functions of the "herdr" module. `mounts`: which
 *  openOverlay() calls really open a copy (they are all recorded).
 *  @param {string} mod its folder
 *  @param {{ name?: string, options?: Record<string, boolean | string>, herdr?: Record<string, any>, mounts?: (spec: any) => boolean, now?: number }} [o] */
export async function load(mod, { name = basename(resolve(mod)), options = {}, herdr = {}, mounts = () => false, now = 1_800_000_000_000 } = {}) {
  open?.close();
  const dir = resolve(mod), key = `h${++count}`;
  const home = mkdtempSync(join(tmpdir(), "herdr-host-"));
  cpSync(dir, join(home, "mods", name), { recursive: true }); // a copy: mods write beside themselves
  const names = imported(dir);
  /** What the mod asked Herdr to do. @type {{ run: any[][], opened: any[], closed: string[], notes: any[], exec: any[][] }} */
  const did = { run: [], opened: [], closed: [], notes: [], exec: [] };
  /** @type {AsyncLocalStorage<any>} */
  const running = new AsyncLocalStorage();
  /** @type {Copy[]} */
  const copies = [];
  /** @type {Move[]} */
  const moves = [];
  /** @type {{ due: number, every: number, fn: Function, copy: any, seq: number }[]} */
  let timers = [];
  /** @type {{ dir: string, done: (paths: string[]) => void }[]} */
  let watches = [];
  /** The windows that are up, by key. @type {Map<string, { id: string, at: any }>} */
  const up = new Map();
  /** @param {string} id */
  const down = (id) => { for (const [k, w] of up) if (w.id === id) up.delete(k); };
  let busy = 0, seq = 0, overlays = 0;
  /** Where the person is. */
  const at = { space: "s1", tab: "t1", pane: "p1", terminal: "term1" };
  /** `keyboard`: the focus handle that has it (null: the person's pane). `deaf`: folder watchers haven't noticed yet.
   *  `skew`: how far the computer's clock has been set off (timers don't care).
   *  `onFile`: runs just before each file call the mod makes, to get in first or, with a promise, to hold it up. */
  const state = { onFile: /** @type {((call: string, path: string) => unknown) | null} */ (null), now, skew: 0, options, at, visible: true, deaf: false, keyboard: /** @type {any} */ (null), viewport: { width: 1400, height: 900 } };

  /** @param {string} path */
  const changed = (path) => { if (state.deaf) return; const hit = watches.filter((w) => path.startsWith(w.dir)); watches = watches.filter((w) => !hit.includes(w)); for (const w of hit) w.done([path]); };
  /** @template T @param {Promise<T>} p @returns {Promise<T>} */
  const track = (p) => { busy++; return p.finally(() => { busy--; }); };
  /** Herdr cancels what a closed copy still waits for. @template T @param {Promise<T>} p @returns {Promise<T>} */
  const kept = (p) => { const c = running.getStore(), never = new Promise(() => {}); return p.then((v) => (c?.gone ? never : v), (e) => { if (c?.gone) return never; throw e; }); };
  /** @type {Record<string, any>} */
  const raw = { exists: (/** @type {string} */ p) => track(nodeFs.access(p).then(() => true, () => false)) };
  for (const [k, fn] of Object.entries(nodeFs)) {
    if (typeof fn === "function") raw[k] = (/** @type {any[]} */ ...a) => {
      const go = () => track(/** @type {any} */ (fn)(...a)).then((v) => { if (/^(write|un|rm|re|mk)/.test(k) && !/^read/.test(k)) changed(String(a[0])); return v; });
      const held = state.onFile?.(k, String(a[0]));
      return held instanceof Promise ? held.then(go) : go(); // held up isn't busy: settle() goes on without it
    };
  }
  /** @type {Record<string, any>} */
  const files = Object.fromEntries(Object.entries(raw).map(([k, fn]) => [k, (/** @type {any[]} */ ...a) => kept(fn(...a))]));
  const none = () => /** @type {any[]} */ ([]);
  /** @type {Record<string, any>} */
  const api = {
    props: () => running.getStore()?.props ?? {}, appHome: () => home, home: () => home, checking: () => false,
    theme: () => new Proxy({}, { get: (_t, k) => (typeof k === "string" ? `#${[...k].reduce((h, c) => (h * 31 + c.charCodeAt(0)) & 0xffffff, 7).toString(16).padStart(6, "0")}` : undefined) }),
    settings: () => ({ zoom: 1, font_family: "Mono" }), layoutOptions: () => state.options, fonts: () => ["Mono"],
    focused: () => state.at, spaces: none, agents: none, panes: none, terminals: none, machines: none,
    window: () => ({ platform: "macos", visible: state.visible, active: true, fullscreen: false }),
    run: (/** @type {any[]} */ ...a) => { did.run.push(a); if (a[0] === "pane.focus") state.keyboard = null; },
    notify: (/** @type {any} */ n) => { did.notes.push(n); return "n"; },
    exec: async (/** @type {any[]} */ ...a) => { did.exec.push(a); return { code: 0, stdout: "", stderr: "" }; },
    nextCommand: () => /** @type {Promise<string>} */ (new Promise(() => {})), shared() {}, setShared() {}, setAgentOrder() {},
    readTextFile: (/** @type {string} */ p) => kept(track(nodeFs.readFile(p, "utf8")).catch(() => /** @type {any} */ (null))),
    writeTextFile: (/** @type {string} */ p, /** @type {string} */ text, /** @type {string | null} */ expected) => kept((async () => {
      if ((await track(nodeFs.readFile(p, "utf8")).catch(() => /** @type {any} */ (null))) !== expected) throw new Error("stale snapshot");
      await raw.writeFile(p, text, expected === null ? { flag: "wx" } : undefined);
    })()),
    watchFolder: (/** @type {string} */ d) => { let done = (/** @type {string[]} */ _p) => {}; const w = new Promise((r) => { done = r; }); watches.push({ dir: d, done }); return Object.assign(kept(w), { cancel() { done([]); } }); },
    openOverlay(/** @type {any} */ spec) {
      const id = `o${++overlays}`;
      if (up.has(spec.key)) spec = { ...spec, at: up.get(spec.key).at }; // it opens where the one it replaces was
      if (spec.key) up.set(spec.key, { id, at: spec.at });
      did.opened.push({ ...spec, id });
      if (mounts(spec)) { copies.find((c) => c.name && c.name === spec.key && !c.gone)?.close(); mount({ ...spec.props, overlay: id }, spec.key); }
      return id;
    },
    closeOverlay: (/** @type {string} */ id) => { did.closed.push(id); down(id); copies.find((c) => c.props.overlay === id && !c.gone)?.close(); },
    ...herdr,
  };
  /** What a name exported by one of Herdr's modules is. @param {string} module @param {string} n */
  const value = (module, n) => {
    if (module === "herdr") return api[n] ?? (() => { throw new Error(`the harness has no herdr.${n}: pass it in load(..., { herdr: { ${n} } })`); });
    if (n === "View") return class View {};
    if (n === "PathBuilder") return { fill: () => path("fill"), stroke: (/** @type {number} */ w) => path("stroke", w) };
    if (/(Handle|State)$/.test(n)) return { new: (/** @type {any} */ o) => { let text = o?.value ?? ""; return anything({ value: () => text, set_value: (/** @type {string} */ v) => { text = v; }, on() {}, focus() {}, blur() {}, release() {} }); } };
    return new Proxy(function () {}, { apply: (_t, _s, a) => element(n, a), get: (_t, k) => (k === "then" ? undefined : (/** @type {any[]} */ ...a) => element(`${n}.${String(k)}`, a)) });
  };
  /** @type {Record<string, any>} */
  const values = {};
  const host = {
    source(/** @type {string} */ module) {
      const list = module === "fs/promises" ? Object.keys(files) : [...names[module]];
      for (const n of list) values[`${module}/${n}`] ??= module === "fs/promises" ? files[n] : value(module, n);
      return `const v = globalThis.__herdrHosts.get("${key}").values;\n${list.map((n, i) => `const x${i} = v["${module}/${n}"]; export { x${i} as ${n} };`).join("\n")}`;
    },
    values,
  };
  hosts.set(key, host);

  const real = { now: Date.now, window: Object.getOwnPropertyDescriptor(globalThis, "window"), storage: Object.getOwnPropertyDescriptor(globalThis, "localStorage") };
  Date.now = () => state.now + state.skew;
  const stored = new Map();
  Object.defineProperty(globalThis, "window", { configurable: true, value: { viewport_size: () => state.viewport, paint_path: (/** @type {any[]} */ ...a) => element("path", a) } });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (/** @type {string} */ k) => stored.get(k) ?? null, setItem: (/** @type {string} */ k, /** @type {string} */ v) => stored.set(k, v), removeItem: (/** @type {string} */ k) => stored.delete(k) } });

  const { default: View } = await import(`${pathToFileURL(join(dir, "main.js")).href}?host=${key}`);
  /** @type {unknown[]} */
  const errors = [];

  /** Lets everything that can finish without time passing finish. */
  async function settle() {
    for (let quiet = 0; quiet < 4;) { await new Promise((r) => setImmediate(r)); quiet = busy ? 0 : quiet + 1; }
    for (const c of copies) if (c.dirty && !c.gone) c.draw();
    if (errors.length) throw errors.shift();
  }

  /** @param {Record<string, any>} props @param {string} [name] */
  function mount(props, name) {
    /** @param {Function} fn @param {any[]} a */
    const within = (fn, ...a) => running.run(copy, () => fn(...a));
    /** Calls `fn` with a context that is only good for the call, as a handler's is.
     *  @param {Function} fn @param {any[]} a */
    const brief = (fn, ...a) => {
      let over = false;
      const own = new Proxy(cx, { get: (t, k) => { if (over) throw new Error(`stale context: cx.${String(k)} after its call returned (cx.spawn's own lasts)`); return t[/** @type {keyof typeof cx} */ (k)]; } });
      try { return within(fn, ...a, own); } finally { over = true; }
    };
    let drawing = false;
    const cx = {
      notify() { if (drawing) throw new Error("cx.notify() while rendering"); copy.dirty = true; },
      stop_propagation() { copy.stopped = true; },
      focus_handle() {
        const h = { focus() { state.keyboard = h; }, is_focused: () => state.keyboard === h, release: () => true };
        return h;
      },
      spawn(/** @type {(cx: any) => any} */ fn) { if (!copy.gone) Promise.resolve(within(fn, cx)).catch((e) => errors.push(e)); },
      timer: {
        after: (/** @type {number} */ ms, /** @type {Function} */ fn) => timer(ms, 0, fn),
        every: (/** @type {number} */ ms, /** @type {Function} */ fn) => timer(ms, ms, fn),
      },
      write_to_clipboard() {},
    };
    /** @param {number} ms @param {number} every @param {Function} fn */
    const timer = (ms, every, fn) => { const t = { due: state.now + ms, every, fn, copy, seq: ++seq }; if (!copy.gone) timers.push(t); return { cancel() { timers = timers.filter((x) => x !== t); }, is_done: () => !timers.includes(t) }; };
    /** @type {ReturnType<typeof targets>} */
    let last = new Map();
    /** Sends an event to `path`, innermost first, until a handler stops it. @param {Node[]} path @param {string} event
     *  @param {any} e @param {string} [button] @returns {boolean} whether any did more than stop it */
    const fire = (path, event, e, button) => {
      let heard = false;
      copy.stopped = false;
      for (const node of path) {
        for (const h of node.handlers) if (h.event === event && (!button || h.button === null || h.button === button)) { heard ||= !stops(h.fn); brief(h.fn, e); }
        if (copy.stopped) break;
      }
      return heard;
    };
    /** The element with this id and those around it, innermost first. @param {string} id */
    const at = (id) => {
      if (copy.gone) throw new Error(`${id}: its window has closed`);
      const hit = walk(copy.tree).find((n) => n.node.id === id);
      if (!hit) throw new Error(`nothing drawn with id ${id}`);
      return [hit.node, ...[...hit.around].reverse()];
    };
    /** @type {Copy} */
    const copy = {
      props, name, cx, view: null, tree: null, dirty: true, gone: false, stopped: false, within,
      draw() {
        copy.dirty = false;
        drawing = true;
        try { copy.tree = nodes.get(brief((/** @type {any} */ own) => copy.view.render(own))); } finally { drawing = false; }
        if (!copy.tree) throw new TypeError("render() returned no element");
        const now = targets(copy.tree);
        for (const [place, move] of now) {
          const from = last.get(place)?.to;
          if (from !== undefined && move.to !== undefined && from !== move.to) moves.push({ ...move, from, at: state.now });
        }
        last = now;
        return copy.tree;
      },
      get: (id) => walk(copy.tree).find((n) => n.node.id === id)?.node,
      text: (node = copy.tree) => walk(node).flatMap((n) => n.node.kids.filter((k) => typeof k === "string")).join(" "),
      /** Presses and clicks an element. Something must take it, or with `inert`, nothing may: a test that expects
       *  nothing to happen has to say why. */
      async click(id, { button = "left", count: click_count = 1, inert = false } = {}) {
        const path = at(id), e = { button, click_count };
        for (const { node } of walk(copy.tree)) if (!path.includes(node)) fire([node], "on_mouse_down_out", e);
        const down = fire(path, "on_mouse_down", e, button), up = button === "left" && fire(path, "on_click", e, button);
        if ((down || up) === inert) throw new Error(inert ? `${id} takes a ${button} click` : `nothing takes a ${button} click on ${id} (if that is the point: { inert: true })`);
        await settle();
      },
      /** Any other event: a size ({ width, height }), a hover (true or false), a wheel or a pointer event. The first
       *  two are the element's own; the rest reach those around it too. */
      async send(id, event, value) {
        const path = at(id);
        if (!fire(/size_change|hover/.test(event) ? path.slice(0, 1) : path, event, value, value?.button)) throw new Error(`nothing takes ${event} on ${id}`);
        await settle();
      },
      /** A key, if the copy has the keyboard (false: it went to the person's pane). */
      async key(keystroke, { held = false } = {}) {
        const owner = !copy.gone && walk(copy.tree).find((n) => state.keyboard && n.node.styles.track_focus?.[0] === state.keyboard)?.node;
        for (const h of owner ? owner.handlers : []) if (h.event === "on_key_down") brief(h.fn, { key: keystroke, keystroke, is_held: held });
        await settle();
        return !!owner;
      },
      /** Its window goes, and with it its timers and all it waits for. */
      close() { if (copy.gone) return; copy.gone = true; down(props.overlay); brief((/** @type {any} */ own) => copy.view.close?.(own)); timers = timers.filter((t) => t.copy !== copy); },
    };
    copies.push(copy);
    copy.view = within(() => new View());
    brief((/** @type {any} */ own) => copy.view.init(props, own));
    return copy;
  }

  const self = {
    dir, home, did, state, copies, settle,
    /** All that has animated so far (loops are in moving()). */
    moves,
    /** The newest copy still open. */
    get copy() { return copies.filter((c) => !c.gone).at(-1); },
    /** @param {Record<string, any>} [props] @param {string} [name] its window's key */
    async open(props = {}, name) { const c = mount({ overlay: `o${++overlays}`, ...props }, name); if (name) up.set(name, { id: c.props.overlay, at: undefined }); await settle(); return c; },
    /** Moves the clock, firing what falls due in order. @param {number} ms */
    async advance(ms) {
      const end = state.now + ms;
      for (;;) {
        await settle();
        const next = timers.filter((t) => t.due <= end).sort((a, b) => a.due - b.due || a.seq - b.seq)[0];
        if (!next) break;
        state.now = Math.max(state.now, next.due);
        if (next.every) next.due = state.now + next.every; else timers = timers.filter((t) => t !== next);
        next.copy.within(next.fn, next.copy.cx);
      }
      state.now = end;
      await settle();
    },
    /** Where a path under Herdr's home is: what a scenario puts in a file that points at another. @param {string} path */
    at: (path) => join(home, path),
    /** Writes a file under Herdr's home (objects as JSON) and wakes whoever watches it.
     *  @param {string} path @param {unknown} v */
    write(path, v) { const p = join(home, path); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, typeof v === "string" ? v : JSON.stringify(v)); changed(p); },
    /** @param {string} path */
    remove(path) { const p = join(home, path); rmSync(p, { recursive: true, force: true }); changed(p); },
    /** Its text, or null. @param {string} path @returns {string | null} */
    read(path) { try { return readFileSync(join(home, path), "utf8"); } catch { return null; } },
    /** The motion on everything on screen, whether or not it has changed. */
    moving: () => copies.filter((c) => !c.gone && c.tree).flatMap((c) => walk(c.tree).flatMap(({ node }) => node.moving.map((m) => ({ id: node.id, ...m })))),
    /** Plays a scenario; `seen` gets each step's name once it has settled and again just before the next.
     *  @param {Step[]} steps @param {(name: string) => void} [seen] @param {number} [tail] ms after the last step */
    async play(steps, seen = () => {}, tail = 1000) {
      const t0 = state.now;
      for (const [i, [ms, name, act]] of steps.entries()) {
        await self.advance(t0 + ms - state.now);
        const c = self.copy;
        await c?.within(act, c.view, c.cx, self);
        await settle();
        seen(name);
        await self.advance(20);
        seen(`${name}+20`);
        await self.advance((steps[i + 1]?.[0] ?? ms + tail) - (state.now - t0) - 1);
        seen(`${name}, settled`);
      }
    },
    close() {
      if (open !== self) return;
      open = null;
      for (const c of copies) c.close();
      hosts.delete(key);
      Date.now = real.now;
      for (const [k, d] of /** @type {const} */ ([["window", real.window], ["localStorage", real.storage]])) { if (d) Object.defineProperty(globalThis, k, d); else delete /** @type {any} */ (globalThis)[k]; }
      rmSync(home, { recursive: true, force: true });
    },
  };
  open = self;
  return self;
}
