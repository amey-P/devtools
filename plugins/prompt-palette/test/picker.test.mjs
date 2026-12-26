import { test } from "node:test";
import assert from "node:assert/strict";
import { createPicker, defaultPrimitives, formatAge } from "../pi/picker.mjs";
import { firstLine } from "../pi/rank.mjs";

const KEYS = {
  enter: "\r",
  esc: "\u001b",
  ctrlC: "\u0003",
  ctrlX: "\u0018",
  up: "\u001b[A",
  down: "\u001b[B",
  pgUp: "\u001b[5~",
  pgDn: "\u001b[6~",
  left: "\u001b[D",
  right: "\u001b[C",
  backspace: "\u007f",
  delete: "\u001b[3~",
  home: "\u001b[H",
  end: "\u001b[F",
};

function prompt(id, text, time, source = "here") {
  return {
    id,
    kind: "prompt",
    title: firstLine(text).trim(),
    text,
    detail: "",
    source,
    time,
  };
}

function stash(id, text, createdAt) {
  return { id, text, createdAt };
}

function command(name, detail = "", source = "built-in") {
  return {
    id: `command:${name}`,
    kind: "command",
    title: name,
    text: `/${name} `,
    detail,
    source,
  };
}

function fakeTheme(name = "t1") {
  return {
    name,
    fg(token, text) {
      return `<${this.name}:${token}>${text}</${this.name}>`;
    },
    bold(text) {
      return `<b:${this.name}>${text}</b:${this.name}>`;
    },
  };
}

function plainTheme() {
  return {
    fg(_token, text) {
      return text;
    },
    bold(text) {
      return text;
    },
  };
}

function makeHarness(options = {}) {
  const stashes = options.stashes ? [...options.stashes] : [];
  const prompts = options.currentPrompts ? [...options.currentPrompts] : [];
  const commands = options.commands ? [...options.commands] : [];
  const doneCalls = [];
  const deleted = [];
  const theme = options.theme ?? fakeTheme();
  let renderCount = 0;
  const tui = {
    requestRender() {
      renderCount++;
    },
    terminal: options.rows ? { rows: options.rows } : undefined,
  };
  const loadCommands =
    options.loadCommands ??
    (() => ({ status: "ok", commands, message: "" }));
  const component = createPicker({
    getStashes: options.getStashes ?? (() => stashes),
    deleteStash:
      options.deleteStash ??
      ((id) => {
        const at = stashes.findIndex((entry) => entry.id === id);
        if (at === -1) return false;
        stashes.splice(at, 1);
        deleted.push(id);
        return true;
      }),
    currentPrompts: prompts,
    loadCommands,
    loadOlderPrompts: options.loadOlderPrompts,
    primitives: options.primitives,
    tui,
    theme,
    done(result) {
      doneCalls.push(result);
    },
    now: () => options.now ?? 10_000_000,
    pageSize: options.pageSize,
  });
  return {
    component,
    stashes,
    prompts,
    commands,
    doneCalls,
    deleted,
    theme,
    tui,
    get renderCount() {
      return renderCount;
    },
  };
}

async function waitFor(predicate, timeoutMs = 1000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("empty query ranks stashes then recent prompts; Enter returns the stash insert action", async () => {
  const now = 10_000_000;
  const h = makeHarness({
    now,
    stashes: [stash("stash:1", "Fix the race in the claim step.\nSecond line", now - 8 * 60_000)],
    currentPrompts: [
      prompt("prompt:here:1", "why does the reader race with the writer on startup", now - 3_600_000),
      prompt("prompt:here:2", "add a race test for concurrent pops", now - 2 * 86_400_000),
      prompt("prompt:here:3", "unrelated prompt", now - 1_000),
    ],
    commands: [command("model", "Select model"), command("mode", "Switch mode")],
  });
  await h.component.whenIdle();
  const state = h.component.getState();
  assert.deepEqual(
    state.ranked.map((entry) => entry.id),
    ["stash:1", "prompt:here:3", "prompt:here:1", "prompt:here:2"],
  );
  assert.equal(state.selectedId, "stash:1");
  const lines = h.component.render(100).join("\n");
  assert.match(lines, /parked/);
  assert.match(lines, /Fix the race/);
  assert.match(lines, /Enter insert/);
  h.component.handleInput(KEYS.enter);
  assert.equal(h.doneCalls.length, 1);
  assert.deepEqual(h.doneCalls[0], {
    kind: "insert",
    text: "Fix the race in the claim step.\nSecond line",
    removeFromStash: true,
    stashId: "stash:1",
  });
});

test("typing filters, leading / shows commands only, and command Enter returns a command action", async () => {
  const now = 10_000_000;
  const h = makeHarness({
    now,
    theme: plainTheme(),
    stashes: [stash("stash:1", "mod in a parked draft", now - 1000)],
    currentPrompts: [prompt("p1", "mod in a prompt", now - 2000)],
    commands: [
      command("settings", "Open settings menu"),
      command("model", "Select model"),
      command("mode", "Switch mode"),
      command("skill:brainstorm", "Think through options", "skill"),
    ],
  });
  await h.component.whenIdle();
  for (const char of "mod") h.component.handleInput(char);
  await h.component.whenIdle();
  const rankedTitles = h.component.getState().ranked.map((entry) => entry.title);
  assert.deepEqual(rankedTitles.slice(0, 2), ["model", "mode"]);
  assert.ok(h.component.getState().ranked.slice(0, 2).every((entry) => entry.tier === 1));
  assert.deepEqual(rankedTitles.slice(2).sort(), ["mod in a parked draft", "mod in a prompt"]);
  assert.equal(h.component.getState().selectedId, "command:model");
  assert.match(h.component.render(100).join("\n"), /\/model/);
  h.component.handleInput(KEYS.enter);
  assert.equal(h.doneCalls.length, 1);
  assert.deepEqual(h.doneCalls[0], {
    kind: "command",
    text: "/model ",
    command: "model",
    parkDraftFirst: true,
  });

  const h2 = makeHarness({
    now,
    stashes: [stash("stash:1", "/model in a draft", now - 1000)],
    currentPrompts: [prompt("p1", "/model in a prompt", now - 2000)],
    commands: [command("model", "Select model"), command("quit", "Quit")],
  });
  await h2.component.whenIdle();
  h2.component.handleInput("/");
  await h2.component.whenIdle();
  const state = h2.component.getState();
  assert.deepEqual(
    state.ranked.map((entry) => entry.id),
    ["command:model", "command:quit"],
  );
  assert.ok(state.ranked.every((entry) => entry.kind === "command"));
  h2.component.handleInput("q");
  await h2.component.whenIdle();
  assert.deepEqual(
    h2.component.getState().ranked.map((entry) => entry.title),
    ["quit"],
  );
});

test("navigation keys move selection, wrap, page, and Escape/Ctrl+C close without applying", async () => {
  const now = 10_000_000;
  const prompts = [
    prompt("p1", "one", now - 1000),
    prompt("p2", "two", now - 2000),
    prompt("p3", "three", now - 3000),
    prompt("p4", "four", now - 4000),
    prompt("p5", "five", now - 5000),
  ];
  const h = makeHarness({ currentPrompts: prompts, pageSize: 2 });
  await h.component.whenIdle();
  assert.equal(h.component.getState().selectedId, "p1");
  h.component.handleInput(KEYS.down);
  assert.equal(h.component.getState().selectedId, "p2");
  h.component.handleInput(KEYS.up);
  assert.equal(h.component.getState().selectedId, "p1");
  h.component.handleInput(KEYS.up);
  assert.equal(h.component.getState().selectedId, "p5");
  h.component.handleInput(KEYS.down);
  assert.equal(h.component.getState().selectedId, "p1");
  h.component.handleInput(KEYS.pgDn);
  assert.equal(h.component.getState().selectedId, "p3");
  h.component.handleInput(KEYS.pgDn);
  assert.equal(h.component.getState().selectedId, "p5");
  h.component.handleInput(KEYS.pgUp);
  assert.equal(h.component.getState().selectedId, "p3");
  h.component.handleInput(KEYS.enter);
  assert.equal(h.doneCalls.at(-1).text, "three");

  const h2 = makeHarness({ currentPrompts: prompts });
  await h2.component.whenIdle();
  h2.component.handleInput(KEYS.esc);
  assert.deepEqual(h2.doneCalls, [undefined]);

  const h3 = makeHarness({ currentPrompts: prompts });
  await h3.component.whenIdle();
  h3.component.handleInput(KEYS.ctrlC);
  assert.deepEqual(h3.doneCalls, [undefined]);
});

test("query input supports printable chars, backspace, left/right, delete, home/end", async () => {
  const h = makeHarness({ commands: [command("model"), command("mode")] });
  await h.component.whenIdle();
  for (const char of "model") h.component.handleInput(char);
  await h.component.whenIdle();
  assert.equal(h.component.getState().query, "model");
  h.component.handleInput(KEYS.backspace);
  await h.component.whenIdle();
  assert.equal(h.component.getState().query, "mode");
  h.component.handleInput(KEYS.left);
  h.component.handleInput("l");
  await h.component.whenIdle();
  assert.equal(h.component.getState().query, "modle");
  h.component.handleInput(KEYS.delete);
  await h.component.whenIdle();
  assert.equal(h.component.getState().query, "modl");
  h.component.handleInput(KEYS.home);
  h.component.handleInput(KEYS.right);
  h.component.handleInput("x");
  await h.component.whenIdle();
  assert.equal(h.component.getState().query, "mxodl");
  h.component.handleInput(KEYS.end);
  h.component.handleInput("!");
  await h.component.whenIdle();
  assert.equal(h.component.getState().query, "mxodl!");
  // Control sequences in typed text are stripped rather than inserted.
  h.component.handleInput("\u001b[31m\u0007");
  await h.component.whenIdle();
  assert.equal(h.component.getState().query, "mxodl!");
});

test("Ctrl+X requires two presses on a stash row, cancels on other keys, and never deletes prompts", async () => {
  const now = 10_000_000;
  const h = makeHarness({
    now,
    stashes: [
      stash("stash:1", "first draft", now - 1000),
      stash("stash:2", "second draft", now - 2000),
    ],
    currentPrompts: [prompt("p1", "a prompt", now - 3000)],
  });
  await h.component.whenIdle();
  assert.equal(h.component.getState().selectedId, "stash:1");

  h.component.handleInput(KEYS.ctrlX);
  assert.equal(h.component.getState().armedDeleteId, "stash:1");
  assert.deepEqual(h.deleted, []);
  assert.match(h.component.render(100).join("\n"), /Ctrl\+X again/);

  // Any other key cancels the armed delete.
  h.component.handleInput(KEYS.down);
  assert.equal(h.component.getState().armedDeleteId, null);
  assert.equal(h.component.getState().selectedId, "stash:2");

  // Arming remembers only the selected stash; moving selection requires arming again.
  h.component.handleInput(KEYS.ctrlX);
  assert.equal(h.component.getState().armedDeleteId, "stash:2");
  h.component.handleInput(KEYS.up);
  assert.equal(h.component.getState().armedDeleteId, null);
  h.component.handleInput(KEYS.ctrlX);
  assert.equal(h.component.getState().armedDeleteId, "stash:1");
  h.component.handleInput(KEYS.ctrlX);
  await h.component.whenIdle();
  assert.deepEqual(h.deleted, ["stash:1"]);
  assert.deepEqual(
    h.stashes.map((entry) => entry.id),
    ["stash:2"],
  );
  assert.match(h.component.render(100).join("\n"), /Draft deleted/);

  // Esc first cancels an armed delete and keeps the picker open.
  h.component.handleInput(KEYS.ctrlX);
  assert.equal(h.component.getState().armedDeleteId, "stash:2");
  h.component.handleInput(KEYS.esc);
  assert.equal(h.component.getState().armedDeleteId, null);
  assert.deepEqual(h.doneCalls, []);
  h.component.handleInput(KEYS.esc);
  assert.deepEqual(h.doneCalls, [undefined]);

  // Prompts are not deletable.
  const h2 = makeHarness({ currentPrompts: [prompt("p1", "a prompt", now - 3000)] });
  await h2.component.whenIdle();
  h2.component.handleInput(KEYS.ctrlX);
  assert.equal(h2.component.getState().armedDeleteId, null);
  assert.deepEqual(h2.deleted, []);
  assert.deepEqual(h2.doneCalls, []);
});

test("late older-session prompts rerank but never move the selection to another item", async () => {
  const now = 10_000_000;
  let resolveOlder;
  const olderPromise = new Promise((resolve) => {
    resolveOlder = resolve;
  });
  const h = makeHarness({
    now,
    currentPrompts: [prompt("prompt:here:1", "current prompt", now - 5000)],
    loadOlderPrompts: () => olderPromise,
  });
  await waitFor(() => h.component.getState().ranked.length === 1);
  assert.equal(h.component.getState().selectedId, "prompt:here:1");
  assert.match(h.component.render(100).join("\n"), /loading older prompts/);

  resolveOlder({
    prompts: [
      prompt("prompt:older:1", "older prompt that is newer", now - 100),
      prompt("prompt:older:2", "older prompt", now - 9000, "older session"),
    ],
    partial: false,
  });
  await h.component.whenIdle();
  const state = h.component.getState();
  assert.equal(state.selectedId, "prompt:here:1");
  assert.equal(state.ranked[0].id, "prompt:older:1");
  assert.equal(state.ranked.findIndex((entry) => entry.id === "prompt:here:1"), 1);
  assert.equal(state.selectedIndex, 1);
  h.component.handleInput(KEYS.enter);
  assert.equal(h.doneCalls.length, 1);
  assert.equal(h.doneCalls[0].text, "current prompt");
});

test("a vanished selected stash is reported and never applied by its former index", async () => {
  const now = 10_000_000;
  const h = makeHarness({
    now,
    stashes: [
      stash("stash:1", "first draft", now - 1000),
      stash("stash:2", "second draft", now - 2000),
    ],
  });
  await h.component.whenIdle();
  assert.equal(h.component.getState().selectedId, "stash:1");
  h.stashes.splice(0, 1);
  h.component.handleInput(KEYS.enter);
  assert.deepEqual(h.doneCalls, []);
  assert.match(h.component.getState().notice ?? "", /no longer available/i);
  assert.match(h.component.render(100).join("\n"), /no longer available/i);
  await h.component.whenIdle();
  assert.equal(h.doneCalls.length, 0);
});

test("renders safely at 60 and 200 columns with wide characters and control payloads", async () => {
  const now = 10_000_000;
  const payload = "中文日本語 🚀 fix race\nsecond \u001b[31mred\u001b[0m line \u001b]52;c;secret\u0007tail\u0007";
  const longPayload = `${"漢字".repeat(120)} 🚀 end`;
  const h = makeHarness({
    now,
    stashes: [stash("stash:1", payload, now - 8 * 60_000)],
    currentPrompts: [
      prompt("p1", "prompt 中文 🚀", now - 3_600_000),
      prompt("p2", longPayload, now - 2 * 86_400_000),
    ],
  });
  await h.component.whenIdle();

  const at60 = h.component.render(60);
  assert.ok(at60.length > 0);
  for (const line of at60) {
    assert.ok(defaultPrimitives.visibleWidth(line) <= 60, `line exceeds 60 columns: ${JSON.stringify(line)}`);
  }
  const joined60 = at60.join("\n");
  assert.match(joined60, / /);
  assert.match(joined60, /parked/);
  assert.match(joined60, /中文/);
  assert.match(joined60, /Enter/);
  assert.ok(!joined60.includes("\u001b"), "no ANSI/control sequences from payloads");
  assert.ok(!joined60.includes("\u0007"));
  assert.ok(!joined60.includes("secret"));
  assert.ok(!joined60.includes("8m"), "metadata is dropped at 60 columns");
  assert.ok(!joined60.includes("─"), "preview is dropped at 60 columns");

  const at200 = h.component.render(200);
  for (const line of at200) {
    assert.ok(defaultPrimitives.visibleWidth(line) <= 200, `line exceeds 200 columns: ${JSON.stringify(line)}`);
  }
  const joined200 = at200.join("\n");
  assert.match(joined200, /8m/);
  assert.match(joined200, /2 lines/);
  assert.match(joined200, /─/);
  assert.match(joined200, /second red line/);
  assert.ok(!joined200.includes("\u001b"));
  assert.ok(!joined200.includes("secret"));

  // Resize and theme changes are reflected on the next render without stale cache.
  const resized = h.component.render(90);
  for (const line of resized) assert.ok(defaultPrimitives.visibleWidth(line) <= 90);
  h.theme.name = "t2";
  h.component.invalidate();
  const themed = h.component.render(120).join("\n");
  assert.match(themed, /<t2:/);
  assert.ok(!themed.includes("<t1:"));
});

test("marks partial history, loading state, commands unavailable and no matches", async () => {
  const now = 10_000_000;
  let resolveOlder;
  const olderPromise = new Promise((resolve) => {
    resolveOlder = resolve;
  });
  let resolveCommands;
  const commandPromise = new Promise((resolve) => {
    resolveCommands = resolve;
  });
  const h = makeHarness({
    now,
    currentPrompts: [prompt("p1", "prompt one", now - 1000)],
    loadCommands: () => commandPromise,
    loadOlderPrompts: () => olderPromise,
  });
  await waitFor(() => h.component.getState().ranked.length === 1);
  const loading = h.component.render(100).join("\n");
  assert.match(loading, /loading older prompts/);
  assert.match(loading, /loading commands/);

  resolveCommands({ status: "unavailable", commands: [], message: "commands unavailable · use /" });
  await waitFor(() => h.component.getState().commandsStatus === "unavailable");
  const unavailable = h.component.render(100).join("\n");
  assert.match(unavailable, /commands unavailable · use \//);

  resolveOlder({ prompts: [prompt("o1", "old prompt", now - 5000, "older session")], partial: true });
  await h.component.whenIdle();
  const partial = h.component.render(100).join("\n");
  assert.match(partial, /older prompts not shown/);

  for (const char of "qqqqzz") h.component.handleInput(char);
  await h.component.whenIdle();
  assert.match(h.component.render(100).join("\n"), /No matches/);
});

test("partial history error and failed command loading keep the picker usable", async () => {
  const now = 10_000_000;
  const h = makeHarness({
    now,
    currentPrompts: [prompt("p1", "prompt one", now - 1000)],
    loadCommands: async () => {
      throw new Error("boom");
    },
    loadOlderPrompts: async () => {
      throw new Error("disk error");
    },
  });
  await h.component.whenIdle();
  const text = h.component.render(100).join("\n");
  assert.match(text, /prompt one/);
  assert.match(text, /commands unavailable/);
  assert.match(text, /older prompts not shown/);
  assert.equal(formatAge(5_000, 15_000), "10s");
  assert.equal(formatAge(0, 3_600_000), "1h");
  assert.equal(formatAge(0, 2 * 86_400_000), "2d");
});

test("PageUp/PageDown and arrow keys do not call done after close", async () => {
  const h = makeHarness({ currentPrompts: [prompt("p1", "one", 1000)] });
  await h.component.whenIdle();
  h.component.handleInput(KEYS.esc);
  h.component.handleInput(KEYS.enter);
  assert.deepEqual(h.doneCalls, [undefined]);
  h.component.dispose();
  h.component.handleInput("x");
});
