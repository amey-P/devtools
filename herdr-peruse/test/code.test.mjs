// Code blocks, callouts, task lists and headings (mod/code.js, syntax.js, shape.js): the editors behind them are made
// after a draw and released when nothing shows them, and what is quoted is the markdown as written.
//   node --test herdr-peruse/test/code.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { walk } from "../../scripts/harness/host.mjs";
import { splitBlocks } from "../mod/blocks.js";
import { markdownShape } from "../mod/shape.js";
import { diffKind, fence, syntaxFor } from "../mod/syntax.js";
import { openReader } from "./reader.scenario.js";

const CONFIG = "data/peruse/config.json";
const DOC = `# Title

\`\`\`ts
const a = 1;
\`\`\`

\`\`\`python
b = 2
\`\`\`
`;

/** Records every editor made from now on: its options, whether it was released, and its handlers. */
function editors(host) {
  const { values } = [.../** @type {any} */ (globalThis).__herdrHosts.values()].at(-1);
  const made = [], make = values["gpui-base/EditorState"].new;
  values["gpui-base/EditorState"].new = (o) => {
    host.refuse?.(o);
    const s = make(o), e = { o, released: 0, on: {} };
    made.push(e);
    return new Proxy(s, { get: (t, k) => (k === "release" ? () => { e.released++; } : k === "on" ? (ev, fn) => { e.on[ev] = fn; } : t[k]) });
  };
  const live = () => made.filter((e) => !e.released);
  return { made, live };
}

/** A review of `text` as a file, with its editors recorded. */
async function review(text, o = {}) {
  let log;
  const r = await openReader({ req: null, props: (h) => ({ kind: "file", file: h.at("docs/x.md") }), ...o,
    before: (h) => { log = editors(h); h.write("docs/x.md", text); o.config && h.write(CONFIG, o.config); o.refuse && (h.refuse = o.refuse); } });
  return { ...r, log, nodes: () => walk(r.copy.tree).map((n) => n.node),
    async write(path, value) { r.host.write(path, value); await r.host.advance(200); } };
}
const textViews = (nodes) => nodes.filter((n) => n.tag.startsWith("TextView")).map((n) => n.styles.new[1]);
const reviewOf = async (text, body, o) => { const r = await review(text, o); try { await body(r); } finally { r.host.close(); } };

test("each code block gets one read-only editor, in the language its name stands for", () => reviewOf(DOC, async (r) => {
  assert.deepEqual(r.log.made.map((e) => [e.o.language, e.o.value, e.o.readonly, e.o.soft_wrap]),
    [["javascript", "const a = 1;", true, false], ["python", "b = 2", true, false]]);
  assert.equal(r.nodes().filter((n) => n.tag === "Editor.new").length, 2);
  for (let i = 0; i < 3; i++) await r.copy.send("blk-1", "on_hover", i % 2 === 0);
  assert.equal(r.log.made.length, 2, "redraws reuse them");
}));

test("the height follows the lines, before and after the editor is there", () => reviewOf("```js\na\nb\nc\n```\n", async (r) => {
  assert.deepEqual(r.copy.get("b-0-0-text").styles.h, [63]);
}));

test("equal blocks get an editor each", () => reviewOf("```js\na\n```\n\n```js\na\n```\n", async (r) => {
  assert.equal(r.log.live().length, 2);
}));

test("closing releases every editor", () => reviewOf(DOC, async (r) => {
  assert.equal(r.log.live().length, 2);
  r.copy.close();
  assert.deepEqual(r.log.made.map((e) => e.released), [1, 1]);
}));

test("a reload releases the editors of the text that went, and keeps the rest", () => reviewOf(DOC, async (r) => {
  await r.write("docs/x.md", DOC.replace("b = 2", "b = 3"));
  assert.deepEqual(r.log.made.map((e) => [e.o.value, e.released]), [["const a = 1;", 0], ["b = 2", 1], ["b = 3", 0]]);
  await r.write("docs/x.md", "No code.\n");
  assert.equal(r.log.live().length, 0);
}));

for (const [name, ui, check] of [
  ["theme", { codeTheme: "github" }, (o) => assert.equal(o.syntax.keyword, "#cf222e")],
  ["font", { codeFont: "Menlo" }, (o) => assert.equal(o.font_family, "Menlo")],
  ["size", { codeSize: 18 }, (o) => assert.equal(o.font_size, 18)],
]) test(`a change of code ${name} replaces the editors`, () => reviewOf(DOC, async (r) => {
  assert.equal(r.log.made[0].o.font_family, undefined, "Herdr's code font until one is picked");
  await r.write(CONFIG, { ui });
  assert.deepEqual(r.log.made.map((e) => e.released), [1, 1, 0, 0]);
  check(r.log.made[2].o);
}));

test("a language nobody knows draws plain, and so does one the editor refuses", () => reviewOf("```nonsense\nx\n```\n\n```odd\ny\n```\n", async (r) => {
  assert.deepEqual(r.log.made.map((e) => e.o.language), ["nonsense", "text"]);
  assert.equal(r.nodes().filter((n) => n.tag === "Editor.new").length, 2);
}, { refuse: (o) => { if (o.language === "odd") throw new Error("no such language"); } }));

test("⌘Enter in code reaches the review, though the editor has the keyboard", () => reviewOf(DOC, async (r) => {
  let sent = 0;
  r.copy.view.reader.submitKey = () => { sent++; };
  r.copy.within(r.log.made[0].on.submit, { secondary: false }, r.copy.cx);
  r.copy.within(r.log.made[0].on.submit, { secondary: true }, r.copy.cx);
  assert.equal(sent, 1);
}));

test("struck-out code keeps its colours under the strike; a partly quoted note brings back the tint", async () => {
  const src = "```js\nconst a = 1;\n```";
  const note = (type, quote) => ({ "draft.json": [{ id: "n1", block: 0, type, quote, text: "x", created: 1 }] });
  for (const [type, quote, plain] of [["delete", src, false], ["comment", src, false], ["comment", "a = 1", true]]) {
    const r = await openReader({ req: { content: src + "\n" }, files: note(type, quote) });
    try {
      const nodes = walk(r.copy.tree).map((n) => n.node);
      const tv = nodes.find((n) => n.tag === "TextView.markdown" && n.styles.new[0] === "b-0-0");
      assert.equal(!!tv, plain, `${type} ${quote}: TextView`);
      assert.equal(nodes.some((n) => n.tag === "Editor.new"), !plain, `${type} ${quote}: Editor`);
      if (plain) assert.equal(tv.styles.highlight_range.length, 3);
      if (type === "delete") assert.ok(walk(nodes.find((n) => n.styles.line_through)).some((n) => n.node.tag === "Editor.new"));
    } finally { r.host.close(); }
  }
});

test("a diff is coloured by its added and removed lines", () => reviewOf("```diff\n--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n same\n```\n", async (r) => {
  assert.equal(r.log.made.length, 0);
  const inks = Object.fromEntries(r.nodes().filter((n) => n.styles.min_h && typeof n.kids[0] === "string").map((n) => [n.kids[0], [n.styles.text_color[0], !!n.styles.bg]]));
  assert.notEqual(inks["-old"][0], inks["+new"][0]);
  assert.deepEqual([inks["-old"][1], inks["+new"][1], inks[" same"][1], inks["+++ b"][1], inks["--- a"][1]], [true, true, false, false, false]);
}));

test("callouts, task items and headings draw their words, and are quoted as written", () => reviewOf(
  "## Head\n\n> [!WARNING]\n> Do **not** stop.\n\n- [x] Done *now*\n  and after\n- [ ] Later\n", async (r) => {
    assert.deepEqual(textViews(r.nodes()), ["Head", "Do **not** stop.", "Done *now*\nand after", "Later"]);
    assert.match(r.copy.text(), /Warning/);
    assert.equal(r.nodes().filter((n) => n.styles.w?.[0] === 14 && n.styles.h?.[0] === 14).length, 2);
    for (let i = 0; i < 4; i++) {
      await r.copy.send(`blk-${i}`, "on_hover", true);
      await r.copy.click(`tb-delete-${i}`);
      r.copy.within(() => r.copy.view.reader.saveEdit(r.copy.cx));
    }
    assert.deepEqual(r.copy.view.reader.anns.map((a) => a.quote),
      ["## Head", "> [!WARNING]\n> Do **not** stop.", "- [x] Done *now*\n  and after", "- [ ] Later"]);
  }));

test("a quote's tint lands on the same words once the frame is drawn apart", async () => {
  const req = { content: "> [!NOTE]\n> Keep **this** safe.\n" };
  const r = await openReader({ req, files: { "draft.json": [{ id: "n1", block: 0, type: "comment", quote: "**this**", text: "x", created: 1 }] } });
  try {
    const tv = walk(r.copy.tree).map((n) => n.node).find((n) => n.tag === "TextView.markdown");
    const [start, end] = tv.styles.highlight_range;
    assert.equal(tv.styles.new[1].slice(start, end), "**this**");
  } finally { r.host.close(); }
});

test("a heading's closing hashes and a plain quote or item are left as they were", () => {
  const of = (md) => markdownShape(splitBlocks(md)[0]);
  assert.equal(of("### A ###").text, "A");
  assert.equal(of("> just a quote"), null);
  assert.equal(of("- [link](x) item"), null);
  assert.equal(of("3. [X] third").number, "3.");
});

test("fences lose their own indent, and an unclosed one runs to the end", () => {
  assert.deepEqual(fence("  ```Py title=a\n  x\n    y\n  ```"), { lang: "py", code: "x\n  y" });
  assert.deepEqual(fence("~~~\na\n```\nb"), { lang: "", code: "a\n```\nb" });
  assert.equal(diffKind("index 1..2"), "file");
});

test("every code theme has a colour for each kind, light and dark", () => {
  const t = { foreground: "#111111", muted: "#222222", dim: "#333333", ansi1: "#1", ansi2: "#2", ansi3: "#3", ansi4: "#4", ansi5: "#5" };
  for (const name of ["herdr", "github", "one", "catppuccin", "grey"]) {
    for (const dark of [false, true]) assert.ok(Object.values(syntaxFor(name, t, dark)).every(Boolean), `${name} ${dark}`);
    if (!["herdr", "grey"].includes(name)) assert.notDeepEqual(syntaxFor(name, t, false), syntaxFor(name, t, true));
  }
});

test("the inbox's editors go with what it showed, and with the inbox", async () => {
  const { load } = await import("../../scripts/harness/host.mjs");
  const { cpSync, mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { MOD } = await import("./reader.scenario.js");
  const dir = mkdtempSync(join(tmpdir(), "peruse-code-"));
  cpSync(MOD, dir, { recursive: true });
  writeFileSync(join(dir, "main.js"), `import { View } from "gpui-kit";
import { theme } from "herdr";
import { Detail } from "./inbox-detail.js";
export default class extends View {
  init(_p, cx) { const no = () => {}; this.detail = new Detail({ sz: (n) => n, cfg: null, refocusList: no, onOutcome: no, openFull: no, goToAgent: no }, cx); }
  render() { return this.detail.render(theme()); }
}`);
  const host = await load(dir);
  try {
    const log = editors(host);
    const item = (id, content) => ({ id, key: id, state: "pending", needsYou: true, removed: false, at: 1, req: { id, kind: "plan", title: id, content, created: 1 } });
    const copy = await host.open({});
    const show = async (it) => { copy.within(() => copy.view.detail.show(it, copy.cx)); await host.advance(600); };
    await show(item("a", "```js\n1\n```"));
    await show(item("b", "```js\n2\n```"));
    assert.deepEqual(log.made.map((e) => e.released), [1, 0]);
    copy.view.detail.release();
    assert.equal(log.live().length, 0);
  } finally { host.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("the Code tab previews two languages through the same editors, and releases them", async () => {
  const { load } = await import("../../scripts/harness/host.mjs");
  const { MOD } = await import("./reader.scenario.js");
  const host = await load(MOD, { name: "peruse" });
  try {
    const log = editors(host);
    const copy = await host.open({ settings: true, float: true, overlay: "o" });
    await host.advance(500);
    copy.within(() => copy.view.settingsWindow.showTab("code"));
    copy.draw();
    await host.advance(100);
    assert.deepEqual(log.live().map((e) => e.o.language), ["js", "python"]);
    await copy.click("st-ui.codeTheme-grey");
    await host.advance(300);
    assert.deepEqual(log.live().map((e) => e.o.language), ["js", "python"]);
    assert.equal(log.made.length, 4);
    await copy.view.settingsWindow.release();
    assert.equal(log.live().length, 0);
  } finally { host.close(); }
});
