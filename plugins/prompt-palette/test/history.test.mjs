import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_LINE_BYTES,
  MAX_OLDER_PROMPTS,
  MAX_OLDER_SESSIONS,
  MAX_OLDER_TOTAL_BYTES,
  collectPromptHistory,
  dedupePrompts,
  extractSessionPrompts,
  parseSkillBlock,
  scanOlderSessionPrompts,
} from "../pi/history.mjs";

function textBlock(text) {
  return { type: "text", text };
}

function userEntry(id, textOrContent, timestamp, parentId = null) {
  const content = typeof textOrContent === "string" ? textOrContent : textOrContent;
  return {
    type: "message",
    id,
    parentId,
    timestamp: new Date(timestamp).toISOString(),
    message: { role: "user", content, timestamp },
  };
}

function sessionPath(sessionDir, id, filename = `${id}.jsonl`) {
  return join(sessionDir, filename);
}

function writeSession(
  sessionDir,
  {
    id,
    cwd,
    entries = [],
    filename,
    mtimeMs,
    trailing = "\n",
    finalPartial = "",
  },
) {
  const path = sessionPath(sessionDir, id, filename ?? `${id}.jsonl`);
  const header = {
    type: "session",
    version: 3,
    id,
    timestamp: "2026-01-01T00:00:00.000Z",
    cwd,
  };
  const lines = [JSON.stringify(header), ...entries.map((entry) => (typeof entry === "string" ? entry : JSON.stringify(entry)))];
  writeFileSync(path, `${lines.join("\n")}${trailing}${finalPartial}`, "utf8");
  if (typeof mtimeMs === "number") {
    utimesSync(path, new Date(mtimeMs), new Date(mtimeMs));
  }
  return path;
}

function makeTemp(t, prefix = "prompt-palette-history-", withProject = true) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const cwd = join(root, "project");
  const otherCwd = join(root, "other");
  const sessionDir = join(root, "sessions");
  if (withProject) {
    mkdirSync(cwd);
    mkdirSync(otherCwd);
    mkdirSync(sessionDir);
  }
  return { root, cwd, otherCwd, sessionDir };
}

test("parseSkillBlock matches Pi's skill block format", () => {
  const parsed = parseSkillBlock(
    '<skill name="brainstorm" location="/skills/brainstorm/SKILL.md">\nReferences are relative to /skills/brainstorm.\n\nbody text\n</skill>\n\nwrite options',
  );
  assert.deepEqual(parsed, {
    name: "brainstorm",
    location: "/skills/brainstorm/SKILL.md",
    content: "References are relative to /skills/brainstorm.\n\nbody text",
    userMessage: "write options",
  });
  assert.equal(parseSkillBlock("plain prompt"), null);
});

test("current session entries cover all branches, join text blocks, format skills, and skip image-only", () => {
  const skillWithArgs =
    '<skill name="brainstorm" location="/skills/brainstorm/SKILL.md">\nReferences are relative to /skills/brainstorm.\n\nbody\n</skill>\n\nwrite options';
  const skillWithoutArgs =
    '<skill name="review" location="/skills/review/SKILL.md">\nReferences are relative to /skills/review.\n\nbody\n</skill>';
  const entries = [
    userEntry("root", "root prompt", 1000, null),
    {
      type: "message",
      id: "assistant",
      parentId: "root",
      timestamp: "1970-01-01T00:00:02.000Z",
      message: { role: "assistant", content: [textBlock("assistant text")], timestamp: 2000 },
    },
    userEntry(
      "branch-a",
      [textBlock("line one"), { type: "image", data: "abc", mimeType: "image/png" }, textBlock("line two")],
      3000,
      "root",
    ),
    userEntry("branch-b-image-only", [{ type: "image", data: "abc", mimeType: "image/png" }], 4000, "root"),
    userEntry("skill-args", [textBlock(skillWithArgs)], 5000, "branch-a"),
    userEntry("skill-no-args", [textBlock(skillWithoutArgs)], 6000, "branch-a"),
    userEntry("blank", "  \n\t", 7000, "root"),
    { type: "custom", id: "custom", parentId: "root", timestamp: "1970-01-01T00:00:08.000Z" },
  ];

  const prompts = extractSessionPrompts(entries, { source: "here", sessionId: "session-1" });
  assert.deepEqual(
    prompts.map((entry) => entry.text),
    [
      "root prompt",
      "line one\nline two",
      "/skill:brainstorm write options",
      "/skill:review",
    ],
  );
  assert.ok(prompts.every((entry) => entry.kind === "prompt"));
  assert.ok(prompts.every((entry) => entry.source === "here"));
  assert.equal(prompts[1].title, "line one");
  assert.equal(prompts[0].id, "prompt:session-1:root");
  assert.deepEqual(
    prompts.map((entry) => entry.time),
    [1000, 3000, 5000, 6000],
  );
});

test("dedupePrompts removes exact duplicates keeping newest and newest-first order", () => {
  const prompts = [
    { id: "a", kind: "prompt", title: "same", text: "same text", detail: "", source: "here", time: 100 },
    { id: "b", kind: "prompt", title: "other", text: "other text", detail: "", source: "here", time: 400 },
    { id: "c", kind: "prompt", title: "same", text: "same text", detail: "", source: "older session", time: 300 },
  ];
  const deduped = dedupePrompts(prompts);
  assert.deepEqual(
    deduped.map((entry) => entry.id),
    ["b", "c"],
  );
  assert.equal(deduped[1].time, 300);
});

test("older scan skips current/foreign/corrupt headers, ignores corrupt lines, tolerates cut-off last line, and keeps newest duplicate", async (t) => {
  const { cwd, otherCwd, sessionDir, root } = makeTemp(t);

  const current = writeSession(sessionDir, {
    id: "current",
    cwd,
    mtimeMs: 9000,
    entries: [userEntry("cur-1", "current prompt", 9000)],
  });
  writeSession(sessionDir, {
    id: "foreign",
    cwd: otherCwd,
    mtimeMs: 8000,
    entries: [userEntry("foreign-1", "foreign prompt", 8000)],
  });
  writeSession(sessionDir, {
    id: "relative",
    cwd: "relative/project",
    mtimeMs: 7000,
    entries: [userEntry("rel-1", "relative prompt", 7000)],
  });
  const badHeader = sessionPath(sessionDir, "bad-header", "bad-header.jsonl");
  writeFileSync(badHeader, "not json at all\n", "utf8");
  utimesSync(badHeader, new Date(6000), new Date(6000));

  writeSession(sessionDir, {
    id: "mixed",
    cwd,
    mtimeMs: 5000,
    entries: [
      userEntry("m1", "mixed first", 1000),
      '{"type":"message","id":"broken"',
      userEntry("m2", "mixed second", 2000),
    ],
  });
  writeSession(sessionDir, {
    id: "cutoff",
    cwd,
    mtimeMs: 4000,
    entries: [userEntry("cut-1", "before cutoff", 3000)],
    trailing: "\n",
    finalPartial: '{"type":"message","id":"cut","message":{"role":"user"',
  });
  writeSession(sessionDir, {
    id: "dupe",
    cwd,
    mtimeMs: 3000,
    entries: [
      userEntry("d-old", "duplicate text", 100),
      userEntry("d-new", "duplicate text", 500),
    ],
  });

  const before = readdirSync(sessionDir).map((name) => {
    const path = join(sessionDir, name);
    return [name, readFileSync(path, "utf8"), statSync(path).mtimeMs];
  });

  const result = await scanOlderSessionPrompts({
    sessionDir,
    cwd,
    currentSessionFile: current,
  });

  assert.equal(result.partial, false);
  const texts = result.prompts.map((entry) => entry.text);
  assert.ok(!texts.includes("current prompt"));
  assert.ok(!texts.includes("foreign prompt"));
  assert.ok(!texts.includes("relative prompt"));
  assert.ok(texts.includes("mixed first"));
  assert.ok(texts.includes("mixed second"));
  assert.ok(texts.includes("before cutoff"));
  assert.equal(texts.filter((text) => text === "duplicate text").length, 1);
  const duplicate = result.prompts.find((entry) => entry.text === "duplicate text");
  assert.equal(duplicate.time, 500);
  assert.equal(duplicate.source, "older session");
  assert.ok(result.prompts.every((entry) => entry.kind === "prompt"));

  // Oldest -> newest ordering in the result.
  const times = result.prompts.map((entry) => entry.time);
  assert.deepEqual(times, [...times].sort((a, b) => b - a));

  const after = readdirSync(sessionDir).map((name) => {
    const path = join(sessionDir, name);
    return [name, readFileSync(path, "utf8"), statSync(path).mtimeMs];
  });
  assert.deepEqual(after, before, "session files were not modified");
  assert.deepEqual(readdirSync(cwd), []);
  assert.deepEqual(readdirSync(root).sort(), ["other", "project", "sessions"]);
});

test("scan cancels via AbortSignal", async (t) => {
  const { cwd, sessionDir } = makeTemp(t);
  writeSession(sessionDir, {
    id: "s",
    cwd,
    entries: [userEntry("e", "prompt", 1000)],
  });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    () => scanOlderSessionPrompts({ sessionDir, cwd, signal: controller.signal }),
    (error) => error && error.name === "AbortError",
  );
  await assert.rejects(
    () => collectPromptHistory({ sessionDir, cwd, entries: [], signal: controller.signal }),
    (error) => error && error.name === "AbortError",
  );
});

test("limits constants and per-line cap skip oversized lines with partial true", async (t) => {
  assert.equal(MAX_OLDER_SESSIONS, 30);
  assert.equal(MAX_OLDER_TOTAL_BYTES, 64 * 1024 * 1024);
  assert.equal(MAX_OLDER_PROMPTS, 1000);
  assert.equal(MAX_LINE_BYTES, 1024 * 1024);

  const { cwd, sessionDir } = makeTemp(t);
  const huge = "x".repeat(MAX_LINE_BYTES + 10);
  writeSession(sessionDir, {
    id: "huge",
    cwd,
    entries: [
      userEntry("a", "before huge", 1000),
      userEntry("b", huge, 2000),
      userEntry("c", "after huge", 3000),
    ],
  });
  const result = await scanOlderSessionPrompts({ sessionDir, cwd });
  assert.equal(result.partial, true);
  assert.deepEqual(
    result.prompts.map((entry) => entry.text),
    ["after huge", "before huge"],
  );
});

test("total-byte cap stops scanning and sets partial", async (t) => {
  const { cwd, sessionDir } = makeTemp(t);
  const entries = [];
  for (let i = 0; i < 20; i++) entries.push(userEntry(`e${i}`, `prompt number ${i} with some padding text`, 1000 + i));
  writeSession(sessionDir, { id: "big", cwd, entries });
  const withCap = await scanOlderSessionPrompts({ sessionDir, cwd, maxTotalBytes: 500 });
  assert.equal(withCap.partial, true);
  assert.ok(withCap.prompts.length > 0);
  assert.ok(withCap.prompts.length < 20);
  assert.ok(withCap.bytesRead <= 500);
});

test("1,000 prompt cap stops with partial and supports a lower override", async (t) => {
  const { cwd, sessionDir } = makeTemp(t);
  const smallEntries = [
    userEntry("a", "one", 1000),
    userEntry("b", "two", 2000),
    userEntry("c", "three", 3000),
  ];
  writeSession(sessionDir, { id: "small", cwd, entries: smallEntries });
  const small = await scanOlderSessionPrompts({ sessionDir, cwd, maxPrompts: 2 });
  assert.equal(small.partial, true);
  assert.deepEqual(
    small.prompts.map((entry) => entry.text),
    ["two", "one"],
  );

  const { cwd: cwd2, sessionDir: dir2 } = makeTemp(t);
  const many = [];
  for (let i = 0; i < 1001; i++) many.push(userEntry(`e${i}`, `prompt ${i}`, 1000 + i));
  writeSession(dir2, { id: "many", cwd: cwd2, entries: many });
  const capped = await scanOlderSessionPrompts({ sessionDir: dir2, cwd: cwd2 });
  assert.equal(capped.partial, true);
  assert.equal(capped.prompts.length, 1000);
  assert.equal(capped.prompts[0].text, "prompt 999");
});

test("reads only the 30 newest session files by mtime", async (t) => {
  const { cwd, sessionDir } = makeTemp(t);
  for (let i = 0; i < 32; i++) {
    writeSession(sessionDir, {
      id: `s${i}`,
      filename: `s${String(i).padStart(2, "0")}.jsonl`,
      cwd,
      mtimeMs: 100000 + i * 1000,
      entries: [userEntry(`e${i}`, `session prompt ${i}`, 1000 + i)],
    });
  }
  const result = await scanOlderSessionPrompts({ sessionDir, cwd });
  assert.equal(result.partial, false);
  assert.equal(result.filesScanned, 30);
  const texts = new Set(result.prompts.map((entry) => entry.text));
  assert.equal(texts.size, 30);
  assert.ok(!texts.has("session prompt 0"));
  assert.ok(!texts.has("session prompt 1"));
  assert.ok(texts.has("session prompt 2"));
  assert.ok(texts.has("session prompt 31"));
});

test("collectPromptHistory combines current and older prompts and dedupes keeping newest", async (t) => {
  const { cwd, sessionDir } = makeTemp(t);
  const currentEntries = [
    userEntry("cur-shared", "shared prompt", 2000),
    userEntry("cur-only", "current only", 3000),
  ];
  const current = writeSession(sessionDir, {
    id: "current-session",
    cwd,
    mtimeMs: 9000,
    entries: currentEntries,
  });
  writeSession(sessionDir, {
    id: "older-session",
    cwd,
    mtimeMs: 1000,
    entries: [
      userEntry("old-shared", "shared prompt", 1000),
      userEntry("old-only", "older only", 500),
    ],
  });

  const result = await collectPromptHistory({
    cwd,
    sessionDir,
    currentSessionFile: current,
    sessionId: "current-session",
    entries: currentEntries,
  });
  assert.equal(result.partial, false);
  assert.deepEqual(
    result.prompts.map((entry) => entry.text),
    ["current only", "shared prompt", "older only"],
  );
  const shared = result.prompts.find((entry) => entry.text === "shared prompt");
  assert.equal(shared.source, "here");
  assert.equal(shared.time, 2000);
  const olderOnly = result.prompts.find((entry) => entry.text === "older only");
  assert.equal(olderOnly.source, "older session");
});
