import test from "node:test";
import assert from "node:assert/strict";
import "./host.mjs";
import { flatten } from "./host.mjs";

const { diff, place, slots } = await import("../list.js");
const rows = (...ids) => ids.map((id) => ({ bead: /** @type {any} */ ({ id }), height: 28 }));
const shape = (list) => list.map((r) => r.bead.id + ":" + r.height).join(" ");

test("a leaving row closes where it was, an arriving one starts closed", () => {
  const after = rows("a", "c", "d");
  assert.equal(shape(place(after, diff(rows("a", "b", "c"), after))), "a:28 b:0 c:28 d:0");
  assert.equal(shape(place(rows("b"), diff(rows("a", "b"), rows("b")))), "a:0 b:28");
});

test("more than four moves snap", () => {
  assert.equal(diff(rows(), rows("a", "b", "c", "d")).size, 4);
  assert.equal(diff(rows("x"), rows("a", "b", "c", "d")).size, 0);
});

test("only a new read moves rows; the first layout opens an arriving one", () => {
  const v = /** @type {any} */ ({ lists: new Map(), model: {}, filter: {}, limit: 4 });
  const heights = (...ids) => slots(v, "k", rows(...ids).map((r) => r.bead), () => 28, () => /** @type {any} */ ("x")).map((e) => /** @type {any} */ (e));
  const px = (list) => list.map((e) => e.fields.h);
  assert.deepEqual(px(heights("a")), [28]);
  v.filter = {};
  assert.deepEqual(px(heights("a", "b")), [28, 28]);
  v.model = {};
  const moved = heights("a", "b", "c");
  assert.deepEqual(px(moved), [28, 28, 0]);
  flatten(moved[2])[1].handlers.on_size_change({}, { notify() {} });
  assert.deepEqual(px(heights("a", "b", "c")), [28, 28, 28]);
});
