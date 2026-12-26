#!/usr/bin/env node
// Checks a study deck (cards.md) for structure, unique IDs, source binding and basic card quality.
//
//   node check-cards.mjs <cards.md> [--sources <sources.md>]
//
// With --sources, every card's Source must cite an S<n> ID registered in sources.md.
// Exit: 0 ok (warnings allowed) · 1 problems found · 2 usage / can't read.

import { parseDeck, parseRegistry, sourceIds, hasLocator, readOrExit, CARD_FIELDS } from "./lib.mjs";

const usage = "usage: check-cards.mjs <cards.md> [--sources <sources.md>]\n";
const args = process.argv.slice(2);
if (!args.length || args.includes("-h") || args.includes("--help")) {
  process.stderr.write(usage);
  process.exit(args.length ? 0 : 2);
}
let cardsArg = null, sourcesArg = null;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--sources") sourcesArg = args[++i];
  else if (!cardsArg && !args[i].startsWith("--")) cardsArg = args[i];
  else { process.stderr.write(`check-cards: unknown argument ${args[i]}\n${usage}`); process.exit(2); }
}
if (!cardsArg || (args.includes("--sources") && !sourcesArg)) { process.stderr.write(usage); process.exit(2); }

const text = readOrExit(cardsArg, "check-cards");
const problems = [];
const warnings = [];

let registry = null;
if (sourcesArg) {
  const parsed = parseRegistry(readOrExit(sourcesArg, "check-cards"), sourcesArg);
  problems.push(...parsed.problems);
  registry = parsed.sources;
}

const cards = parseDeck(text);
if (!cards.length) problems.push("cards.md: no cards found (expected '## C<lesson>.<n>' headings)");

const norm = (s) => s.toLowerCase().replace(/[\s.,;:!?()[\]{}"'`]+/g, " ").trim();
const fronts = new Map();
const ids = new Map();

for (const c of cards) {
  const f = c.fields;
  const at = (key) => `cards.md:${(key ? c.fieldLines[key] : c.line) + 1}: `;
  for (const d of c.dupFields) problems.push(`cards.md:${d.line + 1}: ${c.id} has duplicate field ${d.key} (first at cards.md:${d.first + 1})`);
  if (ids.has(c.id)) problems.push(`${at()}duplicate card ID ${c.id} (also at cards.md:${ids.get(c.id) + 1})`);
  else ids.set(c.id, c.line);

  for (const key of CARD_FIELDS) {
    if (!f[key]) problems.push(`${at(key)}${c.id} missing or empty field ${key}`);
  }
  if (f.KC && !/^K[0-9A-Za-z_.-]+$/.test(f.KC)) problems.push(`${at("KC")}${c.id} KC should look like K1/K2: "${f.KC}"`);
  if (f.Author && !/^(agent|learner)$/.test(f.Author)) problems.push(`${at("Author")}${c.id} Author must be agent or learner`);
  if (f.State && !/^(new|learning|mature|suspended)$/.test(f.State)) problems.push(`${at("State")}${c.id} State must be new, learning, mature or suspended`);
  if (f.Interval && !/^(0|1|3|7|milestone)$/.test(f.Interval)) problems.push(`${at("Interval")}${c.id} Interval must be 0, 1, 3, 7 or milestone`);
  if (f.Due && !/^(s\d+|milestone)$/.test(f.Due)) problems.push(`${at("Due")}${c.id} Due must be s<session> or milestone`);
  if (f.Source) {
    const cited = sourceIds(f.Source);
    if (!cited.length) problems.push(`${at("Source")}${c.id} Source must cite a source ID (S<n>): "${f.Source}"`);
    if (!hasLocator(f.Source)) problems.push(`${at("Source")}${c.id} Source must include a page/chapter/section/timestamp locator: "${f.Source}"`);
    if (registry) {
      for (const id of cited) {
        if (!registry.has(id)) problems.push(`${at("Source")}${c.id} cites ${id}, which is not in ${sourcesArg}`);
      }
    }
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
process.stdout.write(`cards.md: ok · ${cards.length} cards (${mature} mature, ${suspended} suspended) · ${warnings.length} warning(s)${registry ? ` · sources checked against ${sourcesArg}` : ""}\n`);
