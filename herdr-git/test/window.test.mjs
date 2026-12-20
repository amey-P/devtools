// Run the real view against fixture Git. Record the element tree and dispatch input
// without loading Herdr or driving the user's window. Layout stays a native check.
import { test } from "node:test";
import assert from "node:assert/strict";
import module from "node:module";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";

const fx = process.env.HERDR_GIT_SCAN_FIXTURES;
const skip = !fx ? "set HERDR_GIT_SCAN_FIXTURES" : !module.registerHooks && "requires Node module hooks";

function element() {
  const node = { kids: [], handlers: {}, fields: {} };
  const el = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === "child") node.kids.push(args[0]);
      else if (key === "children") node.kids.push(...args[0]);
      else if (key === "when") { if (args[0]) args[1](el); }
      else if (key.startsWith("on_")) node.handlers[key] = args.at(-1);
      else node.fields[key] = args[0] ?? true;
      return el;
    };
  } });
  return el;
}

function flatten(root) {
  return [root, ...((root?.kids ?? []).flatMap(flatten))];
}

async function mount(folder, sidebar = false) {
  const tasks = [], calls = [], commands = [];
  const cx = {
    focus_handle: () => ({ focus() {} }), notify() {}, stop_propagation() {},
    timer: { every() {}, after() {} },
    spawn(fn) {
      const promise = fn(cx);
      // Command and watch subscriptions are intentionally long-lived.
      if (!subscribing) tasks.push(promise);
      subscribing = false;
    },
  };
  let subscribing = false;
  const subscribe = () => { subscribing = true; return new Promise(() => {}); };
  const handle = { new: () => ({ scroll_to_item(i) { this.revealed = i; } }) };
  const host = {
    element, handle, subscribe, props: () => ({ folder, sidebar }),
    run: (...args) => commands.push(args),
    exec(cmd, args, { cwd }) {
      calls.push(args);
      return new Promise(resolve => execFile(cmd, args, { cwd }, (e, stdout, stderr) =>
        resolve({ code: e?.code ?? 0, stdout, stderr })));
    },
    readTextFile: path => readFile(path, "utf8").catch(e => {
      if (e.code === "ENOENT" || e.code === "ENOTDIR") return null;
      throw e;
    }),
  };
  globalThis.gitTestHost = host;
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null, setItem() {} }, configurable: true });
  const stub = `
    export class View {}
    export const { element: div, element: svg, element: h_flex, element: v_flex, element: image,
      element: v_virtual_list, handle: ScrollHandle, handle: VirtualListScrollHandle } = globalThis.gitTestHost;
    export const Scrollbar = { vertical: div }, HoverCard = { new: div }, PathBuilder = {};
    export const props = () => globalThis.gitTestHost.props(), run = (...a) => globalThis.gitTestHost.run(...a),
      exec = (...a) => globalThis.gitTestHost.exec(...a), readTextFile = (...a) => globalThis.gitTestHost.readTextFile(...a),
      nextCommand = () => globalThis.gitTestHost.subscribe(), watchFolder = nextCommand,
      spaces = () => [], panes = () => [], focused = () => null, checking = () => false,
      theme = () => ({}), settings = theme, window = theme;
  `;
  const hooks = module.registerHooks({
    resolve(id, context, next) {
      if (["gpui-kit", "gpui-base", "herdr"].includes(id)) {
        return { url: "data:text/javascript," + encodeURIComponent(stub), shortCircuit: true };
      }
      return next(id, context);
    }
  });
  const { default: Git } = await import("../main.js");
  hooks.deregister();
  const view = new Git();
  view.init({}, cx);
  let root;
  const draw = async () => {
    while (tasks.length) await Promise.all(tasks.splice(0));
    root = view.render(cx);
  };
  await draw();
  const nodes = () => flatten(root);
  const get = id => {
    const hit = nodes().find(n => n?.fields?.id === id);
    assert.ok(hit, "Expected " + id + " in " + nodes().filter(n => typeof n === "string").join(" "));
    return hit;
  };
  return {
    get, nodes, calls, commands,
    async key(key) { root.handlers.on_key_down({ key }, cx); await draw(); },
    async click(id) { get(id).handlers.on_click({}, cx); await draw(); },
    async resize(width) { root.handlers.on_size_change({ width, height: 720 }, cx); await draw(); },
  };
}

test("the 17 visible rows are exactly the keyboard sequence, with disclosure, conflict drill and Back", { skip }, async () => {
  const ui = await mount(fx + "/scan-17/base");
  await ui.resize(780);
  const rows = () => ui.nodes().filter(n => n?.fields?.id?.startsWith("row-"));
  const ids = rows().map(n => n.fields.id);
  assert.equal(ids.length, 17);
  assert.equal(rows()[0].fields.h, 35);
  const handle = ui.get("ov-list").fields.track_scroll;
  await ui.resize(520);
  assert.equal(rows()[0].fields.h, 62);
  for (let i = 1; i < ids.length; i++) {
    await ui.key("j");
    assert.equal(handle.revealed, i);
    assert.equal(rows().find(n => n.fields.border_1)?.fields.id, ids[i]);
  }
  await ui.key("k");
  await ui.key("space");
  assert.ok(ui.nodes().includes(ids[15].slice(4)));
  await ui.key("enter");
  await ui.key("escape");
  assert.equal(ui.get("ov-list").fields.track_scroll, handle);
  assert.equal(rows().find(n => n.fields.border_1)?.fields.id, ids[15]);
  await ui.click("conflicts-" + fx + "/scan-17/task2");
  assert.equal(ui.get("git-status-list").fields.track_scroll.revealed, 0);
  assert.ok(ui.nodes().includes("conflict.txt"));
  await ui.click("git-back");
  assert.ok(ui.nodes().includes("Base plan/serve ▾"));
  await ui.click("filter-true");
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].fields.id, ids[0]);
});

test("preview loads once on demand, survives refresh, and opens the exact commit or range", { skip }, async () => {
  const root = fx + "/scan-2";
  const ui = await mount(root + "/base");
  const previews = () => ui.calls.filter(c => c.includes("--format=%H%x1f%ct%x1f%s"));
  await ui.key("r");
  assert.equal(previews().length, 0);
  await ui.click("ahead-" + root + "/task1");
  assert.equal(previews().length, 1);
  const range = previews()[0].at(-2);
  assert.match(range, /^[a-f0-9]{40}\.\.[a-f0-9]{40}$/);
  await ui.key("r");
  await ui.key("space");
  await ui.key("space");
  assert.equal(previews().length, 1);
  const subjects = ui.nodes().filter(n => n?.fields?.id?.startsWith("subject-"));
  assert.equal(subjects.length, 3);
  const id = subjects[1].fields.id;
  await ui.click(id);
  assert.ok(ui.calls.some(c => c.includes("show") && c.includes(id.slice(8)) && c.includes("--numstat")));
  assert.ok(ui.get("git-detail"));
  await ui.key("escape");
  await ui.key("escape");
  await ui.click("all-" + root + "/task1");
  assert.ok(ui.calls.some(c => c.includes("400") && c.includes(range)));
  assert.ok(ui.nodes().includes("Ahead of plan/serve"));
});
