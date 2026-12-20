#!/usr/bin/env node
// Checks a reading-first study lesson and its quiz key.
//
//   node check-lesson.mjs <lessons/NN-slug.md> [key/NN-slug.md]
//
// The key defaults to ../key/<same name> beside the lesson's folder.
// Portable checks always run and need nothing else: fences Herdr cannot show, the Read packet's locator, the
// Quiz section's items (IDs, choice options, duplicates, an empty quiz), and the key table's columns and answers.
// Render checks run only when Peruse's block parser is found: $PERUSE_BLOCKS if set, otherwise
// herdr-peruse/mod/blocks.js in the agentctl checkout this script lives in. Without it, a warning says the
// render checks were skipped and the run still exits on the portable checks alone.
// Exit: 0 ok (warnings allowed) · 1 problems found (one line each) · 2 usage / can't read.

import { existsSync } from "node:fs";
import { resolve, dirname, basename, join } from "node:path";
import { parseTables, findTable, rowProblem, hasLocator, sourceIds, readOrExit, loadPeruseBlocks } from "./lib.mjs";

const [lessonArg, keyArg] = process.argv.slice(2);
if (!lessonArg || lessonArg === "-h" || lessonArg === "--help") {
  process.stderr.write("usage: check-lesson.mjs <lesson.md> [key.md]\n");
  process.exit(lessonArg ? 0 : 2);
}

const lessonPath = resolve(lessonArg);
const keyPath = resolve(keyArg ?? join(dirname(dirname(lessonPath)), "key", basename(lessonPath)));
const lessonName = basename(lessonPath);
const keyName = basename(keyPath);
const lesson = readOrExit(lessonPath, "check-lesson");
const lines = lesson.split("\n");

const ID = /^\**\s*([QR]\d+\.\d+)\b/;     // an item's leading ID in a quote or paragraph
const CELL_ID = /^[QR]\d+\.\d+$/;         // an ID in a key table cell
const KEY_COLUMNS = ["ID", "KC", "Answer", "Source", "Why"];
const problems = [];
const warnings = [];
const bad = (line, msg) => problems.push(`${lessonName}:${line + 1}: ${msg}`);
const norm = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();

// ---- Scan: fences, and the lines outside them ----------------------------------------------------------------
const fences = [];
const outside = [];
{
  let fence = null;
  lines.forEach((l, i) => {
    if (fence) {
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(l);
      if (close && close[1][0] === fence.mark[0] && close[1].length >= fence.mark.length) {
        fence.end = i;
        fences.push(fence);
        fence = null;
      } else fence.body.push(l);
      return;
    }
    const open = /^ {0,3}(`{3,}|~{3,})\s*(.*)$/.exec(l);
    if (open) {
      fence = { mark: open[1], info: open[2].trim().toLowerCase(), line: i, end: i, body: [], bodyStart: i + 1 };
      return;
    }
    outside.push({ line: i, text: l });
  });
  if (fence) {
    bad(fence.line, "code fence is never closed");
    fence.end = lines.length - 1;
    fences.push(fence);
  }
}

// Raw checks: fences Herdr cannot show, leaked answers inside choice fences, Obsidian callouts.
for (const f of fences) {
  const kind = f.info.split(/\s+/)[0];
  if (kind === "mermaid") bad(f.line, "mermaid fence: Herdr doesn't render diagrams; use a table or ASCII");
  if (kind === "quiz") bad(f.line, "quiz fence: Herdr shows it as raw code with its [x]; use a choice fence and the key file");
  if (kind === "choice") {
    f.body.forEach((l, k) => {
      if (/^\s*(?:[-*+]|\d{1,9}[.)])\s+\[[ xX]\]/.test(l)) bad(f.bodyStart + k, "checkbox in a choice option: the answer key belongs in key/, not the lesson");
    });
  }
}
for (const o of outside) {
  if (/^\s*>\s*\[!\w+\]/.test(o.text)) bad(o.line, "Obsidian callout: Herdr shows it as a plain quote with the [!type] marker");
}

// ---- Items with IDs: choice fences and ID-led quotes or paragraphs -----------------------------------------
// Herdr's rule for a label: it ends at the first ": " or spaced dash.
function optionLabel(text) {
  const t = text.replace(/^\*\*(.+?)\*\*/, "$1");
  const k = t.search(/:\s|\s[—–-]\s/);
  return (k > 0 ? t.slice(0, k) : t).trim();
}

const items = [];
for (const f of fences) {
  const words = f.info.split(/\s+/);
  if (words[0] !== "choice") continue;
  const multi = words.includes("multi");
  const questionLines = [];
  const options = [];
  for (const raw of f.body) {
    const t = raw.trim();
    if (!t) continue;
    const m = /^(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(t);
    if (m) options.push(optionLabel(m[1]));
    else if (!options.length) questionLines.push(t.replace(/^#+\s*/, ""));
  }
  const question = questionLines.join(" ");
  const id = ID.exec(question)?.[1] ?? null;
  if (!questionLines.length || !options.length) {
    bad(f.line, "choice fence didn't parse (needs a question line and at least one '- option'): it will render as code");
  } else {
    if (options.length < 2) bad(f.line, "choice needs at least two options");
    const dup = options.find((l, i) => options.findIndex((x) => norm(x) === norm(l)) !== i);
    if (dup !== undefined) bad(f.line, `two options share the label "${dup}": the feedback reports only the label`);
  }
  if (!id) bad(f.line, `choice question must start with its ID (Q<lesson>.<n>): "${question.slice(0, 60)}"`);
  items.push({ kind: "choice", id, line: f.line, options, multi, fenced: true });
}
for (const o of outside) {
  if (/^\s*(?:[-*+]|\d{1,9}[.)])\s/.test(o.text) || /^\s*(#|\|)/.test(o.text)) continue; // list items, headings, tables
  const m = ID.exec(o.text.replace(/^ {0,3}>\s?/, ""));
  if (m) items.push({ kind: "open", id: m[1], line: o.line });
}

// ---- Sections --------------------------------------------------------------------------------------------------
const sectionOf = (re) => {
  const start = lines.findIndex((l) => re.test(l));
  if (start < 0) return null;
  let end = start + 1;
  while (end < lines.length && !/^##\s+/.test(lines[end])) end++;
  return { start, end };
};
const readSec = sectionOf(/^##\s+Read\b/i);
const cardsSec = sectionOf(/^##\s+Cards\b/i);
const doSec = sectionOf(/^##\s+Do\b/i);
const quizSec = sectionOf(/^##\s+Quiz\b/i);
const inSection = (sec, line) => Boolean(sec) && line > sec.start && line < sec.end;

// Reading packet: a source ID or link, a locator in the shared grammar, and a quoted excerpt.
if (!readSec) {
  bad(0, "missing '## Read' section with the assigned source(s) and excerpt(s)");
} else {
  const body = lines.slice(readSec.start + 1, readSec.end).join("\n");
  if (!sourceIds(body).length && !/https?:\/\//.test(body)) bad(readSec.start, "Read section has no source ID (S<n>) or link");
  if (!hasLocator(body)) bad(readSec.start, "Read section has no page/chapter/section/timestamp locator");
  if (!lines.slice(readSec.start + 1, readSec.end).some((l) => /^\s{0,3}>\s?\S/.test(l)))
    bad(readSec.start, "Read section has no quoted excerpt/transcript passage: provide the useful part, not just a link");
}

if (!cardsSec) bad(0, "missing '## Cards' section referencing the lesson's starter cards");
else if (!/C\d+\.\d+/.test(lines.slice(cardsSec.start, cardsSec.end).join("\n"))) bad(cardsSec.start, "Cards section does not reference any C<lesson>.<n> card");
if (!doSec) bad(0, "missing '## Do' authentic task section");

// Quiz: the graded items live here and nowhere else.
if (!quizSec) {
  bad(0, "missing '## Quiz' section");
} else {
  const quizItems = items.filter((i) => inSection(quizSec, i.line));
  if (!quizItems.length) bad(quizSec.start, "## Quiz has no items: add 3–6 Q<lesson>.<n> items (choice fences or ID-led prompts)");
  if (quizItems.length && !quizItems.some((i) => /^Q/.test(i.id ?? "")))
    bad(quizSec.start, "lesson quiz should use Q<lesson>.<n> IDs, not only R-prefixed review prompts");
}
for (const it of items) {
  if (!inSection(quizSec, it.line)) bad(it.line, `${it.id ?? "choice fence"} is outside ## Quiz; only the Quiz section is graded`);
}
const lessonIds = new Map();
for (const it of items) {
  if (!it.id) continue;
  if (lessonIds.has(it.id)) bad(it.line, `duplicate ID ${it.id} (first at line ${lessonIds.get(it.id) + 1})`);
  else lessonIds.set(it.id, it.line);
}

const headingLines = lines.slice(0, 12).join("\n");
if (!/Click an option|Answer by commenting/i.test(headingLines))
  bad(0, "no banner near the top telling the learner how to answer (see state-format.md / herdr.md)");

// ---- Key: the table's columns, every row filled, answers that are real options -----------------------------
const keyRows = new Map();
if (!existsSync(keyPath)) {
  problems.push(`${lessonName}: no key at ${keyPath}`);
} else {
  const keyText = readOrExit(keyPath, "check-lesson");
  const found = findTable(parseTables(keyText), KEY_COLUMNS);
  if (found.problem) {
    problems.push(`key/${keyName}: ${found.problem}`);
  } else {
    const t = found.table;
    for (const r of t.rows) {
      const at = `key/${keyName}:${r.line + 1}:`;
      const id = r.cells[0];
      if (!CELL_ID.test(id)) { problems.push(`${at} first cell must be an ID (Q<lesson>.<n>): "${id}"`); continue; }
      const rp = rowProblem(r, t);
      if (rp) { problems.push(`${at} ${id}: ${rp}`); continue; }
      if (keyRows.has(id)) {
        problems.push(`${at} ${id} appears twice in the key table (first at key/${keyName}:${keyRows.get(id).line + 1})`);
        continue;
      }
      keyRows.set(id, r);
      const [, kc, answer, source, why] = r.cells;
      const empty = [["KC", kc], ["answer", answer], ["source locator", source], ["rationale", why]]
        .filter(([, v]) => !v).map(([name]) => name);
      if (empty.length) problems.push(`${at} ${id} has empty ${empty.join(", ")}`);
    }
  }
  for (const it of items) {
    if (it.kind !== "choice" || !it.id || !keyRows.has(it.id)) continue;
    const row = keyRows.get(it.id);
    const answer = row.cells[2];
    if (!answer) continue;
    const labels = new Set(it.options.map(norm));
    const parts = it.multi ? answer.split(/\s*;\s*/) : [answer];
    const wrong = parts.find((p) => !labels.has(norm(p)));
    if (wrong !== undefined) {
      problems.push(`key/${keyName}:${row.line + 1}: ${it.id} answer "${wrong}" is not one of the options (${it.options.join(" | ")})`);
    }
  }
  for (const [id, line] of lessonIds) if (!keyRows.has(id)) bad(line, `${id} has no row in the key`);
  for (const [id, row] of keyRows) if (!lessonIds.has(id)) problems.push(`key/${keyName}:${row.line + 1}: ${id} is in the key but not in the lesson`);
}

// ---- Render checks: only with Peruse's parser, which is what Herdr shows ---------------------------------
const peruse = await loadPeruseBlocks();
if (peruse.splitBlocks) {
  const blocks = peruse.splitBlocks(lesson);
  for (const b of blocks) {
    if (b.kind === "code" && /^ {0,3}(`{3,}|~{3,})\s*choice\b/i.test(b.src)) bad(b.line, "choice fence didn't parse under Peruse's parser: it will render as code");
  }
  const rendered = blocks.filter((b) => b.kind === "choice").length;
  const fenced = items.filter((i) => i.fenced).length;
  if (rendered !== fenced) bad(0, `Herdr renders ${rendered} choice block(s); the checker found ${fenced}`);
} else {
  warnings.push(`render checks skipped: Peruse's block parser not found (tried ${peruse.tried.join(", ")}). Set PERUSE_BLOCKS to herdr-peruse/mod/blocks.js to run them.`);
}

for (const w of warnings) process.stdout.write(`warning: ${w}\n`);
if (problems.length) {
  process.stdout.write(problems.join("\n") + "\n");
  process.exit(1);
}
const quizIds = items.filter((i) => inSection(quizSec, i.line) && i.id).map((i) => i.id);
process.stdout.write(`${lessonName}: ok · ${quizIds.length} quiz checks (${quizIds.join(", ")}) · sources in Read · key ${keyName}${peruse.splitBlocks ? "" : " · render checks skipped"}\n`);
