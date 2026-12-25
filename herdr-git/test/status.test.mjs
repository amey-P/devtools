import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStatus } from "../load.js";

const header = "# branch.oid " + "a".repeat(40) + "\0# branch.head plan/serve\0";

test("one path can have staged and unstaged edits and counts only once", () => {
  const s = parseStatus(header + "1 MM N... 100644 100644 100644 a b file name\0");
  assert.equal(s.changes.size, 1);
  assert.equal(s.staged[0].path, "file name");
  assert.equal(s.modified[0].path, "file name");
});

test("a staged deletion and untracked replacement share a path", () => {
  const s = parseStatus(header + "1 D. N... 100644 000000 000000 a b notes\0? notes\0");
  assert.equal(s.changes.size, 1);
  assert.equal(s.staged[0].code, "D");
  assert.equal(s.untracked[0].path, "notes");
});

test("incomplete or unrecognized status cannot display as clean", () => {
  for (const bad of ["# branch.head task\0", "# branch.oid " + "a".repeat(40) + "\0", header + "bad record\0"])
    assert.throws(() => parseStatus(bad));
});
