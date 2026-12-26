import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_DRAFT_BYTES, STATUS_KEY, createDraftStash } from "../pi/stash.mjs";
import { createPromptPaletteExtension } from "../pi/extension.mjs";

function createHarness(options = {}) {
  const cwd = options.cwd ?? "/virtual/prompt-palette";
  const stash = options.stash ?? createDraftStash();
  const handlers = new Map();
  const shortcuts = new Map();
  const state = {
    mode: options.mode ?? "tui",
    editor: "",
    notifications: [],
    statuses: [],
    customCalls: [],
    components: [],
    doneResults: [],
    providerWrappers: [],
    capturedProviders: [],
    pasteCalls: [],
    pasteImpl: null,
    pasteThrow: null,
    pasteResult: true,
    entries: options.entries ?? [],
    sessionDir: options.sessionDir,
    sessionFile: options.sessionFile,
    sessionId: options.sessionId ?? "session-test",
    piCommands: options.piCommands ?? [],
    customHandler: null,
    setEditorBehavior: null,
  };

  const ui = {
    getEditorText() {
      return state.editor;
    },
    setEditorText(text) {
      if (state.setEditorBehavior) {
        const behavior = state.setEditorBehavior;
        state.setEditorBehavior = null;
        if (behavior === "throw") throw new Error("editor unavailable");
        if (behavior === "false") return false;
      }
      state.editor = text;
      return true;
    },
    pasteToEditor(text) {
      state.pasteCalls.push(text);
      if (state.pasteThrow) throw state.pasteThrow;
      if (state.pasteResult === false) return false;
      if (state.pasteImpl) return state.pasteImpl(text);
      state.editor += text;
      return true;
    },
    notify(message, type) {
      state.notifications.push([message, type ?? "info"]);
    },
    setStatus(key, text) {
      state.statuses.push([key, text]);
    },
    custom(factory, customOptions) {
      state.customCalls.push(customOptions);
      if (state.customHandler) return state.customHandler(factory, customOptions);
      return new Promise((resolve) => {
        const done = (result) => {
          state.doneResults.push(result);
          resolve(result);
        };
        const tui = { requestRender() {}, terminal: { rows: 40, columns: 120 } };
        const theme = {
          fg(_token, text) {
            return text;
          },
          bold(text) {
            return text;
          },
        };
        const keybindings = { matches: () => false };
        const component = factory(tui, theme, keybindings, done);
        state.components.push(component);
        state.done = done;
      });
    },
    addAutocompleteProvider(factory) {
      state.providerWrappers.push(factory);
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
    getCommands() {
      return state.piCommands;
    },
  };

  createPromptPaletteExtension(pi, { stash });

  function ctx(overrides = {}) {
    return {
      mode: state.mode,
      cwd,
      ui,
      sessionManager: {
        getEntries: () => state.entries,
        getSessionId: () => state.sessionId,
        getSessionDir: () => state.sessionDir,
        getSessionFile: () => state.sessionFile,
      },
      ...overrides,
    };
  }

  async function press(key, overrides = {}) {
    const shortcut = shortcuts.get(key);
    assert.ok(shortcut, `${key} is registered`);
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

  return { pi, handlers, shortcuts, state, ui, stash, cwd, ctx, press, emit, status, lastNotify };
}

async function waitFor(predicate, timeoutMs = 1000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("Ctrl+Shift+R is registered, inert outside TUI, registers an identity autocomplete wrapper, and opens an overlay", async () => {
  const h = createHarness();
  assert.ok(h.shortcuts.has("ctrl+shift+r"));
  const description = h.shortcuts.get("ctrl+shift+r").description;
  assert.ok(description);

  // Outside TUI mode nothing happens.
  const printHarness = createHarness({ mode: "print" });
  printHarness.state.editor = "untouched";
  await printHarness.press("ctrl+shift+r");
  assert.deepEqual(printHarness.state.customCalls, []);
  assert.equal(printHarness.state.editor, "untouched");

  // session_start registers one identity wrapper that records the live provider.
  await h.emit("session_start", { type: "session_start", reason: "startup" });
  assert.equal(h.state.providerWrappers.length, 1);
  const providerA = {
    async getSuggestions() {
      return { prefix: "/", items: [{ value: "model", label: "model", description: "Select model" }] };
    },
  };
  const wrappedA = h.state.providerWrappers[0](providerA);
  assert.equal(wrappedA, providerA, "wrapper returns provider unchanged");
  const providerB = {
    async getSuggestions() {
      return { prefix: "/", items: [{ value: "mode", label: "mode", description: "Switch mode" }] };
    },
  };
  assert.equal(h.state.providerWrappers[0](providerB), providerB, "later calls refresh the provider");

  h.state.editor = "draft stays put";
  const pending = h.press("ctrl+shift+r");
  await waitFor(() => h.state.components.length === 1);
  assert.equal(h.state.customCalls.length, 1);
  const options = h.state.customCalls[0];
  assert.equal(options.overlay, true);
  assert.equal(options.overlayOptions.anchor, "center");
  assert.equal(options.overlayOptions.width, "90%");
  assert.equal(options.overlayOptions.maxHeight, "80%");
  assert.equal(options.blocked.kind, "question");
  assert.ok(typeof options.blocked.message === "string" && options.blocked.message.length > 0);

  const component = h.state.components[0];
  await component.whenIdle();
  assert.ok(component.render(100).length > 0);
  assert.equal(h.state.editor, "draft stays put", "opening the overlay leaves the editor untouched");

  component.handleInput("\u001b");
  await pending;
  assert.deepEqual(h.state.doneResults, [undefined]);
  assert.equal(h.state.editor, "draft stays put");
});

test("commands come from the captured live slash provider and selecting one stages the command", async () => {
  const providerCalls = [];
  let provider;
  const h = createHarness({
    piCommands: [
      { name: "review", description: "Review changes", source: "extension" },
      { name: "brainstorm", description: "Skill", source: "skill" },
    ],
  });
  await h.emit("session_start", { type: "session_start", reason: "startup" });
  provider = {
    async getSuggestions(lines, line, col, options) {
      providerCalls.push({ lines, line, col, signal: !!options.signal });
      return {
        prefix: "/",
        items: [
          { value: "model", label: "model", description: "Select model" },
          { value: "review", label: "review", description: "[u] Review changes" },
          { value: "skill:brainstorm", label: "skill:brainstorm", description: "[p] Skill" },
        ],
      };
    },
  };
  h.state.providerWrappers[0](provider);

  const pending = h.press("ctrl+shift+r");
  await waitFor(() => h.state.components.length === 1);
  const component = h.state.components[0];
  await component.whenIdle();
  component.handleInput("/");
  await component.whenIdle();
  assert.equal(providerCalls.length, 1);
  assert.deepEqual(providerCalls[0].lines, ["/"]);
  assert.equal(providerCalls[0].line, 0);
  assert.equal(providerCalls[0].col, 1);
  assert.equal(providerCalls[0].signal, true);
  const rendered = component.render(120).join("\n");
  assert.match(rendered, /\/model/);
  assert.match(rendered, /\/review/);
  assert.match(rendered, /extension/);
  assert.match(rendered, /skill/);

  component.handleInput("\u001b[B"); // model -> review
  await component.whenIdle();
  component.handleInput("\r");
  await pending;
  assert.equal(h.state.editor, "/review ");
  assert.equal(h.state.pasteCalls.length, 0);
  assert.equal(h.stash.count(h.cwd), 0);
  assert.ok(!h.state.notifications.some(([message]) => /Draft parked/.test(message)));
});

test("selecting a parked draft pastes it at the cursor and removes that stash by id", async () => {
  const h = createHarness();
  h.stash.push(h.cwd, "older draft");
  h.stash.push(h.cwd, "newer draft");
  h.state.editor = "prefix  suffix";
  h.state.pasteImpl = (text) => {
    h.state.editor = h.state.editor.replace("  suffix", ` ${text} suffix`);
    return true;
  };
  await h.emit("session_start", { type: "session_start", reason: "startup" });
  const pending = h.press("ctrl+shift+r");
  await waitFor(() => h.state.components.length === 1);
  const component = h.state.components[0];
  await component.whenIdle();
  component.handleInput("\r");
  await pending;
  assert.equal(h.state.editor, "prefix newer draft suffix");
  assert.deepEqual(h.state.pasteCalls, ["newer draft"]);
  assert.deepEqual(h.stash.list(h.cwd), ["older draft"]);
  assert.equal(h.status(), "parked 1");

  // Pi's pasteToEditor may add a space before text starting with "/", "~" or ".".
  // The plugin passes the text through as-is and accepts that Pi behavior.
  const hSlash = createHarness();
  hSlash.stash.push(hSlash.cwd, "/foo arg");
  hSlash.state.pasteImpl = (text) => {
    hSlash.state.editor += text.startsWith("/") ? ` ${text}` : text;
    return true;
  };
  const pendingSlash = hSlash.press("ctrl+shift+r");
  await waitFor(() => hSlash.state.components.length === 1);
  const slashComponent = hSlash.state.components[0];
  await slashComponent.whenIdle();
  slashComponent.handleInput("\r");
  await pendingSlash;
  assert.equal(hSlash.state.editor, " /foo arg");
  assert.equal(hSlash.stash.count(hSlash.cwd), 0);
});

test("stale stash ids are reported without changing the editor, and paste failures keep the stash", async () => {
  const h = createHarness();
  h.stash.push(h.cwd, "still parked");
  h.state.editor = "existing";
  h.state.customHandler = async () => ({
    kind: "insert",
    text: "ghost",
    removeFromStash: true,
    stashId: "stash:9999",
  });
  await h.press("ctrl+shift+r");
  assert.equal(h.state.editor, "existing");
  assert.deepEqual(h.state.pasteCalls, []);
  assert.equal(h.stash.count(h.cwd), 1);
  assert.match(h.lastNotify()[0], /no longer available/i);

  for (const failure of ["throw", "false"]) {
    const hf = createHarness();
    hf.stash.push(hf.cwd, "keep me");
    hf.state.editor = "before";
    if (failure === "throw") hf.state.pasteThrow = new Error("paste exploded");
    else hf.state.pasteResult = false;
    const pending = hf.press("ctrl+shift+r");
    await waitFor(() => hf.state.components.length === 1);
    const component = hf.state.components[0];
    await component.whenIdle();
    component.handleInput("\r");
    await pending;
    assert.equal(hf.stash.count(hf.cwd), 1, `${failure}: stash kept`);
    assert.equal(hf.stash.list(hf.cwd)[0], "keep me");
    assert.equal(hf.state.editor, "before", `${failure}: editor unchanged`);
    assert.match(hf.lastNotify()[0], /Could not insert draft/);
    assert.equal(hf.lastNotify()[1], "error");
  }
});

test("selecting a past prompt pastes it without touching the stash", async () => {
  const now = Date.now();
  const h = createHarness({
    entries: [
      {
        type: "message",
        id: "u1",
        parentId: null,
        timestamp: new Date(now - 1000).toISOString(),
        message: { role: "user", content: [{ type: "text", text: "earlier prompt" }], timestamp: now - 1000 },
      },
    ],
  });
  h.state.editor = "draft: ";
  h.state.customHandler = async (factory, options) => {
    // Drive the real overlay for the current-session prompt.
    return new Promise((resolve) => {
      const done = (result) => resolve(result);
      const component = factory(
        { requestRender() {}, terminal: { rows: 40, columns: 120 } },
        { fg: (_t, s) => s, bold: (s) => s },
        { matches: () => false },
        done,
      );
      h.state.components.push(component);
    });
  };
  const pending = h.press("ctrl+shift+r");
  await waitFor(() => h.state.components.length === 1);
  const component = h.state.components[0];
  await component.whenIdle();
  component.handleInput("\r");
  await pending;
  assert.equal(h.state.editor, "draft: earlier prompt");
  assert.equal(h.stash.count(h.cwd), 0);
});

test("commands park a non-empty draft first, stage the whole message, and Ctrl+Shift+S restores the draft", async () => {
  const h = createHarness();
  h.state.editor = "my draft";
  h.state.customHandler = async () => ({
    kind: "command",
    text: "/model ",
    command: "model",
    parkDraftFirst: true,
  });
  await h.press("ctrl+shift+r");
  assert.equal(h.state.editor, "/model ");
  assert.equal(h.stash.count(h.cwd), 1);
  assert.equal(h.stash.list(h.cwd)[0], "my draft");
  assert.equal(h.status(), "parked 1");
  assert.deepEqual(h.lastNotify(), ["Draft parked · Ctrl+Shift+S brings it back", "info"]);

  h.state.editor = "";
  await h.press("ctrl+shift+s");
  assert.equal(h.state.editor, "my draft");
  assert.equal(h.stash.count(h.cwd), 0);
  assert.equal(h.status(), undefined);
});

test("command parking failure leaves the editor unchanged and does not stage the command", async () => {
  const fullCwd = "/virtual/full-command";
  const fullStash = createDraftStash();
  for (let i = 0; i < 100; i++) fullStash.push(fullCwd, `draft ${i}`);
  const full = createHarness({ cwd: fullCwd, stash: fullStash });
  full.state.editor = "do not lose me";
  full.state.customHandler = async () => ({
    kind: "command",
    text: "/model ",
    command: "model",
    parkDraftFirst: true,
  });
  await full.press("ctrl+shift+r");
  assert.equal(full.state.editor, "do not lose me");
  assert.equal(full.stash.count(fullCwd), 100);
  assert.match(full.lastNotify()[0], /full/i);
  assert.equal(full.lastNotify()[1], "warning");

  const overCwd = "/virtual/oversize-command";
  const over = createHarness({ cwd: overCwd });
  const huge = "x".repeat(MAX_DRAFT_BYTES + 1);
  over.state.editor = huge;
  over.state.customHandler = async () => ({
    kind: "command",
    text: "/quit ",
    command: "quit",
    parkDraftFirst: true,
  });
  await over.press("ctrl+shift+r");
  assert.equal(over.state.editor, huge);
  assert.equal(over.stash.count(overCwd), 0);
  assert.match(over.lastNotify()[0], /not parked/i);
  assert.equal(over.lastNotify()[1], "warning");
});

test("commands with an empty or whitespace-only editor stage without parking", async () => {
  const h = createHarness();
  h.state.editor = " \n\t ";
  h.state.customHandler = async () => ({
    kind: "command",
    text: "/quit ",
    command: "quit",
    parkDraftFirst: true,
  });
  await h.press("ctrl+shift+r");
  assert.equal(h.state.editor, "/quit ");
  assert.equal(h.stash.count(h.cwd), 0);
  assert.ok(!h.state.notifications.some(([message]) => /Draft parked/.test(message)));
});

test("a re-entrant Ctrl+Shift+R is ignored while the picker is open", async () => {
  const h = createHarness();
  let release;
  h.state.customHandler = (factory, options) => {
    return new Promise((resolve) => {
      release = resolve;
      const done = (result) => resolve(result);
      const component = factory(
        { requestRender() {}, terminal: { rows: 40, columns: 120 } },
        { fg: (_t, s) => s, bold: (s) => s },
        { matches: () => false },
        done,
      );
      h.state.components.push(component);
    });
  };
  const first = h.press("ctrl+shift+r");
  await waitFor(() => h.state.components.length === 1);
  await h.press("ctrl+shift+r");
  assert.equal(h.state.customCalls.length, 1);
  // Ctrl+Shift+S is also ignored while the picker owns the interaction.
  h.state.editor = "not parked yet";
  await h.press("ctrl+shift+s");
  assert.equal(h.stash.count(h.cwd), 0);
  h.state.components[0].handleInput("\u001b");
  await first;
  void release;
});

test("session shutdown cancels an open picker without applying anything", async () => {
  const h = createHarness();
  h.state.editor = "draft untouched";
  const pending = h.press("ctrl+shift+r");
  await waitFor(() => h.state.components.length === 1);
  await h.state.components[0].whenIdle();
  await h.emit("session_shutdown", { type: "session_shutdown", reason: "new" });
  await pending;
  assert.deepEqual(h.state.doneResults, [undefined]);
  assert.equal(h.state.editor, "draft untouched");
  assert.equal(h.stash.count(h.cwd), 0);
});
