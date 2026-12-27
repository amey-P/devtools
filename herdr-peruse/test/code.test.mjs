// Code blocks, callouts, task lists and headings (mod/code.js, syntax.js, shape.js): the editors behind them are made
// after a draw and released when nothing shows them, and what is quoted is the markdown as written.
//   node --test herdr-peruse/test/code.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { walk } from "../../scripts/harness/host.mjs";
import { splitBlocks } from "../mod/blocks.js";
import { markdownShape } from "../mod/shape.js";
import { diffKinds, diffSource, fence, syntaxFor } from "../mod/syntax.js";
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
    host.refuse?.(o, host);
    const s = make(o), e = { o, released: 0, on: {}, range: { start: 0, end: 0 } };
    made.push(e);
    return new Proxy(s, { get: (t, k) => (k === "release" ? () => { e.released++; } : k === "on" ? (ev, fn) => { e.on[ev] = fn; }
      : k === "selected_range" ? () => e.range : k === "made" ? e : t[k]) });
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
    [["javascript", "const a = 1;", true, true], ["python", "b = 2", true, true]]);
  assert.equal(r.nodes().filter((n) => n.tag === "Editor.new").length, 2);
  for (let i = 0; i < 3; i++) await r.copy.send("blk-1", "on_hover", i % 2 === 0);
  assert.equal(r.log.made.length, 2, "redraws reuse them");
}));

for (const codeWrap of [true, false]) test(`code can't scroll up or down in its block: the editor is cut off, and holds its text and the room it adds (wrap ${codeWrap})`, () =>
  reviewOf("```js\na\n```\n\n```js\na\nb\n```\n", async (r) => {
    for (const id of ["b-0-0", "b-0-1"]) {
      const box = r.copy.get(`${id}-text`), over = box.kids.at(-1), s = over.styles;
      assert.equal(over.kids[0].tag, "Editor.new");
      assert.deepEqual([!!box.styles.relative, !!box.styles.overflow_hidden, !!s.absolute, s.top, s.bottom], [true, true, true, [0], undefined]);
      // gpui-base adds half the editor's height below the text, and at least 3 rows.
      for (const rows of [1, 2, 3, 4, 10, 1000]) {
        const tall = Math.max(parseFloat(s.h[0]) / 100 * rows, s.min_h[0] / 21);
        assert.ok(rows + Math.max(tall / 2, 3) < tall, `${rows} rows in ${tall}`);
      }
    }
  }, { config: { ui: { codeWrap } } }));

test("the copy keeps a quote and an opening bracket together, as the editor does", () => reviewOf('```sh\n  -e "a" (b) "c"  [d] "e" f\n```\n', async (r) => {
  assert.deepEqual(rowsOf(wrapOf(r.copy).text), [["  ", '-e "a"\u00a0(b) "c"\u00a0\u00a0[d] "e" f']]);
  assert.equal(r.log.made[0].o.value, '  -e "a" (b) "c"  [d] "e" f');
}));

test("unwrapped, the height follows the lines, before and after the editor is there", async () => {
  const before = [];
  await reviewOf("```js\na\nb\nc\n```\n", async (r) => {
    assert.deepEqual(before, [[63]]);
    assert.deepEqual(r.copy.get("b-0-0-text").styles.h, [63]);
    assert.equal(r.log.made[0].o.soft_wrap, false);
  }, { config: { ui: { codeWrap: false } }, refuse: (_o, host) => before.push(host.copy.get("b-0-0-text").styles.h) });
});

/** A wrapped block: its box, the copy that gives it its height and what is laid over that. */
const wrapOf = (copy, id = "b-0-0") => { const box = copy.get(`${id}-text`); return { box, text: box.kids[0], over: box.kids[1] }; };
/** Each line of the copy, as [the indent kept beside its rows, the rest]. */
const rowsOf = (text) => text.kids.map((l) => [l.kids.length > 1 ? l.kids[0].kids[0] : "", l.kids.at(-1).kids[0]]);

test("wrapped, a plain copy that wraps gives the block its height, seen only until the editor is over it", async () => {
  const before = [];
  await reviewOf("```js\nif (a) {\n\n    b\n\tc  d\n}\n```\n", async (r) => {
    assert.deepEqual(before, [[false, undefined]]);
    const { box, text, over } = wrapOf(r.copy);
    assert.deepEqual([box.styles.h, text.styles.h], [undefined, undefined], "no height is worked out");
    assert.deepEqual([!!text.styles.invisible, !!over.styles.absolute, over.styles.top], [true, true, [0]]);
    assert.equal(over.kids[0].tag, "Editor.new");
    assert.deepEqual(rowsOf(text), [["", "if (a) {"], ["", ""], ["    ", "b"], ["", "\tc  d"], ["", "}"]]);
    for (const line of text.kids) {
      assert.deepEqual([line.styles.min_h, line.styles.h], [[21], undefined], "an empty line is a line tall, a long one can grow");
      assert.ok(line.kids.at(-1).styles.whitespace_normal);
    }
    assert.ok(Math.abs(text.styles.line_height[0] * text.styles.text_size[0] - 21) < 1e-9);
    const { o } = r.log.made[0];
    assert.deepEqual([[o.font_family], [o.font_size]], [text.styles.font_family, text.styles.text_size]);
    assert.equal(walk(text).flatMap((n) => n.node.handlers).length, 0, "nothing in it takes the mouse");
  }, { refuse: (_o, host) => { const { text, over } = wrapOf(host.copy); before.push([!!text.styles.invisible, over]); } });
});

test("turning wrapping off, or on, draws the code the other way", () => reviewOf(DOC, async (r) => {
  await r.write(CONFIG, { ui: { codeFont: "Menlo", codeWrap: false } });
  assert.deepEqual(r.log.live().map((e) => e.o.soft_wrap), [false, false]);
  assert.deepEqual(r.copy.get("b-0-1-text").styles.h, [21]);
  await r.write(CONFIG, { ui: { codeFont: "Menlo" } });
  assert.deepEqual(r.log.live().map((e) => e.o.soft_wrap), [true, true]);
  assert.equal(r.copy.get("b-0-1-text").styles.h, undefined);
}));

const codeOf = (n, line = (i) => `line ${i}`) => Array.from({ length: n }, (_, i) => line(i)).join("\n");
test("code of more than 500 lines isn't wrapped: a draw costs no more for its length, and all of it can be read and copied", async () => {
  const plain = [], text = codeOf(3400);
  await reviewOf(`\`\`\`js\n${text}\n\`\`\`\n`, async (r) => {
    const { o } = r.log.made[0];
    assert.deepEqual([o.soft_wrap, o.value === text, r.copy.get("b-0-0-text").styles.h], [false, true, [3400 * 21]]);
    assert.ok(walk(r.copy.get("b-0-0-code")).length < 30);
    assert.ok(plain[0].size < 30 && plain[0].text.includes("line 3399"), "nor before its editor is there");
    let clip = "";
    r.copy.cx.write_to_clipboard = (s) => { clip = s; };
    await r.copy.click("b-0-0-copy");
    assert.equal(clip, text);
  }, { refuse: (_o, host) => { const box = host.copy.get("b-0-0-text"); plain.push({ size: walk(box).length, text: host.copy.text(box) }); } });
  await reviewOf(`\`\`\`js\n${codeOf(500)}\n\`\`\`\n`, async (r) => { assert.equal(r.log.made[0].o.soft_wrap, true); });
});

test("a diff of more than 1,000 lines is an editor over its tints, a strip for each run of lines", () => {
  const line = (i) => `${" -+"[Math.floor(i / 10) % 3]}line ${i}`, at = 12;
  return reviewOf(`\`\`\`diff\n${codeOf(1001, line)}\n\`\`\`\n\n\`\`\`diff\n${codeOf(1000, line)}\n\`\`\`\n`, async (r) => {
    assert.deepEqual(r.log.made.map((e) => [e.o.value, e.o.soft_wrap]), [[codeOf(1001, line), false]], "the shorter one is TextView's");
    const box = r.copy.get("b-0-0-text"), strips = box.kids[0].kids;
    assert.equal(strips.reduce((n, k) => n + k.styles.h[0], 0), 1001 * 21);
    assert.deepEqual(box.styles.h, [1001 * 21]);
    assert.deepEqual(strips.slice(0, 4).map((k) => [k.styles.h[0] / 21, !!k.styles.bg]), [[10, false], [10, true], [10, true], [10, false]]);
    assert.notDeepEqual(strips[1].styles.bg, strips[2].styles.bg);
    r.copy.within(() => { r.copy.view.reader.anns = [{ id: "n1", block: 0, type: "comment", quote: `line ${at}\n`, text: "x", created: 1 }]; r.copy.cx.notify(); });
    await r.host.settle();
    const quote = r.copy.get("b-0-0-text").kids[1];
    assert.deepEqual([quote.styles.top, !!quote.styles.bg], [[at * 21], true]);
  });
});

test("a note on part of long code keeps its editor and its height, and tints the quote's lines", () => {
  const code = codeOf(501, (i) => `line ${i} ${"word ".repeat(i % 7 ? 0 : 60)}`);
  return reviewOf(`\`\`\`js\n${code}\n\`\`\`\n`, async (r) => {
    r.copy.within(() => { r.copy.view.reader.anns = [{ id: "n1", block: 0, type: "comment", quote: "line 12 \nline 13", text: "x", created: 1 }]; r.copy.cx.notify(); });
    await r.host.settle();
    const box = r.copy.get("b-0-0-text"), tints = walk(box).map((n) => n.node).filter((n) => n.styles.bg);
    assert.deepEqual(box.styles.h, [501 * 21]);
    assert.deepEqual(tints.map((n) => [n.styles.top, n.styles.h]), [[[12 * 21], [2 * 21]]]);
    assert.deepEqual(r.log.made.map((e) => e.released), [0], "the same editor");
    assert.equal(walk(box).filter((n) => n.node.tag === "Editor.new").length, 1);
  });
});

for (const [runs, tinted] of [[3000, true], [3001, false]]) test(`a diff of ${runs} runs of lines is ${tinted ? "" : "not "}tinted, and a quote in it is`, () =>
  reviewOf(`\`\`\`diff\n${codeOf(runs, (i) => `${"-+"[i % 2]}line ${i}`)}\n\`\`\`\n`, async (r) => {
    assert.equal(r.copy.get("b-0-0-text").kids[0].kids.length, tinted ? runs : 0);
    assert.ok(tinted || walk(r.copy.get("b-0-0-code")).length < 30);
    r.copy.within(() => { r.copy.view.reader.anns = [{ id: "n1", block: 0, type: "comment", quote: "line 12\n", text: "x", created: 1 }]; r.copy.cx.notify(); });
    await r.host.settle();
    const quote = r.copy.get("b-0-0-text").kids[1];
    assert.deepEqual([quote.styles.top, !!quote.styles.bg], [[12 * 21], true]);
  }));

test("copying wrapped code gives the text as written", () => {
  const long = `const s = "${"word ".repeat(80)}";\n\tnext`;
  return reviewOf("```js\n" + long + "\n```\n", async (r) => {
    let clip = "";
    r.copy.cx.write_to_clipboard = (s) => { clip = s; };
    await r.copy.click("b-0-0-copy");
    assert.deepEqual([clip, r.log.made[0].o.value], [long, long]);
  });
});

test("the Code tab's switch turns wrapping off in its preview, and saves it", () => settingsOf({}, async ({ copy, host, log }) => {
  assert.ok(log.live().every((e) => e.o.soft_wrap));
  // At the default sizes about 75 columns fit.
  assert.ok(log.live().some((e) => e.o.value.split("\n").some((l) => l.length > 85)), "a line long enough to wrap");
  await copy.click("st-ui.codeWrap");
  await host.advance(500);
  assert.ok(log.live().length === 2 && log.live().every((e) => !e.o.soft_wrap));
  assert.equal(JSON.parse(host.read(CONFIG)).ui.codeWrap, false);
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
  assert.equal(r.log.made[0].o.font_family, "Mono", "Herdr's code font until one is picked");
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

const DIFF = "```diff\n--- a\n+++ b\n@@ -1 +1 @@\n-old\n+new\n--- a comment\n same\n```\n";
test("a diff is one selectable text, its added and removed lines tinted", () => reviewOf(DIFF, async (r) => {
  assert.equal(r.log.made.length, 0);
  const views = r.nodes().filter((n) => n.tag === "TextView.markdown");
  assert.equal(views.length, 1);
  assert.deepEqual([views[0].styles.selectable, views[0].styles.new[1]], [[true], DIFF.trimEnd().replace("diff", "")]);
  assert.ok(views[0].styles.highlight_range, "tinted");
  assert.equal(r.nodes().filter((n) => n.styles.rounded && n.styles.pb).length, 0, "no second surface around TextView's");
  assert.ok(r.copy.get("b-0-0-copy"));
}));

test("a diff's marks: removed comments are removals, and offsets land on the drawn text", () => {
  const src = DIFF.trimEnd(), d = diffSource(src);
  assert.deepEqual(d.marks.map((m) => [m.kind, d.text.slice(m.start, m.end)]), [["remove", "-old"], ["add", "+new"], ["remove", "--- a comment"]]);
  assert.equal(d.text.slice(d.map(src.indexOf("old")), d.map(src.indexOf("old") + 3)), "old");
  assert.deepEqual(diffKinds(["--- a", "+++ b", "++ x", "+++ y", "-- z"]), ["file", "file", "add", "add", "remove"]);
});

test("a partly quoted diff stays in its box, with the quote's tint on the words", async () => {
  const src = DIFF.trimEnd();
  const r = await openReader({ req: { content: DIFF }, files: { "draft.json": [{ id: "n1", block: 0, type: "comment", quote: "old", text: "x", created: 1 }] } });
  try {
    assert.ok(r.copy.get("b-0-0-copy"));
    const tv = walk(r.copy.tree).map((n) => n.node).find((n) => n.tag === "TextView.markdown" && n.styles.new[0] === "b-0-0");
    const [start, end] = tv.styles.highlight_range;
    assert.equal(tv.styles.new[1].slice(start, end), "old", src);
  } finally { r.host.close(); }
});

test("a changed block or style keeps its old editor until the new one is there", () => reviewOf(DOC, async (r) => {
  const frames = [];
  r.host.refuse = (_o, host) => frames.push(walk(host.copy.tree).filter((n) => n.node.tag === "Editor.new").length);
  await r.write("docs/x.md", DOC.replace("b = 2", "b = 3"));
  await r.write(CONFIG, { ui: { codeTheme: "github" } });
  assert.deepEqual(frames, [2, 2, 2]);
  assert.equal(r.log.live().length, 2);
}));

test("a block put in above doesn't borrow the editor of one that only moved down", () => reviewOf("```js\none\n```\n", async (r) => {
  let drawn;
  r.host.refuse = (_o, host) => { drawn = walk(host.copy.tree).filter((n) => n.node.tag === "Editor.new").length; };
  await r.write("docs/x.md", "```js\nzero\n```\n\n```js\none\n```\n");
  assert.equal(drawn, 1);
  assert.deepEqual(r.log.made.map((e) => e.released), [0, 0]);
}));

test("when the editor with the keyboard is replaced, the review takes it back", () => reviewOf(DOC, async (r) => {
  const h = r.copy.view.reader.h;
  r.log.made[1].on.focus();
  r.host.state.keyboard = "editor";
  await r.write("docs/x.md", DOC.replace("const a = 1", "const a = 2"));
  assert.equal(r.host.state.keyboard, "editor", "another one was replaced");
  await r.write("docs/x.md", DOC.replace("b = 2", "b = 3"));
  assert.equal(r.host.state.keyboard, h);
}));

test("but not from a note being written", () => reviewOf(DOC, async (r) => {
  r.log.made[0].on.focus();
  await r.copy.send("blk-0", "on_hover", true);
  await r.copy.click("tb-comment-0");
  await r.host.advance(100);
  r.host.state.keyboard = "note";
  await r.write(CONFIG, { ui: { codeTheme: "github" } });
  assert.equal(r.host.state.keyboard, "note");
}));

test("a file with much code gets its editors a few at a time", () => reviewOf("", async (r) => {
  const sizes = [];
  r.host.refuse = () => sizes.push(r.host.state.now);
  await r.write("docs/x.md", Array.from({ length: 55 }, (_, i) => "```js\n" + i + "\n```").join("\n\n") + "\n");
  const per = Object.values(sizes.reduce((o, t) => ({ ...o, [t]: (o[t] ?? 0) + 1 }), {}));
  assert.deepEqual(per, [30, 25]);
}));

test("+ on the code size starts from the size in effect", () => settingsOf({ ui: { textSize: 18 } }, async ({ copy, host }) => {
  await copy.click("st-ui.codeSize-up");
  await host.advance(300);
  assert.equal(copy.view.settingsWindow.draft.ui.codeSize, 17);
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
  assert.deepEqual(diffKinds(["index 1..2"]), ["file"]);
});

test("every code theme has a colour for each kind, light and dark", () => {
  const t = { foreground: "#111111", muted: "#222222", dim: "#333333", ansi1: "#1", ansi2: "#2", ansi3: "#3", ansi4: "#4", ansi5: "#5" };
  for (const name of ["herdr", "github", "one", "catppuccin", "grey"]) {
    for (const dark of [false, true]) assert.ok(Object.values(syntaxFor(name, t, dark)).every(Boolean), `${name} ${dark}`);
    if (!["herdr", "grey"].includes(name)) assert.notDeepEqual(syntaxFor(name, t, false), syntaxFor(name, t, true));
  }
});

/** The settings window on its Code tab, over `config`. */
async function settingsOf(config, body) {
  const { load } = await import("../../scripts/harness/host.mjs");
  const { MOD } = await import("./reader.scenario.js");
  const host = await load(MOD, { name: "peruse" });
  try {
    host.write(CONFIG, config);
    const log = editors(host);
    const copy = await host.open({ settings: true, float: true, overlay: "o" });
    await host.advance(500);
    copy.within(() => copy.view.settingsWindow.showTab("code"));
    copy.draw();
    await host.advance(100);
    await body({ host, copy, log });
  } finally { host.close(); }
}

/** The inbox's right side alone, showing what `body` asks. */
async function inboxOf(body) {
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
  init(_p, cx) { const no = () => {}; this.back = 0; this.detail = new Detail({ sz: (n) => n, cfg: null, refocusList: () => { this.back++; }, onOutcome: no, openFull: no, goToAgent: no }, cx); }
  render() { return this.detail.render(theme()); }
}`);
  const host = await load(dir);
  try {
    const log = editors(host);
    const item = (id, content) => ({ id, key: id, state: "pending", needsYou: true, removed: false, at: 1, req: { id, kind: "plan", title: id, content, created: 1 } });
    const copy = await host.open({});
    const show = async (it) => { copy.within(() => copy.view.detail.show(it, copy.cx)); await host.advance(600); };
    await body({ copy, log, show, item });
  } finally { host.close(); rmSync(dir, { recursive: true, force: true }); }
}

test("the inbox's editors go with what it showed, and with the inbox", () => inboxOf(async ({ copy, log, show, item }) => {
  await show(item("a", "```js\n1\n```"));
  await show(item("b", "```js\n2\n```"));
  assert.deepEqual(log.made.map((e) => e.released), [1, 0]);
  await show(item("c", "No code."));
  assert.equal(log.live().length, 0);
  await show(item("d", "```js\n3\n```"));
  await show(null);
  assert.equal(log.live().length, 0);
  await show(item("e", "```js\n4\n```"));
  copy.view.detail.release();
  assert.equal(log.live().length, 0);
}));

test("in the inbox a plain click in code gives the keys back, a selection keeps them", () => inboxOf(async ({ copy, log, show, item }) => {
  await show(item("a", "```js\n1\n```"));
  const box = walk(copy.tree).map((n) => n.node.id).find((id) => id?.endsWith("-code"));
  log.made[0].range = { start: 0, end: 1 };
  await copy.send(box, "on_mouse_up", { button: "left" });
  assert.equal(copy.view.back, 0);
  log.made[0].range = { start: 1, end: 1 };
  await copy.send(box, "on_mouse_up", { button: "left" });
  assert.equal(copy.view.back, 1);
}));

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

test("a heading that would read as a list, quote or heading is escaped, and quotes still land", () => {
  for (const [md, text] of [["## 2) Roll out", "2\\) Roll out"], ["## 1. Setup", "1\\. Setup"], ["## - Dash", "\\- Dash"],
    ["## # of users", "\\# of users"], ["## > x", "\\> x"], ["## -1 is fine", "-1 is fine"], ["## 2.5 times", "2.5 times"]]) {
    const s = markdownShape(splitBlocks(md)[0]);
    assert.equal(s.text, text, md);
    const word = md.split(" ").at(-1);
    assert.equal(text.slice(s.map(md.indexOf(word)), s.map(md.length)), word, md);
  }
});

test("A14: a block whose language changed doesn't borrow the editor that another block now draws", () => reviewOf("```js\na\n```\n", async (r) => {
  const shown = [], draw = r.copy.draw;
  r.copy.draw = () => { const tree = draw(); shown.push(r.nodes().filter((n) => n.tag === "Editor.new").map((n) => n.styles.new[0].made)); return tree; };
  await r.write("docs/x.md", "```python\na\n```\n\n```js\na\n```\n");
  for (const editors of shown) assert.equal(new Set(editors).size, editors.length, "each editor is drawn once");
  assert.equal(shown.at(-1).length, 2);
}));

test("A15: copying a code block needs no program", () => reviewOf(DOC, async (r) => {
  let clip = "";
  r.copy.cx.write_to_clipboard = (s) => { clip = s; };
  await r.copy.click("b-0-1-copy");
  assert.equal(clip, "const a = 1;");
  assert.equal(r.host.did.exec.length, 0);
}));
