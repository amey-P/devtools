#!/usr/bin/env node
// One-way export of cards.md to an Anki-compatible TSV (Front, Back, Tags).
//
//   node export-cards.mjs <cards.md> [out.tsv]
//
// The markdown deck remains the source of truth; learner edits belong in cards.md.
// Exit: 0 ok · 1 no cards · 2 usage / can't read/write.

import { readFileSync, writeFileSync } from "node:fs";

const [cardsArg, outArg] = process.argv.slice(2);
if (!cardsArg || cardsArg === "-h" || cardsArg === "--help") {
  process.stderr.write("usage: export-cards.mjs <cards.md> [out.tsv]\n");
  process.exit(cardsArg ? 0 : 2);
}
let text;
try { text = readFileSync(cardsArg, "utf8").replace(/\r\n?/g, "\n"); }
catch (e) { process.stderr.write(`export-cards: can't read ${cardsArg}: ${e.message}\n`); process.exit(2); }

const fieldRe = /^\s*[-*]\s+(KC|Front|Back|Source|Author|State|Interval|Due|History)\s*:\s*(.*?)\s*$/;
const cards = [];
let cur = null;
for (const [i, l] of text.split("\n").entries()) {
  if (/^##\s+/.test(l)) {
    if (cur) cards.push(cur);
    const m = /^##\s+(C\d+\.\d+)(?:\s|$|·)/.exec(l);
    cur = m ? { id: m[1], line: i, fields: {} } : null;
    continue;
  }
  if (!cur) continue;
  const f = fieldRe.exec(l);
  if (f) cur.fields[f[1]] = f[2];
}
if (cur) cards.push(cur);
if (!cards.length) { process.stderr.write("export-cards: no cards found\n"); process.exit(1); }

const esc = (s) => String(s ?? "").replace(/\t/g, " ").replace(/\r?\n/g, " ").trim();
const lines = ["Front\tBack\tTags"];
let exported = 0;
for (const c of cards) {
  const f = c.fields || {};
  if (f.State === "suspended" || !f.Front || !f.Back) continue;
  const tags = ["study", `KC_${esc(f.KC).replace(/\s+/g, "_")}`, c.id, ...(f.Author === "learner" ? ["learner"] : [])].join(" ");
  lines.push([esc(f.Front), esc(f.Back), tags].join("\t"));
  exported++;
}
const out = lines.join("\n") + "\n";
if (outArg && outArg !== "-") {
  try { writeFileSync(outArg, out); }
  catch (e) { process.stderr.write(`export-cards: can't write ${outArg}: ${e.message}\n`); process.exit(2); }
  process.stdout.write(`export-cards: wrote ${outArg} · ${exported} cards\n`);
} else {
  process.stdout.write(out);
}
