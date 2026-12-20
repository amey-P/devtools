#!/usr/bin/env node
// Checks a reading-first study lesson (and its quiz key) against the Herdr contract.
//
//   node check-lesson.mjs <lessons/NN-slug.md> [key/NN-slug.md]
//
// The key defaults to ../key/<same name> beside the lesson's folder. Uses herdr-review's own splitBlocks
// (the installed mod, else the repo), so "parses here" means "renders as a clickable choice in Herdr".
// Exit: 0 ok · 1 problems found (one line each) · 2 usage / can't read / can't find herdr-review.

import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname, basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { homedir } from "node:os";

const [lessonArg, keyArg] = process.argv.slice(2);
if (!lessonArg || lessonArg === "-h" || lessonArg === "--help") {
  process.stderr.write("usage: check-lesson.mjs <lesson.md> [key.md]\n");
  process.exit(lessonArg ? 0 : 2);
}

const candidates = [
  process.env.HERDR_APP_HOME && join(process.env.HERDR_APP_HOME, "mods/peruse/blocks.js"),
  process.env.HERDR_APP_HOME && join(process.env.HERDR_APP_HOME, "mods/review/blocks.js"),
  join(homedir(), ".config/herdr-app/mods/peruse/blocks.js"),
  join(homedir(), ".config/herdr-app/mods/review/blocks.js"),
  join(homedir(), "workspace/devtools/agentctl/herdr-review/mod/blocks.js"),
].filter(Boolean);
const blocksPath = candidates.find((p) => existsSync(p));
if (!blocksPath) {
  process.stderr.write(`check-lesson: can't find herdr-review's blocks.js (tried ${candidates.join(", ")})\n`);
  process.exit(2);
}
const { splitBlocks } = await import(pathToFileURL(blocksPath).href);

const lessonPath = resolve(lessonArg);
const keyPath = resolve(keyArg ?? join(dirname(dirname(lessonPath)), "key", basename(lessonPath)));
const read = (p) => {
  try { return readFileSync(p, "utf8"); } catch (e) { process.stderr.write(`check-lesson: can't read ${p}: ${e.message}\n`); process.exit(2); }
};
const lesson = read(lessonPath).replace(/\r\n?/g, "\n");
const lines = lesson.split("\n");

const ID = /^\**\s*([QR]\d+\.\d+)\b/;
const problems = [];
const bad = (line, msg) => problems.push(`${basename(lessonPath)}:${line + 1}: ${msg}`);

// Raw-text checks: fences Herdr can't render, and leaked answer keys inside choice fences.
let fence = null;
lines.forEach((l, i) => {
  const m = /^ {0,3}(`{3,}|~{3,})\s*(\S*)/.exec(l);
  if (m) {
    if (!fence) {
      fence = { mark: m[1], info: m[2].toLowerCase(), line: i };
      if (fence.info === "mermaid") bad(i, "mermaid fence: Herdr doesn't render diagrams; use a table or ASCII");
      if (fence.info === "quiz") bad(i, "quiz fence: Herdr shows it as raw code with its [x]; use a choice fence and the key file");
    } else if (m[1][0] === fence.mark[0] && m[1].length >= fence.mark.length && !m[2]) fence = null;
    return;
  }
  if (fence?.info === "choice" && /^\s*(?:[-*+]|\d{1,9}[.)])\s+\[[ xX]\]/.test(l)) bad(i, "checkbox in a choice option: the answer key belongs in key/, not the lesson");
  if (!fence && /^\s*>\s*\[!\w+\]/.test(l)) bad(i, "Obsidian callout: Herdr shows it as a plain quote with the [!type] marker");
});

// Helper: markdown section lines (between a "## Heading" and the next "## ").
const section = (re) => {
  const start = lines.findIndex((l) => re.test(l));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && !/^##\s+/.test(lines[end])) end++;
  return { start, lines: lines.slice(start + 1, end) };
};

// Reading packet: required source/locator and useful excerpt.
const readSec = section(/^##\s+Read\b/i);
if (!readSec) {
  bad(0, "missing '## Read' section with the assigned source(s) and excerpt(s)");
} else {
  const body = readSec.lines.join("\n");
  if (!/(?:S\d+\b|https?:\/\/)/.test(body)) bad(readSec.start, "Read section has no source ID (S<n>) or link");
  if (!/(?:\bpp?\.\s*\d|\bch(?:apter)?\.?\s*\d|\b§\s*\d|\bsec(?:tion)?\.?\s*\d|\bpart\s+\d|\b\d{1,2}:\d{2}\b)/i.test(body))
    bad(readSec.start, "Read section has no page/chapter/section/timestamp locator");
  if (!readSec.lines.some((l) => /^\s{0,3}>\s?\S/.test(l)))
    bad(readSec.start, "Read section has no quoted excerpt/transcript passage: provide the useful part, not just a link");
}

// Cards and Do and Quiz sections.
const cardsSec = section(/^##\s+Cards\b/i);
if (!cardsSec) bad(0, "missing '## Cards' section referencing the lesson's starter cards");
else if (!/C\d+\.\d+/.test(cardsSec.lines.join("\n"))) bad(cardsSec.start, "Cards section does not reference any C<lesson>.<n> card");
if (!section(/^##\s+Do\b/i)) bad(0, "missing '## Do' authentic task section");
const quizSec = section(/^##\s+Quiz\b/i);
if (!quizSec) bad(0, "missing '## Quiz' section");

// Parsed checks: what Herdr will actually show.
const blocks = splitBlocks(lesson);
const ids = new Map();
const addId = (id, line) => {
  if (ids.has(id)) bad(line, `duplicate ID ${id} (first at line ${ids.get(id) + 1})`);
  else ids.set(id, line);
};
let checks = 0;
for (const b of blocks) {
  if (b.kind === "code" && /^ {0,3}(`{3,}|~{3,})\s*choice\b/i.test(b.src)) {
    bad(b.line, "choice fence didn't parse (needs a question line and at least one '- option'): it will render as code");
    continue;
  }
  if (b.kind === "choice") {
    checks++;
    const m = ID.exec(b.question);
    if (!m) bad(b.line, `choice question must start with its ID (Q<lesson>.<n>): "${b.question.slice(0, 60)}"`);
    else addId(m[1], b.line);
    if (b.options.length < 2) bad(b.line, "choice needs at least two options");
    const labels = b.options.map((o) => o.label.toLowerCase());
    const dup = labels.find((l, i) => labels.indexOf(l) !== i);
    if (dup) bad(b.line, `two options share the label "${dup}": the feedback reports only the label`);
    continue;
  }
  // Open prompts: a quote or paragraph starting with its ID.
  if (b.kind === "quote" || b.kind === "para") {
    const text = b.src.replace(/^ {0,3}>\s?/gm, "").trim();
    const m = ID.exec(text);
    if (m) { checks++; addId(m[1], b.line); }
  }
}
if (!checks) bad(0, "no checks: a lesson needs quiz items (choice items and/or open prompts with IDs)");
if (!/Click an option|Answer by commenting/i.test(lines.slice(0, 12).join("\n")))
  bad(0, "no banner near the top telling the learner how to answer (see state-format.md / herdr.md)");
if (checks && ![...ids.keys()].some((id) => /^Q/.test(id)))
  bad(0, "lesson quiz should use Q<lesson>.<n> IDs, not only R-prefixed review prompts");

// Key: every lesson ID once in the key's table, and nothing else.
if (!existsSync(keyPath)) problems.push(`${basename(lessonPath)}: no key at ${keyPath}`);
else {
  const key = read(keyPath).replace(/\r\n?/g, "\n");
  const keyIds = new Map();
  key.split("\n").forEach((l, i) => {
    const m = /^\s*\|\s*([QR]\d+\.\d+)\s*\|/.exec(l);
    if (!m) return;
    if (keyIds.has(m[1])) problems.push(`key/${basename(keyPath)}:${i + 1}: ${m[1]} appears twice in the key table`);
    else keyIds.set(m[1], i);
  });
  for (const [id, line] of ids) if (!keyIds.has(id)) bad(line, `${id} has no row in the key`);
  for (const [id, line] of keyIds) if (!ids.has(id)) problems.push(`key/${basename(keyPath)}:${line + 1}: ${id} is in the key but not in the lesson`);
}

if (problems.length) {
  process.stdout.write(problems.join("\n") + "\n");
  process.exit(1);
}
process.stdout.write(`${basename(lessonPath)}: ok · ${ids.size} quiz checks (${[...ids.keys()].join(", ")}) · sources in Read · key ${basename(keyPath)}\n`);
