#!/usr/bin/env node
// Builds a Herdr drill document from due cards and due reviews.md rows, interleaved by KC.
//
//   node make-drill.mjs <cards.md> [--reviews <reviews.md>] --session <n> [--milestone]
//                       [--out <sessions/YYYY-MM-DD-drill.md>] [--title <text>]
//
// What the drill renders:
//   - cards: front only, then a Pass/Miss self-mark (the back stays in cards.md)
//   - R<lesson>.<n> learner prompts: the prompt, then the same Pass/Miss self-mark
//   - Q<lesson>.<n> quiz items: the prompt only; the coordinator grades them against the key
// Pass --milestone at module and course reviews so milestone-due cards and items are included.
// A due card or reviews.md row with no prompt is listed by ID on stderr and nothing is written (exit 1).
// Exit: 0 ok · 1 bad input or due items without a prompt · 2 usage / can't read or write.

import { writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { parseDeck, parseTables, findTable, rowProblem, readOrExit } from "./lib.mjs";

const usage = "usage: make-drill.mjs <cards.md> [--reviews <reviews.md>] --session <n> [--milestone] [--out <file>] [--title <text>]\n";
const args = process.argv.slice(2);
if (!args.length || args.includes("-h") || args.includes("--help")) {
  process.stderr.write(usage);
  process.exit(args.length ? 0 : 2);
}
let cardsPath = null, reviewsPath = null, session = null, milestone = false, outPath = null, title = "Study";
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === "--reviews") reviewsPath = args[++i];
  else if (a === "--session") session = Number(args[++i]);
  else if (a === "--milestone") milestone = true;
  else if (a === "--out") outPath = args[++i];
  else if (a === "--title") title = args[++i];
  else if (!cardsPath && !a.startsWith("--")) cardsPath = a;
  else { process.stderr.write(`make-drill: unknown argument ${a}\n${usage}`); process.exit(2); }
}
if (!cardsPath || !Number.isInteger(session) || session < 0) {
  process.stderr.write(`make-drill: need <cards.md> and --session <non-negative integer>\n${usage}`);
  process.exit(2);
}

const REVIEW_COLUMNS = ["ID", "KC", "Kind", "Prompt", "Source", "Interval", "Due", "History"];

function due(dueStr, n) {
  if (!dueStr) return false;
  if (dueStr === "milestone") return milestone;
  const m = /^s(\d+)$/.exec(dueStr);
  return Boolean(m) && Number(m[1]) <= n;
}

/** Rows of reviews.md, parsed with the shared table parser. Retired rows are skipped on purpose.
 *  Exits 1 when the table layout is wrong, so a bad row never silently vanishes. */
function parseReviewRows(text) {
  const found = findTable(parseTables(text), REVIEW_COLUMNS);
  if (found.problem) {
    process.stderr.write(`make-drill: reviews.md ${found.problem}\n`);
    process.exit(1);
  }
  const rows = [];
  const layoutErrors = [];
  for (const r of found.table.rows) {
    if (!r.cells[0]) continue;
    const bad = rowProblem(r, found.table);
    if (bad || !/^[QR]\d+(?:\.\d+)?$/.test(r.cells[0])) {
      layoutErrors.push(`reviews.md:${r.line + 1}: ${bad ?? `first cell must be an ID (Q<n>.<m> or R<n>.<m>): "${r.cells[0]}"`}`);
      continue;
    }
    const [id, kc, kind, prompt, source, interval, dueAt, history] = r.cells;
    if (/retired/i.test(history)) continue;
    rows.push({ id, kc, kind, prompt, source, interval, due: dueAt, history, line: r.line });
  }
  if (layoutErrors.length) {
    process.stderr.write(layoutErrors.join("\n") + "\nmake-drill: fix reviews.md rows before building the drill\n");
    process.exit(1);
  }
  return rows;
}

const cards = parseDeck(readOrExit(cardsPath, "make-drill")).filter((c) => c.fields.State !== "suspended" && due(c.fields.Due, session));
const reviews = reviewsPath ? parseReviewRows(readOrExit(reviewsPath, "make-drill")).filter((r) => due(r.due, session)) : [];

// Due items with no prompt stop the drill: list them by ID so the prompt can be restored first.
const missing = [
  ...cards.filter((c) => !c.fields.Front).map((c) => `${c.id} (cards.md:${c.line + 1})`),
  ...reviews.filter((r) => !r.prompt).map((r) => `${r.id} (reviews.md:${r.line + 1})`),
];
if (missing.length) {
  process.stderr.write(`make-drill: ${missing.length} due item(s) have no prompt: ${missing.join(", ")}\n`);
  process.stderr.write("make-drill: restore each prompt (cards: Front; reviews: Prompt) and run again. Nothing was written.\n");
  process.exit(1);
}

const entries = [
  ...cards.map((c) => ({ type: "card", id: c.id, kc: c.fields.KC || "K?", front: c.fields.Front, due: c.fields.Due })),
  ...reviews.map((r) => ({ type: r.id.startsWith("R") ? "learner" : "quiz", id: r.id, kc: r.kc || "K?", prompt: r.prompt, due: r.due })),
];

// Interleave: prefer a different KC from the previous item, then a different type.
const interleaved = [];
let prevKc = null, prevType = null;
while (entries.length) {
  let best = 0, bestScore = -1;
  entries.forEach((e, i) => {
    let score = 0;
    if (e.kc !== prevKc) score += 4;
    if (e.type !== prevType) score += 1;
    if (score > bestScore) { bestScore = score; best = i; }
  });
  const [e] = entries.splice(best, 1);
  interleaved.push(e);
  prevKc = e.kc; prevType = e.type;
}

const SELF_MARK = (id) => [
  "```choice",
  `${id} After answering from memory, how did you do?`,
  "- Pass: recalled it",
  "- Miss: did not recall",
  "```",
];

const date = new Date().toISOString().slice(0, 10);
const out = [];
out.push(`# ${title} · session ${session} drill`);
out.push("");
out.push("> Cards and R prompts: answer from memory, then self-mark Pass or Miss (check card backs in `cards.md`). Q prompts: answer by commenting. Send when done.");
out.push("");
if (!interleaved.length) {
  out.push(`Nothing is due at session ${session}${milestone ? " (milestone)" : ""}.`);
} else {
  out.push(`_${date} · ${interleaved.length} item(s), interleaved by KC. Card backs and quiz answers are not in this document._`);
  out.push("");
  for (const e of interleaved) {
    if (e.type === "card") {
      out.push(`## ${e.id} · ${e.kc}`);
      out.push(`> **${e.id} Answer by commenting here.** ${e.front}`);
      out.push("");
      out.push(...SELF_MARK(e.id));
      out.push("");
    } else if (e.type === "learner") {
      out.push(`## ${e.id} · ${e.kc}`);
      out.push(`> **${e.id} Answer by commenting here.** ${e.prompt}`);
      out.push("");
      out.push(...SELF_MARK(e.id));
      out.push("");
    } else {
      out.push(`## ${e.id} · ${e.kc}`);
      out.push(`> **${e.id} Answer by commenting here.** ${e.prompt}`);
      out.push("");
    }
  }
}
const body = out.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
if (outPath) {
  try { mkdirSync(dirname(outPath), { recursive: true }); writeFileSync(outPath, body); }
  catch (e) { process.stderr.write(`make-drill: can't write ${outPath}: ${e.message}\n`); process.exit(2); }
  process.stdout.write(`make-drill: wrote ${outPath} · ${interleaved.length} due item(s) · session ${session}\n`);
} else {
  process.stdout.write(body);
}
