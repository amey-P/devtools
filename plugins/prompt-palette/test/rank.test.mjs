import { test } from "node:test";
import assert from "node:assert/strict";
import { firstLine, rankCandidates } from "../pi/rank.mjs";

function stash(id, text, time) {
  return {
    id,
    kind: "stash",
    title: firstLine(text),
    text,
    detail: "",
    source: "here",
    time,
  };
}

function prompt(id, text, time) {
  return {
    id,
    kind: "prompt",
    title: firstLine(text),
    text,
    detail: "",
    source: "here",
    time,
  };
}

function command(name, description = "", source = "built-in") {
  return {
    id: `command:${name}`,
    kind: "command",
    title: name,
    text: `/${name} `,
    detail: description,
    source,
  };
}

test("empty query returns stashes newest first, then prompts newest first, no commands", async () => {
  const stashes = [
    stash("s-old", "old parked", 1000),
    stash("s-new", "new parked", 3000),
  ];
  const prompts = [
    prompt("p-mid", "middle prompt", 2500),
    prompt("p-old", "old prompt", 1500),
    prompt("p-new", "newest prompt", 5000),
  ];
  const commands = [command("model", "Select model")];
  const snapshot = JSON.stringify({ stashes, prompts, commands });

  const ranked = await rankCandidates({ query: "", stashes, prompts, commands });
  assert.deepEqual(
    ranked.map((entry) => entry.id),
    ["s-new", "s-old", "p-new", "p-mid", "p-old"],
  );
  assert.ok(ranked.every((entry) => entry.kind !== "command"));
  assert.ok(ranked.every((entry) => entry.tier === 0));
  assert.deepEqual(ranked[0].action, {
    kind: "insert",
    text: "new parked",
    removeFromStash: true,
    stashId: "s-new",
  });
  assert.equal(ranked[2].action.removeFromStash, false);
  assert.equal(JSON.stringify({ stashes, prompts, commands }), snapshot, "inputs untouched");
});

test("mod ranks /model before /mode in slash-menu order", async () => {
  const commands = [
    command("settings", "Open settings menu"),
    command("model", "Select model"),
    command("mode", "Switch mode"),
    command("quit", "Quit"),
  ];
  const ranked = await rankCandidates({ query: "mod", commands });
  assert.deepEqual(
    ranked.map((entry) => entry.title),
    ["model", "mode"],
  );
  assert.ok(ranked.every((entry) => entry.tier === 1));
  assert.equal(ranked[0].action.kind, "command");
  assert.equal(ranked[0].action.text, "/model ");
  assert.equal(ranked[0].action.command, "model");
  assert.equal(ranked[0].action.parkDraftFirst, true);
});

test("an exact command name comes before longer prefix matches", async () => {
  const commands = [
    command("models", "List models"),
    command("model", "Select model"),
  ];
  const ranked = await rankCandidates({ query: "model", commands });
  assert.deepEqual(
    ranked.map((entry) => entry.title),
    ["model", "models"],
  );
  assert.equal(ranked[0].tier, 1);
  assert.equal(ranked[1].tier, 1);
});

test("skill commands match without the skill: prefix and skill:foo finds foo", async () => {
  const commands = [
    command("skill:brainstorm", "Think through options"),
    command("foo", "Foo command"),
    command("other", "Something else"),
  ];

  const withoutPrefix = await rankCandidates({ query: "brainstorm", commands });
  assert.equal(withoutPrefix[0].title, "skill:brainstorm");
  assert.equal(withoutPrefix[0].tier, 1);

  const withPrefix = await rankCandidates({ query: "skill:foo", commands });
  assert.equal(withPrefix[0].title, "foo");
  assert.equal(withPrefix[0].tier, 1);
});

test("literal words match on different lines and highlight their positions", async () => {
  const prompts = [
    prompt("p1", "first line alpha\nsecond line beta\nalpha again", 2000),
    prompt("p2", "alpha only", 3000),
    prompt("p3", "beta only", 1000),
  ];
  const ranked = await rankCandidates({ query: "alpha   beta", prompts });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].id, "p1");
  assert.equal(ranked[0].tier, 2);
  assert.equal(ranked[0].matchText, prompts[0].text);
  const matched = ranked[0].positions.map((index) => ranked[0].matchText[index]).join("");
  assert.equal(matched, "alphabetaalpha");
});

test("/ alone lists all commands in slash-menu order and nothing else", async () => {
  const commands = [
    command("settings", "Open settings menu"),
    command("model", "Select model"),
    command("quit", "Quit"),
  ];
  const stashes = [stash("s1", "/model in a draft", 1000)];
  const prompts = [prompt("p1", "/model in a prompt", 2000)];

  const ranked = await rankCandidates({ query: " / ", stashes, prompts, commands });
  assert.deepEqual(
    ranked.map((entry) => entry.title),
    ["settings", "model", "quit"],
  );
  assert.ok(ranked.every((entry) => entry.kind === "command"));
  assert.ok(ranked.every((entry) => entry.tier === 1));
});

test("a leading / shows commands only and strips the slash for matching", async () => {
  const commands = [
    command("model", "Select model"),
    command("mode", "Switch mode"),
    command("quit", "Quit"),
  ];
  const stashes = [stash("s1", "mod in a draft", 1000)];
  const prompts = [prompt("p1", "mod in a prompt", 2000)];

  const ranked = await rankCandidates({ query: "/mod", stashes, prompts, commands });
  assert.deepEqual(
    ranked.map((entry) => entry.title),
    ["model", "mode"],
  );
  assert.ok(ranked.every((entry) => entry.kind === "command"));
});

test("no matches returns an empty list", async () => {
  const commands = [command("model", "Select model")];
  const prompts = [prompt("p1", "Fix the race condition", 1000)];
  const ranked = await rankCandidates({
    query: "qqqqzz",
    commands,
    prompts,
    stashes: [stash("s1", "unrelated draft", 2000)],
  });
  assert.deepEqual(ranked, []);
});

test("ordering is deterministic across repeated calls", async () => {
  const commands = [
    command("model", "Select model"),
    command("mode", "Switch mode"),
  ];
  const prompts = [
    prompt("p1", "Fix the race in the claim step", 3000),
    prompt("p2", "Why does the reader race with the writer", 2000),
    prompt("p3", "Add a race test for concurrent pops", 1000),
  ];
  const options = { query: "rce", commands, prompts };
  const first = await rankCandidates(options);
  const second = await rankCandidates(options);
  assert.deepEqual(second, first);
  assert.ok(first.length > 0);
});

test("real fzf path returns match positions for fuzzy matches", async () => {
  const commands = [command("model", "Select model")];
  const prompts = [prompt("p1", "Fix the race condition in the claim step", 2000)];

  const commandHits = await rankCandidates({ query: "mdl", commands });
  const modelHit = commandHits.find((entry) => entry.title === "model");
  assert.ok(modelHit, "model matched fuzzily");
  assert.equal(modelHit.tier, 3);
  assert.ok(modelHit.positions.length > 0, "fzf provided positions");
  assert.ok(modelHit.positions.every((index) => index >= 0 && index < modelHit.matchText.length));

  const promptHits = await rankCandidates({ query: "frc", prompts });
  const promptHit = promptHits.find((entry) => entry.id === "p1");
  assert.ok(promptHit, "prompt matched fuzzily");
  assert.equal(promptHit.tier, 3);
  assert.ok(promptHit.positions.length > 0, "fzf provided prompt positions");
  assert.ok(
    promptHit.positions.every((index) => index >= 0 && index < promptHit.matchText.length),
  );
});

test("forced-missing fzf falls back without throwing and ranks literal + Levenshtein hits", async () => {
  const commands = [
    command("model", "Select model (opens selector UI)"),
    command("quit", "Quit the program"),
  ];
  const prompts = [prompt("p1", "Fix the race condition", 2000)];

  const literal = await rankCandidates({
    query: "select",
    commands,
    prompts,
    loadFzf: async () => null,
  });
  const model = literal.find((entry) => entry.title === "model");
  assert.ok(model, "literal description match survived fallback");
  assert.equal(model.tier, 3);
  assert.ok(model.positions.length > 0, "fallback literal hit still has positions");

  const typo = await rankCandidates({
    query: "modle",
    commands,
    prompts,
    loadFzf: async () => null,
  });
  const typoModel = typo.find((entry) => entry.title === "model");
  assert.ok(typoModel, "Levenshtein match survived fallback");
  assert.equal(typoModel.tier, 3);
  assert.deepEqual(typoModel.positions, [], "Levenshtein-only hit has no positions");

  const literalPrompt = await rankCandidates({
    query: "race condition",
    commands,
    prompts,
    loadFzf: async () => null,
  });
  assert.equal(literalPrompt[0].id, "p1");
  assert.equal(literalPrompt[0].tier, 2);
});

test("failing fzf import or throwing matcher falls back without throwing", async () => {
  const commands = [command("model", "Select model")];

  const rejected = await rankCandidates({
    query: "modle",
    commands,
    loadFzf: async () => {
      throw new Error("module missing");
    },
  });
  assert.equal(rejected[0].title, "model");

  const constructorThrows = await rankCandidates({
    query: "modle",
    commands,
    loadFzf: async () => ({
      Fzf: class {
        constructor() {
          throw new Error("constructor boom");
        }
      },
    }),
  });
  assert.equal(constructorThrows[0].title, "model");

  const findThrows = await rankCandidates({
    query: "modle",
    commands,
    loadFzf: async () => ({
      Fzf: class {
        find() {
          throw new Error("find boom");
        }
      },
    }),
  });
  assert.equal(findThrows[0].title, "model");
});
