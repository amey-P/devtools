import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_DRAFT_BYTES, STATUS_KEY, createDraftStash } from "../pi/stash.mjs";
import { createPromptPaletteExtension } from "../pi/extension.mjs";

function createHarness({ cwd = "/virtual/project", mode = "tui", stash } = {}) {
  const handlers = new Map();
  const shortcuts = new Map();
  const ownStash = stash ?? createDraftStash();
  const state = {
    editor: "",
    notifications: [],
    statuses: [],
    beforeSetEditor: null,
    nextSetEditor: null,
    getError: null,
  };

  const ui = {
    getEditorText() {
      if (state.getError) throw state.getError;
      return state.editor;
    },
    setEditorText(text) {
      if (state.beforeSetEditor) state.beforeSetEditor(text);
      const behavior = state.nextSetEditor;
      state.nextSetEditor = null;
      if (behavior === "throw") throw new Error("editor unavailable");
      if (behavior === "false") return false;
      if (typeof behavior === "function") {
        const result = behavior(text);
        if (result === "throw") throw new Error("editor unavailable");
        if (result === false) return false;
      }
      state.editor = text;
      return true;
    },
    pasteToEditor(text) {
      state.editor += text;
      return true;
    },
    notify(message, type) {
      state.notifications.push([message, type ?? "info"]);
    },
    setStatus(key, text) {
      state.statuses.push([key, text]);
    },
  };

  const pi = {
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(handler);
    },
    registerShortcut(key, definition) {
      shortcuts.set(key, definition);
    },
  };

  createPromptPaletteExtension(pi, { stash: ownStash });

  function ctx(overrides = {}) {
    return { mode, cwd, ui, ...overrides };
  }

  async function press(overrides = {}) {
    const shortcut = shortcuts.get("ctrl+shift+s");
    assert.ok(shortcut, "ctrl+shift+s is registered");
    assert.equal(typeof shortcut.handler, "function");
    return shortcut.handler(ctx(overrides));
  }

  async function emit(event, payload, overrides = {}) {
    for (const handler of handlers.get(event) ?? []) {
      await handler(payload, ctx(overrides));
    }
  }

  function status() {
    const last = [...state.statuses].reverse().find(([key]) => key === STATUS_KEY);
    return last?.[1];
  }

  function lastNotify() {
    return state.notifications.at(-1);
  }

  return { pi, handlers, shortcuts, state, ui, stash: ownStash, ctx, press, emit, status, lastNotify };
}

test("Ctrl+Shift+S parks A, B, B then restores B, B, A and keeps the footer count in step", async () => {
  const h = createHarness();
  assert.ok(h.shortcuts.has("ctrl+shift+s"));
  assert.ok(h.shortcuts.get("ctrl+shift+s").description);

  h.state.editor = "A";
  await h.press();
  assert.equal(h.state.editor, "");
  assert.equal(h.status(), "parked 1");

  h.state.editor = "B";
  await h.press();
  assert.equal(h.state.editor, "");
  assert.equal(h.status(), "parked 2");

  h.state.editor = "B";
  await h.press();
  assert.equal(h.state.editor, "");
  assert.equal(h.status(), "parked 3");

  await h.press(); // empty editor: restore newest
  assert.equal(h.state.editor, "B");
  assert.equal(h.status(), "parked 2");

  h.state.editor = ""; // user sent or cleared the restored prompt
  await h.press();
  assert.equal(h.state.editor, "B");
  assert.equal(h.status(), "parked 1");

  h.state.editor = "";
  await h.press();
  assert.equal(h.state.editor, "A");
  assert.equal(h.status(), undefined);

  h.state.editor = "";
  await h.press();
  assert.equal(h.state.editor, "");
  assert.deepEqual(h.lastNotify(), ["No parked drafts", "info"]);
  assert.equal(h.status(), undefined);
});

test("multiline text, emoji and a large pasted block come back exactly", async () => {
  const h = createHarness();
  const draft = [
    "  leading spaces",
    "line with emoji 🚀 and 🧪",
    "",
    ...Array.from({ length: 30 }, (_, i) => `block line ${i} ${"é".repeat(40)}`),
    "trailing spaces  ",
    "",
  ].join("\n");
  assert.ok(draft.length > 1000);
  assert.ok(draft.split("\n").length > 10);

  h.state.editor = draft;
  await h.press();
  assert.equal(h.state.editor, "");
  assert.equal(h.status(), "parked 1");

  await h.press();
  assert.equal(h.state.editor, draft);
  assert.equal(h.status(), undefined);
});

test("whitespace-only editor never parks and restores by replacing whitespace", async () => {
  const h = createHarness();
  h.state.editor = " \n\t  ";
  await h.press();
  assert.equal(h.state.editor, " \n\t  ");
  assert.deepEqual(h.lastNotify(), ["No parked drafts", "info"]);
  assert.equal(h.status(), undefined);
  assert.equal(h.stash.count("/virtual/project"), 0);

  h.state.editor = "draft\n";
  await h.press();
  assert.equal(h.state.editor, "");
  assert.equal(h.status(), "parked 1");

  h.state.editor = "  \t\n";
  await h.press();
  assert.equal(h.state.editor, "draft\n");
  assert.equal(h.status(), undefined);
  assert.equal(h.stash.count("/virtual/project"), 0);
});

test("a full stack refuses parking and leaves the editor untouched", async () => {
  const cwd = "/virtual/full";
  const stash = createDraftStash();
  for (let i = 0; i < 100; i++) stash.push(cwd, `draft ${i}`);
  const h = createHarness({ cwd, stash });

  h.state.editor = "overflow";
  await h.press();
  assert.equal(h.state.editor, "overflow");
  assert.equal(h.stash.count(cwd), 100);
  assert.equal(h.stash.list(cwd).at(-1), "draft 0");
  assert.equal(h.status(), "parked 100");
  assert.equal(h.lastNotify()[1], "warning");
  assert.match(h.lastNotify()[0], /full/i);
  assert.match(h.lastNotify()[0], /100/);
});

test("an oversized draft is refused and leaves the editor untouched", async () => {
  const cwd = "/virtual/oversize";
  const h = createHarness({ cwd });
  const huge = "x".repeat(MAX_DRAFT_BYTES + 1);
  h.state.editor = huge;
  await h.press();
  assert.equal(h.state.editor, huge);
  assert.equal(h.stash.count(cwd), 0);
  assert.equal(h.status(), undefined);
  assert.equal(h.lastNotify()[1], "warning");
  assert.match(h.lastNotify()[0], /not parked/i);
  assert.match(h.lastNotify()[0], /256 KiB/);
});

test("a failed restore leaves the draft parked; a later restore succeeds", async () => {
  const cwd = "/virtual/insert-failure";
  const h = createHarness({ cwd });
  h.state.editor = "keep me";
  await h.press();
  assert.equal(h.stash.count(cwd), 1);

  h.state.nextSetEditor = "throw";
  await h.press();
  assert.equal(h.state.editor, "");
  assert.equal(h.stash.count(cwd), 1);
  assert.equal(h.status(), "parked 1");
  assert.equal(h.lastNotify()[1], "error");
  assert.match(h.lastNotify()[0], /Could not restore draft/);

  h.state.nextSetEditor = "false";
  await h.press();
  assert.equal(h.state.editor, "");
  assert.equal(h.stash.count(cwd), 1);
  assert.equal(h.status(), "parked 1");

  await h.press();
  assert.equal(h.state.editor, "keep me");
  assert.equal(h.stash.count(cwd), 0);
  assert.equal(h.status(), undefined);
});

test("a failed editor clear rolls the park back and leaves the editor intact", async () => {
  const cwd = "/virtual/clear-failure";
  const h = createHarness({ cwd });
  h.state.editor = "still here";
  h.state.nextSetEditor = "throw";
  await h.press();
  assert.equal(h.state.editor, "still here");
  assert.equal(h.stash.count(cwd), 0);
  assert.equal(h.status(), undefined);
  assert.equal(h.lastNotify()[1], "error");
  assert.match(h.lastNotify()[0], /Could not clear the editor/);
});

test("stacks are isolated by canonical cwd through the extension", async () => {
  const root = mkdtempSync(join(tmpdir(), "prompt-palette-cwd-"));
  try {
    const dirA = join(root, "a");
    const dirB = join(root, "b");
    const aliasA = join(root, "alias-a");
    mkdirSync(dirA);
    mkdirSync(dirB);
    symlinkSync(dirA, aliasA);
    const h = createHarness({ cwd: dirA });

    h.state.editor = "draft A";
    await h.press({ cwd: dirA });
    assert.equal(h.status(), "parked 1");

    await h.emit("session_start", { type: "session_start", reason: "startup" }, { cwd: aliasA });
    assert.equal(h.status(), "parked 1");

    h.state.editor = "";
    await h.press({ cwd: dirB });
    assert.deepEqual(h.lastNotify(), ["No parked drafts", "info"]);

    h.state.editor = "";
    await h.press({ cwd: aliasA });
    assert.equal(h.state.editor, "draft A");
    assert.equal(h.status(), undefined);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("drafts survive new/resume/fork hooks, clear on reload/quit, and a new instance starts empty", async () => {
  const cwd = "/virtual/sessions";
  const stash = createDraftStash();
  const h = createHarness({ cwd, stash });

  h.state.editor = "first";
  await h.press();
  h.state.editor = "second";
  await h.press();
  assert.equal(h.status(), "parked 2");

  for (const reason of ["new", "resume", "fork"]) {
    await h.emit("session_shutdown", { type: "session_shutdown", reason });
    await h.emit("session_start", { type: "session_start", reason });
    assert.equal(h.stash.count(cwd), 2, `${reason} keeps drafts`);
    assert.equal(h.status(), "parked 2");
  }

  await h.emit("session_start", { type: "session_start", reason: "startup" });
  assert.equal(h.status(), "parked 2");

  await h.emit("session_shutdown", { type: "session_shutdown", reason: "reload" });
  await h.emit("session_start", { type: "session_start", reason: "reload" });
  assert.equal(h.stash.count(cwd), 0);
  assert.equal(h.status(), undefined);
  h.state.editor = "";
  await h.press();
  assert.deepEqual(h.lastNotify(), ["No parked drafts", "info"]);

  h.state.editor = "quit me";
  await h.press();
  assert.equal(h.stash.count(cwd), 1);
  await h.emit("session_shutdown", { type: "session_shutdown", reason: "quit" });
  assert.equal(h.stash.count(cwd), 0);

  const first = createHarness({ cwd });
  first.state.editor = "private";
  await first.press();
  const second = createHarness({ cwd });
  await second.emit("session_start", { type: "session_start", reason: "startup" });
  assert.equal(second.stash.count(cwd), 0);
  assert.equal(second.status(), undefined);
  second.state.editor = "";
  await second.press();
  assert.deepEqual(second.lastNotify(), ["No parked drafts", "info"]);
});

test("the extension is inert outside TUI mode", async () => {
  const cwd = "/virtual/print-mode";
  const h = createHarness({ cwd, mode: "print" });
  h.state.editor = "secret";
  await h.press();
  assert.equal(h.state.editor, "secret");
  assert.deepEqual(h.state.notifications, []);
  assert.deepEqual(h.state.statuses, []);
  assert.equal(h.stash.count(cwd), 0);

  await h.emit("session_start", { type: "session_start", reason: "startup" });
  assert.deepEqual(h.state.statuses, []);
});

test("a re-entrant Ctrl+Shift+S during an action is ignored", async () => {
  const cwd = "/virtual/reentrant";
  const h = createHarness({ cwd });
  let triggered = false;
  h.state.beforeSetEditor = (text) => {
    if (!triggered && text === "") {
      triggered = true;
      void h.press();
    }
  };
  h.state.editor = "A";
  await h.press();
  assert.equal(triggered, true);
  assert.equal(h.stash.count(cwd), 1);
  assert.equal(h.state.editor, "");
  assert.equal(h.status(), "parked 1");
  assert.equal(h.state.notifications.length, 0);
});

test("parking and restoring creates no files in the cwd or agent dir", async () => {
  const root = mkdtempSync(join(tmpdir(), "prompt-palette-files-"));
  try {
    const cwd = join(root, "project");
    const agentDir = join(root, "agent");
    mkdirSync(cwd);
    const h = createHarness({ cwd });
    await h.emit("session_start", { type: "session_start", reason: "startup" });
    h.state.editor = "draft\nwith lines 🚀";
    await h.press();
    await h.press();
    assert.equal(h.state.editor, "draft\nwith lines 🚀");
    assert.equal(existsSync(agentDir), false);
    assert.deepEqual(readdirSync(cwd), []);
    assert.deepEqual(readdirSync(root), ["project"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
