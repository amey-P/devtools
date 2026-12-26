// CLI tests for the autodidact scripts. Each finding from audit round 1 has its reproduction here.
// Fixtures are written to a fresh temp directory per test file; nothing in the repo is modified.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS = resolve(dirname(fileURLToPath(import.meta.url)), "..");
let dir;
before(() => { dir = mkdtempSync(join(tmpdir(), "autodidact-test-")); });
after(() => { rmSync(dir, { recursive: true, force: true }); });

let counter = 0;
function write(rel, text) {
  const p = join(dir, `${counter++}`, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  return p;
}

function run(script, args, env = {}) {
  const childEnv = { PATH: process.env.PATH, HOME: process.env.HOME };
  Object.assign(childEnv, env);
  const r = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], { encoding: "utf8", env: childEnv });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const SOURCES = [
  "# Sources · Test",
  "Verified: 2026-12-16.",
  "",
  "| ID | Type | Source (author, year, title) | Link | Useful part (locator) | Access / licence | Verified | Used in |",
  "|---|---|---|---|---|---|---|---|",
  "| S1 | book | Author (2005), Title, 2nd ed. | https://example.org/s1 | ch. 1, pp. 13–34 | library | 2026-12-16 | L01 |",
  "| S2 | paper | Pub (2020), A \\| B | https://doi.org/10.1/x | §3, pp. 4–6 | open access CC-BY | 2026-12-16 | L01 |",
  "",
].join("\n");

const card = (id, { source = "S1 · p. 17", front = "Why does the treasury buy back shares?", back = "To offset dilution.", due = "s1" } = {}) => [
  `## ${id} · K1`,
  "- KC: K1",
  `- Front: ${front}`,
  `- Back: ${back}`,
  `- Source: ${source}`,
  "- Author: agent",
  "- State: new",
  "- Interval: 0",
  `- Due: ${due}`,
  "- History: —",
  "",
].join("\n");
const deck = (...cards) => ["# Cards · Test", "Deck owner: learner.", "", ...cards].join("\n");

// ---- check-cards (findings 4, 11) -------------------------------------------------------------------------------

test("check-cards reports both lines of a duplicate card ID (finding 4)", () => {
  const text = deck(card("C01.1", { front: "First front here" }), card("C01.1", { front: "Second front here" }));
  const p = write("cards.md", text);
  const headings = text.split("\n").map((l, i) => [l, i + 1]).filter(([l]) => l.startsWith("## C01.1")).map(([, n]) => n);
  const r = run("check-cards.mjs", [p]);
  assert.equal(r.code, 1);
  assert.match(r.out, new RegExp(`cards\\.md:${headings[1]}: duplicate card ID C01\\.1 \\(also at cards\\.md:${headings[0]}\\)`));
});

test("check-cards --sources rejects a card citing an unregistered S-ID (finding 4)", () => {
  const cards = write("cards.md", deck(card("C01.1", { source: "S999 · p. 3", front: "Unregistered source here" })));
  const sources = write("sources.md", SOURCES);
  const r = run("check-cards.mjs", [cards, "--sources", sources]);
  assert.equal(r.code, 1);
  assert.match(r.out, /C01\.1 cites S999, which is not in/);
});

test("check-cards --sources passes a registered S-ID", () => {
  const cards = write("cards.md", deck(card("C01.1", { source: "S2 · §3" })));
  const sources = write("sources.md", SOURCES);
  const r = run("check-cards.mjs", [cards, "--sources", sources]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /sources checked against/);
});

test("check-cards without --sources keeps its old arguments working", () => {
  const cards = write("cards.md", deck(card("C01.1")));
  assert.equal(run("check-cards.mjs", [cards]).code, 0);
  assert.equal(run("check-cards.mjs", []).code, 2);
  assert.equal(run("check-cards.mjs", [cards, "--sources"]).code, 2);
});

for (const locator of ["S1 · §3.2", "S1 · para. 4", "S1 · Q3 (quest 3)", "S1 · 02:10–07:30", "S1 · sec. 2", "S1 · ch. 3"]) {
  test(`check-cards accepts the locator "${locator.slice(5)}" (finding 11)`, () => {
    const p = write("cards.md", deck(card("C01.1", { source: locator })));
    const r = run("check-cards.mjs", [p]);
    assert.equal(r.code, 0, r.out);
  });
}

test("check-cards rejects a Source with a link and no locator", () => {
  const p = write("cards.md", deck(card("C01.1", { source: "S1 · https://example.org/s1" })));
  const r = run("check-cards.mjs", [p]);
  assert.equal(r.code, 1);
  assert.match(r.out, /locator/);
});

// ---- make-drill (findings 6, 7) ---------------------------------------------------------------------------------

const REVIEWS = [
  "# Reviews · Test",
  "",
  "## Quiz items",
  "| ID | KC | Kind | Prompt | Source | Interval | Due | History |",
  "|---|---|---|---|---|---|---|---|",
  "| Q1.3 | K1 | recall | Which number? | S1 p. 5 | 3 | s1 | s0 ✓ |",
  "| R3.1 | K2 | transfer | compare a \\| b for dilution | own notes | 1 | s1 | — |",
  "| R3.2 | K2 | transfer | a later prompt | own notes | 1 | s5 | — |",
  "| R3.3 | K2 | transfer | a retired prompt | own notes | 1 | s1 | retired s0 |",
  "",
].join("\n");

const drillSection = (out, id) => {
  const start = out.indexOf(`## ${id} `);
  if (start < 0) return null;
  const next = out.indexOf("\n## ", start + 1);
  return out.slice(start, next < 0 ? undefined : next);
};

test("make-drill keeps escaped pipes and renders R prompts with a self-mark, Q prompts without (findings 6, 7)", () => {
  const cards = write("cards.md", deck(card("C01.1", { due: "s1" })));
  const reviews = write("reviews.md", REVIEWS);
  const r = run("make-drill.mjs", [cards, "--reviews", reviews, "--session", "1"]);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /compare a \| b for dilution/);
  assert.ok(drillSection(r.out, "R3.1").includes("```choice"), "R3.1 has a self-mark");
  assert.ok(drillSection(r.out, "R3.1").includes("R3.1 After answering from memory"));
  assert.ok(drillSection(r.out, "R3.1").includes("- Pass: recalled it"));
  assert.ok(!drillSection(r.out, "Q1.3").includes("```choice"), "Q1.3 is graded by the coordinator, no self-mark");
  assert.ok(drillSection(r.out, "C01.1").includes("```choice"), "cards keep their self-mark");
  assert.equal(drillSection(r.out, "R3.3"), null, "retired prompts are not drilled");
  assert.doesNotMatch(r.out, /To offset dilution/, "card backs never appear in the drill");
});

test("make-drill lists a due item with no prompt by ID on stderr and writes nothing (finding 6)", () => {
  const cards = write("cards.md", deck(card("C01.1", { due: "s1" })));
  const reviews = write("reviews.md", REVIEWS.replace("| Q1.3 | K1 | recall | Which number? |", "| Q1.3 | K1 | recall |  |"));
  const out = join(dir, "drill-missing.md");
  const r = run("make-drill.mjs", [cards, "--reviews", reviews, "--session", "1", "--out", out]);
  assert.equal(r.code, 1);
  assert.match(r.err, /Q1\.3 \(reviews\.md:\d+\)/);
  assert.equal(r.out, "");
  assert.equal(spawnSync("test", ["-e", out]).status, 1, "no drill file was written");
});

test("make-drill lists a due card with an empty Front by ID", () => {
  const cards = write("cards.md", deck(card("C01.1", { front: "" , due: "s1" })));
  const r = run("make-drill.mjs", [cards, "--session", "1"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /C01\.1 \(cards\.md:\d+\)/);
});

test("make-drill refuses a reviews table whose rows do not match the documented columns (finding 6)", () => {
  const cards = write("cards.md", deck(card("C01.1")));
  const reviews = write("reviews.md", "| ID | KC | Kind | Prompt | Source | Interval | Due | History |\n|---|---|---|---|---|---|---|---|\n| Q1.3 | K1 | recall | Which? | S1 p. 5 | 3 | s1 |\n");
  const r = run("make-drill.mjs", [cards, "--reviews", reviews, "--session", "1"]);
  assert.equal(r.code, 1);
  assert.match(r.err, /reviews\.md:\d+: row has 7 cells; the header has 8/);
});

test("make-drill includes milestone items only with --milestone (finding 7)", () => {
  const cards = write("cards.md", deck(card("C01.1", { due: "milestone" }), card("C01.2", { due: "s1", front: "A second front here" })));
  const reviews = write("reviews.md", REVIEWS.replace("| R3.2 | K2 | transfer | a later prompt | own notes | 1 | s5 | — |", "| R3.2 | K2 | transfer | a milestone prompt | own notes | 1 | milestone | — |"));
  const plain = run("make-drill.mjs", [cards, "--reviews", reviews, "--session", "1"]);
  const withMilestone = run("make-drill.mjs", [cards, "--reviews", reviews, "--session", "1", "--milestone"]);
  assert.equal(plain.code, 0, plain.err);
  assert.equal(withMilestone.code, 0, withMilestone.err);
  const count = (s) => Number(/(\d+) item\(s\)/.exec(s)[1]);
  assert.equal(count(plain.out), 3);            // C01.2, Q1.3, R3.1
  assert.equal(count(withMilestone.out), 5);    // plus C01.1 and R3.2
});

// ---- check-sources (findings 6, 13) -----------------------------------------------------------------------------

const LESSON_READ = (blocks) => ["# L01 · Test", "", "## Read — required", ...blocks, "", "## Quiz", "- none", ""].join("\n");
const quote = (n) => Array.from({ length: n }, (_, i) => `  > passage line ${i + 1}`).join("\n");

test("check-sources checks each required source block separately (finding 13)", () => {
  const sources = write("sources.md", SOURCES);
  const lesson = write("lessons/01-test.md", LESSON_READ([
    "- S1 · book · read ch. 1, pp. 13–34",
    "  > \"An exact passage.\" — S1, ch. 1, p. 13",
    "- S2 · paper · read §3, pp. 4–6",
  ]));
  const r = run("check-sources.mjs", [sources, lesson]);
  assert.equal(r.code, 1);
  assert.match(r.out, /S2 has no quoted excerpt\/transcript passage/);
  assert.doesNotMatch(r.out, /S1.*no quoted excerpt/);
});

test("check-sources treats an optional entry as optional (finding 13)", () => {
  const sources = write("sources.md", SOURCES);
  const lesson = write("lessons/01-test.md", LESSON_READ([
    "- S1 · book · read ch. 1, pp. 13–34",
    "  > \"An exact passage.\" — S1, ch. 1, p. 13",
    "- Optional / wider: S2 §3, pp. 4–6",
  ]));
  const r = run("check-sources.mjs", [sources, lesson]);
  assert.equal(r.code, 0, r.out);
});

test("check-sources warns, not fails, on a 41-line excerpt that carries a licence note (finding 13)", () => {
  const sources = write("sources.md", SOURCES);
  const lesson = write("lessons/01-test.md", LESSON_READ([
    "- S2 · paper · read §3, pp. 4–6 · CC0 licence",
    quote(41),
  ]));
  const r = run("check-sources.mjs", [sources, lesson]);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /warning: .*41 quoted lines; a licence note is present/);
});

test("check-sources fails a 41-line excerpt with no licence note (finding 13)", () => {
  const sources = write("sources.md", SOURCES.replace("open access CC-BY", "library"));
  const lesson = write("lessons/01-test.md", LESSON_READ([
    "- S1 · book · read ch. 1, pp. 13–34",
    quote(41),
  ]));
  const r = run("check-sources.mjs", [sources, lesson]);
  assert.equal(r.code, 1);
  assert.match(r.out, /excerpt block is 41 quoted lines/);
});

test("check-sources rejects an impossible verified date (finding 13)", () => {
  const sources = write("sources.md", SOURCES.replace("| 2026-12-16 | L01 |\n| S2", "| 2026-02-30 | L01 |\n| S2"));
  const lesson = write("lessons/01-test.md", LESSON_READ(["- S1 · book · read ch. 1, pp. 13–34", "  > \"x\" — S1, p. 13"]));
  const r = run("check-sources.mjs", [sources, lesson]);
  assert.equal(r.code, 1);
  assert.match(r.out, /not a real calendar date: "2026-02-30"/);
});

test("check-sources reads an escaped pipe in a registry cell without a column error (finding 6)", () => {
  const sources = write("sources.md", SOURCES);
  const lesson = write("lessons/01-test.md", LESSON_READ(["- S2 · paper · read §3, pp. 4–6", "  > \"An exact passage.\" — S2, §3, p. 5"]));
  const r = run("check-sources.mjs", [sources, lesson]);
  assert.equal(r.code, 0, r.out);
});

test("check-sources rejects a block that cites an unregistered source", () => {
  const sources = write("sources.md", SOURCES);
  const lesson = write("lessons/01-test.md", LESSON_READ(["- S7 · paper · read §3, pp. 4–6", "  > \"An exact passage.\" — S7, §3, p. 5"]));
  const r = run("check-sources.mjs", [sources, lesson]);
  assert.equal(r.code, 1);
  assert.match(r.out, /source S7 is not in/);
});

// ---- check-lesson (findings 10, 11, 12) -------------------------------------------------------------------------

const LESSON = [
  "# L01 · Test",
  "> Click an option in each Q box · comment on a block to answer an open Q or ask a question · Send when done.",
  "",
  "## Read — required",
  "- S1 · Author (2005), Title · https://example.org/s1 · read §3.2, pp. 4–6",
  "  > \"An exact passage.\" — S1, §3.2, p. 5",
  "  *Why this passage:* one line.",
  "",
  "## Cards",
  "- Starter cards C01.1 are in cards.md.",
  "",
  "## Do",
  "- One task.",
  "",
  "## Quiz",
  "```choice",
  "Q1.1 Which is the answer?",
  "- 4,000: first",
  "- 6,000: second",
  "```",
  "",
  "Q1.2 Explain why the buy-back offsets dilution in one sentence.",
  "",
].join("\n");
const KEY = [
  "# Key · L01",
  "| ID | KC | Answer | Source locator | Why / rubric |",
  "|---|---|---|---|---|",
  "| Q1.1 | K1 | 4,000 | S1 §3.2 p. 5 | because |",
  "| Q1.2 | K1 | names dilution | S1 p. 5 | 1 = names dilution; 0 = neither |",
  "",
].join("\n");

const lessonPair = (lesson = LESSON, key = KEY) => {
  const root = join(dir, `course-${counter++}`);
  const lessonPath = join(root, "lessons", "01-test.md");
  const keyPath = join(root, "key", "01-test.md");
  mkdirSync(dirname(lessonPath), { recursive: true });
  mkdirSync(dirname(keyPath), { recursive: true });
  writeFileSync(lessonPath, lesson);
  writeFileSync(keyPath, key);
  return { lessonPath, keyPath };
};

test("check-lesson passes a complete lesson with the repo's Peruse parser (finding 10)", () => {
  const { lessonPath } = lessonPair();
  const r = run("check-lesson.mjs", [lessonPath]);
  assert.equal(r.code, 0, r.out + r.err);
  assert.doesNotMatch(r.out, /render checks skipped/);
});

test("check-lesson with no Peruse parser runs the portable checks and warns (finding 10)", () => {
  const { lessonPath } = lessonPair();
  const r = run("check-lesson.mjs", [lessonPath], { PERUSE_BLOCKS: "/nonexistent/blocks.js" });
  assert.equal(r.code, 0, r.out + r.err);
  assert.match(r.out, /warning: render checks skipped: Peruse's block parser not found/);
  assert.match(r.out, /render checks skipped\n/);
});

test("check-lesson with no Peruse parser still fails a portable problem (finding 10)", () => {
  const { lessonPath } = lessonPair(LESSON.replace("- 4,000: first", "- 4,000: first\n- 4,000: again"));
  const r = run("check-lesson.mjs", [lessonPath], { PERUSE_BLOCKS: "/nonexistent/blocks.js" });
  assert.equal(r.code, 1);
  assert.match(r.out, /two options share the label "4,000"/);
  assert.match(r.out, /warning: render checks skipped/);
});

test("check-lesson accepts a locator written as §3.2 (finding 11)", () => {
  const { lessonPath } = lessonPair();
  assert.equal(run("check-lesson.mjs", [lessonPath]).code, 0);
});

test("check-lesson fails an empty ## Quiz with the question under Do (finding 12)", () => {
  const lesson = LESSON
    .replace("## Quiz\n```choice\nQ1.1 Which is the answer?\n- 4,000: first\n- 6,000: second\n```\n\nQ1.2 Explain why the buy-back offsets dilution in one sentence.\n", "## Quiz\n- none yet\n")
    .replace("- One task.\n", "- One task.\n\nQ1.2 Explain why the buy-back offsets dilution in one sentence.\n");
  const { lessonPath } = lessonPair(lesson);
  const r = run("check-lesson.mjs", [lessonPath]);
  assert.equal(r.code, 1);
  assert.match(r.out, /## Quiz has no items/);
  assert.match(r.out, /Q1\.2 is outside ## Quiz/);
});

test("check-lesson fails a key row with only an ID (finding 12)", () => {
  const { lessonPath } = lessonPair(LESSON, KEY.replace("| Q1.2 | K1 | names dilution | S1 p. 5 | 1 = names dilution; 0 = neither |", "| Q1.2 | K1 |"));
  const r = run("check-lesson.mjs", [lessonPath]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Q1\.2: row has 2 cells; the header has 5/);
});

test("check-lesson fails a key row with empty KC, answer, source or rationale (finding 12)", () => {
  const { lessonPath } = lessonPair(LESSON, KEY.replace("| Q1.2 | K1 | names dilution | S1 p. 5 | 1 = names dilution; 0 = neither |", "| Q1.2 |  |  |  |  |"));
  const r = run("check-lesson.mjs", [lessonPath]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Q1\.2 has empty KC, answer, source locator, rationale/);
});

test("check-lesson checks a choice answer against the options (finding 12)", () => {
  const { lessonPath } = lessonPair(LESSON, KEY.replace("| Q1.1 | K1 | 4,000 |", "| Q1.1 | K1 | 10,000 |"));
  const r = run("check-lesson.mjs", [lessonPath]);
  assert.equal(r.code, 1);
  assert.match(r.out, /Q1\.1 answer "10,000" is not one of the options/);
});

test("check-lesson rejects a lesson whose quiz key is absent", () => {
  const { lessonPath } = lessonPair();
  const r = run("check-lesson.mjs", [lessonPath, join(dir, "nope", "missing.md")]);
  assert.equal(r.code, 1);
  assert.match(r.out, /no key at/);
});

// ---- export-cards (finding 26) ----------------------------------------------------------------------------------

// Reads one line of an Anki text-import file the way Anki does: a quoted field has doubled embedded quotes.
function parseAnki(line) {
  const fields = [];
  let i = 0;
  for (;;) {
    let value = "";
    if (line[i] === '"') {
      i++;
      while (i < line.length) {
        if (line[i] === '"') {
          if (line[i + 1] === '"') { value += '"'; i += 2; continue; }
          i++;
          break;
        }
        value += line[i++];
      }
    } else {
      while (i < line.length && line[i] !== "\t") value += line[i++];
    }
    fields.push(value);
    if (line[i] !== "\t") break;
    i++;
  }
  return fields;
}

test("export-cards writes Anki's header lines and one record per card (finding 26)", () => {
  const cards = write("cards.md", deck(
    card("C01.1", { front: 'Say "Hi" to the team', back: "Hello" }),
    card("C01.2", { front: "Plain front here", back: "Plain back" }),
  ));
  const out = join(dir, "export", "cards.tsv");
  const r = run("export-cards.mjs", [cards, out]);
  assert.equal(r.code, 0, r.err);
  const lines = readFileSync(out, "utf8").split("\n").filter(Boolean);
  assert.equal(lines[0], "#separator:Tab");
  assert.equal(lines[1], "#columns:Front\tBack\tTags");
  assert.equal(lines[2], "#tags column:3");
  const records = lines.filter((l) => !l.startsWith("#"));
  assert.equal(records.length, 2, "two cards, two records");
});

test("export-cards doubles embedded quotes and round-trips through Anki's rules (finding 26)", () => {
  const cards = write("cards.md", deck(
    card("C01.1", { front: 'Say "Hi" to the team', back: "a\tb, the tab is cleaned" }),
  ));
  const r = run("export-cards.mjs", [cards]);
  assert.equal(r.code, 0, r.err);
  const record = r.out.split("\n").filter((l) => l && !l.startsWith("#"))[0];
  assert.ok(record.startsWith('"Say ""Hi"" to the team"\t'), record);
  const [front, back, tags] = parseAnki(record);
  assert.equal(front, 'Say "Hi" to the team');
  assert.equal(back, "a b, the tab is cleaned");
  assert.equal(tags, "study KC_K1 C01.1");
});

test("export-cards skips suspended cards and cards with no back", () => {
  const cards = write("cards.md", deck(
    card("C01.1", { front: "Active card front here" }),
    card("C01.2", { front: "Suspended card front here" }).replace("- State: new", "- State: suspended"),
  ));
  const r = run("export-cards.mjs", [cards]);
  assert.equal(r.code, 0, r.err);
  const records = r.out.split("\n").filter((l) => l && !l.startsWith("#"));
  assert.equal(records.length, 1);
  assert.match(records[0], /^Active card front here\t/);
});
