// node --test herdr-fleet/test
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildTree, flatten, census, agentsIn, normalize, taskOf, flagsOf, qualify } from "../fleet/tree.js";
import { layoutCanvas, spacesOf } from "../fleet/graph.js";

const claude = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false, agent: true, shell: false };
const shell = { key: "shell", name: "zsh", icon: "icons/shell.svg", tint: true, agent: false, shell: true };

/** A terminals() entry. @param {string} address @param {Record<string, any>} [o] */
const term = (address, o = {}) => ({
  address, state: "live", argv: ["/bin/zsh", "-l"], labels: {}, parent: null, name: null, template: null,
  status: "idle", report: { app: "claude-code", state: o.status ?? "idle" }, program: claude, reported: true, turn: 1, created_ms: 1, ...o,
});

const spaces = [
  { id: "s1", name: "web", machine: null, tabs: [{ id: "a1", name: "1", index: 1 }, { id: "a2", name: "api", index: 2 }] },
  { id: "s2", name: "docs", machine: null, tabs: [{ id: "b1", name: "main", index: 1 }] },
  { id: "s3", name: "empty", machine: null, tabs: [{ id: "c1", name: "1", index: 1 }] },
];

test("headless sub-agents nest under their parent, at any depth", () => {
  const terminals = [
    term("t1", { labels: { "herdr.space": "s2", "herdr.tab": "b1" }, status: "working" }),
    term("t2", { parent: "t1", name: "worker", labels: { where: "docs / main" }, status: "working" }),
    term("t3", { parent: "t2", name: "grandchild", status: "blocked", report: { app: "claude-code", state: "blocked", kind: "permission" } }),
    term("t4", { parent: "t3", name: "great", status: "done" }),
  ];
  const agents = [{ address: "t1", space: "s2", tab: "b1", pane: "p1" }];
  const { roots, byAddress } = buildTree({ terminals, agents, spaces });
  const docs = roots.find((r) => r.id === "space:s2");
  assert.equal(docs.children.length, 1, "one tab: agents sit straight under the space");
  const t1 = docs.children[0];
  assert.equal(t1.id, "t1");
  assert.equal(t1.headless, false);
  assert.deepEqual(t1.children.map((c) => c.id), ["t2"]);
  assert.equal(byAddress.get("t3").depth, 2);
  assert.equal(byAddress.get("t2").headless, true);
  assert.equal(byAddress.get("t4").status, "idle", "a pane-less sub-agent's done reads idle");
  assert.equal(t1.rollup, "blocked");
  assert.equal(docs.rollup, "blocked");
  assert.equal(t1.count, 4);
});

test("placement falls back from agents() to labels to the where label", () => {
  const terminals = [
    term("t1", { labels: { "herdr.space": "s1", "herdr.tab": "a1" } }),
    term("t2", { labels: { where: "web / api" } }), // no herdr labels (e.g. started from mobile)
    term("t3", {}), // nowhere
  ];
  const { roots } = buildTree({ terminals, agents: [], spaces });
  const web = roots.find((r) => r.id === "space:s1");
  assert.deepEqual(web.children.map((c) => c.kind), ["tab", "tab"], "two tabs with agents keep the tab level");
  assert.deepEqual(web.children.map((c) => c.children[0].id), ["t1", "t2"]);
  const un = roots.find((r) => r.unplaced);
  assert.deepEqual(un.children.map((c) => c.id), ["t3"]);
});

test("spaces without agents still show, in spaces() order", () => {
  const { roots } = buildTree({ terminals: [term("t1", { labels: { "herdr.space": "s2" } })], agents: [], spaces });
  assert.deepEqual(roots.map((r) => r.label), ["web", "docs", "empty"]);
  assert.equal(roots[2].count, 0);
});

test("shells hide unless asked, but a shell that started an agent shows", () => {
  const terminals = [
    term("t1", { program: shell, reported: false, status: null, report: null, labels: { "herdr.space": "s1", "herdr.tab": "a1" } }),
    term("t2", { program: shell, reported: false, status: null, report: null, labels: { "herdr.space": "s1", "herdr.tab": "a1" } }),
    term("t3", { parent: "t2", name: "spawned" }),
  ];
  const a = buildTree({ terminals, agents: [], spaces });
  assert.deepEqual(agentsIn(a.roots).map((n) => n.id), ["t2", "t3"]);
  const b = buildTree({ terminals, agents: [], spaces, showShells: true });
  assert.deepEqual(agentsIn(b.roots).map((n) => n.id), ["t1", "t2", "t3"]);
});

test("remote machines group under machine nodes with qualified parents", () => {
  const remoteSpaces = [...spaces, { id: "pi/s9", name: "box", machine: "pi", tabs: [{ id: "pi/x1", name: "1", index: 1 }] }];
  const terminals = [
    term("t1", { labels: { "herdr.space": "s1", "herdr.tab": "a1" } }),
    term("pi/t5", { labels: { "herdr.space": "pi/s9" } }),
    term("pi/t6", { parent: "t5", name: "remote-kid" }),
  ];
  const { roots, byAddress } = buildTree({ terminals, agents: [], spaces: remoteSpaces });
  assert.deepEqual(roots.map((r) => r.label), ["LOCAL", "PI"]);
  assert.equal(byAddress.get("pi/t6").term.parent, "pi/t5");
  assert.deepEqual(byAddress.get("pi/t5").children.map((c) => c.id), ["pi/t6"]);
  assert.equal(qualify("t5", "pi/t6"), "pi/t6".replace("t6", "t5"));
});

test("local-only fleets stay flat and unprefixed", () => {
  const terminals = [term("t1", { labels: { "herdr.space": "s1", "herdr.tab": "a1" } })];
  const { roots } = buildTree({ terminals, agents: [], spaces });
  assert.ok(roots.every((r) => r.kind === "space"), "no machine nodes for a local-only fleet");
  assert.deepEqual(roots.map((r) => r.label), ["web", "docs", "empty"]);
  const { groups, empty } = spacesOf(roots);
  assert.deepEqual(groups.map((g) => g.label), ["web"]);
  assert.deepEqual(empty.map((e) => e.label), ["docs", "empty"]);
});

test("a single remote space keeps its machine node and pi prefix", () => {
  const remoteSpaces = [{ id: "pi/s9", name: "box", machine: "pi", branch: "remote-main", tabs: [{ id: "pi/x1", name: "1", index: 1 }] }];
  const terminals = [term("pi/t5", { labels: { "herdr.space": "pi/s9", "herdr.tab": "pi/x1" } })];
  const { roots } = buildTree({ terminals, agents: [], spaces: remoteSpaces });
  assert.deepEqual(roots.map((r) => [r.kind, r.label]), [["machine", "PI"]]);
  assert.deepEqual(roots[0].children.map((c) => [c.kind, c.id]), [["space", "space:pi/s9"]]);
  assert.deepEqual(spacesOf(roots).groups.map((g) => g.label), ["pi · box"]);
});

test("a single remote active machine still wraps when local empty spaces exist", () => {
  const remoteSpaces = [...spaces, { id: "pi/s9", name: "box", machine: "pi", tabs: [{ id: "pi/x1", name: "1", index: 1 }] }];
  const terminals = [term("pi/t5", { labels: { "herdr.space": "pi/s9", "herdr.tab": "pi/x1" } })];
  const { roots } = buildTree({ terminals, agents: [], spaces: remoteSpaces });
  assert.deepEqual(roots.map((r) => [r.kind, r.label]), [["machine", "LOCAL"], ["machine", "PI"]]);
  const { groups, empty } = spacesOf(roots);
  assert.deepEqual(groups.map((g) => g.label), ["pi · box"]);
  assert.deepEqual(empty.map((e) => e.label), ["web", "docs", "empty"]);
});

test("local active with a remote empty space wraps and prefixes the remote space", () => {
  const remoteSpaces = [...spaces, { id: "pi/s9", name: "remote-empty", machine: "pi", tabs: [{ id: "pi/x1", name: "1", index: 1 }] }];
  const terminals = [term("t1", { labels: { "herdr.space": "s1", "herdr.tab": "a1" } })];
  const { roots } = buildTree({ terminals, agents: [], spaces: remoteSpaces });
  assert.deepEqual(roots.map((r) => [r.kind, r.label]), [["machine", "LOCAL"], ["machine", "PI"]]);
  const pi = roots[1];
  assert.deepEqual(pi.children.map((c) => [c.kind, c.id, c.count]), [["space", "space:pi/s9", 0]]);
  const { groups, empty } = spacesOf(roots);
  assert.deepEqual(groups.map((g) => g.label), ["web"]);
  assert.deepEqual(empty.map((e) => e.label), ["docs", "empty", "pi · remote-empty"]);
});

test("a remote-only empty space still wraps and carries the pi prefix", () => {
  const remoteSpaces = [{ id: "pi/s9", name: "remote-empty", machine: "pi", tabs: [{ id: "pi/x1", name: "1", index: 1 }] }];
  const { roots } = buildTree({ terminals: [], agents: [], spaces: remoteSpaces });
  assert.deepEqual(roots.map((r) => [r.kind, r.label]), [["machine", "PI"]]);
  const { groups, empty } = spacesOf(roots);
  assert.deepEqual(groups, []);
  assert.deepEqual(empty.map((e) => e.label), ["pi · remote-empty"]);
});

test("a single remote unplaced group keeps its machine node and pi prefix", () => {
  const terminals = [term("pi/t5")];
  const { roots } = buildTree({ terminals, agents: [], spaces: [] });
  assert.deepEqual(roots.map((r) => [r.kind, r.label]), [["machine", "PI"]]);
  assert.deepEqual(roots[0].children.map((c) => [c.kind, c.unplaced, c.id]), [["space", true, "space:?:pi"]]);
  assert.deepEqual(spacesOf(roots).groups.map((g) => g.label), ["pi · unplaced"]);
});

test("local and remote active machines both stay wrapped and qualified", () => {
  const remoteSpaces = [...spaces, { id: "pi/s9", name: "box", machine: "pi", tabs: [{ id: "pi/x1", name: "1", index: 1 }] }];
  const terminals = [
    term("t1", { labels: { "herdr.space": "s1", "herdr.tab": "a1" } }),
    term("pi/t5", { labels: { "herdr.space": "pi/s9", "herdr.tab": "pi/x1" } }),
  ];
  const { roots } = buildTree({ terminals, agents: [], spaces: remoteSpaces });
  assert.deepEqual(roots.map((r) => [r.kind, r.label]), [["machine", "LOCAL"], ["machine", "PI"]]);
  const { groups, empty } = spacesOf(roots);
  assert.deepEqual(groups.map((g) => g.label), ["web", "pi · box"]);
  assert.deepEqual(empty.map((e) => e.label), ["docs", "empty"]);
});

test("finished sub-agents show briefly after ending, or all with showFinished", () => {
  const terminals = [term("t1", { labels: { "herdr.space": "s1", "herdr.tab": "a1" } })];
  const extra = [
    { address: "t8", agent: "claude-code", name: "old", parent: "t1", state: "finished", reason: "exited", exit_code: 0 },
    { address: "t9", agent: "claude-code", name: "fresh", parent: "t1", state: "finished", reason: "killed" },
  ];
  const now = 10_000_000;
  const a = buildTree({ terminals, extra, agents: [], spaces, ended: { t9: now - 1000 }, now });
  assert.deepEqual(agentsIn(a.roots).map((n) => n.id), ["t1", "t9"]);
  const b = buildTree({ terminals, extra, agents: [], spaces, showFinished: true, now });
  assert.deepEqual(agentsIn(b.roots).map((n) => n.id).sort(), ["t1", "t8", "t9"]);
  assert.equal(census(b.roots).finished, 2);
});

test("flatten folds, filters and draws tree lines", () => {
  const terminals = [
    term("t1", { labels: { "herdr.space": "s2" } }),
    term("t2", { parent: "t1", name: "alpha" }),
    term("t3", { parent: "t2", name: "beta" }),
    term("t4", { parent: "t1", name: "gamma" }),
  ];
  const { roots } = buildTree({ terminals, agents: [], spaces });
  const rows = flatten(roots, new Set());
  const lines = Object.fromEntries(rows.filter((r) => r.node.kind === "agent").map((r) => [r.node.id, r.lines.join("")]));
  assert.deepEqual(lines, { t1: "", t2: "├", t3: "│└", t4: "└" });
  assert.ok(!flatten(roots, new Set(["t1"])).some((r) => r.node.id === "t2"));
  const hits = flatten(roots, new Set(["t1", "space:s2"]), "beta").map((r) => r.node.id);
  assert.deepEqual(hits, ["space:s2", "t1", "t2", "t3"], "a filter shows matches and their ancestors, ignoring folds");
});

test("census counts done, idle, unknown and headless agents", () => {
  const terminals = [
    term("t1", { status: "done" }),
    term("t2", { parent: "t1", status: "done" }),
    term("t3", { status: "idle" }),
    term("t5", { status: "error", labels: { "herdr.space": "s1" } }),
    term("t4", { status: null, report: null }),
  ];
  const agents = [
    { address: "t1", space: "s1", tab: "a1", pane: "p1" },
    { address: "t3", space: "s1", tab: "a1", pane: "p2" },
    { address: "t4", space: "s1", tab: "a1", pane: "p3" },
  ];
  const { roots } = buildTree({ terminals, agents, spaces });
  const c = census(roots);
  assert.equal(c.live, 5);
  assert.equal(c.error, 1);
  assert.equal(c.done, 1);
  assert.equal(c.idle, 2, "a headless sub-agent's done reads idle");
  assert.equal(c.unknown, 1, "a pane terminal with no reported status is unknown");
  assert.equal(c.headless, 2);
  assert.equal(c.blocked + c.error + c.working + c.done + c.idle + c.unknown, c.live);
});

test("a pane terminal absent from agents() is placed by its pane and is not headless", () => {
  const terminals = [
    term("t1", { status: "working" }),
    term("t2", { parent: "t1", status: "done" }),
    term("t1hc", { status: null, report: null }),
  ];
  const agents = [{ address: "t1", space: "s1", tab: "a1", pane: "p1" }];
  const panes = [
    { pane: "p1", terminal: "t1", tab: "a1", focused: false },
    { pane: "p2", terminal: "t1hc", tab: "a2", focused: true },
    { pane: "pm", terminal: null, tab: "a1", focused: false },
  ];
  const { roots, byAddress } = buildTree({ terminals, agents, panes, spaces });
  const web = roots.find((r) => r.id === "space:s1");
  const api = web.children.find((t) => t.label === "api");
  assert.equal(api.children[0].id, "t1hc");
  const hc = byAddress.get("t1hc");
  assert.equal(hc.headless, false, "it has a pane even though agents() omits it");
  assert.equal(hc.pane, "p2");
  assert.equal(hc.focused, true);
  assert.equal(hc.status, null);
  const sub = byAddress.get("t2");
  assert.equal(sub.headless, true, "a real headless sub-agent stays headless");
  const c = census(roots);
  assert.equal(c.live, 3);
  assert.equal(c.headless, 1);
  assert.equal(c.unknown, 1);
  assert.equal(c.working, 1);
  assert.equal(c.idle, 1);
});

const alphaBeta = [
  { id: "alpha", name: "alpha", machine: null, tabs: [{ id: "a1", name: "1", index: 1 }] },
  { id: "beta", name: "beta", machine: null, tabs: [{ id: "b1", name: "1", index: 1 }] },
];

test("a sub-agent with its own pane in another space roots there, without a cross-space edge", () => {
  const terminals = [
    term("t1", { status: "working" }),
    term("t2", { parent: "t1", name: "worker", status: "working" }),
  ];
  const agents = [
    { address: "t1", space: "alpha", tab: "a1", pane: "p1" },
    { address: "t2", space: "beta", tab: "b1", pane: "p2" },
  ];
  const { roots, byAddress } = buildTree({ terminals, agents, spaces: alphaBeta });
  const alpha = roots.find((r) => r.id === "space:alpha");
  const beta = roots.find((r) => r.id === "space:beta");
  assert.equal(alpha.count, 1);
  assert.equal(beta.count, 1);
  assert.deepEqual(alpha.children.map((c) => c.id), ["t1"]);
  assert.deepEqual(beta.children.map((c) => c.id), ["t2"]);
  assert.equal(byAddress.get("t1").children.length, 0, "not also rendered under its parent");
  assert.equal(byAddress.get("t2").term.parent, "t1", "dossier parent link stays");
  assert.equal(byAddress.get("t2").headless, false);
  const g = layoutCanvas(roots, [], 1200, { height: 800 });
  const areas = Object.fromEntries(g.areas.map((a) => [a.id, a]));
  assert.equal(areas["space:alpha"].count, 1);
  assert.equal(areas["space:beta"].count, 1);
  assert.equal(g.nodes.find((n) => n.id === "t2").area, "space:beta");
  assert.ok(!g.edges.some((e) => e.kind === "parent" && [e.from, e.to].includes("t1") && [e.from, e.to].includes("t2")));
});

test("headless and same-space children still nest under their parent", () => {
  const terminals = [
    term("t1"),
    term("t2", { parent: "t1", name: "headless" }),
    term("t3", { parent: "t1", name: "same-space" }),
  ];
  const agents = [
    { address: "t1", space: "alpha", tab: "a1", pane: "p1" },
    { address: "t3", space: "alpha", tab: "a1", pane: "p3" },
  ];
  const { roots, byAddress } = buildTree({ terminals, agents, spaces: alphaBeta });
  const alpha = roots.find((r) => r.id === "space:alpha");
  assert.equal(alpha.count, 3);
  assert.equal(roots.find((r) => r.id === "space:beta").count, 0);
  assert.deepEqual(byAddress.get("t1").children.map((c) => c.id), ["t2", "t3"]);
  assert.equal(byAddress.get("t2").headless, true);
  assert.equal(byAddress.get("t3").headless, false);
});

test("normalize reads the report, task and flags", () => {
  const t = normalize(term("t1", {
    argv: ["claude", "--model", "opus", "--effort", "high", "Read BRIEF.md and build the reference implementation"],
    status: "blocked", report: { app: "claude-code", state: "blocked", kind: "permission", msg: "Edit x.rs", progress: 40 },
  }));
  assert.equal(t.status, "blocked");
  assert.equal(t.report.kind, "permission");
  assert.equal(t.report.progress, 40);
  assert.equal(taskOf(t), "Read BRIEF.md and build the reference implementation");
  assert.deepEqual(flagsOf(t), { model: "opus", effort: "high" });
  // An hc ls summary (finished) has the status object in `status` or nothing.
  const f = normalize({ address: "t2", agent: "pi", state: "finished", reason: "exited", exit_code: 1 });
  assert.equal(f.live, false);
  assert.equal(f.agent, true);
  assert.equal(f.status, null);
});
