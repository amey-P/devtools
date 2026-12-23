// Which folder, machine and terminal the board means, and when it reads. The letters are the review's.
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bd, mount, row } from "./host.mjs";
import { fake, open, start } from "./fake.mjs";

const { openBoard, takePlace } = await import("../open.js");
const { pasteTarget } = await import("../paste.js");
const { cardLayout } = await import("../text.js");
const { findIds } = await import("../commits.js");

const pane = (terminal, more = {}) => ({ pane: "p" + terminal, tab: "t1", terminal, cwd: "/repo", program: { name: terminal }, title: "", name: null, status: null, focused: false, ...more });
const at = (terminal, cwd = "/repo") => ({ tab: "t1", pane: "p" + terminal, terminal, shown: null, cwd });
const board = { tab: "t1", pane: null, terminal: null, shown: null, cwd: null };
const beads = [row("demo-1")], ready = ["demo-1"];

test("G: the paste goes to the last terminal that had the keyboard, also in the same repo", async () => {
  const m = await mount({ exec: bd({ "/repo": { beads, ready } }).exec, props: { overlay: "o1" }, more: { panes: [pane("t1", { focused: true }), pane("t2")], keyboard: at("t1") } });
  m.keyboard = board; await m.draw();
  assert.equal(m.in(() => pasteTarget(m.view)).name, "t1");
  m.keyboard = at("t2"); await m.draw();
  m.keyboard = board; await m.draw();
  assert.equal(m.in(() => pasteTarget(m.view)).name, "t2");
  m.panes = [];
  m.keyboard = { ...board, tab: "t9" }; await m.draw();
  assert.equal(m.view.terminal, null, "unknown in another tab");
});

test("G: a cd beside the folder shown does not cancel a paste", async () => {
  const m = await mount({ exec: bd({ "/repo": { beads, ready } }).exec, props: { overlay: "o1" }, more: { panes: [pane("t1", { focused: true }), pane("t2")], keyboard: at("t1") } });
  await m.draw(); await m.draw();
  const { generation } = m.view;
  m.panes = [pane("t1", { focused: true }), pane("t2", { cwd: "/tmp" })];
  await m.draw();
  assert.equal(m.view.generation, generation);
});

test("H: the folder is read before the board takes the keyboard", async () => {
  const m = await mount({ exec: bd({ "/repo": { beads, ready }, "/other": { beads: [row("demo-9")], ready: [] } }).exec, props: { overlay: "o1" },
    more: { panes: [pane("t2", { cwd: "/other" }), pane("t1")], keyboard: (m) => (m.owner ? board : at("t1")) } });
  await m.draw();
  assert.ok(m.view.model.byId.has("demo-1"));
});

test("H: a local terminal in a remote space is read here, a remote one there", async () => {
  for (const [terminal, on] of [["t1", null], ["vps/t1", "vps"]]) {
    const io = fake(), m = await open(io, { machine: "vps", more: { panes: [pane(terminal, { focused: true })], keyboard: at(terminal) } });
    assert.equal(m.view.place.on, on);
    assert.deepEqual([...new Set(io.on)], [on]);
  }
});

test("H: a folder whose machine is only guessed is read-only", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b", more: { panes: [], keyboard: { ...board, cwd: "/repo" } } });
  await m.press("c"); await m.draw();
  assert.match(m.view.result.text, /not known which machine/);
  assert.equal(io.writes.length, 0);
});

test("I: the board stays at the folder the sidebar is held at, on its machine", async () => {
  const io = fake({ "/repo": start(), "/pinned": [row("demo-b", { title: "Pinned one" })] });
  const side = await mount({ exec: io.exec, props: { sidebar: true, folder: "/pinned", on: "vps" } });
  await side.draw();
  side.in(() => openBoard(side.view, { sel: "demo-b" }));
  const other = await mount({ exec: io.exec, props: { sidebar: true }, fresh: false });
  await other.draw();
  const m = await mount({ exec: io.exec, props: { overlay: "o1" }, fresh: false });
  await m.draw(); await m.draw();
  assert.deepEqual([m.view.place.cwd, m.view.place.on, m.view.shown], ["/pinned", "vps", "demo-b"]);
  assert.equal(takePlace("o1"), null);
  side.in(() => openBoard(side.view, { sel: "demo-b" }));
  await mount({ exec: io.exec, props: {}, fresh: false });
  assert.equal(takePlace("o1").sel, "demo-b", "a copy that is no board window leaves it alone");
});

test("I: a bead that is not there is said, and nothing else takes its place", async () => {
  const io = fake(), side = await mount({ exec: io.exec, props: { sidebar: true } });
  await side.draw();
  for (const ask of [{ sel: "demo-zz" }, { sel: "demo-b", db: "elsewhere" }]) {
    side.in(() => openBoard(side.view, { sel: ask.sel }));
    const m = await mount({ exec: io.exec, props: { overlay: "o1", ...(ask.db ? { db: ask.db } : {}) }, fresh: false });
    await m.draw(); await m.draw();
    assert.equal(m.view.shown, null);
    assert.match(m.view.result.text, new RegExp(ask.sel + " is not among"));
    m.view.refresh(m.cx); await m.draw(); await m.draw();
    assert.equal(m.view.shown, null, "nor after the next read");
  }
});

const counted = async (props, more) => {
  const io = bd({ "/repo": { beads, ready } }), ui = await mount({ exec: io.exec, props, more });
  await ui.draw(); await ui.draw();
  return { io, ui, reads: () => io.count("ready") };
};

test("J: polls run in sight, and nothing runs out of sight", async () => {
  for (const [props, hide, show] of [[{ overlay: "o1" }, (ui) => { ui.visible = false; }, (ui) => { ui.visible = true; }],
    [{ sidebar: true }, (ui) => { ui.options = { show_board: false }; }, (ui) => { ui.options = { show_board: true }; }]]) {
    const { ui, reads } = await counted(props), first = reads();
    ui.fire(30000); await ui.draw();
    assert.equal(reads(), first + 1, "the 30s poll reads");
    hide(ui);
    ui.fire(30000); ui.fire(10000);
    for (let i = 0; i < 3; i++) { ui.watches.at(-1).fire(["/repo/.beads/last-touched"]); await ui.draw(); }
    ui.fire(300); ui.fire(2000); await ui.draw();
    assert.equal(reads(), first + 1);
    show(ui);
    ui.fire(2000); ui.fire(2000); await ui.draw(); await ui.draw();
    ui.fire(2000); await ui.draw();
    assert.equal(reads(), first + 2, "one read makes up for all");
  }
});

test("J: a poll during a read adds none", async () => {
  const { ui, reads } = await counted({ overlay: "o1" }), first = reads(), { exec } = ui;
  ui.exec = (argv, o) => { if (argv[1] === "ready" && reads() === first) ui.fire(30000); return exec(argv, o); };
  ui.view.refresh(ui.cx);
  await ui.draw(); await ui.draw();
  assert.equal(reads(), first + 1);
});

test("J: another pane of the same repo costs no full read", async () => {
  const { ui, reads } = await counted({ overlay: "o1" }), first = reads();
  ui.folder = "/repo/src"; await ui.draw(); await ui.draw();
  assert.equal(ui.view.place.cwd, "/repo/src");
  assert.equal(ui.view.settledGen, ui.view.generation);
  assert.equal(reads(), first);
});

test("J: a closed panel reads no detail, and opening it does", async () => {
  const { ui, io } = await counted({ overlay: "o1" });
  ui.view.hidePanel(ui.cx); await ui.draw();
  const before = io.count("--id");
  ui.view.refresh(ui.cx); await ui.draw(); await ui.draw();
  assert.equal(io.count("--id"), before);
  ui.view.showPanel(ui.cx); await ui.draw();
  assert.equal(io.count("--id"), before + 1);
});

test("J: idle git reads neither the history nor the diffs, also with one checkout", async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "beads-idle-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@example.com", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@example.com" };
  const git = (...args) => execFileSync("git", args, { cwd: dir, env });
  git("init", "-q", "-b", "main");
  writeFileSync(join(dir, "f"), "one\n"); git("add", "f"); git("commit", "-qm", "one"); writeFileSync(join(dir, "f"), "two\n");
  const io = bd({ [dir]: { beads, ready } }), ran = [];
  let out = 0;
  const ui = await mount({ folder: dir, props: { overlay: "o1" }, exec: ([cmd, ...args], o) => {
    if (cmd !== "git") return io.exec([cmd, ...args], o);
    ran.push(args); out++;
    return new Promise((done) => execFile("git", args, { cwd: o.cwd, env }, (e, stdout, stderr) => { out--; done({ code: e ? Number(e.code) || 1 : 0, stdout, stderr }); }));
  } });
  const quiet = async (what) => { for (const end = Date.now() + 10000; out || !what();) { assert.ok(Date.now() < end); await new Promise((r) => setTimeout(r, 10)); } await ui.draw(); };
  await quiet(() => ui.view.git.here && ui.view.linksKey);
  await quiet(() => !ui.view.gitLane.busy && !ui.view.linksLane.busy);
  ran.length = 0;
  ui.fire(10000);
  await quiet(() => ran.length && !ui.view.gitLane.busy && !ui.view.linksLane.busy);
  assert.equal(ui.view.git.here.branch, "main");
  assert.deepEqual(ran.filter((a) => a.includes("diff") || a.includes("show") || (a.includes("log") && !a.includes("-1"))), []);
});

test("K: a refresh reads the text again, and a failure shows beside the old text", async () => {
  const io = fake();
  io.folders["/repo"][0].description = "Old text";
  const m = await open(io), { bd: run } = io;
  assert.equal(m.view.detail.description, "Old text");
  io.folders["/repo"][0].description = "New text";
  m.view.refresh(m.cx); await m.draw(); await m.draw();
  assert.equal(m.view.detail.description, "New text");
  io.bd = async (argv, ...a) => (argv.includes("--id") ? { code: 1, stdout: "", stderr: "Error: locked" } : run(argv, ...a));
  m.view.refresh(m.cx); await m.draw(); await m.draw();
  assert.ok(m.texts().includes("locked") && m.get("detail-retry"));
  assert.equal(m.view.detail.description, "New text");
});

test("K: a card's text follows the title when nothing else changed", () => {
  const cache = new Map(), lines = (title) => cardLayout(cache, { id: "demo-1", title }, 225).lines;
  assert.deepEqual([lines("One"), lines("Two")], [["One"], ["Two"]]);
});

test("K: an empty list that is stale says so, with Retry", async () => {
  let broken = false;
  const io = bd({ "/repo": { beads: [], ready: [] } });
  const ui = await mount({ exec: (argv, o) => (broken && argv[1] === "list" ? { code: 1, stdout: "", stderr: "Error: locked" } : io.exec(argv, o)), props: { sidebar: true, block: "b" } });
  await ui.draw();
  broken = true;
  ui.view.refresh(ui.cx); await ui.draw();
  assert.ok(ui.get("side-stale") && ui.get("retry"));
});

test("K: IDs with dashes are whole words", () => {
  assert.deepEqual(findIds("see demo-1-old", new Set(["demo-1"])), []);
});
