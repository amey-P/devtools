// The space tree, wide and as a rail: the real view in Node (scripts/harness/host.mjs).
//   node --test herdr-sidebar/space-tree/test/*.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { load, walk } from "../../../scripts/harness/host.mjs";

const MOD = fileURLToPath(new URL("..", import.meta.url));
const SPINNER = "mods/workspace-chrome/spinner.svg";

const tab = (id, more = {}) => ({ id, index: 1, name: id, named: true, active: false, status: null, zoomed: false, panes: 1, ...more });
const space = (id, tabs = [], more = {}) => ({ id, name: id, active: false, status: null, tabs, machine: null, branch: "main", ...more });
const pane = (tabId, program = {}, more = {}) => ({ pane: `p-${tabId}`, terminal: `term-${tabId}`, tab: tabId, title: "", program: { name: "zsh", key: "zsh", shell: true, ...program }, ...more });

/** Three spaces: `a` shown (a1 selected), `b` and `c` not. */
const three = () => [
  space("a", [tab("a1", { active: true }), tab("a2")], { active: true }),
  space("b", [tab("b1", { active: true }), tab("b2")]),
  space("c", [tab("c1", { active: true })]),
];

/** The mod on mutable data; `data.writes` records setShared, `data.scrolls` scroll_to_item once `spy()` ran. */
async function mount(t, initial = {}, { options = {}, before } = {}) {
  const data = {
    spaces: three(), panes: [], agents: [], machines: [], known: [], hc: [], shared: {}, writes: [], scrolls: [], order: [],
    zoom: 1, window: { platform: "macos", fullscreen: false, visible: true }, checking: false, ...initial,
  };
  const host = await load(MOD, { name: "space-tree", options, herdr: {
    theme: () => new Proxy({}, { get: (_t, key) => (typeof key === "string" ? `theme.${key}` : undefined) }),
    spaces: () => data.spaces,
    panes: () => data.panes,
    agents: () => data.agents,
    machines: () => data.machines,
    hc: async (args) => {
      data.hc.push(args);
      if (data.answer) return data.answer();
      if (!data.known) return { code: 1, stdout: "", stderr: "no core" };
      return { code: 0, stdout: JSON.stringify({ machines: data.known }), stderr: "" };
    },
    shared: (key) => data.shared[key],
    setShared: (key, value) => { data.writes.push([key, value]); data.shared[key] = value; },
    settings: () => ({ zoom: data.zoom }),
    window: () => data.window,
    checking: () => data.checking,
    setAgentOrder: (order) => { data.order = order; },
  } });
  t.after(() => host.close());
  before?.();
  const copy = await host.open();
  const size = (width, height = 900) => copy.send("root", "on_size_change", { width, height });
  const spy = () => { copy.get("tree").styles.track_scroll[0].scroll_to_item = (i) => data.scrolls.push(i); };
  return { data, host, copy, size, spy };
}

/** The ids of the list's direct children; a centering wrapper stands for the row in it. */
const listed = (copy) => copy.get("tree").kids.map((k) => k.id ?? k.kids[0].id);
const find = (node, pred) => walk(node).map((n) => n.node).filter(pred);
const asset = (node) => find(node, (n) => n.tag === "svg" || n.tag === "image").map((n) => n.styles.new[0]);
const styled = (node, key, value) => find(node, (n) => value === undefined ? key in n.styles : n.styles[key]?.[0] === value);
/** A wide tab row's panel, and a rail cell's status box; the other absolute elements draw the branch. */
const panel = (row) => row.kids.find((k) => k.styles.ml);
const badge = (cell) => styled(cell, "size", 8)[0];
/** The branch's pieces in a row, as [left, top, width, height]. */
const lines = (row) => row.kids.filter((k) => k.styles?.absolute && k.styles.bg)
  .map((k) => ["left", "top", "w", "h"].map((key) => k.styles[key][0]));
/** A split tab's pane strip, and its bars as [width, height, colour]. */
const strip = (row) => styled(row, "top", 16)[0];
const bars = (row) => (strip(row)?.kids ?? []).filter((k) => k.styles.w?.[0] === 3).map((k) => [k.styles.w[0], k.styles.h[0], k.styles.bg[0]]);
const opened = (host) => host.did.opened.map(({ id, ...spec }) => spec);

test("wide: a pinned heading over one flat run of rows, the shown space always open", async (t) => {
  const { copy, host } = await mount(t);
  assert.deepEqual(copy.tree.kids.map((k) => k.id), ["space-heading", "tree"]);
  assert.match(copy.text(copy.get("space-heading")), /Spaces/);
  assert.deepEqual(listed(copy), ["space-a", "tab-a1", "tab-a2", "space-b", "space-c"]);
  for (const row of copy.get("tree").kids) assert.ok(row.styles.flex_none);
  assert.equal(copy.get("tree").styles.gap, undefined);
  assert.deepEqual(asset(copy.get("chev-a")), ["mods/workspace-chrome/chevron-down.svg"]);
  assert.deepEqual(asset(copy.get("chev-b")), ["mods/workspace-chrome/chevron-right.svg"]);
  assert.ok(copy.get("tab-new"));
  assert.equal(find(copy.get("space-b"), (n) => n.id === "tab-new").length, 0);

  await copy.click("chev-b");
  await copy.click("chev-a"); // the shown space's chevron takes the click and does nothing
  assert.deepEqual(listed(copy), ["space-a", "tab-a1", "tab-a2", "space-b", "tab-b1", "tab-b2", "space-c"]);
  assert.deepEqual(asset(copy.get("chev-b")), ["mods/workspace-chrome/chevron-down.svg"]);
  assert.deepEqual(host.did.run, []);
  assert.deepEqual(JSON.parse(localStorage.getItem("open")), { b: true });
});

test("the two plus buttons line up, as do the tab and folded space dots", async (t) => {
  const spaces = three();
  spaces[0].tabs[0].status = "blocked";
  spaces[1].status = "done";
  const { copy, size } = await mount(t, { spaces });
  await size(160);
  const inset = (id) => copy.get(id).styles.px[0];
  const buttonCentre = (id) => copy.get(id).styles.size[0] / 2;
  assert.equal(copy.get("space-heading").styles.mx[0] + inset("space-heading") + buttonCentre("space-new"),
    inset("tree") + inset("space-a") + buttonCentre("tab-new"));
  assert.equal(panel(copy.get("tab-a1")).styles.px[0], inset("space-b"));

  await size(44);
  for (const id of ["tab-a1", "space-b"]) {
    const box = badge(copy.get(id));
    const [dot] = styled(box, "size", 6);
    const margin = (box.styles.size[0] - dot.styles.size[0]) / 2;
    assert.ok(box.styles.top[0] + margin > 0 && box.styles.right[0] + margin > 0);
    assert.ok(box.styles.items_center && box.styles.justify_center);
  }
});

test("folds are kept across selection changes and remounts", async (t) => {
  const { copy, host, data } = await mount(t);
  await copy.click("chev-c");
  for (const s of data.spaces) s.active = s.id === "b";
  copy.draw();
  assert.deepEqual(listed(copy), ["space-a", "space-b", "tab-b1", "tab-b2", "space-c", "tab-c1"]);
  assert.deepEqual(JSON.parse(localStorage.getItem("open")), { c: true }, "selecting saves nothing");

  const again = await host.open();
  assert.deepEqual(listed(again), ["space-a", "space-b", "tab-b1", "tab-b2", "space-c", "tab-c1"]);
  await again.click("chev-c");
  assert.deepEqual(listed(again), ["space-a", "space-b", "tab-b1", "tab-b2", "space-c"]);
});

test("broken or unavailable storage means everything else is folded", async (t) => {
  for (const saved of ["{", "null", "[true]", "7", '"b"', '{"b":"yes","c":1}']) {
    const { copy } = await mount(t, {}, { before: () => localStorage.setItem("open", saved) });
    assert.deepEqual(listed(copy), ["space-a", "tab-a1", "tab-a2", "space-b", "space-c"], saved);
    await copy.click("chev-b");
    assert.ok(copy.get("tab-b1"), saved);
  }
  const { copy } = await mount(t, {}, { before: () => {
    localStorage.getItem = () => { throw new Error("no storage"); };
    localStorage.setItem = () => { throw new Error("no storage"); };
  } });
  await copy.click("chev-b");
  assert.ok(copy.get("tab-b1"));
});

test("presses select, rename and open menus; buttons never act on the row around them", async (t) => {
  for (const width of [248, 60]) {
    const { copy, host, size, data } = await mount(t);
    if (width === 248) await copy.click("chev-b");
    else for (const s of data.spaces) s.active = s.id === "b";
    await size(width);
    const tabId = "b2";

    await copy.click("space-c");
    await copy.click("space-c", { count: 2 });
    await copy.click(`tab-${tabId}`);
    await copy.click(`tab-${tabId}`, { count: 2 });
    assert.deepEqual(host.did.run, [
      ["space.select", { id: "c" }], ["space.rename", { id: "c" }],
      ["tab.select", { id: tabId }], ["tab.rename", { id: tabId }],
    ]);

    host.did.run.length = 0;
    await copy.click("space-c", { button: "right" });
    await copy.click(`tab-${tabId}`, { button: "right" });
    assert.deepEqual(opened(host), [
      { mod: "sheet-side", kind: "popup", width: 216, height: 260, props: { menu: "space", space: "c" } },
      { mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: tabId, space: "b" } } },
    ]);
    assert.deepEqual(host.did.run, [], "a menu selects nothing");
  }

  const { copy, host } = await mount(t);
  await copy.click("space-new");
  assert.deepEqual(host.did.run, [["space.new"]]);
  host.did.run.length = 0;
  await copy.click("tab-new");
  assert.deepEqual(host.did.run, [], "the space around New tab is not selected");
  assert.deepEqual(opened(host), [{ mod: "new-menu", kind: "popup", width: 250, height: 512 }]);
  await copy.click("chev-b");
  await copy.click("chev-b", { count: 2 });
  assert.deepEqual(host.did.run, [], "a chevron neither selects nor renames");
  // Every button keeps both its press and its click, so no row selects and the window doesn't drag.
  for (const id of ["space-new", "tab-new", "chev-a", "chev-b"]) {
    for (const event of ["on_mouse_down", "on_click"]) {
      let stopped = false;
      copy.get(id).handlers.find((h) => h.event === event).fn({ button: "left", click_count: 1 }, { stop_propagation() { stopped = true; }, notify() {} });
      assert.ok(stopped, `${id} ${event}`);
    }
  }
  // Empty chrome stays draggable.
  for (const id of ["root", "space-heading", "tree"]) assert.equal(copy.get(id).handlers.filter((h) => h.event.startsWith("on_mouse")).length, 0, id);
});

test("a press on the icon, the bars or the branch is a press on the tab", async (t) => {
  for (const width of [248, 44]) {
    const spaces = three();
    spaces[0].tabs[0].panes = 2;
    const { copy, host, size } = await mount(t, { spaces });
    await size(width);
    const row = copy.get("tab-a1");
    const parts = [strip(row), ...styled(row, "size", 14), ...row.kids.filter((k) => k.styles.absolute)];
    assert.ok(parts.length >= 3);
    for (const part of parts) assert.deepEqual(part.handlers, []);
    assert.deepEqual(row.handlers.map((h) => `${h.event} ${h.button}`), ["on_mouse_down left", "on_mouse_down right"]);
    assert.deepEqual(host.did.run, []);
  }
});

test("labels follow Herdr's tab strip, with the lead pane's icon", async (t) => {
  const claude = { name: "Claude Code", key: "claude", agent: true, shell: false, icon: "mods/i/claude.svg", tint: true };
  const tabs = [
    tab("custom", { name: "my name", active: true }),
    tab("auto", { name: "1", named: false }),
    tab("program", { name: "Claude Code" }),
    tab("kept", { name: "review" }),
    tab("noise", { name: "2", named: false }),
    tab("path", { name: "3", named: false }),
    tab("host", { name: "4", named: false }),
    tab("shell", { name: "5", named: false }),
    tab("bare", { name: "6", named: false }),
    tab("zoomed", { name: "a very long tab name that will not fit in the sidebar at all", zoomed: true }),
  ];
  const { copy, data, size } = await mount(t, {
    spaces: [space("a", tabs, { active: true }), space("b", [tab("other", { active: true })])],
    agents: [{ address: "second", tab: "auto" }, { address: "first", tab: "custom" }],
    panes: [
      pane("custom", claude, { title: "live" }),
      pane("auto"),
      pane("auto", claude, { title: "✳ Fix the login page" }),
      pane("auto", { ...claude, icon: "mods/i/other.svg" }, { title: "a later agent" }),
      pane("program", claude, { title: "[ ! ] Write docs" }),
      pane("kept", claude, { title: "ignored" }),
      pane("noise", claude, { title: "✳ claude" }),
      pane("path", claude, { title: "✳ ~/work/thing" }),
      pane("host", claude, { title: "me@host: ~" }),
      pane("shell", { icon: "mods/i/zsh.png" }, { title: "vim notes" }),
      pane("other"),
    ],
  });
  await copy.click("chev-b");
  const names = Object.fromEntries(tabs.map((c) => [c.id, copy.text(copy.get(`tab-${c.id}`))]));
  assert.deepEqual(names, {
    custom: "my name", auto: "Fix the login page", program: "Write docs", kept: "review",
    noise: "Claude Code", path: "Claude Code", host: "Claude Code", shell: "zsh", bare: "Terminal",
    zoomed: tabs.at(-1).name,
  });
  assert.deepEqual(data.order, ["second", "first"], "agent keys follow agents(), folded or not");

  const icon = (id) => find(copy.get(`tab-${id}`), (n) => n.tag === "svg" || n.tag === "image")[0];
  assert.deepEqual([icon("auto").tag, icon("auto").styles.new[0], Boolean(icon("auto").styles.text_color)], ["svg", "mods/i/claude.svg", true]);
  assert.deepEqual([icon("shell").tag, icon("shell").styles.new[0]], ["image", "mods/i/zsh.png"]);
  assert.equal(icon("bare").styles.new[0], "mods/workspace-chrome/terminal.svg");

  const long = copy.get("tab-zoomed");
  assert.equal(long.styles.tooltip[0], tabs.at(-1).name);
  assert.equal(styled(long, "truncate").length, 1);
  assert.ok(asset(long).includes("mods/pane/unzoom.svg"));
  assert.ok(!asset(copy.get("tab-custom")).includes("mods/pane/unzoom.svg"));
  assert.doesNotMatch(copy.text(), /main|agent|later/, "no git and no per-agent output");

  // Only the shown space's shown tab is highlighted, though `b` has a shown tab too.
  const highlighted = () => [...tabs, { id: "other" }]
    .filter((c) => copy.get(`tab-${c.id}`) && styled(copy.get(`tab-${c.id}`), "bg", "theme.selected").length).map((c) => c.id);
  assert.deepEqual(highlighted(), ["custom"]);
  assert.ok(panel(copy.get("tab-custom")).styles.font_medium);
  assert.equal(panel(copy.get("tab-other")).styles.font_medium, undefined);
  await size(60);
  assert.deepEqual(highlighted(), ["custom"]);
  assert.equal(copy.get("tab-zoomed").styles.tooltip[0], `${tabs.at(-1).name} · zoomed`);
});

test("status: one mark, on tabs and folded spaces, and only the spinner moves", async (t) => {
  const states = ["working", "blocked", "done", "idle", null];
  const spaces = () => [
    space("a", states.map((s, i) => tab(`a-${s}`, { status: s, active: i === 0 })), { active: true, status: "blocked" }),
    ...states.map((s) => space(`s-${s}`, [tab(`t-${s}`, { status: s, active: true })], { status: s })),
  ];
  const spins = (node) => find(node, (n) => n.styles.new?.[0] === SPINNER);
  const dots = (node) => styled(node, "size", 6).map((n) => n.styles.bg[0]);

  for (const reduce of [false, true]) {
    const { copy, host, size } = await mount(t, { spaces: spaces() }, { options: { reduce_motion: reduce } });
    for (const width of [248, 60]) {
      await size(width);
      for (const row of ["tab-a-", "space-s-"]) {
        const node = (s) => copy.get(`${row}${s}`);
        assert.equal(spins(node("working")).length, 1, `${row} ${width}`);
        assert.equal(spins(node("working"))[0].styles.text_color[0], "theme.working");
        assert.deepEqual(dots(node("blocked")), ["theme.blocked"]);
        assert.deepEqual(dots(node("done")), ["theme.done"]);
        for (const s of ["idle", null]) assert.deepEqual([spins(node(s)).length, dots(node(s))], [0, []], `${row}${s}`);
      }
      // The shown space speaks through its tabs, not itself.
      assert.deepEqual(dots(copy.get("space-a")), []);
      // Still there under Reduce motion, just not turning.
      assert.equal(spins(copy.tree).length, 2);
      assert.deepEqual(host.moving().map((m) => m.kind), reduce ? [] : ["spin", "spin"]);
    }
    await size(248);
    await copy.click("chev-s-blocked");
    assert.deepEqual(dots(copy.get("space-s-blocked")), [], "an open space's tabs say it");
    assert.deepEqual(dots(copy.get("tab-t-blocked")), ["theme.blocked"]);
    assert.deepEqual(host.moves, []);
    assert.equal(existsSync(join(host.home, "mods/space-tree/geo")), false, "nothing is written beside the mod");
    assert.equal(existsSync(join(MOD, "geo")), false);
  }
});

test("colours: saved ones stay, new ones take the least used, written once", async (t) => {
  const named = (id) => space(id, [], { name: id });
  const spaces = [named("kept"), named("x"), named("y"), named("z"), space("home", [], { name: "~" })];
  const saved = { kept: "ansi6", gone: "ansi3", custom: "#123456" };
  const { copy, data } = await mount(t, { spaces, shared: { "space.colors": saved } });
  // ansi6 and ansi3 are taken: blue, magenta, green.
  assert.deepEqual(data.writes, [["space.colors", { ...saved, x: "ansi4", y: "ansi5", z: "ansi2" }]]);
  assert.equal(saved.x, undefined, "a fresh copy is changed");
  copy.draw();
  copy.draw();
  assert.equal(data.writes.length, 1);

  // All six in order, then round again.
  data.shared = {};
  data.spaces = "1234567".split("").map(named);
  copy.draw();
  assert.deepEqual(Object.values(data.shared["space.colors"]), ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1", "ansi6"]);

  const quiet = await mount(t, { checking: true, spaces });
  quiet.copy.draw();
  assert.deepEqual(quiet.data.writes, []);
});

test("marks: colour or emoji wide, avatar in the rail", async (t) => {
  const spaces = [
    space("custom", [], { name: "api", active: true }),
    space("pale", [], { name: "éclair" }),
    space("odd", [], { name: "𝒜lpha" }),
    space("family", [], { name: "👨‍👩‍👧 home" }),
    space("skin", [], { name: "👍🏽work" }),
    space("home", [], { name: "~" }),
  ];
  const { copy, size } = await mount(t, { spaces, shared: { "space.colors": { custom: "#102030", pale: "#fafafa", odd: "ansi1" } } });
  const mark = (id) => styled(copy.get(`space-${id}`), "size", 9)[0];
  assert.equal(mark("custom").styles.bg[0], "#102030");
  assert.ok(mark("home").styles.bg, "a space without a colour still has a mark");
  for (const [id, emoji, rest] of [["family", "👨‍👩‍👧", "home"], ["skin", "👍🏽", "work"]]) {
    assert.equal(mark(id), undefined);
    assert.equal(copy.text(copy.get(`space-${id}`)), `${emoji} ${rest}`);
    assert.equal(copy.get(`space-name-${id}`).styles.tooltip[0], `${emoji}${id === "family" ? " " : ""}${rest}`);
  }

  await size(60);
  const avatar = (id) => styled(copy.get(`space-${id}`), "size", 18)[0];
  assert.deepEqual(["custom", "pale", "odd", "family", "skin", "home"].map((id) => copy.text(avatar(id))), ["A", "É", "𝒜", "👨‍👩‍👧", "👍🏽", "~"]);
  assert.deepEqual([avatar("custom").styles.bg[0], avatar("custom").styles.text_color[0]], ["#102030", "#ffffff"]);
  assert.deepEqual([avatar("pale").styles.bg[0], avatar("pale").styles.text_color[0]], ["#fafafa", "#1b1b1b"]);
  assert.deepEqual([avatar("odd").styles.bg[0], avatar("odd").styles.text_color[0]], ["#c24f84", "#ffffff"]);
  assert.equal(copy.get("space-family").styles.tooltip[0], "👨‍👩‍👧 home");
});

const machine = (name, state = "connected", more = {}) => ({ name, state, why: null, temporary: false, ...more });
const layout = (name, at = "ready") => ({ name, layout: at });
const on = (id, machine, more = {}) => space(id, [], { machine, ...more });
const CORE = 'a different core answers there ("abc")';
const WHY = "ssh: Could not resolve hostname pifive: nodename nor servname provided, or not known";
const tip = (copy, id) => copy.get(id).styles.tooltip[0];
const said = (copy, id) => copy.get(id).styles.accessibility_label[0];
/** What a part shows: its words, else its icons' names. */
const shows = (copy, id) => copy.text(copy.get(id)) || asset(copy.get(id)).map((a) => a.split("/").at(-1)).join(" ");
const PLAIN = ["space-a", "tab-a1", "tab-a2", "space-b", "space-c"];

test("machines are named only once there is another: this computer, then by name, in order", async (t) => {
  const { copy, data, size } = await mount(t, { spaces: [], machines: [layout(null), layout("zed")] });
  assert.deepEqual(listed(copy), ["machine-local", "machine-remote-zed"], "a layout is enough, and no empty rows");

  data.spaces = [on("z1", "zed"), on("l1", null, { active: true }), on("b1", "box"), on("z2", "zed"), on("l2", null)];
  data.machines = [layout(null), layout("zed"), layout("box")];
  copy.draw();
  assert.deepEqual(listed(copy), ["machine-local", "space-l1", "space-l2", "machine-remote-box", "space-b1", "machine-remote-zed", "space-z1", "space-z2"]);
  assert.equal(copy.text(copy.get("machine-fold-local")), "This computer");
  assert.deepEqual(asset(copy.get("machine-fold-local")), ["mods/workspace-chrome/chevron-down.svg", "mods/workspace-chrome/monitor.svg"]);
  assert.deepEqual(asset(copy.get("machine-fold-remote-box")), ["mods/workspace-chrome/chevron-down.svg", "mods/workspace-chrome/server.svg"]);
  assert.deepEqual(asset(copy.get("machine-state-local")), ["mods/workspace-chrome/check.svg"]);
  assert.deepEqual(asset(copy.get("machine-new-local")), ["mods/workspace-chrome/plus.svg"]);

  // No disclosure with only the shown space, or with none.
  data.spaces = [on("l1", null, { active: true })];
  copy.draw();
  for (const m of ["local", "remote-box"]) {
    assert.ok(!asset(copy.get(`machine-fold-${m}`)).some((a) => a.includes("chevron")), m);
    assert.deepEqual(copy.get(`machine-fold-${m}`).handlers, []);
  }

  await size(60);
  assert.deepEqual(listed(copy), ["machine-local", "space-l1", "machine-remote-box", "machine-remote-zed"]);
  assert.equal(copy.text(copy.get("machine-remote-box")), "?", "the rail has the sign, no name");
});

test("the design's two examples, and who is listed", async (t) => {
  const spaces = [
    on("data", null, { name: "data-jobs", status: "working" }),
    space("agentctl", [tab("claude", { active: true })], { active: true }),
  ];
  const first = await mount(t, { spaces, known: [machine("pi", "unreachable", { why: WHY })], machines: [layout(null)] });
  assert.deepEqual(listed(first.copy), ["machine-local", "space-data", "space-agentctl", "tab-claude", "machine-remote-pi"]);
  assert.equal(shows(first.copy, "machine-state-remote-pi"), "unreachable");
  assert.equal(tip(first.copy, "machine-state-remote-pi"), `pi · unreachable · ${WHY} · 0 spaces`);
  assert.equal(said(first.copy, "machine-fold-remote-pi"), `pi, unreachable, ${WHY}, 0 spaces`);

  const second = await mount(t, {
    spaces: [...spaces, on("bench", "build", { status: "blocked" })],
    machines: [layout(null), layout("build"), layout("staging"), layout("tmp")],
    known: [machine("staging"), machine("old", "unreachable", { why: CORE }), machine("lab", "needs_login"), machine("build"),
      machine("tmp", "connected", { temporary: true })],
  }, { before: () => localStorage.setItem("machines.folded", '{"build":true}') });
  const { copy, size } = second;
  const heads = ["machine-local", "space-data", "space-agentctl", "tab-claude", "machine-remote-build"];
  const rest = ["machine-remote-lab", "machine-remote-old", "machine-remote-staging"];
  assert.deepEqual(listed(copy), [...heads, ...rest]);
  assert.deepEqual(rest.concat("machine-remote-build").map((id) => shows(copy, id.replace("machine-", "machine-state-"))),
    ["needs login", "rebuilt", "check.svg", "check.svg"]);
  assert.equal(tip(copy, "machine-fold-remote-build"), "build · connected · 1 space · 1 hidden · hidden agent blocked · Expand hidden spaces");
  assert.equal(tip(copy, "machine-fold-remote-staging"), "staging · connected · 0 spaces");
  await size(44);
  assert.deepEqual(listed(copy), [...heads, "space-bench", ...rest]);

  // Without another machine, and with only a temporary one, the tree is the original one.
  for (const [known, machines] of [[[], [layout(null)]], [[machine("tmp", "connected", { temporary: true })], [layout(null), layout("tmp")]]]) {
    const plain = await mount(t, { known, machines });
    assert.deepEqual(listed(plain.copy), PLAIN);
    plain.data.spaces = [];
    plain.copy.draw();
    assert.equal(plain.copy.text(plain.copy.get("tree-empty")), "No spaces yet");
  }

  // A temporary machine with a space on it, a machine only a space names, one in every source, and an empty local.
  const mixed = await mount(t, {
    spaces: [on("2", "tmp"), on("1", "box"), on("3", "alone"), on("0", "box")],
    known: [machine("tmp", "connected", { temporary: true }), machine("box")], machines: [layout("box"), layout("tmp")],
  });
  assert.deepEqual(listed(mixed.copy), ["machine-local", "machine-remote-alone", "space-3",
    "machine-remote-box", "space-1", "space-0", "machine-remote-tmp", "space-2"]);
});

test("every state has its word, its compact sign and its action", async (t) => {
  const login = "Open Settings > Machines";
  // name, what hc says, its layout, the words, the compact sign, the tooltip's state, whether it leads to Settings.
  const table = [
    ["rebuilt", machine("rebuilt", "unreachable", { why: CORE }), "ready", "rebuilt", "!", `rebuilt · ${CORE}`, true],
    ["login", machine("login", "needs_login"), "ready", "needs login", "!", "needs login", true],
    ["gone", machine("gone", "unreachable", { why: WHY }), "ready", "unreachable", "minus.svg", `unreachable · ${WHY}`],
    ["near", machine("near", "unreachable", { why: `${CORE} today` }), "ready", "unreachable", "minus.svg", `unreachable · ${CORE} today`],
    ["short", machine("short", "unreachable", { why: "a different core answers there" }), "ready", "unreachable", "minus.svg", "unreachable · a different core answers there"],
    ["new", machine("new", "waiting_for_the_operator"), "ready", "waiting for the operator", "?", "waiting for the operator"],
    ["slow", machine("slow"), "loading", "loading", "clock.svg", "connected · loading"],
    ["early", machine("early"), null, "loading", "clock.svg", "connected · loading"],
    ["nolayout", machine("nolayout"), "unavailable", "layout unavailable", "minus.svg", "connected · layout unavailable"],
    ["ready", machine("ready"), "ready", "check.svg", "check.svg", "connected"],
    ["mute", machine("mute", undefined, { state: 7, why: 7 }), "ready", "unknown", "?", "unknown"],
  ];
  const { copy, size } = await mount(t, {
    spaces: [on("kept", "gone")],
    known: table.map((row) => row[1]),
    machines: [layout(null), ...table.filter((row) => row[2]).map((row) => layout(row[0], row[2]))],
  });
  assert.ok(copy.get("space-kept"), "an offline machine keeps what spaces() says");
  for (const width of [248, 200, 44]) {
    await size(width);
    for (const [name, , , word, sign, state, act] of table) {
      const id = width < 160 ? `machine-remote-${name}` : `machine-state-remote-${name}`;
      const node = copy.get(id);
      const at = `${name} ${width}`;
      if (width === 248) assert.equal(shows(copy, id), word, at);
      if (width === 200) assert.equal(shows(copy, id), sign, at);
      if (width === 44) assert.equal(shows(copy, id), ["server.svg", sign].join(" ").replace(/server\.svg ([!?])/, "$1"), at);
      const count = name === "gone" ? "1 space" : "0 spaces";
      assert.equal(tip(copy, id), [name, state, count, act && login].filter(Boolean).join(" · "), at);
      assert.equal(node.styles.role[0], act ? "button" : "label", at);
      assert.equal(node.handlers.length, act ? 2 : 0, at);
      const inks = find(node, (n) => n.styles.text_color && n.styles.new?.[0] !== "mods/workspace-chrome/server.svg").map((n) => n.styles.text_color[0]);
      assert.ok(inks.includes(name === "ready" ? "theme.ansi2" : act ? "theme.accent" : "theme.muted"), at);
      assert.equal(Boolean(copy.get(`machine-new-remote-${name}`)), width >= 160 && name === "ready", at);
    }
    assert.equal(styled(copy.get("tree"), "size", 6).length, 0, "no machine dots");
    assert.deepEqual(find(copy.get("tree"), (n) => n.moving.length), []);
  }
  // This computer goes by its layout alone.
  for (const [machines, word] of [[[], "unknown"], [[layout(null, "loading")], "loading"], [[layout(null, "unavailable")], "layout unavailable"]]) {
    const local = await mount(t, { machines, known: [machine("box")] });
    assert.equal(shows(local.copy, "machine-state-local"), word);
    assert.equal(local.copy.get("machine-new-local"), undefined);
  }
});

test("machine clicks fold, open Settings or make a space, and nothing else", async (t) => {
  const known = [machine("vps", "needs_login"), machine("old", "unreachable", { why: CORE }), machine("box")];
  const { copy, host, data, size } = await mount(t, { known, machines: [layout(null), layout("box")] });
  const settings = ["app.settings", { section: "machines" }];
  for (const id of ["machine-state-remote-vps", "machine-state-remote-old", "machine-new-local", "machine-new-remote-box"]) {
    await copy.click(id, { button: "right", inert: true });
    await copy.click(id);
  }
  await copy.click("machine-fold-local", { button: "right", inert: true });
  await copy.click("machine-fold-local");
  await copy.click("machine-new-local");
  await size(44);
  for (const id of ["machine-remote-vps", "machine-remote-old"]) {
    await copy.click(id, { button: "right", inert: true });
    await copy.click(id);
  }
  await copy.click("machine-local", { inert: true });
  assert.deepEqual(host.did.run, [settings, settings, ["space.new", { machine: "" }], ["space.new", { machine: "box" }],
    ["space.new", { machine: "" }], settings, settings]);
  assert.ok(data.hc.every((args) => args.join(" ") === "machine ls --json"), "never a login, remove or add");
  assert.deepEqual(JSON.parse(localStorage.getItem("machines.folded")), { "": true });
  assert.equal(localStorage.getItem("open"), null);
});

test("a folded machine keeps the shown space and speaks for the rest, and the fold is kept", async (t) => {
  const known = [machine("pi", "unreachable")];
  const { copy, host, data, size } = await mount(t, { known, machines: [layout(null)] },
    { before: () => localStorage.setItem("machines.folded", '{"gone":true}') });
  data.spaces[1].status = "working";
  data.spaces[2].status = "blocked";
  await copy.click("machine-fold-local");
  const folded = ["machine-local", "space-a", "tab-a1", "tab-a2", "machine-remote-pi"];
  assert.deepEqual(listed(copy), folded);
  assert.equal(tip(copy, "machine-fold-local"), "This computer · connected · 3 spaces · 2 hidden · hidden agent blocked · Expand hidden spaces");
  assert.deepEqual(asset(copy.get("machine-fold-local")).slice(0, 1), ["mods/workspace-chrome/chevron-right.svg"]);
  assert.deepEqual(listed(await host.open()), folded);
  assert.deepEqual(JSON.parse(localStorage.getItem("machines.folded")), { gone: true, "": true });

  // Another space comes to be shown: the one shown before goes behind the fold.
  for (const sp of data.spaces) sp.active = sp.id === "b";
  copy.draw();
  assert.deepEqual(listed(copy), ["machine-local", "space-b", "tab-b1", "tab-b2", "machine-remote-pi"]);
  await size(44);
  assert.deepEqual(listed(copy), ["machine-local", "space-a", "space-b", "tab-b1", "tab-b2", "space-c", "machine-remote-pi"]);
  await size(248);
  assert.equal(listed(copy).length, 5);

  // With nothing to hide the saved fold lies dormant.
  const all = data.spaces;
  data.spaces = [all[1]];
  copy.draw();
  assert.equal(tip(copy, "machine-fold-local"), "This computer · connected · 1 space");
  data.spaces = all;
  copy.draw();
  assert.equal(listed(copy).length, 5);
  await copy.click("machine-fold-local");
  assert.equal(said(copy, "machine-fold-local"), "This computer, connected, 3 spaces, Collapse inactive spaces");
  assert.deepEqual(host.did.run, []);
});

test("a fold speaks with its most urgent hidden agent", async (t) => {
  const { copy, data, host } = await mount(t, { known: [machine("pi")], machines: [layout(null)] },
    { options: { reduce_motion: true }, before: () => localStorage.setItem("machines.folded", '{"":true}') });
  for (const [b, c, top] of [["done", "blocked", "blocked"], ["working", "done", "done"], ["idle", "working", "working"], ["idle", null, null]]) {
    data.spaces[1].status = b;
    data.spaces[2].status = c;
    copy.draw();
    const head = copy.get("machine-fold-local");
    assert.deepEqual(styled(head, "size", 6).map((n) => n.styles.bg[0]), top && top !== "working" ? [`theme.${top}`] : [], `${b} ${c}`);
    assert.equal(asset(head).includes(SPINNER), top === "working");
    assert.equal(tip(copy, "machine-fold-local").includes(`hidden agent ${top}`), Boolean(top));
    assert.deepEqual(host.moving(), []);
  }
});

test("saved machine folds that aren't choices are ignored, whatever a machine is called", async (t) => {
  const spaces = () => [on("1", "constructor"), on("2", "__proto__")];
  for (const saved of ["{", "null", "[true]", '"x"', '{"constructor":"yes"}']) {
    const { copy } = await mount(t, { spaces: spaces() }, { before: () => localStorage.setItem("machines.folded", saved) });
    assert.ok(copy.get("space-1") && copy.get("space-2"), saved);
    await copy.click("machine-fold-remote-__proto__");
    await copy.click("machine-fold-remote-constructor");
    assert.deepEqual([copy.get("space-1"), copy.get("space-2")], [undefined, undefined], saved);
  }
  const { copy } = await mount(t, { spaces: spaces() }, { before: () => {
    localStorage.getItem = () => { throw new Error("no storage"); };
    localStorage.setItem = () => { throw new Error("no storage"); };
  } });
  await copy.click("machine-fold-remote-constructor");
  assert.equal(copy.get("space-1"), undefined);
});

test("machine rows fit their width: only the name gives way, and the plus buttons stay in line", async (t) => {
  const name = "a-machine-with-a-very-long-name";
  const { copy, data, size } = await mount(t, { known: [machine(name), machine("new", "waiting_for_the_operator")], machines: [layout(null), layout(name)] });
  for (const [width, zoom] of [[44, 1], [159, 1], [160, 1], [219, 1], [220, 1], [248, 1], [420, 1], [200, 1.25]]) {
    data.zoom = zoom;
    await size(width);
    const W = width / zoom, at = `${width}/${zoom}`;
    assert.equal(copy.get("machine-local").styles.h[0], 26);
    assert.ok(copy.get("machine-local").styles.flex_none);
    if (W < 160) {
      const cell = copy.get(`machine-remote-${name}`);
      assert.deepEqual([cell.styles.w[0], cell.styles.h[0], cell.styles.gap[0], cell.styles.rounded[0]], [32, 26, 3, 6], at);
      assert.equal(said(copy, `machine-remote-${name}`), `${name}, connected, 0 spaces`);
      assert.equal(copy.get(`machine-new-remote-${name}`), undefined);
      continue;
    }
    const fold = copy.get(`machine-fold-remote-${name}`);
    assert.ok(fold.styles.flex_1 && fold.styles.min_w[0] === 0, at);
    const [label] = styled(fold, "truncate");
    assert.ok(label.styles.flex_1 && label.styles.min_w[0] === 0, at);
    const state = copy.get("machine-state-remote-new");
    assert.ok(state.styles.flex_none, at);
    if (W < 220) assert.deepEqual([state.styles.size, state.styles.w?.[0], state.styles.h[0]], [undefined, 26, 26], at);
    else {
      assert.deepEqual([state.styles.min_w[0], state.styles.max_w[0], state.styles.text_size[0]], [26, 80, 11], at);
      assert.equal(styled(state, "truncate").length, 1);
    }
    const plus = copy.get(`machine-new-remote-${name}`);
    assert.deepEqual([plus.styles.role[0], said(copy, `machine-new-remote-${name}`)], ["button", `New space on ${name}`]);
    assert.equal(said(copy, "machine-new-local"), "New space on this computer");
    const centre = copy.get("tree").styles.px[0] + copy.get(`machine-remote-${name}`).styles.px[0] + plus.styles.size[0] / 2;
    assert.equal(centre, 29, at);
    assert.equal(copy.get("space-heading").styles.mx[0] + copy.get("space-heading").styles.px[0] + 13, 29);
  }
});

test("headings, folds and the rail scroll to the selection once each", async (t) => {
  const { copy, data, size, spy } = await mount(t, { spaces: three().reverse() });
  await size(248, 300);
  spy();
  const scrolled = () => data.scrolls.splice(0);
  const draw = () => { copy.draw(); return scrolled(); };
  draw();
  data.machines = [layout(null), layout("box")];
  assert.deepEqual(draw(), [4], "headings came");
  assert.deepEqual(draw(), []);
  await copy.click("machine-fold-local");
  assert.deepEqual(scrolled(), [2], "rows above folded away");
  await size(44, 300);
  assert.deepEqual(scrolled(), [4]);
  assert.deepEqual(draw(), []);
  for (const sp of data.spaces) sp.active = false;
  assert.deepEqual(draw(), []);
});

/** hc answers only when told to: `answer(known)` for a good one, `reply(result)` for anything else. */
function held(t, initial) {
  const gates = [];
  const data = { answer: () => new Promise((resolve, reject) => gates.push({ resolve, reject })), ...initial };
  return mount(t, data).then((m) => {
    const reply = async (result) => { gates.shift().resolve(result); await m.host.settle(); };
    const answer = (known) => reply({ code: 0, stdout: JSON.stringify({ machines: known }) });
    const reject = async () => { gates.shift().reject(new Error("gone")); await m.host.settle(); };
    let draws = 0;
    const { draw } = m.copy;
    m.copy.draw = () => { draws++; return draw(); };
    return { ...m, reply, answer, reject, draws: () => draws };
  });
}

test("machines are looked up only while the window shows, one lookup at a time", async (t) => {
  const { copy, host, data, answer, draws } = await held(t);
  const show = (visible) => { data.window = { ...data.window, visible }; };
  assert.equal(data.hc.length, 1, "at once");
  await host.advance(45000);
  assert.equal(data.hc.length, 1, "none over an unanswered one");
  await answer([machine("pi", "unreachable")]);
  assert.ok(copy.get("machine-remote-pi"));
  await host.advance(15000);
  assert.equal(data.hc.length, 2);

  // Hidden with a lookup out: it is kept, without a redraw, and the next draw has it and asks again.
  show(false);
  copy.draw();
  const drawn = draws();
  await answer([machine("vps")]);
  assert.equal(draws(), drawn);
  await host.advance(60000);
  assert.equal(data.hc.length, 2);
  show(true);
  copy.draw();
  assert.ok(copy.get("machine-remote-vps"));
  assert.equal(data.hc.length, 3);
  await answer([machine("vps")]);

  // A tick that finds the window hidden stops the timer until a draw finds it showing.
  show(false);
  await host.advance(15000);
  show(true);
  await host.advance(60000);
  assert.equal(data.hc.length, 3);
  copy.draw();
  copy.draw();
  assert.equal(data.hc.length, 4);
  await answer([machine("vps")]);
  await host.advance(15000);
  assert.equal(data.hc.length, 5, "one timer");

  const hidden = await mount(t, { window: { platform: "macos", fullscreen: false, visible: false } });
  await hidden.host.advance(60000);
  assert.deepEqual(hidden.data.hc, []);
  hidden.data.window.visible = true;
  hidden.copy.draw();
  assert.equal(hidden.data.hc.length, 1);
  const checked = await mount(t, { checking: true });
  await checked.host.advance(60000);
  assert.deepEqual(checked.data.hc, []);
});

test("a failed lookup keeps the machines and says so; a good one replaces them", async (t) => {
  const known = [machine("pi", "unreachable", { why: "no route" }), machine("box"), machine("tmp", "connected", { temporary: true })];
  const { copy, host, data, reply, answer, reject, draws } = await held(t, { machines: [layout(null), layout("box")] });
  await answer(known);
  const ask = () => host.advance(15000);
  let drawn = draws();
  await ask();
  await answer([...known].reverse().map((m) => ({ ...m, seen: 1 })));
  assert.equal(draws(), drawn, "nothing that shows has changed");

  const out = (stdout, code = 0) => () => reply({ code, stdout });
  const failures = [reject, out("", 1), out("{"), out("{}"), out('{"machines":{}}'), out('{"machines":[null]}'),
    out('{"machines":[{"state":"connected"}]}'), out('{"machines":[{"name":""}]}')];
  for (const [i, fail] of failures.entries()) {
    await ask();
    await fail();
    assert.equal(shows(copy, "machine-state-remote-pi"), "status unavailable", `${i}`);
    assert.equal(tip(copy, "machine-state-remote-pi"), "pi · status unavailable · last known · unreachable · no route · 0 spaces");
    assert.equal(said(copy, "machine-state-remote-box"), "box, status unavailable, last known, connected, 0 spaces");
    assert.equal(copy.get("machine-new-remote-box"), undefined);
    assert.ok(copy.get("machine-new-local"));
    await ask();
    await answer(known);
    assert.equal(shows(copy, "machine-state-remote-pi"), "unreachable");
    assert.ok(copy.get("machine-new-remote-box"));
  }

  // A failure takes the way to Settings with it, not the folds.
  await ask();
  await answer([machine("pi", "needs_login")]);
  data.spaces = [on("p1", "pi")];
  await ask();
  await reply({ code: 1, stdout: "" });
  assert.equal(tip(copy, "machine-state-remote-pi"), "pi · status unavailable · last known · needs login · 1 space");
  assert.deepEqual(copy.get("machine-state-remote-pi").handlers, []);
  await copy.click("machine-fold-remote-pi");
  assert.equal(copy.get("space-p1"), undefined);

  data.spaces = three();
  data.machines = [layout(null)];
  await ask();
  await answer([]);
  assert.deepEqual(listed(copy), PLAIN);

  // A first failure has only what is live.
  const first = await mount(t, { known: null, spaces: [on("1", "box")] });
  assert.deepEqual(listed(first.copy), ["machine-local", "machine-remote-box", "space-1"]);
  assert.equal(tip(first.copy, "machine-state-remote-box"), "box · status unavailable · 1 space");
});

test("empty says whether it is still loading, and loading never hides a space", async (t) => {
  const { copy, data, size } = await mount(t, { spaces: [] });
  assert.equal(copy.text(copy.get("tree-empty")), "No spaces yet");
  data.machines = [layout(null, "loading")];
  copy.draw();
  assert.equal(copy.text(copy.get("tree-empty")), "Loading…");
  await size(60);
  assert.deepEqual([copy.text(copy.get("tree-empty")), copy.get("tree-empty").styles.tooltip[0]], ["…", "Loading…"]);
  data.spaces = three();
  copy.draw();
  assert.equal(copy.get("tree-empty"), undefined);
  assert.ok(copy.get("space-a"));

  data.spaces = [];
  data.machines = [layout(null), layout("box", "loading")];
  copy.draw();
  assert.deepEqual(listed(copy), ["machine-local", "machine-remote-box"], "a remote says it in its heading");
  assert.equal(tip(copy, "machine-remote-box"), "box · loading · 0 spaces");
});

test("narrower than 160 it is a rail; folds wait for the wide list", async (t) => {
  const { copy, data, size } = await mount(t);
  await copy.click("chev-b");
  const wide = ["space-a", "tab-a1", "tab-a2", "space-b", "tab-b1", "tab-b2", "space-c"];
  const rail = ["space-a", "tab-a1", "tab-a2", "space-b", "space-c"];
  for (const [width, ids] of [[248, wide], [160, wide], [159, rail], [44, rail], [248, wide]]) {
    await size(width);
    assert.deepEqual(listed(copy), ids, `${width}`);
    const narrow = ids === rail;
    assert.equal(Boolean(copy.get("chev-a")), !narrow);
    assert.equal(Boolean(copy.get("tab-new")), !narrow);
    assert.ok(copy.get("space-new"));
    assert.equal(copy.get("tree").styles.px[0], narrow ? 0 : 8);
    assert.equal(/Spaces/.test(copy.text()), !narrow);
    if (!narrow) continue;
    assert.equal(copy.text(copy.get("tree")), "A B C", "no labels in the rail");
    assert.deepEqual([copy.get("space-b").styles.w[0], copy.get("space-b").styles.h[0], copy.get("space-b").styles.tooltip[0]], [32, 26, "b"]);
    assert.equal(copy.get("tab-a1").styles.tooltip[0], "a1");
  }
  assert.deepEqual(JSON.parse(localStorage.getItem("open")), { b: true });
  assert.equal(data.writes.length, 1);
});

test("the breakpoint and the top padding follow zoom and the window", async (t) => {
  const { copy, data, size } = await mount(t);
  assert.equal(copy.get("root").styles.pt[0], 46);
  await size(200);
  data.zoom = 1.25;
  copy.draw();
  assert.ok(copy.get("chev-a"), "200 window px are 160 at 125%");
  assert.equal(copy.get("root").styles.pt[0], 46 / 1.25);
  data.zoom = 1.5;
  copy.draw();
  assert.equal(copy.get("chev-a"), undefined);
  data.window = { platform: "macos", fullscreen: true };
  copy.draw();
  assert.equal(copy.get("root").styles.pt[0], 8);
  data.window = { platform: "linux", fullscreen: false };
  copy.draw();
  assert.equal(copy.get("root").styles.pt[0], 8);
});

test("the selection is scrolled to when it or its place or the room changes, and otherwise left alone", async (t) => {
  const spaces = three().reverse(); // c, b, a: the shown space is last
  const { copy, data, size, spy } = await mount(t, { spaces: [] });
  spy();
  const scrolled = () => data.scrolls.splice(0);
  const draw = () => { copy.draw(); return scrolled(); };
  assert.deepEqual(draw(), []);

  data.spaces = spaces;
  assert.deepEqual(draw(), [3], "first selection: c, b, a, a1");
  assert.deepEqual(draw(), []);
  const a = spaces[2];
  a.name = "renamed";
  a.tabs[0].status = "working";
  data.shared = { "space.colors": { a: "#000000", b: "ansi1", c: "ansi2" } };
  data.panes = [pane("a1", { agent: true }, { title: "new title" })];
  assert.deepEqual(draw(), [], "titles, status and colours don't scroll");

  await copy.click("chev-b");
  assert.deepEqual(scrolled(), [5], "rows opened above it");
  await copy.click("chev-b");
  assert.deepEqual(scrolled(), [3]);

  // Another tab comes to be selected at the same place.
  a.tabs = [tab("a9", { active: true }), tab("a2")];
  assert.deepEqual(draw(), [3]);
  a.tabs[0].active = false;
  a.tabs[1].active = true;
  assert.deepEqual(draw(), [4]);
  a.tabs[1].active = false;
  assert.deepEqual(draw(), [2], "no selected tab: the space");

  for (const s of spaces) s.machine = s.id === "c" ? "box" : null;
  assert.deepEqual(draw(), [2], "this computer, b, a: still third, but 56 px down, not 60");
  for (const s of spaces) s.machine = s.id === "b" ? "box" : null;
  assert.deepEqual(draw(), [], "this computer, c, a: still third");
  for (const s of spaces) s.machine = s.id === "a" ? "box" : null;
  assert.deepEqual(draw(), [4], "machine headings count: this computer, c, b, box, a");

  await size(248, 900);
  assert.deepEqual(scrolled(), [4]);
  await size(248, 900);
  assert.deepEqual(scrolled(), [], "the same size again");
  await size(248, 300);
  assert.deepEqual(scrolled(), [4], "only the height");
  await size(60, 300);
  assert.deepEqual(scrolled(), [4], "the rail");
  const room = { width: 60, height: 200 };
  await copy.send("tree", "on_size_change", room);
  assert.deepEqual(scrolled(), [4], "the list under the heading");
  await copy.send("tree", "on_size_change", room);
  assert.deepEqual(scrolled(), []);

  data.spaces = [];
  assert.deepEqual(draw(), []);
  data.spaces = spaces;
  assert.deepEqual(draw(), [4], "forgotten while empty");
});

const WIDTHS = [[44, 1], [60, 1], [159, 1], [160, 1], [248, 1], [200, 1.25]];

test("a branch runs unbroken from each open space to its last tab, and no further", async (t) => {
  const many = ["m1", "m2", "m3"].map((id, i) => tab(id, { active: i === 0 }));
  const spaces = [
    space("none"),
    space("one", [tab("o1", { active: true })]),
    space("many", many, { active: true }),
    space("folded", [tab("f1")]),
    space("far", [tab("r1")], { machine: "box" }),
  ];
  const { copy, data, size } = await mount(t, { spaces });
  await copy.click("chev-one");
  await copy.click("chev-far");
  for (const [width, zoom] of WIDTHS) {
    data.zoom = zoom;
    await size(width);
    const wide = width / zoom >= 160;
    const x = wide ? 37 : 1, height = wide ? 28 : 26;
    const row = (id) => copy.get("tree").kids.map((k) => (k.id ? k : k.kids[0])).find((k) => k.id === id);
    for (const [id, tabs] of [["many", ["m1", "m2", "m3"]], ...(wide ? [["one", ["o1"]], ["far", ["r1"]]] : [])]) {
      const start = wide ? [[37, 23, 1, 7]] : [[1, 13, 1, 13], [2, 13, 5, 1]];
      assert.deepEqual(lines(row(`space-${id}`)), start, `${id} ${width}`);
      tabs.forEach((tabId, i) => {
        const last = i === tabs.length - 1;
        assert.deepEqual(lines(row(`tab-${tabId}`)),
          [[x, 0, 1, last ? height / 2 + 1 : height], wide ? [38, 14, 5, 1] : [2, 13, 4, 1]], `${tabId} ${width}`);
        assert.equal(row(`tab-${tabId}`).styles.h[0], height);
        assert.ok(row(`tab-${tabId}`).styles.relative);
      });
    }
    for (const id of ["none", "folded", ...(wide ? [] : ["one", "far"])]) assert.deepEqual(lines(row(`space-${id}`)), [], `${id} ${width}`);
    for (const id of ["machine-local", "machine-remote-box"]) assert.equal(styled(copy.get(id), "absolute").length, 0);
  }
});

test("the shown space takes the highlight only when it has no shown tab", async (t) => {
  const { copy, data, size } = await mount(t);
  for (const width of [248, 44]) {
    await size(width);
    data.spaces = three();
    copy.draw();
    assert.equal(copy.get("space-a").styles.bg, undefined, `${width}`);
    assert.equal(styled(copy.get("tab-a1"), "bg", "theme.selected").length, 1);
    data.spaces[0].tabs[0].active = false;
    copy.draw();
    assert.equal(copy.get("space-a").styles.bg[0], "theme.selected");
    assert.equal(styled(copy.get("tree"), "bg", "theme.selected").length, 1);
  }
});

test("a split tab has a bar per pane, with a plus past four; the focused one is taller", async (t) => {
  const panes = (n, focus) => Array.from({ length: n }, (_, i) => pane("s", {}, { pane: `p${i}`, focused: i === focus }));
  const split = (count) => [space("a", [tab("s", { active: true, panes: count })], { active: true })];
  const { copy, data, size } = await mount(t);
  const plain = [3, 2, "theme.muted"], tall = [3, 4, "theme.foreground"];
  for (const width of [248, 44]) {
    await size(width);
    for (const [count, left, w] of [[2, 3, 8], [3, 0.5, 13], [4, -2, 18], [5, -3, 21], [12, -3, 21]]) {
      data.spaces = split(count);
      data.panes = panes(count, 1);
      copy.draw();
      const row = copy.get("tab-s");
      assert.deepEqual([strip(row).styles.left[0], strip(row).styles.w[0]], [left, w], `${count} ${width}`);
      assert.deepEqual(bars(row), Array.from({ length: Math.min(count, 4) }, (_, i) => (i === 1 ? tall : plain)));
      assert.equal(styled(strip(row), "size", 5).length, count > 4 ? 1 : 0);
      assert.equal(copy.text(copy.get("tab-s")), width < 160 ? "" : "s");
    }
    for (const count of [0, 1]) {
      data.spaces = split(count);
      data.panes = panes(count, 0);
      copy.draw();
      assert.equal(strip(copy.get("tab-s")), undefined, `${count} ${width}`);
    }
    // No focus, focus past the fourth, and a tab that isn't shown: all bars alike.
    for (const [focus, shown] of [[-1, true], [5, true], [1, false]]) {
      data.spaces = split(6);
      data.spaces[0].tabs[0].active = shown;
      data.panes = panes(6, focus);
      copy.draw();
      assert.deepEqual(bars(copy.get("tab-s")), [plain, plain, plain, plain], `${focus} ${shown}`);
    }
    assert.doesNotMatch(copy.get("tab-s").styles.accessibility_label[0], /focused/);
  }
});

test("a split tab's tooltip and label name its panes; the lead and title stay put", async (t) => {
  const claude = { name: "Claude Code", key: "claude", agent: true, icon: "mods/i/claude.svg" };
  const spaces = [space("box:a", [tab("box:t", { name: "Order flow", active: true, status: "blocked", panes: 4 })], { name: "👍🏽 Markets", active: true, machine: "box" })];
  const panes = [
    pane("box:t", {}, { focused: true }),
    pane("box:t", claude, { status: "working" }),
    pane("box:t", claude, { status: "blocked", name: "reviewer" }),
    { pane: "m", terminal: null, mod: "git", tab: "box:t", title: "git", focused: false },
  ];
  const { copy, data, size } = await mount(t, { spaces, panes });
  const row = () => copy.get("tab-box:t");
  const said = "1 zsh, focused · 2 Claude Code, working · 3 reviewer (Claude Code), blocked · 4 git";
  for (const width of [248, 44]) {
    await size(width);
    assert.equal(row().styles.tooltip[0], `Order flow · blocked · 4 panes · ${said}`);
    assert.equal(row().styles.accessibility_label[0],
      `Space 👍🏽 Markets, tab Order flow, selected, blocked, 4 panes; ${said.replaceAll(" · ", "; ")}`);
    assert.equal(row().styles.role[0], "button");
    assert.deepEqual(asset(row()).filter((a) => a.startsWith("mods/i/")), ["mods/i/claude.svg"]);
    assert.equal(styled(row(), "bg", "theme.blocked").length, 1);
    assert.equal(bars(row())[0][1], 4);
  }

  data.spaces[0].tabs[0].zoomed = true;
  data.spaces[0].tabs[0].panes = 6;
  data.panes = [...panes, pane("box:t"), pane("box:t", {}, { focused: false })];
  panes[0].focused = false;
  data.panes[4].focused = true;
  copy.draw();
  assert.match(row().styles.tooltip[0], /^Order flow · blocked · zoomed · 6 panes · .*4 git · \+2 more$/);
  assert.match(row().styles.accessibility_label[0], /zoomed, blocked, 6 panes;.*5 zsh, focused; 6 zsh$/);

  // The count and the pane list disagree: the count, neutral bars and no pane details.
  data.spaces[0].tabs[0].panes = 3;
  copy.draw();
  assert.equal(row().styles.tooltip[0], "Order flow · blocked · zoomed · 3 panes");
  assert.equal(row().styles.accessibility_label[0], "Space 👍🏽 Markets, tab Order flow, selected, zoomed, blocked, 3 panes");
  assert.deepEqual(bars(row()).map((b) => b[1]), [2, 2, 2]);

  // One pane keeps the plain tooltip, and its label still says what runs there.
  data.spaces[0].tabs[0].panes = 1;
  data.panes = [panes[1]];
  copy.draw();
  assert.equal(row().styles.tooltip[0], "Order flow · zoomed");
  assert.match(row().styles.accessibility_label[0], /1 pane; 1 Claude Code, working$/);
});

test("spaces and chevrons say what they are, and pane changes don't scroll", async (t) => {
  const spaces = three();
  spaces[2].status = "done";
  const { copy, data, spy } = await mount(t, { spaces });
  assert.equal(copy.get("space-a").styles.accessibility_label[0], "Space a, this computer, active, expanded, 2 tabs");
  assert.equal(copy.get("space-c").styles.accessibility_label[0], "Space c, this computer, collapsed, 1 tab, done");
  assert.equal(copy.get("chev-b").styles.accessibility_label[0], "Expand b");
  assert.equal(copy.get("chev-a").styles.accessibility_label, undefined);
  spy();
  copy.draw();
  data.scrolls.splice(0);
  Object.assign(data.spaces[0].tabs[0], { panes: 2, zoomed: true, status: "working" });
  data.panes = [pane("a1", {}, { focused: true }), pane("a1")];
  copy.draw();
  data.panes.reverse();
  copy.draw();
  assert.deepEqual(data.scrolls, []);
});
