import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_DRAFTS,
  MAX_DRAFT_BYTES,
  canonicalCwd,
  createDraftStash,
} from "../pi/stash.mjs";

test("push/take is LIFO and list is newest first", () => {
  const stash = createDraftStash();
  const cwd = "/virtual/lifo";
  assert.equal(stash.count(cwd), 0);
  assert.deepEqual(stash.list(cwd), []);
  assert.equal(stash.peek(cwd), undefined);
  assert.equal(stash.take(cwd), undefined);

  assert.deepEqual(stash.push(cwd, "A"), { ok: true, count: 1 });
  assert.deepEqual(stash.push(cwd, "B"), { ok: true, count: 2 });
  assert.deepEqual(stash.push(cwd, "B"), { ok: true, count: 3 });
  assert.deepEqual(stash.list(cwd), ["B", "B", "A"]);
  assert.equal(stash.peek(cwd), "B");
  assert.equal(stash.count(cwd), 3);

  assert.equal(stash.take(cwd), "B");
  assert.equal(stash.take(cwd), "B");
  assert.equal(stash.take(cwd), "A");
  assert.equal(stash.take(cwd), undefined);
  assert.equal(stash.count(cwd), 0);
});

test("multiline, emoji and surrounding whitespace are stored exactly", () => {
  const stash = createDraftStash();
  const cwd = "/virtual/exact";
  const draft = "  first line\nsecond 🚀 line\n\n\tindented  \n";
  const large = `${Array.from({ length: 40 }, (_, i) => `line ${i} 🚀`).join("\n")}\n`;
  assert.equal(stash.push(cwd, draft).ok, true);
  assert.equal(stash.push(cwd, large).ok, true);
  assert.equal(stash.take(cwd), large);
  assert.equal(stash.take(cwd), draft);
});

test("whitespace-only and non-string drafts are refused without touching the stack", () => {
  const stash = createDraftStash();
  const cwd = "/virtual/whitespace";
  assert.deepEqual(stash.push(cwd, ""), { ok: false, reason: "empty", count: 0 });
  assert.equal(stash.push(cwd, "   \n\t ").reason, "empty");
  assert.equal(stash.push(cwd, /** @type {any} */ (null)).reason, "invalid");
  assert.equal(stash.count(cwd), 0);

  assert.equal(stash.push(cwd, "keep").ok, true);
  assert.equal(stash.push(cwd, "  \n").ok, false);
  assert.equal(stash.count(cwd), 1);
  assert.deepEqual(stash.list(cwd), ["keep"]);
});

test("caps refuse full stacks and oversized drafts without evicting old drafts", () => {
  assert.equal(MAX_DRAFTS, 100);
  assert.equal(MAX_DRAFT_BYTES, 256 * 1024);

  const cwd = "/virtual/limits";
  const stash = createDraftStash();
  for (let i = 0; i < MAX_DRAFTS; i++) {
    assert.equal(stash.push(cwd, `draft ${i}`).ok, true);
  }
  const full = stash.push(cwd, "one too many");
  assert.equal(full.ok, false);
  assert.equal(full.reason, "full");
  assert.equal(full.maxDrafts, 100);
  assert.equal(stash.count(cwd), 100);
  assert.equal(stash.list(cwd)[0], "draft 99");
  assert.equal(stash.list(cwd).at(-1), "draft 0");

  const exactBytes = "a".repeat(MAX_DRAFT_BYTES);
  const exactStash = createDraftStash();
  assert.equal(exactStash.push(cwd, exactBytes).ok, true);
  assert.equal(exactStash.take(cwd), exactBytes);

  const oneByteOver = "a".repeat(MAX_DRAFT_BYTES + 1);
  const overStash = createDraftStash();
  const over = overStash.push(cwd, oneByteOver);
  assert.equal(over.ok, false);
  assert.equal(over.reason, "oversize");
  assert.equal(over.maxBytes, MAX_DRAFT_BYTES);
  assert.equal(over.bytes, MAX_DRAFT_BYTES + 1);
  assert.equal(overStash.count(cwd), 0);

  // UTF-8 byte length counts emoji as 4 bytes, not JS string units.
  const emojiStash = createDraftStash({ maxDraftBytes: 7 });
  const tooBig = emojiStash.push(cwd, "🚀🚀");
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.reason, "oversize");
  assert.equal(tooBig.bytes, 8);
  assert.equal(emojiStash.count(cwd), 0);
  assert.equal(emojiStash.push(cwd, "🚀a").ok, true); // 5 bytes
});

test("stacks are isolated by canonical cwd, including symlinked aliases", () => {
  const root = mkdtempSync(join(tmpdir(), "prompt-palette-stash-"));
  try {
    const dirA = join(root, "project-a");
    const dirB = join(root, "project-b");
    const aliasA = join(root, "alias-a");
    mkdirSync(dirA);
    mkdirSync(dirB);
    symlinkSync(dirA, aliasA);

    assert.equal(canonicalCwd(dirA), canonicalCwd(aliasA));

    const stash = createDraftStash();
    stash.push(dirA, "from A");
    assert.equal(stash.count(aliasA), 1);
    assert.equal(stash.take(aliasA), "from A");
    assert.equal(stash.count(dirA), 0);

    stash.push(dirA, "A1");
    stash.push(aliasA, "A2");
    stash.push(dirB, "B1");
    assert.deepEqual(stash.list(dirA), ["A2", "A1"]);
    assert.deepEqual(stash.list(dirB), ["B1"]);

    stash.clear(dirA);
    assert.equal(stash.count(aliasA), 0);
    assert.deepEqual(stash.list(dirB), ["B1"]);
    stash.clear();
    assert.equal(stash.count(dirB), 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("new stashes start empty and never create files", () => {
  const root = mkdtempSync(join(tmpdir(), "prompt-palette-nofiles-"));
  try {
    const cwd = join(root, "project");
    const agentDir = join(root, "agent");
    mkdirSync(cwd);
    const stash = createDraftStash();
    stash.push(cwd, "draft\nwith lines 🚀");
    assert.equal(stash.take(cwd), "draft\nwith lines 🚀");
    assert.equal(existsSync(agentDir), false);
    assert.deepEqual(readdirSync(cwd), []);
    assert.deepEqual(readdirSync(root), ["project"]);

    const another = createDraftStash();
    assert.equal(another.count(cwd), 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("entries/getById/removeById expose stable ids and creation times without breaking LIFO", () => {
  let clock = 1000;
  const stash = createDraftStash({ now: () => (clock += 100) });
  const cwd = "/virtual/ids";
  assert.deepEqual(stash.entries(cwd), []);
  assert.equal(stash.getById(cwd, "stash:1"), undefined);
  assert.equal(stash.removeById(cwd, "stash:1"), false);

  stash.push(cwd, "first");
  stash.push(cwd, "second");
  stash.push(cwd, "first");
  const entries = stash.entries(cwd);
  assert.deepEqual(
    entries.map((entry) => entry.text),
    ["first", "second", "first"],
  );
  assert.deepEqual(
    entries.map((entry) => entry.createdAt),
    [1300, 1200, 1100],
  );
  assert.equal(new Set(entries.map((entry) => entry.id)).size, 3);
  assert.ok(entries.every((entry) => entry.id.startsWith("stash:")));

  // Remove a middle entry by id; the rest keep their order and ids.
  assert.equal(stash.removeById(cwd, entries[1].id), true);
  assert.equal(stash.removeById(cwd, entries[1].id), false);
  assert.deepEqual(stash.list(cwd), ["first", "first"]);
  assert.equal(stash.count(cwd), 2);
  assert.equal(stash.take(cwd), "first");
  assert.equal(stash.take(cwd), "first");
  assert.equal(stash.take(cwd), undefined);

  // Ids keep increasing across clear() so a stale picker id never names a new draft.
  const oldId = stash.entries(cwd)[0]?.id;
  stash.push(cwd, "before clear");
  const beforeId = stash.entries(cwd)[0].id;
  stash.clear(cwd);
  stash.push(cwd, "after clear");
  const afterId = stash.entries(cwd)[0].id;
  assert.notEqual(afterId, beforeId);
  assert.notEqual(afterId, oldId);
  assert.equal(stash.getById(cwd, beforeId), undefined);
  assert.equal(stash.getById(cwd, afterId)?.text, "after clear");
  assert.equal(stash.removeById(cwd, afterId), true);
  assert.equal(stash.count(cwd), 0);
});
