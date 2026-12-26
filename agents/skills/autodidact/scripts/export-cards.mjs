#!/usr/bin/env node
// One-way export of cards.md to an Anki text-import file (Front, Back, Tags), tab-separated.
//
//   node export-cards.mjs <cards.md> [out.tsv]
//
// The file starts with Anki's header lines (#separator:Tab, #columns:, #tags column:3). Fields are written per
// Anki's text import rules: a field containing a double quote is wrapped in double quotes with each embedded
// quote doubled. Tabs and line breaks in a field become spaces, so each card is one line.
// The markdown deck remains the source of truth; learner edits belong in cards.md.
// Exit: 0 ok · 1 no cards · 2 usage / can't read/write.

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { parseDeck, readOrExit } from "./lib.mjs";

const [cardsArg, outArg] = process.argv.slice(2);
if (!cardsArg || cardsArg === "-h" || cardsArg === "--help") {
  process.stderr.write("usage: export-cards.mjs <cards.md> [out.tsv]\n");
  process.exit(cardsArg ? 0 : 2);
}

const cards = parseDeck(readOrExit(cardsArg, "export-cards"));
if (!cards.length) { process.stderr.write("export-cards: no cards found\n"); process.exit(1); }

const clean = (s) => String(s ?? "").replace(/[\t\r\n]+/g, " ").trim();
// Anki text import: a field with a double quote is quoted, and each embedded quote is doubled.
const field = (s) => (s.includes('"') ? `"${s.replace(/"/g, '""')}"` : s);

const header = [
  "#separator:Tab",
  ["#columns:Front", "Back", "Tags"].join("\t"),
  "#tags column:3",
];
const rows = [];
for (const c of cards) {
  const f = c.fields;
  if (f.State === "suspended" || !f.Front || !f.Back) continue;
  const tags = ["study", `KC_${clean(f.KC).replace(/\s+/g, "_")}`, c.id, ...(f.Author === "learner" ? ["learner"] : [])].join(" ");
  rows.push([field(clean(f.Front)), field(clean(f.Back)), field(tags)].join("\t"));
}
const out = [...header, ...rows].join("\n") + "\n";
if (outArg && outArg !== "-") {
  try { mkdirSync(dirname(outArg), { recursive: true }); writeFileSync(outArg, out); }
  catch (e) { process.stderr.write(`export-cards: can't write ${outArg}: ${e.message}\n`); process.exit(2); }
  process.stdout.write(`export-cards: wrote ${outArg} · ${rows.length} cards\n`);
} else {
  process.stdout.write(out);
}
