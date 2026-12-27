// A document with every kind of code, table, callout and task list, some of it annotated, played by
// scripts/harness/lab.mjs (--still) in real frames, at three widths:
//   node scripts/harness/lab.mjs herdr-peruse/mod --name peruse --still --scenario herdr-peruse/test/code.scenario.js#narrow
// #narrowWrap and #wideWrap (440, 1000) go through long code: every block's last line ends in END, just above the words "After …".
// #narrowStill and #wideStill put the caret at the end of blocks, wrapped and not: only the caret may move, never the code.
// #cost times 60 blocks of 30 lines; each still shows its numbers as the review's title.
// #big (170 code blocks of 20 lines) and #bigText (2,000 paragraphs) go through a long document, timed the same way; the
// block asked for is in view in each still. #bigBlock, #bigBlock1000, #bigDiff and #bigDiff1000 do so with one block of
// 3,400 or 1,000 lines. #blockBack goes to one of 3,400 with 80 paragraphs on each side, away and back, twice. Herdr stops a draw whose JavaScript takes about 50 ms.
// #narrow, #mid and #wide (440, 680, 1200) go down the document; #narrowThemes, #midThemes and #wideThemes show the
// same code in each code theme, then the Code tab. Light or dark is Herdr's own. Nothing is copied or sent.
// No imports: the lab copies this file alone into its dev mod.
//   [ms from the start, name, (view, cx, files) => …]

const BT = "```";
/** @param {string} lang @param {string} code */
const block = (lang, code) => `${BT}${lang}\n${code}\n${BT}`;

const DOC = `# Code and notes

A paragraph with \`inline code\` in it, to set the text size against.

## Languages

${block("js", "// Totals the basket\nexport function total(items) {\n  return items.reduce((n, x) => n + x.price, 0);\n}")}

${block("ts", "interface Item { name: string; price: number }\nconst first = (xs: Item[]): Item | undefined => xs[0];")}

${block("python", "class Basket:\n    def add(self, name: str, price: float = 0.5) -> None:\n        self.items[name] = price  # one of each")}

${block("bash", "set -euo pipefail\nfor f in *.log; do gzip \"$f\" && echo \"packed $f\"; done")}

${block("json", "{ \"name\": \"peruse\", \"wide\": false, \"size\": 13 }")}

${block("diff", "--- a/basket.js\n+++ b/basket.js\n@@ -1,3 +1,3 @@\n const items = [];\n-let count = 0;\n+const count = items.length;")}

${block("brainfuck", "++++++++[>++++[>++>+++>+++>+<<<<-]>+>+>->>+[<]<-]")}

${block("js", "const url = \"https://example.invalid/a/very/long/address/that/does/not/fit?with=a&query=that&goes=on&and=on&until=it&leaves=the&column=behind\";")}

## Table

| Part | Owner | State |
|---|---|---|
| Index | data | building |
| Readers | search | waiting on the index |

## Tasks

- [x] Build the **index**
- [ ] Switch the readers, one team at a time, and watch the error rate for a day before the next
1. [ ] An ordered one

## Callouts

> [!NOTE]
> Something worth knowing.

> [!TIP]
> A better way to do it.

> [!IMPORTANT]
> Don't skip this.

> [!WARNING]
> This can lose data if **both** run at once.

> [!CAUTION]
> There is no way back.

> A plain quote, for comparison.

## Annotated

${block("python", "def deleted():\n    return None")}

${block("python", "def partly_quoted():\n    return 'this word'")}

${block("python", "def commented():\n    return 1")}
`;

const SPOOL = "data/peruse";

/** The document's request. @param {{ write: (path: string, value: unknown) => unknown }} files @param {string} content */
const request = (files, content) => files.write(`${SPOOL}/rv-code/request.json`, { id: "rv-code", kind: "doc", mode: "send", agent: "pi", terminal: "term1", target: "term1",
  title: "Code and notes", content, file: null, cwd: "/demo", session: "rv-code", version: 1, created: Date.now(), space: "s", tab: "t", place: "float" });

/** @param {{ write: (path: string, value: unknown) => unknown }} files */
export function seed(files) {
  const src = (/** @type {string} */ name) => block("python", `def ${name}():\n    return ${name === "deleted" ? "None" : name === "commented" ? "1" : "'this word'"}`);
  // The blocks' numbers: the last three of the document.
  const last = DOC.split(/\n{2,}(?=\S)/).length;
  const note = (/** @type {string} */ id, /** @type {number} */ back, /** @type {string} */ type, /** @type {string} */ quote) =>
    ({ id, block: last - back, type, quote, text: type === "delete" ? "" : "Why?", created: Date.now() });
  files.write(`${SPOOL}/config.json`, {});
  files.write(`${SPOOL}/rv-code/draft.json`, [note("n1", 3, "delete", src("deleted")), note("n2", 2, "comment", "this word"), note("n3", 1, "comment", src("commented"))]);
  return request(files, DOC);
}

const WORDS = "the quick brown fox jumps over the lazy dog, then (having rested) goes back/again to do-it-all a second time; ";
/** The editor keeps a quote, a space and a bracket together. In a block 38 to 48 or 76 to 100 columns wide, one of these
 *  takes a row less if the copy breaks there. Each pair: the letters in its first word and in its last. */
const RG = [[65, 46], [71, 52], [22, 3], [54, 35], [59, 40], [74, 55], [60, 41], [66, 47]]
  .map(([a = 0, b = 0]) => `rg -n -g "!${"a".repeat(a)}" -e "bar" (cd /tmp && ls -la) | xargs -n1 sh -c "${"b".repeat(b)}"`).join("\n");
/** Long code, by name: [language, text]. @type {Record<string, [string, string]>} */
const LONG = {
  spaces: ["js", `${RG}\n// ${WORDS.repeat(3)}\nconst short = 1;\n\nconst text = "${WORDS.repeat(2)}"; // END`],
  unbroken: ["js", `const id = "${"abcdefghij".repeat(30)}";\n${"0123456789".repeat(30)}\nconst after = "END";`],
  indented: ["python", `def deep():\n${[4, 12, 24].map((n) => " ".repeat(n) + `call(${WORDS.repeat(2)})`).join("\n")}\n    return "END"`],
  tabs: ["go", `func main() {\n\tfmt.Println("${WORDS.repeat(2)}")\n\t\t\tif deep {\t// ${WORDS}\n\ta\tb\tc\t${WORDS}\n} // END`],
  emoji: ["js", `const zh = "${"中文字符很宽，需要正确换行。".repeat(8)}";\nconst faces = "${"👩‍💻🎉 ok ".repeat(24)}"; // END`],
  tall: ["js", `${Array.from({ length: 45 }, (_, i) => `const line${i} = "${WORDS.repeat(i % 3)}";`).join("\n")}\nconst last = "END";`],
  one: ["js", `const one = "END";`],
  diff: ["diff", `--- a/x\n+++ b/x\n@@ -1,2 +1,2 @@\n-old ${WORDS.repeat(2)}\n+new ${WORDS.repeat(2)}END`],
  struck: ["js", `const struck = "${WORDS.repeat(2)}"; // END`],
  quoted: ["js", `const quoted = "${WORDS.repeat(2)}"; // END`],
};
const LONG_DOC = `# Long code\n\n${Object.entries(LONG).map(([name, [lang, code]]) => `${block(lang, code)}\n\nAfter ${name}.`).join("\n\n")}\n`;

/** @param {{ write: (path: string, value: unknown) => unknown }} files */
function seedLong(files) {
  // The blocks' numbers: the title, then each block of code and the words after it.
  const at = (/** @type {string} */ name) => 1 + 2 * Object.keys(LONG).indexOf(name);
  files.write(`${SPOOL}/config.json`, {});
  files.write(`${SPOOL}/rv-code/draft.json`, [
    { id: "n1", block: at("struck"), type: "delete", quote: block(...LONG.struck), text: "", created: Date.now() },
    { id: "n2", block: at("quoted"), type: "comment", quote: "quick brown fox", text: "Why?", created: Date.now() }]);
  return request(files, LONG_DOC);
}

const props = { id: "rv-code", float: true, overlay: "o" };

/** Scrolls so that the block holding `words` is at, or near, the top. @param {string} words */
const to = (words) => (/** @type {any} */ view, /** @type {any} */ cx) => {
  const v = view.reader, i = v.blocks.findIndex((/** @type {any} */ b) => b.src.includes(words));
  v.side = "0";
  // Scrolling shows a block by as little as it can: ask for one further down.
  v.reveal(Math.min(v.blocks.length - 1, i + 5));
  cx.notify();
};
/** @typedef {import("../../scripts/harness/host.mjs").Step[]} Steps */
const down = /** @type {Steps} */ ([
  [0, "top", (view, cx) => { view.reader.side = "0"; cx.notify(); }],
  [1100, "javascript", to("export function total")],
  [2200, "python-bash", to("class Basket")],
  [3300, "diff-unknown", to("@@ -1,3")],
  [4400, "long-line-table", to("leaves=the")],
  [5500, "tasks", to("| Part |")],
  [6600, "callouts", to("Build the **index**")],
  [7700, "callouts-end", to("[!IMPORTANT]")],
  [8800, "annotated", to("def commented")],
  [9900, "sidebar", (view, cx) => { view.reader.side = "1"; cx.notify(); }],
]);

/** @param {string} theme */
const paint = (theme) => (/** @type {any} */ _view, /** @type {any} */ _cx, /** @type {any} */ files) => files.write(`${SPOOL}/config.json`, { ui: { codeTheme: theme } });
const themes = /** @type {Steps} */ ([
  [0, "herdr-top", to("export function total")],
  [900, "herdr", to("class Basket")],
  [1800, "github", paint("github")],
  [2900, "one", paint("one")],
  [4000, "catppuccin", paint("catppuccin")],
  [5100, "grey", paint("grey")],
  [6200, "code-tab", (view, cx, files) => { files.write(`${SPOOL}/config.json`, {}); view.reader.toggleSettings(cx); }],
  [7300, "code-tab-open", (view, cx) => { view.reader.settings.showTab("code"); cx.notify(); }],
  [8500, "code-tab-preview", (view, cx) => { view.reader.settings.scroll.scroll_to_item(1); cx.notify(); }],
  [9700, "code-tab-fonts", (view, cx) => { const s = view.reader.settings; s.scroll.scroll_to_item(0); s.fontOpen = "ui.codeFont"; cx.notify(); }],
]);

/** @param {number} width @param {Steps} steps */
const at = (width, steps) => ({ size: { width, height: 800 }, props, seed, steps });
export const narrow = at(440, down);
export const mid = at(680, down);
export const wide = at(1200, down);
export const narrowThemes = at(440, themes);
export const midThemes = at(680, themes);
export const wideThemes = at(1200, themes);

/** Scrolls so that the end of block `name` shows. @param {string} name */
const end = (name) => (/** @type {any} */ view, /** @type {any} */ cx) => {
  const v = view.reader;
  v.side = "0";
  v.reveal(v.blocks.findIndex((/** @type {any} */ b) => b.src === `After ${name}.`));
  cx.notify();
};
/** @param {Record<string, unknown>} ui */
const set = (ui) => (/** @type {any} */ _view, /** @type {any} */ _cx, /** @type {any} */ files) => files.write(`${SPOOL}/config.json`, { ui });
const long = /** @type {Steps} */ ([
  ...Object.keys(LONG).filter((name) => name !== "one").map((name, i) => /** @type {Steps[number]} */ ([i * 1100, name, end(name)])),
  [9900, "font-tall", (view, cx, files) => { set({ codeFont: "Courier New", codeSize: 18 })(view, cx, files); }],
  [11000, "font-tall-end", end("tall")],
  [12100, "font-tabs-end", end("tabs")],
  [13200, "off", set({ codeWrap: false })],
  [14300, "off-spaces-end", end("spaces")],
]);
export const narrowWrap = { ...at(440, long), seed: seedLong };
export const wideWrap = { ...at(1000, long), seed: seedLong };

/** Puts the caret at the end of block `name`, which has its editor scroll there if it can. @param {string} name */
const caret = (name) => (/** @type {any} */ view) => {
  const text = /** @type {[string, string]} */ (LONG[name])[1];
  const state = [...view.reader.code.held.values()].find((s) => s?.value() === text);
  if (!state) throw new Error(`no editor holds block "${name}"`);
  state.set_selected_range({ start: text.length, end: text.length });
};
const still = /** @type {Steps} */ ([
  [0, "open", (view, cx) => { view.reader.side = "0"; cx.notify(); }], // nothing to scroll to until it has loaded
  [1500, "wrapped", end("one")],
  [2600, "wrapped-caret-tall", caret("tall")],
  [3700, "wrapped-caret-one", caret("one")],
  [4800, "off", set({ codeWrap: false })],
  [5900, "off-end", end("one")],
  [7000, "off-caret-tall", caret("tall")],
  [8100, "off-caret-one", caret("one")],
]);
export const narrowStill = { ...at(440, still), seed: seedLong };
export const wideStill = { ...at(1000, still), seed: seedLong };

const COST_DOC = `# Cost\n\n${Array.from({ length: 60 }, (_, b) => block("js", Array.from({ length: 30 }, (_, i) =>
  `${"  ".repeat(i % 4)}const value${b}_${i} = compute(${i}, "some words", other);`.padEnd(60, "/")).join("\n"))).join("\n\n")}\n`;
/** Redraws without a pause for `ms`, then titles the review with what that took. `js`: the mod's own drawing, on average and
 *  at worst. `frame`: from one draw to the next, so layout and painting too, and never less than the screen's own pace.
 *  `stopped`: draws that Herdr broke off.
 *  @param {string} name @param {((v: any, cx: any) => unknown)[]} [acts] done meanwhile, 450 ms apart @param {number} [ms] */
const time = (name, acts = [], ms = 900) => (/** @type {any} */ view, /** @type {any} */ cx) => {
  const v = view.reader, render = view.render, until = Date.now() + ms;
  /** @type {{ from: number, js: number | null }[]} */
  const drawn = [];
  view.render = (/** @type {any} */ cx) => {
    const d = { from: Date.now(), js: /** @type {number | null} */ (null) };
    drawn.push(d);
    const el = render.call(view, cx);
    d.js = Date.now() - d.from;
    return el;
  };
  const tick = (/** @type {any} */ cx) => {
    if (Date.now() < until) cx.timer.after(4, tick);
    else {
      view.render = render;
      const js = drawn.flatMap((d) => d.js ?? []), frames = drawn.slice(1).map((d, i) => d.from - /** @type {{ from: number }} */ (drawn[i]).from).sort((a, b) => a - b);
      const says = `${name}: js ${(js.reduce((n, x) => n + x, 0) / js.length).toFixed(1)}, worst ${Math.max(...js)}; frame ${frames[frames.length >> 1]}, worst ${frames.at(-1)} ms; ${drawn.length} draws, ${drawn.length - js.length} stopped`;
      if (v.req) v.req.title = says;
    }
    cx.notify();
  };
  tick(cx);
  acts.forEach((act, i) => cx.timer.after(i * 450, (/** @type {any} */ cx) => act(v, cx)));
};
const toggle = (/** @type {any} */ v, /** @type {any} */ cx) => v.toggleWide(cx);
export const cost = {
  size: { width: 1200, height: 800 }, props: { id: "rv-code", gentle: true },
  seed: (/** @type {{ write: (path: string, value: unknown) => unknown }} */ files) => { files.write(`${SPOOL}/config.json`, {}); return request(files, COST_DOC); },
  steps: /** @type {Steps} */ ([
    // As in a pane: a floating window goes wide by opening another, which the lab doesn't allow.
    [0, "open", (view, cx) => { view.reader.floating = false; view.reader.side = "0"; cx.notify(); }],
    [2500, "wrap-redraw", time("wrap on, redraw")],
    [4300, "wrap-wide", time("wrap on, wide", [toggle, toggle])],
    [6100, "off", set({ codeWrap: false })],
    [8600, "off-redraw", time("wrap off, redraw")],
    [10400, "off-wide", time("wrap off, wide", [toggle, toggle])],
    [12200, "done", () => {}], // the last step's still comes after 500 ms, before a timing is in
  ]),
};

/** A long document gone through. A note is on the block three quarters down. @param {string[]} blocks */
const through = (blocks) => {
  const noted = Math.floor(blocks.length * 0.75);
  const show = (/** @type {number} */ i) => (/** @type {any} */ v, /** @type {any} */ cx) => { v.reveal(Math.min(i, blocks.length - 1)); cx.notify(); };
  return {
    size: { width: 1200, height: 800 }, props: { id: "rv-code", gentle: true },
    seed: (/** @type {{ write: (path: string, value: unknown) => unknown }} */ files) => {
      files.write(`${SPOOL}/config.json`, {});
      files.write(`${SPOOL}/rv-code/draft.json`, [{ id: "n1", block: noted, type: "comment", quote: blocks[noted], text: "The note jumped to.", created: Date.now() }]);
      return request(files, `${blocks.join("\n\n")}\n`);
    },
    steps: /** @type {Steps} */ ([
      [0, "open", (view, cx, files) => { view.reader.floating = false; view.reader.side = "0"; time("open", [], 1400)(view, cx, files); }],
      [2000, "middle", time("middle", [show(blocks.length >> 1)])],
      [3700, "end", time("end", [show(blocks.length - 1)])],
      [5400, "up", time("up", [show((blocks.length >> 1) + 5), show(blocks.length >> 2)])],
      [7100, "wide", time("wide and back", [toggle, toggle])],
      [8800, "note", time("to a note", [(v, cx) => v.openNote(v.anns[0], cx)])],
      [10500, "done", () => {}],
    ]),
  };
};
export const big = through(Array.from({ length: 170 }, (_, b) => block("js", Array.from({ length: 20 }, (_, i) =>
  `${"  ".repeat(i % 4)}const value${b}_${i} = compute(${i}, "some words", ${i % 7 ? "other" : `"${WORDS}"`});`).join("\n"))));
export const bigText = through(Array.from({ length: 2000 }, (_, i) => `Paragraph ${i}: ${WORDS.repeat(1 + (i * 7) % 4)}`.trimEnd()));
/** One block of `lines` lines, between two paragraphs. @param {string} lang @param {number} lines @param {(i: number) => string} line */
const single = (lang, lines, line) => through(["Before.", block(lang, Array.from({ length: lines }, (_, i) => line(i)).join("\n")), "After."]);
const jsLine = (/** @type {number} */ i) => `${"  ".repeat(i % 4)}const value${i} = compute(${i}, "some words", ${i % 7 ? "other" : `"${WORDS}"`});`;
const diffLine = (/** @type {number} */ i) => `${[" ", "-", "+"][i % 3]}const value${i} = compute(${i}, "some words");`;
export const bigBlock = single("js", 3400, jsLine);
export const bigBlock1000 = single("js", 1000, jsLine);
export const bigDiff = single("diff", 3400, diffLine);
export const bigDiff1000 = single("diff", 1000, diffLine);
const AROUND = Array.from({ length: 80 }, (_, i) => `Paragraph ${i}: ${WORDS}`.trimEnd());
const BACK = [...AROUND, block("js", Array.from({ length: 3400 }, (_, i) => jsLine(i)).join("\n")), ...AROUND];
const go = (/** @type {string} */ name, /** @type {number} */ i) => time(name, [(v, cx) => { v.reveal(i); cx.notify(); }]);
export const blockBack = { ...through(BACK), steps: /** @type {Steps} */ ([
  [0, "open", (view, cx, files) => { view.reader.floating = false; view.reader.side = "0"; time("open", [], 1400)(view, cx, files); }],
  [2000, "block", go("to the block", 80)],
  [3700, "away-down", go("away, down", 150)],
  [5400, "back-up", go("back, from below", 80)],
  [7100, "away-up", go("away, up", 10)],
  [8800, "back-down", go("back, from above", 80)],
  [10500, "done", () => {}],
]) };
