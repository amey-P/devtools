// node --test 'herdr-peruse/test/*.test.mjs'   (dev-only; lives outside the installed mod folder)
// links.js: which Cmd/Ctrl-clicked paths open a peruse file view, plus the per-file draft folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isMarkdownPath, decideLink, fnv1a32, safe, fileDraftDir } from "../mod/links.js";

const file = (path, extra = {}) => ({ link: { kind: "file", raw: String(path), path, ...extra }, source: {} });
const harness = (exists) => {
  const opened = [];
  return { opened, deps: { exists: async () => exists, open: (p) => void opened.push(p) } };
};

test("isMarkdownPath: .md, .markdown and .mdx, any case", () => {
  for (const p of ["/x/a.md", "/x/B.MDX", "/x/c.markdown", "/x/D.Md"]) assert.equal(isMarkdownPath(p), true, p);
  for (const p of ["/x/a.txt", "/x/a.js", "/x/md", "/x/a.md.bak", "/x/a.mdc"]) assert.equal(isMarkdownPath(p), false, p);
});

test("decideLink: existing markdown paths open and are handled", async () => {
  for (const p of ["/x/a.md", "/x/B.MDX", "/x/c.markdown"]) {
    const h = harness(true);
    assert.equal(await decideLink(file(p), h.deps), "handled", p);
    assert.deepEqual(h.opened, [p]);
  }
});

test("decideLink: missing markdown paths pass without opening", async () => {
  for (const p of ["/x/a.md", "/x/B.MDX", "/x/c.markdown"]) {
    const h = harness(false);
    assert.equal(await decideLink(file(p), h.deps), "pass", p);
    assert.deepEqual(h.opened, []);
  }
});

test("decideLink: urls, null paths and non-markdown files pass", async () => {
  const h = harness(true);
  const url = { link: { kind: "url", raw: "https://x.y/a.md", url: "https://x.y/a.md" }, source: {} };
  assert.equal(await decideLink(url, h.deps), "pass");
  assert.equal(await decideLink(file(null), h.deps), "pass");
  assert.equal(await decideLink(file("/x/a.txt"), h.deps), "pass");
  assert.deepEqual(h.opened, []);
});

test("decideLink: a line suffix still opens the path", async () => {
  const h = harness(true);
  assert.equal(await decideLink(file("/x/a.md", { line: 12 }), h.deps), "handled");
  assert.deepEqual(h.opened, ["/x/a.md"]);
});

test("decideLink: open throwing synchronously gives pass", async () => {
  const deps = { exists: async () => true, open: () => { throw new Error("boom"); } };
  assert.equal(await decideLink(file("/x/a.md"), deps), "pass");
});

test("decideLink: open returning a rejected promise gives pass", async () => {
  const deps = { exists: async () => true, open: () => Promise.reject(new Error("boom")) };
  assert.equal(await decideLink(file("/x/a.md"), deps), "pass");
});

test("fnv1a32: standard vectors, 8 lowercase hex digits", () => {
  assert.equal(fnv1a32(""), "811c9dc5");
  assert.equal(fnv1a32("a"), "e40c292c");
  assert.match(fnv1a32("/p/A.md"), /^[0-9a-f]{8}$/);
});

test("safe: replaces characters outside [\\w.-] with _", () => {
  assert.equal(safe("A b/c.md"), "A_b_c.md");
  assert.equal(safe("ok-1.2_x"), "ok-1.2_x");
});

test("fileDraftDir: keyed by safe basename and hash of the absolute path", () => {
  assert.equal(fileDraftDir("/h", "/p/A.md"), `/h/data/peruse/file-${safe("A.md")}-${fnv1a32("/p/A.md")}`);
  assert.notEqual(fileDraftDir("/h", "/p/A.md"), fileDraftDir("/h", "/q/A.md"));
  assert.notEqual(fileDraftDir("/h", "/p/A.md"), fileDraftDir("/h", "/p/B.md"));
});
