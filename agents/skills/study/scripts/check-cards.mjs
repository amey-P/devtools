#!/usr/bin/env node
// Checks a study deck (cards.md) for structure, source binding and basic card quality.
//
//   node check-cards.mjs <cards.md>
//
// Exit: 0 ok (warnings allowed) · 1 problems found · 2 usage / can't read.

import { readFileSync } from "node:fs";

const [cardsArg] = process.argv.slice(2);
if (!cardsArg || cardsArg === "-h" || cardsArg === "--help") {
  process.stderr.write("usage: check-cards.mjs <cards.md>\n");
  process.exit(cardsArg ? 0 : 2);
}
let text;
try { text = readFileSync(cardsArg, "utf8").replace(/\r\n?/g, "\n"); }
catch (e) { process.stderr.write(`check-cards: can't read ${cardsArg}: ${e.message}\n`); process.exit(2); }

const problems = [];
const warnings = [];
const cardRe = /^##\s+(C\d+\.\d+)(?:\s|$|·)/;
const fieldRe = /^\s*[-*]\s+(KC|Front|Back|Source|Author|State|Interval|Due|History)\s*:\s*(.*?)\s*$/;
const lines = text.split("\n");
const cards = [];
let cur = null;
const flush = () => {
  if (cur) cards.push(cur);
  cur = null;
};
lines.forEach((l, i) => {
  if (/^##\s+/.test(l)) {
    flush();
    const m = cardRe.exec(l);
    if (m) cur = { id: m[1], line: i, fields: {}, seen: new Map() };
    return;
  }
  if (!cur) return;
  const f = fieldRe.exec(l);
  if (!f) return;
  const [, key, value] = f;
  if (cur.seen.has(key)) problems.push(`cards.md:${i + 1}: ${cur.id} has duplicate field ${key}`);
  cur.seen.set(key, i);
  cur.fields[key] = value;
});
flush();

if (!cards.length) problems.push("cards.md: no cards found (expected '## C<lesson>.<n>' headings)");

const required = ["KC", "Front", "Back", "Source", "Author", "State", "Interval", "Due", "History"];
const norm = (s) => s.toLowerCase().replace(/[\s.,;:!?()[\]{}"'`]+/g, " ").trim();
const fronts = new Map();
const locatorRe = /(?:\bpp?\.\s*\d|\bch(?:apter)?\.?\s*\d|\b§\s*\d|\bsec(?:tion)?\.?\s*\d|\bpart\s+\d|\b\d{1,2}:\d{2}\b)/i;

for (const c of cards) {
  const at = (f) => (c.seen.has(f) ? `cards.md:${c.seen.get(f) + 1}: ` : "cards.md: ");
  for (const f of required) {
    if (!c.fields[f]) problems.push(`${at(f)}${c.id} missing or empty field ${f}`);
  }
  const f = c.fields;
  if (f.KC && !/^K[0-9A-Za-z_.-]+$/.test(f.KC)) problems.push(`${at("KC")}${c.id} KC should look like K1/K2: "${f.KC}"`);
  if (f.Author && !/^(agent|learner)$/.test(f.Author)) problems.push(`${at("Author")}${c.id} Author must be agent or learner`);
  if (f.State && !/^(new|learning|mature|suspended)$/.test(f.State)) problems.push(`${at("State")}${c.id} State must be new, learning, mature or suspended`);
  if (f.Interval && !/^(0|1|3|7|milestone)$/.test(f.Interval)) problems.push(`${at("Interval")}${c.id} Interval must be 0, 1, 3, 7 or milestone`);
  if (f.Due && !/^(s\d+|milestone)$/.test(f.Due)) problems.push(`${at("Due")}${c.id} Due must be s<session> or milestone`);
  if (f.Source) {
    if (!/\bS\d+\b/.test(f.Source)) problems.push(`${at("Source")}${c.id} Source must cite a source ID (S<n>): "${f.Source}"`);
    if (!locatorRe.test(f.Source)) problems.push(`${at("Source")}${c.id} Source must include a page/chapter/section/timestamp locator: "${f.Source}"`);
  }
  if (f.Front && f.Back && norm(f.Front) === norm(f.Back)) problems.push(`${at("Front")}${c.id} Front and Back are identical`);
  if (f.Front) {
    const n = norm(f.Front);
    if (n.length < 8) warnings.push(`${at("Front")}${c.id} very short front: "${f.Front}"`);
    if (f.Front.length > 160) warnings.push(`${at("Front")}${c.id} front is ${f.Front.length} chars (keep it one prompt)`);
    if (fronts.has(n)) problems.push(`${at("Front")}${c.id} duplicates the front of ${fronts.get(n)}`);
    else fronts.set(n, c.id);
  }
  if (f.Back && f.Back.length > 300) warnings.push(`${at("Back")}${c.id} back is ${f.Back.length} chars (keep it atomic; use a quiz open prompt for an essay answer)`);
  if (f.Front && f.Back && f.Back.length > 80 && /[.!?]\s+\S.*[.!?]\s+\S/.test(f.Back))
    warnings.push(`${at("Back")}${c.id} back looks like several sentences; consider splitting`);
}

for (const w of warnings) process.stdout.write(`warning: ${w}\n`);
if (problems.length) {
  process.stdout.write(problems.join("\n") + "\n");
  process.exit(1);
}
const mature = cards.filter((c) => c.fields.State === "mature").length;
const suspended = cards.filter((c) => c.fields.State === "suspended").length;
process.stdout.write(`cards.md: ok · ${cards.length} cards (${mature} mature, ${suspended} suspended) · ${warnings.length} warning(s)\n`);
