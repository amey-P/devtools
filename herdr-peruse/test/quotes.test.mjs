// node --test 'herdr-peruse/test/*.test.mjs'   (dev-only; lives outside the installed mod folder)
// quoteRanges: which spans of a block's render source the notes' quotes tint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteRanges } from "../mod/quotes.js";

const note = (o) => ({ id: "n1", type: "comment", ...o });

test("quoteRanges: a verbatim quote gives its first occurrence", () => {
  const src = "the cat and the cat again";
  assert.deepEqual(quoteRanges(src, src, [note({ quote: "the cat" })]), [{ start: 0, end: 7, strong: false }]);
  const r = quoteRanges(src, src, [note({ quote: "cat" })]);
  assert.deepEqual(r, [{ start: 4, end: 7, strong: false }]);
});

test("quoteRanges: a stored range whose slice equals the quote wins over an earlier occurrence", () => {
  const src = "the cat and the cat again";
  const r = quoteRanges(src, src, [note({ quote: "cat", range: [12 + 4, 12 + 7] })]);
  assert.deepEqual(r, [{ start: 16, end: 19, strong: false }]);
});

test("quoteRanges: a stale range falls back to the first occurrence", () => {
  const src = "the cat and the cat again";
  const r = quoteRanges(src, src, [note({ quote: "cat", range: [0, 3] })]);
  assert.deepEqual(r, [{ start: 4, end: 7, strong: false }]);
  const past = quoteRanges(src, src, [note({ quote: "cat", range: [500, 503] })]);
  assert.deepEqual(past, [{ start: 4, end: 7, strong: false }]);
});

test("quoteRanges: an emoji before the quote still gives UTF-16 offsets", () => {
  const src = "😀 hello world";
  const i = src.indexOf("world");
  assert.equal(i, 9); // the emoji is two UTF-16 units
  assert.deepEqual(quoteRanges(src, src, [note({ quote: "world" })]), [{ start: i, end: i + 5, strong: false }]);
  assert.deepEqual(quoteRanges(src, src, [note({ quote: "world", range: [i, i + 5] })]), [{ start: i, end: i + 5, strong: false }]);
});

test("quoteRanges: a quote that isn't found gives nothing and doesn't throw", () => {
  const src = "some paragraph text";
  assert.deepEqual(quoteRanges(src, src, [note({ quote: "absent words" })]), []);
  assert.deepEqual(quoteRanges(src, src, [note({})]), []);
  assert.deepEqual(quoteRanges(src, src, [note({ quote: "" })]), []);
  assert.deepEqual(quoteRanges(src, src, []), []);
});

test("quoteRanges: general and choice notes give nothing", () => {
  const src = "some paragraph text";
  assert.deepEqual(quoteRanges(src, src, [note({ type: "general", quote: "paragraph" })]), []);
  assert.deepEqual(quoteRanges(src, src, [note({ type: "choice", quote: "paragraph" })]), []);
});

test("quoteRanges: a quote equal after trim to blockSrc or renderSource gives nothing", () => {
  const blockSrc = "some paragraph text";
  assert.deepEqual(quoteRanges("**some paragraph text**", blockSrc, [note({ quote: "  some paragraph text\n" })]), []);
  const render = "rendered form";
  assert.deepEqual(quoteRanges(render, "other source", [note({ quote: " rendered form " })]), []);
  // quote found verbatim in renderSource; only the whole-block rule can suppress it
  assert.deepEqual(quoteRanges("**some paragraph text**", blockSrc, [note({ quote: "some paragraph text" })]), []);
  assert.deepEqual(quoteRanges(render, "other source", [note({ quote: "rendered form" })]), []);
  // trim side: block/render source carry trailing whitespace
  assert.deepEqual(quoteRanges("**some paragraph text**", "some paragraph text\n", [note({ quote: "some paragraph text" })]), []);
  assert.deepEqual(quoteRanges("rendered form\n", "other source", [note({ quote: "rendered form" })]), []);
  // a strict sub-span is still tinted
  assert.deepEqual(quoteRanges(blockSrc, blockSrc, [note({ quote: "paragraph" })]), [{ start: 5, end: 14, strong: false }]);
});

test("quoteRanges: the focused note is strong, others are not", () => {
  const src = "alpha beta gamma";
  const notes = [note({ id: "a", quote: "alpha" }), note({ id: "b", quote: "gamma" })];
  const byStart = (r) => [...r].sort((x, y) => x.start - y.start);
  assert.deepEqual(byStart(quoteRanges(src, src, notes, "b")), [
    { start: 0, end: 5, strong: false },
    { start: 11, end: 16, strong: true },
  ]);
  assert.deepEqual(byStart(quoteRanges(src, src, notes, null)).map((r) => r.strong), [false, false]);
  assert.deepEqual(byStart(quoteRanges(src, src, notes)).map((r) => r.strong), [false, false]);
  assert.deepEqual(byStart(quoteRanges(src, src, notes, "a")).map((r) => r.strong), [true, false]);
});
