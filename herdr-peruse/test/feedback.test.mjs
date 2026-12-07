// node --test 'herdr-peruse/test/*.test.mjs'
// feedback.js toMarkdown: notes made on hopped pages (Annotation.file) group per Decision 11;
// quotes.js notesForPage(anns, file | null).
import { test } from "node:test";
import assert from "node:assert/strict";
import { toMarkdown } from "../mod/feedback.js";
import * as quotes from "../mod/quotes.js";
const notesForPage = (...a) => quotes.notesForPage(...a);

const note = (id, block, created, file, extra = {}) => ({ id, block, type: "comment", quote: `q-${id}`, text: `t-${id}`, created, ...(file ? { file } : {}), ...extra });
/** @param {string} md @returns {string[]} */
const headings = (md) => md.split("\n").filter((l) => /^#{1,6} /.test(l));

// Snapshot generated from the code BEFORE Phase 5 (no `file` notes).
const LEGACY = [
  { id: "c", block: 2, type: "comment", quote: "second **para**", text: "why?", created: 3 },
  { id: "d", block: 0, type: "delete", quote: "drop me", text: "", created: 1 },
  { id: "r", block: 1, type: "replace", quote: "old text", text: "new text", created: 2 },
  { id: "k", block: 3, type: "choice", quote: "```choice\nQ?\n```", question: "Which?", picked: ["A", "B"], text: "A, B", created: 4 },
  { id: "g", block: null, type: "general", quote: "", text: "overall fine", created: 5 },
];
const LEGACY_MD = "# Plan Feedback\n\nI've reviewed this plan and have 5 pieces of feedback:\n\n## 1. Remove this\n\n```\ndrop me\n```\n\n## 2. Change this\n\n**From:**\n```\nold text\n```\n\n**To:**\n```\nnew text\n```\n\n## 3. Feedback on: \"second para\"\n\n> second **para**\n\nwhy?\n\n## 4. Decision: \"Which?\"\n\n**Picked:** A, B\n\n## General feedback\n\noverall fine\n\n---";

test("toMarkdown: no file notes → byte-identical to the pre-phase output", () => {
  assert.equal(toMarkdown(LEGACY, { subject: "this plan" }), LEGACY_MD);
  assert.equal(toMarkdown(LEGACY, { subject: "this plan" }, { mainFile: "/abs/dir/a.md" }), LEGACY_MD);
});

test("toMarkdown: main notes first, then From b.md, From sub/b.md by each group's earliest created", () => {
  const M = "/abs/dir/a.md";
  const anns = [
    note("s1", 0, 30, "/abs/dir/sub/b.md"),
    note("b1", 4, 20, "/abs/dir/b.md"),
    note("m1", 7, 50),
    note("b2", 0, 25, "/abs/dir/b.md"),
    note("s2", 2, 60, "/abs/dir/sub/b.md"),
  ];
  const md = toMarkdown(anns, { subject: "this plan" }, { mainFile: M });
  const pos = ["t-m1", "From b.md", "t-b2", "t-b1", "From sub/b.md", "t-s1", "t-s2"].map((s) => md.indexOf(s));
  assert.ok(pos.every((p) => p >= 0), md);
  assert.deepEqual(pos, [...pos].sort((a, b) => a - b), md);
  assert.ok(md.indexOf("t-b2") < md.indexOf("t-b1"), "within a group: block order");
});

test("toMarkdown: group order follows earliest created, not path order", () => {
  const anns = [note("s", 0, 10, "/abs/dir/sub/b.md"), note("b", 0, 20, "/abs/dir/b.md")];
  const md = toMarkdown(anns, {}, { mainFile: "/abs/dir/a.md" });
  assert.ok(md.indexOf("From sub/b.md") >= 0 && md.indexOf("From sub/b.md") < md.indexOf("From b.md"), md);
});

test("toMarkdown: same basename in different folders → distinct labels", () => {
  const anns = [note("x", 0, 1, "/abs/dir/b.md"), note("y", 0, 2, "/abs/dir/sub/b.md"), note("z", 0, 3, "/abs/other/b.md")];
  const md = toMarkdown(anns, {}, { mainFile: "/abs/dir/a.md" });
  const froms = headings(md).filter((h) => /From /.test(h));
  assert.equal(froms.length, 3, md);
  assert.equal(new Set(froms).size, 3);
  assert.ok(froms.some((h) => h.endsWith("From b.md")));
  assert.ok(froms.some((h) => h.endsWith("From sub/b.md")));
  assert.ok(froms.some((h) => h.endsWith("From ../other/b.md")));
});

test("toMarkdown: group heading uses the same level as the existing top-level sections (##)", () => {
  const md = toMarkdown([note("m", 0, 1), note("b", 0, 2, "/abs/dir/b.md")], {}, { mainFile: "/abs/dir/a.md" });
  assert.ok(headings(md).includes("## From b.md"), md);
});

test("toMarkdown: numbering continues across groups", () => {
  const anns = [note("m1", 0, 1), note("m2", 1, 2), note("b1", 0, 3, "/abs/dir/b.md"), note("b2", 1, 4, "/abs/dir/b.md"), note("s1", 0, 5, "/abs/dir/sub/b.md")];
  const md = toMarkdown(anns, {}, { mainFile: "/abs/dir/a.md" });
  const nums = headings(md).map((h) => /^## (\d+)\./.exec(h)?.[1]).filter(Boolean);
  assert.deepEqual(nums, ["1", "2", "3", "4", "5"], md);
});

test("toMarkdown: a general note made on a hopped page goes in that file's group", () => {
  const anns = [
    note("m", 0, 1),
    note("b", 0, 2, "/abs/dir/b.md"),
    { id: "gb", block: null, type: "general", quote: "", text: "general-on-b", created: 3, file: "/abs/dir/b.md" },
    { id: "gm", block: null, type: "general", quote: "", text: "general-on-main", created: 4 },
  ];
  const md = toMarkdown(anns, {}, { mainFile: "/abs/dir/a.md" });
  const from = md.indexOf("## From b.md");
  assert.ok(from >= 0, md);
  assert.ok(md.indexOf("general-on-b") > from, "general-on-b sits inside the From b.md group");
  assert.ok(md.indexOf("general-on-main") < from, "main general stays with the main notes");
});

test("toMarkdown: no mainFile → label is the absolute path (outside home, unchanged)", () => {
  const anns = [note("m", 0, 1), note("b", 0, 2, "/srv/other/b.md")];
  for (const opts of [{ mainFile: null }, {}, undefined]) {
    const md = toMarkdown(anns, {}, opts);
    assert.ok(headings(md).includes("## From /srv/other/b.md"), md);
  }
});

test("notesForPage: null → notes without file; path → exact-path matches only", () => {
  const anns = [note("m1", 0, 1), note("b1", 0, 2, "/abs/dir/b.md"), note("s1", 0, 3, "/abs/dir/sub/b.md"), note("m2", 1, 4)];
  assert.deepEqual(notesForPage(anns, null).map((a) => a.id), ["m1", "m2"]);
  assert.deepEqual(notesForPage(anns, "/abs/dir/b.md").map((a) => a.id), ["b1"]);
  assert.deepEqual(notesForPage(anns, "/abs/dir/sub/b.md").map((a) => a.id), ["s1"]);
  assert.deepEqual(notesForPage(anns, "/abs/dir/c.md"), []);
  assert.deepEqual(notesForPage(anns, "b.md"), [], "no basename/suffix matching");
});
