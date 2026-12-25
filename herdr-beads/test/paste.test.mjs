import test from "node:test";
import assert from "node:assert/strict";
import { bd, mount, row } from "./host.mjs";

const { boardKey } = await import("../keys.js");
const { pasteLine, receiver, target } = await import("../paste.js");

test("one line, without anything a terminal acts on", () => {
  assert.equal(pasteLine({ id: "demo-1", title: "Fix\r\nthe\tthing\u0003\u001b[31m \u202enow\u2028 ok " }), "demo-1 Fix the thing [31m now ok");
  assert.equal(pasteLine({ id: "demo-1", title: "Ünï 👩‍💻" }), "demo-1 Ünï 👩‍💻");
});

const seat = (terminal, name, title, cwd = "/repo") => ({ terminal, name, title, cwd });
test("the target is named, with its title only when the repo has another of that name", () => {
  const seats = [seat("t1", "Claude Code", "one"), seat("t2", "Claude Code", "two", "/repo/sub"), seat("t3", "zsh", "~"), seat("t4", "zsh", "~", "/repository")];
  assert.equal(target("t1", seats, ["/repo"]).name, "Claude Code · one");
  assert.equal(target("t3", seats, ["/repo"]).name, "zsh");
  assert.equal(target("t9", seats, ["/repo"]), null);
  assert.equal(target(null, seats, ["/repo"]), null);
  assert.equal(receiver({ terminal: "t1", shown: "t2" }), "t2");
  assert.equal(receiver(null), null);
});

const pane = (terminal, name, more = {}) => ({ pane: "p" + terminal, tab: "t1", terminal, cwd: "/repo", program: { name }, title: "", name: null, status: null, focused: false, ...more });

/** A board opened from terminal t1. The board then has the keyboard. */
async function open(seen = [pane("t1", "Claude Code", { focused: true, title: "mine" }), pane("t2", "zsh")]) {
  const beads = [row("demo-1", { title: "Fix\nit" })];
  const m = await mount({ exec: bd({ "/repo": { beads, ready: ["demo-1"] } }).exec, props: { overlay: "o1" }, more: { panes: seen } });
    m.keyboard = { tab: "t1", pane: null, terminal: null, shown: null, cwd: null };
  await m.draw(); await m.draw();
  m.press = async (key) => { m.in(() => boardKey(m.view, { key, keystroke: key, modifiers: {} }, m.cx)); await m.draw(); };
  /** Lets the waits of a paste pass. */
  m.wait = async (times) => { for (let i = 0; i < times; i++) { m.fire(30); await m.draw(); } };
  m.commands = () => m.ran.map(([name]) => name);
  return m;
}

test("focus first, paste once that terminal has the keyboard, close last, never Enter", async () => {
  const m = await open();
  assert.match(m.get("paste-demo-1").fields.tooltip, /Replaces the clipboard/);
  assert.ok(m.texts().includes("Paste into Claude Code"));
  await m.press("i");
  assert.deepEqual(m.ran, [["agent.focus", { terminal: "t1" }]]);
  await m.wait(2);
  assert.deepEqual(m.commands(), ["agent.focus"]);
  assert.deepEqual(m.closed, []);
  m.keyboard = { tab: "t1", pane: "pt1", terminal: "t1", shown: null, cwd: "/repo" };
  await m.wait(1);
  assert.deepEqual(m.ran.at(-1), ["terminal.paste"]);
  assert.equal(m.clipboard, "demo-1 Fix it");
  assert.deepEqual(m.closed, []);
  m.fire(90);
  await m.draw();
  assert.deepEqual(m.closed, ["o1"]);
  assert.deepEqual(m.commands(), ["agent.focus", "terminal.paste"]);
});

test("another terminal with the keyboard gets nothing", async () => {
  const m = await open();
  m.keyboard = { tab: "t1", pane: "pt2", terminal: "t2", shown: null, cwd: "/repo" };
  await m.press("i");
  await m.wait(40);
  assert.deepEqual(m.commands(), ["agent.focus"]);
  assert.match(m.view.result.text, /Not pasted: another terminal/);
  assert.deepEqual(m.closed, []);
  assert.equal(m.view.pasting, false);
});

test("a terminal that is in another folder by then gets nothing", async () => {
  const m = await open();
  await m.press("i");
  m.keyboard = { tab: "t1", pane: "pt1", terminal: "t1", shown: null, cwd: "/elsewhere" };
  await m.wait(1);
  assert.deepEqual(m.commands(), ["agent.focus"]);
  await m.draw();
  assert.ok(m.texts().includes("Not pasted: the folder changed"), "said, whatever that folder has");
});

test("no paste without the clipboard, and none after it changed", async () => {
  const m = await open();
  const write = m.cx.write_to_clipboard;
  m.cx.write_to_clipboard = () => {};
  await m.press("i");
  assert.deepEqual([m.view.result.text, m.commands()], ["Could not copy", []]);
  m.cx.write_to_clipboard = write;
  await m.press("i");
  m.clipboard = "something else";
  m.keyboard = { tab: "t1", pane: "pt1", terminal: "t1", shown: null, cwd: "/repo" };
  await m.wait(1);
  assert.deepEqual(m.commands(), ["agent.focus"]);
  assert.match(m.view.result.text, /clipboard changed/);
});

test("a terminal that is gone has no button, and its key does nothing", async () => {
  const m = await open([pane("t2", "zsh")]);
  assert.equal(m.get("paste-demo-1"), undefined);
  await m.press("i");
  assert.deepEqual([m.view.result.text, m.commands(), m.clipboard], ["No terminal to paste into", [], ""]);
});
