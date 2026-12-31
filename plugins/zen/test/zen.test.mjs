import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

// Exercise the installed Pi's loader and real components, not copies of their private fields.
const globalRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim();
const host = pathToFileURL(join(globalRoot, "@earendil-works/pi-coding-agent/"));
const pi = await import(new URL("dist/index.js", host));
const { Container, Text, visibleWidth, setKeybindings } = await import(
  new URL("node_modules/@earendil-works/pi-tui/dist/index.js", host));
const { KeybindingsManager } = await import(new URL("dist/core/keybindings.js", host));
pi.initTheme("dark");
setKeybindings(new KeybindingsManager({ "app.tools.expand": "ctrl+y" }));
const plugin = join(import.meta.dirname, "..");
const { extensions, errors } = await pi.discoverAndLoadExtensions([plugin], plugin, plugin);
assert.deepEqual(errors, []);
const [start] = extensions[0].handlers.get("session_start");

function mount(chat = new Container()) {
  const doc = new Container();
  doc.children = [new Container(), new Container(), chat];
  let widget, expanded = false;
  const ui = {
    theme: { fg: (_, text) => text },
    getToolsExpanded: () => expanded,
    setToolsExpanded: value => { expanded = value; },
    setWidget: (_, factory) => {
      widget?.dispose?.();
      widget = factory?.({ children: [doc] });
    },
  };
  start({}, { mode: "tui", ui });
  return { chat, doc, widget, ui, expand: ui.setToolsExpanded };
}

const text = text => ({ type: "text", text });
const thought = { type: "thinking", thinking: "detail" };
const assistant = (...content) => new pi.AssistantMessageComponent({ content, stopReason: "stop" });
const tool = id => new pi.ToolExecutionComponent("read", id, { path: id });

test("live parallel tools and mixed answer fold once, round-trip in native order", () => {
  const { chat, doc, expand } = mount();
  const first = tool("one");
  chat.addChild(assistant(text("progress"), { type: "toolCall" }));
  chat.addChild(first);
  assert.match(doc.render(60).join(""), /1 tool call +ctrl\+y/);
  first.updateResult({ content: [text("failure output")], isError: true });
  chat.addChild(tool("two"));
  chat.addChild(assistant(thought));
  const answer = assistant(thought, text("partial"));
  chat.addChild(answer);
  assert.match(doc.render(60).join(""), /partial/);
  answer.updateContent({ content: [thought, text("final")] }, true);
  const collapsed = doc.render(60);
  assert.equal(collapsed.length, 3); // one fold, native answer spacer, answer
  assert.match(collapsed[0], /2 tool calls · 1 failed +ctrl\+y/);
  assert.match(collapsed[2], /final/);
  assert.doesNotMatch(collapsed.join(""), /progress|failure output|detail/);
  assert.ok(doc.render(12).every(line => visibleWidth(line) <= 12));
  expand(true);
  assert.deepEqual(doc.render(60), chat.render(60));
  assert.match(doc.render(60).join(""), /progress.*failure output.*detail.*final/s);
  expand(false);
  doc.invalidate();
  assert.deepEqual(doc.render(60), collapsed);
});

test("Ctrl+Alt+Z restores native Pi, then folds even if tools were expanded", () => {
  const { chat, doc, ui } = mount();
  const toggle = () => extensions[0].shortcuts.get("ctrl+alt+z").handler({ ui });
  chat.addChild(tool("one"));
  assert.match(doc.render(60).join(""), /1 tool call/);
  toggle();
  assert.equal(doc.children[2], chat);
  chat.addChild(tool("two"));
  ui.setToolsExpanded(true);
  toggle();
  assert.equal(ui.getToolsExpanded(), false);
  assert.match(doc.render(60).join(""), /2 tool calls/);
  toggle();
  assert.equal(doc.children[2], chat);
});

test("direct answers stay native; prompts, notices and errors separate groups", () => {
  const { chat, doc } = mount();
  chat.addChild(new pi.UserMessageComponent("question"));
  chat.addChild(assistant(text("direct")));
  assert.deepEqual(doc.render(60), chat.render(60));
  chat.addChild(tool("a"));
  chat.addChild(new Text("permission required", 0, 0));
  chat.addChild(tool("b"));
  chat.addChild(new pi.AssistantMessageComponent({ content: [], stopReason: "error", errorMessage: "offline" }));
  chat.addChild(new pi.UserMessageComponent("next"));
  chat.addChild(assistant(thought, text("reply")));
  assert.match(doc.render(60).join(""), /direct.*1 tool call.*permission required.*1 tool call.*offline.*next.*Thinking.*reply/s);
});

test("an interrupted tool stays visible, and dispose restores the original slot", () => {
  const { chat, doc, widget } = mount();
  chat.addChild(new pi.AssistantMessageComponent({ content: [{ type: "toolCall" }], stopReason: "aborted" }));
  const aborted = tool("interrupted");
  aborted.updateResult({ content: [text("Operation aborted")], isError: true });
  chat.addChild(aborted);
  assert.match(doc.render(60).join(""), /Operation aborted/);
  widget.dispose();
  assert.equal(doc.children[2], chat);
});

test("non-interactive modes and unfamiliar layouts are left alone", () => {
  start({}, { mode: "rpc" });
  const unknown = new Text("custom layout", 0, 0);
  assert.equal(mount(unknown).doc.children[2], unknown);
});
