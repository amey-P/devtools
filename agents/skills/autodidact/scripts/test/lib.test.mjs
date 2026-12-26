// Unit tests for the shared helpers in scripts/lib.mjs: tables with escaped pipes, the locator grammar,
// real dates, the deck and registry parsers, and the Peruse parser lookup.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  splitRow, parseTables, headerProblem, findTable, hasLocator, sourceIds, isRealDate,
  parseDeck, parseRegistry, loadPeruseBlocks, SOURCE_COLUMNS,
} from "../lib.mjs";

test("splitRow keeps an escaped pipe inside its cell", () => {
  assert.deepEqual(splitRow("| a \\| b | c |"), ["a | b", "c"]);
  assert.deepEqual(splitRow("| x | | z |"), ["x", "", "z"]);
  assert.deepEqual(splitRow("a | b"), ["a", "b"]);
});

test("parseTables reads the header, drops the separator and keeps escaped pipes in rows", () => {
  const [t] = parseTables("# T\n| ID | Prompt | Due |\n|---|---|---|\n| R3.1 | compare a \\| b | s1 |\n\nafter\n");
  assert.deepEqual(t.header, ["ID", "Prompt", "Due"]);
  assert.equal(t.hasSeparator, true);
  assert.deepEqual(t.rows[0].cells, ["R3.1", "compare a | b", "s1"]);
  assert.equal(t.rows[0].cells.length, t.header.length);
});

test("headerProblem checks names as prefixes and the column count", () => {
  assert.equal(headerProblem(["ID", "Type", "Source (author, year)", "Link", "Useful part (locator)", "Access / licence", "Verified", "Used in"], SOURCE_COLUMNS), null);
  assert.match(headerProblem(["ID", "Type", "Link"], SOURCE_COLUMNS), /3 columns; expected 8/);
  assert.match(headerProblem(["ID", "Kind", "Source", "Link", "Useful part", "Access", "Verified", "Used in"], SOURCE_COLUMNS), /column 2 is "Kind"/);
});

test("findTable explains a missing or mis-laid table", () => {
  assert.match(findTable([], ["ID", "KC"]).problem, /no table/);
  const tables = parseTables("| ID | Kind |\n|---|---|\n| Q1 | x |\n");
  assert.match(findTable(tables, ["ID", "KC"]).problem, /column 2/);
});

// Each example is its own test so one failing form cannot hide behind another.
for (const example of ["p. 5", "pp. 41–46", "ch. 3", "chapter 2", "§3.2", "§ 3", "sec. 3", "section 2", "part 2",
  "para. 4", "paragraph 4", "Q3 (quest 3)", "quest 3", "02:10–07:30", "1:02:03", "07:30"]) {
  test(`locator grammar accepts "${example}"`, () => {
    assert.equal(hasLocator(example), true);
  });
}

test("locator grammar rejects a bare link, a quiz ID and plain numbers", () => {
  assert.equal(hasLocator("https://example.org/s1"), false);
  assert.equal(hasLocator("Q3.2"), false);
  assert.equal(hasLocator("step 3 of 4"), false);
  assert.equal(hasLocator("S1 · link only"), false);
});

test("sourceIds finds S<n> IDs and nothing inside words", () => {
  assert.deepEqual(sourceIds("S2 §3 p. 5 and S10, not ABS1 or S"), ["S2", "S10"]);
});

test("isRealDate rejects impossible calendar days", () => {
  assert.equal(isRealDate("2026-02-30"), false);
  assert.equal(isRealDate("2026-13-01"), false);
  assert.equal(isRealDate("2026-02-28"), true);
  assert.equal(isRealDate("2024-02-29"), true);
});

test("parseDeck records each card's heading line and repeated fields", () => {
  const cards = parseDeck("# Cards\n\n## C01.1 · K1\n- KC: K1\n- Front: one\n- Front: two\n## C01.1 · K1\n- KC: K1\n");
  assert.equal(cards.length, 2);
  assert.equal(cards[0].line, 2);
  assert.equal(cards[1].line, 6);
  assert.equal(cards[0].fields.Front, "one");
  assert.deepEqual(cards[0].dupFields, [{ key: "Front", line: 5, first: 4 }]);
});

test("parseRegistry reads an escaped pipe and rejects an impossible date", () => {
  const text = [
    "| ID | Type | Source (author, year, title) | Link | Useful part (locator) | Access / licence | Verified | Used in |",
    "|---|---|---|---|---|---|---|---|",
    "| S1 | paper | A \\| B (2020) | https://doi.org/10.1/x | §3, pp. 4–6 | open access CC-BY | 2026-02-30 | L01 |",
  ].join("\n");
  const { sources, problems } = parseRegistry(text, "sources.md");
  assert.equal(sources.get("S1").source, "A | B (2020)");
  assert.equal(sources.get("S1").access, "open access CC-BY");
  assert.equal(problems.length, 1);
  assert.match(problems[0], /not a real calendar date: "2026-02-30"/);
});

test("parseRegistry reports a table whose header is wrong instead of reading it", () => {
  const { sources, problems } = parseRegistry("| ID | Kind |\n|---|---|\n| S1 | paper |\n", "sources.md");
  assert.equal(sources.size, 0);
  assert.match(problems.join("\n"), /source table header has 2 columns/);
});

test("loadPeruseBlocks finds the checkout's herdr-peruse parser by default", async () => {
  const { splitBlocks, path } = await loadPeruseBlocks({});
  assert.equal(typeof splitBlocks, "function");
  assert.match(path, /herdr-peruse\/mod\/blocks\.js$/);
});

test("PERUSE_BLOCKS is authoritative: a missing path means no parser", async () => {
  const { splitBlocks, tried } = await loadPeruseBlocks({ PERUSE_BLOCKS: "/nonexistent/blocks.js" });
  assert.equal(splitBlocks, null);
  assert.deepEqual(tried, ["/nonexistent/blocks.js"]);
});

test("the repo parser exists where the default lookup expects it", () => {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), "../../../../..");
  assert.equal(existsSync(join(repo, "herdr-peruse/mod/blocks.js")), true);
});
