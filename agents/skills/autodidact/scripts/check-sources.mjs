#!/usr/bin/env node
// Lints a source registry and the reading packets in lesson files.
//
//   node check-sources.mjs <sources.md> [lessons/NN-slug.md ...]
//
// Registry: every row has ID, Type, Source, Link, Useful part, Access, Verified and Used in, with a real
// calendar date (2026-02-30 is rejected). Lessons: the Read section is split into source blocks (a top-level
// list item and the lines under it). Each required block needs a registered S<n> ID, a locator and a verbatim
// excerpt. A block whose first line says "Optional" or "Wider" needs only registered IDs. Excerpts over 40
// quoted lines fail unless a licence note (in the block or the registry's Access column) marks them open; 21 to
// 40 lines warn either way.
// Exit: 0 ok · 1 problems found · 2 usage / can't read.

import { parseRegistry, hasLocator, sourceIds, readOrExit, LICENCE_RE } from "./lib.mjs";

const [sourcesArg, ...lessonArgs] = process.argv.slice(2);
if (!sourcesArg || sourcesArg === "-h" || sourcesArg === "--help") {
  process.stderr.write("usage: check-sources.mjs <sources.md> [lesson.md ...]\n");
  process.exit(sourcesArg ? 0 : 2);
}

const registry = parseRegistry(readOrExit(sourcesArg, "check-sources"), sourcesArg);
const problems = [...registry.problems];
const warnings = [];
const ids = registry.sources;
const QUOTED = /^\s*>\s?\S/;

for (const lessonPath of lessonArgs) {
  const lines = readOrExit(lessonPath, "check-sources").split("\n");
  const at = (n) => `${lessonPath}:${n + 1}:`;
  const start = lines.findIndex((l) => /^##\s+Read\b/i.test(l));
  if (start < 0) { problems.push(`${lessonPath}: missing '## Read' section`); continue; }
  let end = start + 1;
  while (end < lines.length && !/^##\s+/.test(lines[end])) end++;

  // Source blocks: each top-level list item with the lines that follow it. Text before the first item is a
  // preamble, optional when items exist; a Read section with no items is one required block.
  const blocks = [];
  let cur = null;
  for (let n = start + 1; n < end; n++) {
    const text = lines[n];
    if (!text.trim()) continue;
    if (/^[-*+]\s/.test(text)) {
      cur = { line: n, lines: [{ n, text }], optional: /^[-*+]\s+\W*(?:optional|wider)\b/i.test(text), preamble: false };
      blocks.push(cur);
    } else if (cur) {
      cur.lines.push({ n, text });
    } else {
      cur = { line: n, lines: [{ n, text }], optional: true, preamble: true };
      blocks.push(cur);
    }
  }
  if (blocks.length && blocks.every((b) => b.preamble)) for (const b of blocks) b.optional = false;
  if (!blocks.length) problems.push(`${at(start)} Read section has no source block: give each source its locator and excerpt`);

  for (const b of blocks) {
    const text = b.lines.map((x) => x.text).join("\n");
    const cited = sourceIds(text);
    for (const id of cited) {
      if (!ids.has(id)) problems.push(`${at(b.line)} source ${id} is not in ${sourcesArg}`);
    }
    const runs = [];
    let run = null;
    for (const x of b.lines) {
      if (QUOTED.test(x.text)) {
        if (!run) { run = { n: x.n, len: 0 }; runs.push(run); }
        run.len++;
      } else run = null;
    }
    if (!b.optional) {
      const label = cited.length ? cited.join(", ") : "source block";
      if (!cited.length) problems.push(`${at(b.line)} required source block has no S<n> ID`);
      if (!hasLocator(text)) problems.push(`${at(b.line)} ${label} has no locator (page, chapter, section, paragraph or timestamp)`);
      if (!runs.length) problems.push(`${at(b.line)} ${label} has no quoted excerpt/transcript passage`);
    }
    const licensed = LICENCE_RE.test(text) || cited.some((id) => ids.has(id) && LICENCE_RE.test(ids.get(id).access ?? ""));
    for (const r of runs) {
      if (r.len > 40) {
        if (licensed) warnings.push(`${at(r.n)} excerpt is ${r.len} quoted lines; a licence note is present, confirm it permits this`);
        else problems.push(`${at(r.n)} excerpt block is ${r.len} quoted lines; quote only the useful passage or use an open-licensed section with a licence note`);
      } else if (r.len > 20) {
        warnings.push(`${at(r.n)} long excerpt block (${r.len} quoted lines); confirm it is short enough and the licence permits it`);
      }
    }
  }
}

for (const w of warnings) process.stdout.write(`warning: ${w}\n`);
if (problems.length) {
  process.stdout.write(problems.join("\n") + "\n");
  process.exit(1);
}
process.stdout.write(`sources.md: ok · ${ids.size} sources · ${lessonArgs.length} lesson(s) checked · ${warnings.length} warning(s)\n`);
