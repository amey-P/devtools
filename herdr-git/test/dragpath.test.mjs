// node --test 'herdr-git/test/*.test.mjs'   (dev-only)
// dragPath: the absolute path a dragged file row types into a terminal.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as paths from "../paths.js";

const dragPath = (...a) => {
  assert.equal(typeof paths.dragPath, "function", "paths.js must export dragPath");
  return paths.dragPath(...a);
};

test("dragPath: joins root and relative path", () => {
  assert.equal(dragPath("/r", { path: "a/b.js" }), "/r/a/b.js");
});

test("dragPath: root with trailing slash", () => {
  assert.equal(dragPath("/r/", { path: "a.js" }), "/r/a.js");
});

test("dragPath: windows drive root", () => {
  assert.equal(dragPath("C:/r", { path: "a/b.js" }), "C:/r/a/b.js");
});

test("dragPath: code D is null", () => {
  assert.equal(dragPath("/r", { path: "a.js", code: "D" }), null);
});

test("dragPath: staged M whose path is in deleted is null", () => {
  assert.equal(dragPath("/r", { path: "a.js", code: "M" }, { deleted: new Set(["a.js"]) }), null);
});

test("dragPath: deleted set does not affect other paths", () => {
  assert.equal(dragPath("/r", { path: "b.js", code: "M" }, { deleted: new Set(["a.js"]) }), "/r/b.js");
});

test("dragPath: path missing from a given present set is null", () => {
  assert.equal(dragPath("/r", { path: "a.js" }, { present: new Set(["b.js"]) }), null);
});

test("dragPath: path in present set is returned", () => {
  assert.equal(dragPath("/r", { path: "a.js" }, { present: new Set(["a.js"]) }), "/r/a.js");
});

test("dragPath: null or undefined present/deleted means no filtering", () => {
  const e = { path: "a/b.js", code: "M" };
  assert.equal(dragPath("/r", e, { present: null, deleted: null }), "/r/a/b.js");
  assert.equal(dragPath("/r", e, { present: undefined, deleted: undefined }), "/r/a/b.js");
  assert.equal(dragPath("/r", e, {}), "/r/a/b.js");
  assert.equal(dragPath("/r", e), "/r/a/b.js");
});
