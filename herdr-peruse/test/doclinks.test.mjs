// node --test 'herdr-peruse/test/*.test.mjs'
// links.js: resolveDocLink (link hops inside a peruse document) and hopStack (the Back stack).
import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveDocLink, hopStack } from "../mod/links.js";

const BASE = "/abs/dir/a.md";

test("resolveDocLink: relative markdown link resolves against the base file's folder", () => {
  assert.deepEqual(resolveDocLink("b.md", BASE, null), { kind: "doc", path: "/abs/dir/b.md" });
  assert.deepEqual(resolveDocLink("./sub/b.md", BASE, null), { kind: "doc", path: "/abs/dir/sub/b.md" });
});

test("resolveDocLink: ../c.markdown#x → parent path, anchor dropped", () => {
  assert.deepEqual(resolveDocLink("../c.markdown#x", BASE, null), { kind: "doc", path: "/abs/c.markdown" });
});

test("resolveDocLink: file:///abs/y.mdx → doc /abs/y.mdx", () => {
  assert.deepEqual(resolveDocLink("file:///abs/y.mdx", BASE, null), { kind: "doc", path: "/abs/y.mdx" });
  assert.deepEqual(resolveDocLink("file:///abs/y.mdx", null, null), { kind: "doc", path: "/abs/y.mdx" });
});

test("resolveDocLink: https, http and mailto open unchanged", () => {
  for (const u of ["https://e.com", "https://e.com/a/b.md#x", "http://e.com/", "mailto:a@b.co"])
    assert.deepEqual(resolveDocLink(u, BASE, null), { kind: "open", target: u }, u);
});

test("resolveDocLink: relative non-markdown file opens with its absolute path", () => {
  assert.deepEqual(resolveDocLink("x.png", BASE, null), { kind: "open", target: "/abs/dir/x.png" });
  assert.deepEqual(resolveDocLink("../img/y.png", BASE, null), { kind: "open", target: "/abs/img/y.png" });
});

test("resolveDocLink: same-page #anchor → anchor", () => {
  assert.deepEqual(resolveDocLink("#intro", BASE, null), { kind: "anchor" });
  assert.deepEqual(resolveDocLink("#intro", null, null), { kind: "anchor" });
});

test("resolveDocLink: no baseFile resolves against cwd", () => {
  assert.deepEqual(resolveDocLink("b.md", null, "/work"), { kind: "doc", path: "/work/b.md" });
  assert.deepEqual(resolveDocLink("x.png", null, "/work"), { kind: "open", target: "/work/x.png" });
});

test("resolveDocLink: baseFile wins over cwd", () => {
  assert.deepEqual(resolveDocLink("b.md", BASE, "/work"), { kind: "doc", path: "/abs/dir/b.md" });
});

test("resolveDocLink: neither baseFile nor cwd → relative link is null", () => {
  assert.equal(resolveDocLink("b.md", null, null), null);
  assert.equal(resolveDocLink("x.png", null, null), null);
});

test("resolveDocLink: absolute paths pass through unchanged", () => {
  assert.deepEqual(resolveDocLink("/abs/z.md", BASE, "/work"), { kind: "doc", path: "/abs/z.md" });
  assert.deepEqual(resolveDocLink("/abs/z.md", null, null), { kind: "doc", path: "/abs/z.md" });
  assert.deepEqual(resolveDocLink("/abs/z.png", BASE, null), { kind: "open", target: "/abs/z.png" });
});

test("hopStack: push and pop return entries in LIFO order", () => {
  const s = hopStack();
  s.push({ file: "/a.md", savedBlocks: [1] });
  s.push({ file: "/b.md", savedBlocks: [2] });
  assert.equal(s.depth, 2);
  assert.deepEqual(s.top(), { file: "/b.md", savedBlocks: [2] });
  assert.deepEqual(s.pop(), { file: "/b.md", savedBlocks: [2] });
  assert.deepEqual(s.pop(), { file: "/a.md", savedBlocks: [1] });
  assert.equal(s.depth, 0);
});

test("hopStack: pop and top on an empty stack return null", () => {
  const s = hopStack();
  assert.equal(s.pop(), null);
  assert.equal(s.top(), null);
  assert.equal(s.depth, 0);
});

test("hopStack: the 21st push replaces the top, so depth stays 20", () => {
  const s = hopStack();
  for (let i = 1; i <= 20; i++) s.push({ file: `/${i}.md` });
  assert.equal(s.depth, 20);
  s.push({ file: "/21.md" });
  assert.equal(s.depth, 20);
  assert.deepEqual(s.pop(), { file: "/21.md" });
  assert.deepEqual(s.pop(), { file: "/19.md" });
});

test("hopStack: custom cap and clear()", () => {
  const s = hopStack(2);
  s.push({ file: "/1.md" }); s.push({ file: "/2.md" }); s.push({ file: "/3.md" });
  assert.equal(s.depth, 2);
  s.clear();
  assert.equal(s.depth, 0);
  assert.equal(s.pop(), null);
});
