// Run the real view against fixture Git. Record the element tree and dispatch input
// without loading Herdr or driving the user's window. Layout stays a native check.
import { test } from "node:test";
import assert from "node:assert/strict";
import module from "node:module";
import { execFile, execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const fx = process.env.HERDR_GIT_SCAN_FIXTURES;
const skip = !fx ? "set HERDR_GIT_SCAN_FIXTURES" : !module.registerHooks && "requires Node module hooks";

function element() {
  const node = { kids: [], handlers: {}, fields: {} };
  const el = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    return (...args) => {
      if (key === "child") node.kids.push(args[0]);
      else if (key === "trigger") node.kids.push(args[0]);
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

// `folder` is the focused terminal's; `extra` are the props the window is opened with.
async function mount(folder, sidebar = false, override = () => null, extra = {}) {
  const tasks = [], calls = [], commands = [];
  const cx = {
    focus_handle: () => ({ focus() { this.active = true; }, is_focused() { return !!this.active; } }), notify() {}, stop_propagation() {},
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
    element, handle, subscribe, props: () => ({ sidebar, ...extra }), focused: () => ({ tab: "t", cwd: folder }),
    run: (...args) => commands.push(args),
    exec(cmd, args, { cwd }) {
      calls.push(args);
      const response = override(args);
      if (response != null) return Promise.resolve({ code: 0, stdout: response, stderr: "" });
      return new Promise(resolve => execFile(cmd, args, { cwd }, (e, stdout, stderr) =>
        resolve({ code: e?.code ?? 0, stdout, stderr })));
    },
    readTextFile: path => readFile(path, "utf8").catch(e => {
      if (e.code === "ENOENT" || e.code === "ENOTDIR") return null;
      throw e;
    }),
  };
  globalThis.gitTestHost = host;
  globalThis.window = { paint_path: element };
  Object.defineProperty(globalThis, "localStorage", { value: { getItem: () => null, setItem() {} }, configurable: true });
  const stub = `
    export class View {}
    export const { element: div, element: svg, element: h_flex, element: v_flex, element: image,
      handle: ScrollHandle, handle: VirtualListScrollHandle } = globalThis.gitTestHost;
    export const Scrollbar = { vertical: div }, HoverCard = { new: div }, Popup = { new: (_, trigger) => div().child(trigger) },
      PathBuilder = { stroke: div };
    export const v_virtual_list = (_, length, height, key, draw) =>
      div().children(draw({ start: 0, end: Math.min(12, length) }));
    export const props = () => globalThis.gitTestHost.props(), run = (...a) => globalThis.gitTestHost.run(...a),
      exec = (...a) => globalThis.gitTestHost.exec(...a), readTextFile = (...a) => globalThis.gitTestHost.readTextFile(...a),
      nextCommand = () => globalThis.gitTestHost.subscribe(), watchFolder = nextCommand,
      spaces = () => [], panes = () => [], focused = () => globalThis.gitTestHost.focused(), checking = () => false,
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
    async focus(id) { get(id).fields.track_focus.focus(); await draw(); },
    async key(key) { root.handlers.on_key_down({ key }, cx); await draw(); },
    async click(id) { get(id).handlers.on_click({}, cx); await draw(); },
    async step(dir) { view.step(dir, cx); await draw(); },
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

test("strip names checkout, exact count and base, with the shortcut above files and recent history", { skip }, async () => {
  const ui = await mount(fx + "/scan-2/task1", true);
  const strip = flatten(ui.get("git-strip"));
  assert.ok(strip.includes("plan/serve-P1"));
  assert.ok(strip.includes("2 changed"));
  assert.ok(strip.some(s => typeof s === "string" && s.includes("Base plan/serve") && s.includes("ahead")));
  await ui.click("git-strip");
  const ids = ui.nodes().map(n => n?.fields?.id).filter(Boolean);
  assert.ok(ids.indexOf("worktrees") >= 0 && ids.indexOf("worktrees") < ids.indexOf("git-status-list"));
  const recent = () => ui.nodes().filter(n => n?.fields?.id?.startsWith("recent-"));
  assert.equal(recent().length, 3);
  await ui.click("more-recent");
  assert.equal(recent().length, 6);
  await ui.click("worktrees");
  assert.deepEqual(ui.commands.at(-1), ["mod.open", { name: "git" }]);
});

test("narrow rail has a single conflict mark and reveals the strip on keyboard focus", { skip }, async () => {
  const ui = await mount(fx + "/scan-12/task2", true);
  await ui.resize(159);
  assert.deepEqual(flatten(ui.get("git-rail")).filter(v => typeof v === "string"), ["!1"]);
  await ui.focus("git-rail");
  const card = ui.nodes().find(n => n?.fields?.content)?.fields.content;
  assert.ok(flatten(card).includes("1 conflict"));
  assert.ok(flatten(card).some(n => n?.fields?.id === "worktrees"));
  await ui.click("git-rail");
  assert.deepEqual(ui.commands.at(-1), ["mod.open", { name: "git" }]);
});

test("single checkout hides empty repo details, shows one WIP path and labels merge stats", { skip }, async () => {
  const ui = await mount(fx + "/scan-1/base");
  assert.ok(!ui.nodes().some(n => n?.fields?.id === "repo-details"));
  assert.ok(flatten(ui.get("c-wip")).includes("1 changed"));
  const merge = ui.nodes().find(n => n?.fields?.id?.startsWith("c-") &&
    flatten(n).some(v => typeof v === "string" && v.startsWith("Merge ")));
  assert.ok(merge);
  for (let i = 0; i < 12; i++) {
    await ui.key("j");
    if (ui.calls.some(c => c.includes("--numstat") && c.includes(merge.fields.id.slice(2)))) break;
  }
  assert.ok(ui.nodes().includes("Compared with first parent"));
});

test("a local base choice survives drill and Back without changing Git config", { skip }, async () => {
  const folder = fx + "/scan-2";
  const ui = await mount(folder + "/base");
  await ui.click("base-picker");
  const pick = ui.nodes().find(n => n?.fields?.id?.match(/^base-\d+$/) && n.kids.includes("main"));
  await ui.click(pick.fields.id);
  await ui.click("row-" + folder + "/task1");
  assert.ok(ui.nodes().some(v => typeof v === "string" && v.includes("Base main")));
  await ui.key("escape");
  assert.ok(ui.nodes().includes("Base main ▾"));
  assert.ok(ui.calls.filter(c => c.includes("config")).every(c => c.includes("--get")));
});

test("only nonzero upstream divergence opens remote history, and only on demand", { skip }, async () => {
  let behind = 0;
  const folder = fx + "/scan-1/base";
  const oid = execFileSync("git", ["rev-parse", "HEAD"], { cwd: folder, encoding: "utf8" }).trim();
  const override = args => {
    if (args.includes("status")) return `# branch.head plan/serve\0# branch.oid ${oid}\0# branch.upstream origin/task\0# branch.ab +0 -${behind}\0`;
    if (args.includes("HEAD..@{u}")) return "abc1234\x1fAda\x1fada@example.com\x1f100\x1fIncoming subject";
  };
  const ui = await mount(folder, true, override);
  await ui.click("git-strip");
  assert.ok(!ui.nodes().some(n => n?.fields?.id === "remote-details"));
  behind = 1;
  await ui.key("r");
  assert.ok(!ui.calls.some(c => c.includes("HEAD..@{u}")));
  await ui.click("remote-details");
  assert.ok(ui.nodes().includes("origin/task · 1 behind"));
  assert.ok(ui.nodes().includes("Incoming subject"));
  assert.equal(ui.calls.filter(c => c.includes("HEAD..@{u}")).length, 1);
  const detail = await mount(folder, false, args => {
    if (args.includes("stash")) return "stash@{0}\x1fWIP notes\x1f100";
    if (args.includes("describe")) return "v1.2-0-gabc1234";
    return override(args);
  });
  assert.ok(!detail.nodes().includes("Tag v1.2"));
  await detail.click("repo-details");
  for (const line of ["Tag v1.2", "stash@{0} · WIP notes", "Upstream origin/task · 1 behind"])
    assert.ok(detail.nodes().includes(line));
});

/** main (with a second worktree), a side branch, 405 commits on a `long` branch off the root, and an unreferenced commit. */
function history() {
  const top = realpathSync(mkdtempSync(join(tmpdir(), "git-window-")));
  const repo = join(top, "repo");
  const env = { ...process.env, GIT_AUTHOR_NAME: "A", GIT_AUTHOR_EMAIL: "a@example.com", GIT_COMMITTER_NAME: "A",
    GIT_COMMITTER_EMAIL: "a@example.com", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args) => execFileSync("git", args, { cwd: repo, env, encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-q", "-b", "main", repo], { env });
  let time = 1_700_000_000;
  const commit = (subject) => {
    env.GIT_COMMITTER_DATE = env.GIT_AUTHOR_DATE = `${time++} +0000`;
    git("commit", "-q", "--allow-empty", "-m", subject);
    return git("rev-parse", "HEAD");
  };
  const root = commit("root commit");
  git("checkout", "-q", "-b", "long");
  const buried = commit("buried commit");
  for (let i = 0; i < 405; i++) commit("filler " + i);
  git("checkout", "-q", "-b", "side", root);
  const side = commit("side commit");
  git("checkout", "-q", "--detach", root);
  const orphan = commit("orphan commit");
  git("checkout", "-q", "main");
  const tip = commit("main commit");
  mkdirSync(join(repo, "sub"));
  git("worktree", "add", "-q", join(top, "other"), "-b", "other");
  return { top, repo, root, buried, side, orphan, tip };
}

test("a folder lands on its worktree at the commit asked for, and Back goes to the overview", { skip: !module.registerHooks }, async (t) => {
  const h = history();
  t.after(() => rmSync(h.top, { recursive: true, force: true }));
  const text = (ui) => ui.nodes().filter(n => typeof n === "string");
  const open = (commit) => mount(h.top, false, () => null, { folder: h.repo, commit });
  const selected = (ui) => ui.nodes().find(n => n?.fields?.id?.startsWith("c-") && n.fields.border_1)?.fields.id;

  await t.test("folder alone, from a subfolder", async () => {
    const ui = await mount(h.top, false, () => null, { folder: join(h.repo, "sub") });
    assert.ok(ui.get("c-" + h.tip));
    assert.ok(!ui.nodes().some(n => n?.fields?.id === "ov-list" || n?.fields?.id === "git-detail"));
    await ui.click("git-back");
    assert.ok(ui.get("ov-list"));
  });

  await t.test("a short id in the shown history", async () => {
    const ui = await open(h.root.slice(0, 7).toUpperCase());
    assert.equal(selected(ui), "c-" + h.root);
    assert.ok(ui.get("git-detail"));
    assert.ok(!text(ui).includes("Outside the loaded history"));
    assert.ok(!ui.calls.some(c => c.includes("--all")), "no need to widen the history");
    await ui.key("escape");
    await ui.key("escape");
    assert.ok(ui.get("ov-list"));
  });

  await t.test("on another branch: all branches", async () => {
    const ui = await open(h.side);
    assert.equal(selected(ui), "c-" + h.side);
    assert.ok(ui.get("git-detail"));
    assert.ok(!text(ui).includes("Outside the loaded history"));
  });

  for (const [name, hash, subject] of [["older than the loaded history", h.buried, "buried commit"], ["on no branch", h.orphan, "orphan commit"]]) {
    await t.test(name + ": details alone", async () => {
      const ui = await open(hash);
      assert.ok(ui.get("git-detail"));
      assert.ok(text(ui).includes(subject));
      assert.ok(text(ui).includes("Outside the loaded history"));
      assert.ok(ui.get("c-" + h.tip), "the history stays on the current branch");
      await ui.key("r");
      assert.ok(text(ui).includes(subject), "a refresh keeps it");
      await ui.key("escape");
      assert.ok(!ui.nodes().some(n => n?.fields?.id === "git-detail"));
    });
    await t.test(name + ": Back and Forward bring it back", async () => {
      const ui = await open(hash);
      await ui.click("git-back");
      assert.ok(ui.get("ov-list"));
      await ui.step("back");
      assert.ok(text(ui).includes(subject));
      assert.ok(text(ui).includes("Outside the loaded history"));
      await ui.step("forward");
      await ui.step("back");
      assert.ok(text(ui).includes(subject), "and again");
    });
  }

  await t.test("unknown and malformed ids are said, not guessed", async () => {
    const unknown = await open("0123456789ab");
    assert.ok(text(unknown).includes("Git doesn't know commit 0123456789ab"));
    assert.ok(unknown.get("c-" + h.tip));
    for (const bad of ["main", h.tip.slice(0, 6), "--all", h.tip + "0"]) {
      const ui = await open(bad);
      assert.ok(text(ui).includes("Not a commit id: " + bad.slice(0, 40)), bad);
      assert.ok(!ui.calls.some(c => c.includes("--verify") && c.at(-1).startsWith(bad)), bad);
      assert.ok(!ui.nodes().some(n => n?.fields?.id === "git-detail"));
    }
  });
});
