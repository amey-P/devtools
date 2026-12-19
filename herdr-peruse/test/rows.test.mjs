// The document's scroll rows (mod/rows.js).
//   node --test herdr-peruse/test
import { test } from "node:test";
import assert from "node:assert/strict";
import { docRows } from "../mod/rows.js";

const blocks = (rows, n) => Array.from({ length: n }, (_, i) => rows.block(i));

test("no editor: block i is row i + 1", () => {
  const rows = docRows(null, 3);
  assert.equal(rows.editor, null);
  assert.deepEqual(blocks(rows, 3), [1, 2, 3]);
});

test("a block editor sits right after its block", () => {
  const rows = docRows({ block: 1 }, 3);
  assert.equal(rows.editor, 3);
  assert.deepEqual(blocks(rows, 3), [1, 2, 4]);
});

test("an editor on the last block comes before the spacer", () => {
  const rows = docRows({ block: 2 }, 3);
  assert.equal(rows.editor, 4);
  assert.deepEqual(blocks(rows, 3), [1, 2, 3]);
});

test("a global editor sits right after head", () => {
  const rows = docRows({ block: null }, 3);
  assert.equal(rows.editor, 1);
  assert.deepEqual(blocks(rows, 3), [2, 3, 4]);
});

test("an editor whose block is gone falls back to right after head", () => {
  assert.equal(docRows({ block: 7 }, 3).editor, 1);
  assert.equal(docRows({ block: -1 }, 3).editor, 1);
  assert.equal(docRows({ block: 0 }, 0).editor, 1);
});
