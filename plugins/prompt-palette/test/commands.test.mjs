import { test } from "node:test";
import assert from "node:assert/strict";
import {
  COMMANDS_PARTIAL_MESSAGE,
  COMMANDS_UNAVAILABLE_MESSAGE,
  createCommandDiscovery,
  commandSourceLabel,
  normalizeCommandName,
  stripTerminalControl,
} from "../pi/commands.mjs";

const PI_COMMANDS = [
  { name: "review", description: "Review changes", source: "extension" },
  { name: "fix", description: "Fix prompt template", source: "prompt" },
  { name: "skill:brainstorm", description: "Think through options", source: "skill" },
];

test("provider success returns live slash-menu order joined with pi.getCommands sources", async () => {
  const calls = [];
  const provider = {
    async getSuggestions(lines, line, col, options) {
      calls.push({ lines, line, col, hasSignal: !!options.signal, force: options.force });
      return {
        prefix: "/",
        items: [
          { value: "model", label: "model", description: "Select model (opens selector UI)" },
          { value: "review", label: "review", description: "[u] Review changes" },
          { value: "skill:brainstorm", label: "skill:brainstorm", description: "[p] Think through options" },
          { value: "fix", label: "fix", description: "[u] Fix prompt template" },
          { value: "unclassified", label: "unclassified" },
        ],
      };
    },
  };
  const discovery = createCommandDiscovery({ getCommands: () => PI_COMMANDS, timeoutMs: 50 });
  assert.equal(discovery.captureProvider(provider), provider);
  const result = await discovery.discover();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].lines, ["/"]);
  assert.equal(calls[0].line, 0);
  assert.equal(calls[0].col, 1);
  assert.equal(calls[0].force, undefined);
  assert.equal(calls[0].hasSignal, true);

  assert.equal(result.status, "ok");
  assert.equal(result.message, "");
  assert.deepEqual(
    result.commands.map((command) => command.title),
    ["model", "review", "skill:brainstorm", "fix", "unclassified"],
  );
  assert.deepEqual(
    result.commands.map((command) => command.source),
    ["built-in", "extension", "skill", "template", "built-in"],
  );
  assert.deepEqual(
    result.commands.map((command) => command.id),
    ["command:model", "command:review", "command:skill:brainstorm", "command:fix", "command:unclassified"],
  );
  assert.equal(result.commands[0].text, "/model ");
  assert.equal(result.commands[0].kind, "command");
  assert.equal(result.commands[1].detail, "[u] Review changes");
  assert.equal(commandSourceLabel("built-in"), "Pi command");
  assert.equal(commandSourceLabel("unknown"), "Pi command");
  assert.equal(commandSourceLabel("template"), "template");
});

test("malformed names, control characters and file-trigger items are filtered", async () => {
  const provider = {
    async getSuggestions() {
      return {
        prefix: "/",
        items: [
          { value: "", label: "", description: "empty" },
          { value: "   ", label: "spaces", description: "whitespace" },
          { value: "bad name", label: "bad name" },
          { value: "bad\nname", label: "newline" },
          { value: "evil\u001b[31m", label: "ansi" },
          { value: "@file.ts", label: "@file.ts" },
          { value: "triggered", label: "triggered", trigger: "@" },
          { value: "path/to/file", label: "file" },
          { value: "bad!name", label: "punctuation" },
          { value: "/model", label: "model", description: " Select \u001b[31mred\u001b[0m model \u0007 " },
          { value: "model", label: "duplicate model" },
          { value: "review", label: "review", description: "desc\u001b]8;;http://evil\u0007link\u001b]8;;\u0007" },
        ],
      };
    },
  };
  const discovery = createCommandDiscovery({ getCommands: () => PI_COMMANDS });
  discovery.captureProvider(provider);
  const result = await discovery.discover();
  assert.equal(result.status, "ok");
  assert.deepEqual(
    result.commands.map((command) => command.title),
    ["model", "review"],
  );
  const model = result.commands[0];
  assert.equal(model.text, "/model ");
  assert.equal(model.detail, "Select red model");
  assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(model.detail));
  assert.ok(!model.detail.includes("\u001b"));
  assert.equal(result.commands[1].detail, "desclink");
  assert.equal(stripTerminalControl("a\u001b[1mb\u0007c", true), "ab c");
  assert.equal(normalizeCommandName("/review"), "review");
  assert.equal(normalizeCommandName("bad name"), "");
  assert.equal(normalizeCommandName("@file"), "");
});

test("thrown provider, empty provider and timeout fall back to pi.getCommands extensions/templates/skills only", async () => {
  const getCommands = () => [
    { name: "builtin-thing", description: "Should not be guessed", source: "built-in" },
    ...PI_COMMANDS,
  ];

  const throwing = createCommandDiscovery({ getCommands });
  throwing.captureProvider({
    async getSuggestions() {
      throw new Error("provider failed");
    },
  });
  const thrownResult = await throwing.discover();
  assert.equal(thrownResult.status, "partial");
  assert.equal(thrownResult.reason, "error");
  assert.equal(thrownResult.message, COMMANDS_PARTIAL_MESSAGE);
  assert.deepEqual(
    thrownResult.commands.map((command) => command.title),
    ["review", "fix", "skill:brainstorm"],
  );
  assert.deepEqual(
    thrownResult.commands.map((command) => command.source),
    ["extension", "template", "skill"],
  );

  const empty = createCommandDiscovery({ getCommands });
  empty.captureProvider({
    async getSuggestions() {
      return null;
    },
  });
  const emptyResult = await empty.discover();
  assert.equal(emptyResult.status, "partial");
  assert.equal(emptyResult.reason, "empty");
  assert.deepEqual(
    emptyResult.commands.map((command) => command.title),
    ["review", "fix", "skill:brainstorm"],
  );

  let aborted = false;
  const never = createCommandDiscovery({ getCommands, timeoutMs: 15 });
  never.captureProvider({
    async getSuggestions(_lines, _line, _col, options) {
      options.signal.addEventListener("abort", () => {
        aborted = true;
      });
      return new Promise(() => {});
    },
  });
  const started = Date.now();
  const timeoutResult = await never.discover();
  assert.ok(Date.now() - started < 500, "timeout returns promptly");
  assert.equal(timeoutResult.status, "partial");
  assert.equal(timeoutResult.reason, "timeout");
  assert.equal(aborted, true, "provider request was aborted");
  assert.deepEqual(
    timeoutResult.commands.map((command) => command.title),
    ["review", "fix", "skill:brainstorm"],
  );
});

test("no provider and empty getCommands report an unavailable state without throwing", async () => {
  const noProvider = createCommandDiscovery({ getCommands: () => PI_COMMANDS });
  const result = await noProvider.discover();
  assert.equal(result.status, "partial");
  assert.equal(result.reason, "no-provider");
  assert.equal(result.commands.length, 3);

  const noCommands = createCommandDiscovery({ getCommands: () => { throw new Error("stale"); } });
  noCommands.captureProvider({
    async getSuggestions() {
      return { prefix: "/", items: [] };
    },
  });
  const unavailable = await noCommands.discover();
  assert.equal(unavailable.status, "unavailable");
  assert.equal(unavailable.commands.length, 0);
  assert.equal(unavailable.message, COMMANDS_UNAVAILABLE_MESSAGE);
  assert.match(unavailable.message, /commands unavailable/);

  const reset = createCommandDiscovery({ getCommands: () => PI_COMMANDS });
  reset.captureProvider({ async getSuggestions() { return { items: [] }; } });
  assert.ok(reset.currentProvider());
  reset.reset();
  assert.equal(reset.currentProvider(), undefined);
  assert.equal((await reset.discover()).status, "partial");
});
