#!/usr/bin/env node
// Builds a Herdr drill document from due cards (fronts only) and due quiz prompts, interleaved by KC.
//
//   node make-drill.mjs <cards.md> [--reviews <reviews.md>] --session <n> [--milestone]
//                       [--out <sessions/YYYY-MM-DD-drill.md>] [--title <text>]
//
// Never writes card backs or quiz answers into the drill document. If no arguments/--out, prints to stdout.
// Exit: 0 ok · 1 bad input · 2 usage / can't read.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
if (!args.length || args.includes("-h") || args.includes("--help")) {
  process.stderr.write("usage: make-drill.mjs <cards.md> [--reviews <reviews.md>] --session <n> [--milestone] [--out <file>] [--title <text>]\n");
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
  else { process.stderr.write(`make-drill: unknown argument ${a}\n`); process.exit(2); }
}
if (!cardsPath || !Number.isInteger(session) || session < 0) {
  process.stderr.write("make-drill: need <cards.md> and --session <non-negative integer>\n");
  process.exit(2);
}
const read = (p) => {
  try { return readFileSync(p, "utf8").replace(/\r\n?/g, "\n"); }
  catch (e) { process.stderr.write(`make-drill: can't read ${p}: ${e.message}\n`); process.exit(2); }
};

function parseCards(text) {
  const cards = [];
  const fieldRe = /^\s*[-*]\s+(KC|Front|Back|Source|Author|State|Interval|Due|History)\s*:\s*(.*?)\s*$/;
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
  return cards;
}

function due(dueStr, n) {
  if (!dueStr) return false;
  if (dueStr === "milestone") return milestone;
  const m = /^s(\d+)$/.exec(dueStr);
  return Boolean(m) && Number(m[1]) <= n;
}

function parseReviewRows(text) {
  const rows = [];
  for (const [i, l] of text.split("\n").entries()) {
    if (!/^\|\s*[QR]\d+(?:\.\d+)?\s*\|/.test(l)) continue;
    const cells = l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    if (cells.length < 8) continue;
    const [id, kc, kind, prompt, source, interval, dueAt, ...rest] = cells;
    const history = rest.join(" | ");
    if (!prompt || /retired/i.test(history)) continue;
    rows.push({ id, kc, kind, prompt, source, interval, due: dueAt, history, line: i });
  }
  return rows;
}

const entries = [];
for (const c of parseCards(read(cardsPath))) {
  const f = c.fields;
  if (!f || f.State === "suspended") continue;
  if (!due(f.Due, session)) continue;
  entries.push({ type: "card", id: c.id, kc: f.KC || "K?", front: f.Front || "", due: f.Due });
}
if (reviewsPath) {
  for (const r of parseReviewRows(read(reviewsPath))) {
    if (!due(r.due, session)) continue;
    entries.push({ type: "quiz", id: r.id, kc: r.kc || "K?", prompt: r.prompt, due: r.due });
  }
}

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

const date = new Date().toISOString().slice(0, 10);
const out = [];
out.push(`# ${title} · session ${session} drill`);
out.push("");
out.push("> Attempt each card front from memory, then check its back in `cards.md` · self-mark Pass or Miss · answer quiz prompts by commenting · Send when done.");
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
      out.push("```choice");
      out.push(`${e.id} After checking the back in cards.md, how did you do?`);
      out.push("- Pass: recalled it");
      out.push("- Miss: did not recall");
      out.push("```");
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
