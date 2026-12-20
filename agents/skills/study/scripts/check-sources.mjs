#!/usr/bin/env node
// Lints a source registry and the reading packets in lesson files.
//
//   node check-sources.mjs <sources.md> [lessons/NN-slug.md ...]
//
// Checks registry fields, duplicate IDs, verified dates, and that every lesson's Read section cites a known
// source with a locator and includes a verbatim excerpt/transcript passage (not just a link). Excerpt length
// is capped to catch unbounded quote dumps; open-licensed sections may still be flagged for review.
// Exit: 0 ok · 1 problems found · 2 usage / can't read.

import { readFileSync } from "node:fs";

const [sourcesArg, ...lessonArgs] = process.argv.slice(2);
if (!sourcesArg || sourcesArg === "-h" || sourcesArg === "--help") {
  process.stderr.write("usage: check-sources.mjs <sources.md> [lesson.md ...]\n");
  process.exit(sourcesArg ? 0 : 2);
}
const read = (p) => {
  try { return readFileSync(p, "utf8").replace(/\r\n?/g, "\n"); }
  catch (e) { process.stderr.write(`check-sources: can't read ${p}: ${e.message}\n`); process.exit(2); }
};

const problems = [];
const warnings = [];
const sourcesText = read(sourcesArg);
const ids = new Set();
const rowRe = /^\|\s*(S\d+)\s*\|/;
let rows = 0;
sourcesText.split("\n").forEach((l, i) => {
  const m = rowRe.exec(l);
  if (!m) return;
  rows++;
  const cells = l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  const at = `sources.md:${i + 1}: `;
  if (cells.length < 8) {
    problems.push(`${at}${m[1]} row has ${cells.length} columns; need ID, Type, Source, Link, Locator, Access, Verified, Used in`);
    return;
  }
  const [id, type, source, link, locator, access, verified, used] = cells;
  if (ids.has(id)) problems.push(`${at}duplicate source ID ${id}`);
  ids.add(id);
  if (!type) problems.push(`${at}${id} missing type`);
  if (!source) problems.push(`${at}${id} missing citation`);
  if (!/https?:\/\/|doi:|isbn/i.test(link)) problems.push(`${at}${id} missing usable link/DOI/ISBN: "${link}"`);
  if (!locator) problems.push(`${at}${id} missing useful-part locator`);
  if (!access) problems.push(`${at}${id} missing access/licence`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(verified)) problems.push(`${at}${id} verified date must be YYYY-MM-DD: "${verified}"`);
  else if (Number.isNaN(Date.parse(verified + "T00:00:00Z"))) problems.push(`${at}${id} invalid verified date: "${verified}"`);
  if (!used) problems.push(`${at}${id} missing Used in field`);
});
if (!rows) problems.push("sources.md: no source rows found (expected a table starting with '| S1 | ...')");

const locatorRe = /(?:\bpp?\.\s*\d|\bch(?:apter)?\.?\s*\d|\b§\s*\d|\bsec(?:tion)?\.?\s*\d|\bpart\s+\d|\b\d{1,2}:\d{2}\b)/i;
for (const lessonPath of lessonArgs) {
  const text = read(lessonPath);
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /^##\s+Read\b/i.test(l));
  const at = `${lessonPath}:`;
  if (start < 0) { problems.push(`${at} missing '## Read' section`); continue; }
  let end = start + 1;
  while (end < lines.length && !/^##\s+/.test(lines[end])) end++;
  const bodyLines = lines.slice(start + 1, end);
  const body = bodyLines.join("\n");
  const cited = [...new Set(body.match(/\bS\d+\b/g) ?? [])];
  if (!cited.length) problems.push(`${at}${start + 1}: Read section cites no S<n> source ID`);
  for (const id of cited) if (!ids.has(id)) problems.push(`${at}${start + 1}: source ${id} is not in sources.md`);
  if (!locatorRe.test(body)) problems.push(`${at}${start + 1}: Read section has no locator (pages/section/timestamp)`);
  // Contiguous blockquote runs = excerpt blocks.
  let run = 0, runStart = 0, blocks = 0;
  const finish = () => {
    if (!run) return;
    blocks++;
    if (run > 40) problems.push(`${at}${runStart + 1}: excerpt block is ${run} quoted lines; quote only the useful passage or use an open-licensed section with a licence note`);
    else if (run > 20) warnings.push(`${at}${runStart + 1}: long excerpt block (${run} quoted lines); confirm it is short enough / licence permits`);
    run = 0;
  };
  bodyLines.forEach((l, j) => {
    if (/^\s{0,3}>\s?\S/.test(l)) { if (!run) runStart = start + 1 + j; run++; }
    else finish();
  });
  finish();
  if (!blocks) problems.push(`${at}${start + 1}: Read section has no quoted excerpt/transcript passage`);
}

for (const w of warnings) process.stdout.write(`warning: ${w}\n`);
if (problems.length) {
  process.stdout.write(problems.join("\n") + "\n");
  process.exit(1);
}
process.stdout.write(`sources.md: ok · ${ids.size} sources · ${lessonArgs.length} lesson(s) checked · ${warnings.length} warning(s)\n`);
