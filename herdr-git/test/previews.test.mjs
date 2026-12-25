import { test } from "node:test";
import assert from "node:assert/strict";
import { createPreviews, previewKey } from "../previews.js";

const range = { base: "a".repeat(40), head: "b".repeat(40) };
const key = previewKey(null, "/repo", range);
const ok = subject => ({ code: 0, stdout: range.head + "\x1f123\x1f" + subject + "\n", stderr: "" });

test("preview identity isolates machines, repositories and both sides of the range", () => {
  assert.notEqual(key, previewKey("remote", "/repo", range));
  assert.notEqual(key, previewKey(null, "/other", range));
  assert.notEqual(key, previewKey(null, "/repo", { ...range, head: "c".repeat(40) }));
  assert.notEqual(key, previewKey(null, "/repo", { ...range, base: "c".repeat(40) }));
});

test("an obsolete pending request cannot overwrite a later success for the same range", async () => {
  const cache = createPreviews();
  let finish, calls = 0;
  const git = args => {
    calls++;
    assert.deepEqual(args, ["log", "--topo-order", "-n", "3", "--format=%H%x1f%ct%x1f%s", range.base + ".." + range.head, "--"]);
    return new Promise(resolve => { finish = resolve; });
  };
  const late = cache.expand(key, git, range);
  await cache.expand(key, git, range);
  assert.equal(calls, 1);
  cache.retain(new Set());
  await cache.expand(key, async () => ok("current"), range);
  finish(ok("obsolete"));
  await late;
  assert.equal(cache.get(key).value[0].subject, "current");
});

test("a failed preview offers another read and preserves separators within subjects", async () => {
  const cache = createPreviews();
  await cache.expand(key, async () => ({code: 128, stderr: "bad revision"}), range);
  assert.equal(cache.get(key).kind, "failed");
  await cache.expand(key, async () => ok("a\x1fb"), range);
  assert.equal(cache.get(key).value[0].subject, "a\x1fb");
});
