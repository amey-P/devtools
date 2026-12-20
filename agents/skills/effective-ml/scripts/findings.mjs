#!/usr/bin/env node
// findings.mjs: the contract between lens agents, the arbiter and the user.
//
//   node findings.mjs check  <lens-X.json>...                 validate against references/findings.schema.json
//   node findings.mjs merge  <lens-X.json>... > merged.json    one list; same spot + principle → one finding
//   node findings.mjs report <final.json>     > report.md      ranked table, vetoes listed apart
//   node findings.mjs diff   <before/smells.jsonl> <after/smells.jsonl> [--findings final.json]
//
// Exit codes: 0 ok, 1 check failed / diff shows a blocking finding still open or new smells, 2 bad usage.

import { readFileSync } from "node:fs";
import { die, parseArgs, readJson, readJsonl } from "./lib.mjs";

const TOOL = "findings";
const schema = JSON.parse(readFileSync(new URL("../references/findings.schema.json", import.meta.url), "utf8"));
const [cmd, ...rest] = process.argv.slice(2);
const args = parseArgs(rest);
const SEV = { blocking: 0, should: 1, consider: 2 };

switch (cmd) {
  case "check": check(args._); break;
  case "merge": merge(args._); break;
  case "report": report(args._[0]); break;
  case "diff": diff(args._[0], args._[1], args.findings); break;
  default: die(TOOL, "usage: findings.mjs check|merge|report|diff …");
}

/** A small validator for the subset of JSON Schema the findings schema uses. */
function validate(v, s, path, errs) {
  if (s.$ref) s = schema.$defs[s.$ref.split("/").pop()];
  if (s.enum && !s.enum.includes(v)) return errs.push(`${path}: ${JSON.stringify(v)} not in ${s.enum.join("|")}`);
  const type = Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v;
  if (s.type && s.type !== type && !(s.type === "number" && type === "integer")) return errs.push(`${path}: expected ${s.type}, got ${type}`);
  if (s.pattern && !new RegExp(s.pattern).test(v)) errs.push(`${path}: ${JSON.stringify(v)} doesn't match ${s.pattern}`);
  if (s.minimum != null && v < s.minimum) errs.push(`${path}: below ${s.minimum}`);
  if (type === "array" && s.items) v.forEach((x, i) => validate(x, s.items, `${path}[${i}]`, errs));
  if (type === "object" && s.properties) {
    for (const r of s.required ?? []) if (!(r in v)) errs.push(`${path}: missing ${r}`);
    for (const [k, x] of Object.entries(v)) {
      if (s.properties[k]) validate(x, s.properties[k], `${path}.${k}`, errs);
      else if (s.additionalProperties === false) errs.push(`${path}: unknown key ${k}`);
    }
  }
  return errs;
}

function load(p) {
  let doc;
  try { doc = readJson(p); } catch (e) { return { errs: [`${p}: not JSON (${e.message})`] }; }
  const errs = validate(doc, schema, p, []);
  const ids = new Set();
  for (const f of doc.findings ?? []) {
    if (ids.has(f.id)) errs.push(`${p}: duplicate id ${f.id}`);
    ids.add(f.id);
    if (doc.lens !== "final" && f.id?.[0] !== doc.lens) errs.push(`${p}: ${f.id} doesn't belong to lens ${doc.lens}`);
    if (f.brake_checked === false && f.severity === "blocking") errs.push(`${p}: ${f.id} is blocking but its brake wasn't checked`);
  }
  return { doc, errs };
}

function check(files) {
  if (!files.length) die(TOOL, "check: name at least one file");
  let bad = 0;
  for (const p of files) {
    const { doc, errs } = load(p);
    if (errs.length) { bad++; process.stdout.write(errs.map((e) => `FAIL ${e}`).join("\n") + "\n"); }
    else process.stdout.write(`ok   ${p}: ${doc.findings.length} findings\n`);
  }
  process.exit(bad ? 1 : 0);
}

function merge(files) {
  const groups = new Map();
  const questions = [];
  for (const p of files) {
    const { doc, errs } = load(p);
    if (errs.length) die(TOOL, `merge: ${p} fails check; run \`findings.mjs check ${p}\``, 1);
    questions.push(...(doc.questions ?? []).map((q) => `[${doc.lens}] ${q}`));
    for (const f of doc.findings) {
      // Same file:line and same principle is one finding seen twice; different principles stay apart.
      const key = `${f.where.file}:${f.where.line}:${f.principle}`;
      const g = groups.get(key);
      if (!g) { groups.set(key, { ...f, lenses: [doc.lens], also: [] }); continue; }
      g.lenses.push(doc.lens);
      g.also.push(f.id);
      if (SEV[f.severity] < SEV[g.severity]) g.severity = f.severity;
      g.confidence = "high";
    }
  }
  const findings = [...groups.values()].map(({ also, ...f }) => (also.length ? { ...f, evidence: `${f.evidence} [also ${also.join(", ")}]` } : f));
  // Spots several principles hit at once are where the model is weakest: sort them first for the arbiter.
  const hits = {};
  for (const f of findings) hits[`${f.where.file}:${f.where.type ?? f.where.line}`] = (hits[`${f.where.file}:${f.where.type ?? f.where.line}`] ?? 0) + 1;
  findings.sort((a, b) => SEV[a.severity] - SEV[b.severity]
    || (hits[`${b.where.file}:${b.where.type ?? b.where.line}`] - hits[`${a.where.file}:${a.where.type ?? a.where.line}`]));
  process.stdout.write(JSON.stringify({ lens: "final", scope: "merged", questions, findings }, null, 2) + "\n");
}

function report(p) {
  if (!p) die(TOOL, "report: name final.json");
  const { doc, errs } = load(p);
  if (errs.length) die(TOOL, `report: ${p} fails check:\n${errs.join("\n")}`, 1);
  const cell = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
  const live = doc.findings.filter((f) => f.verdict !== "veto" && f.verdict !== "defer")
    .sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || SEV[a.severity] - SEV[b.severity]);
  const vetoed = doc.findings.filter((f) => f.verdict === "veto");
  const deferred = doc.findings.filter((f) => f.verdict === "defer");
  const subject = (f) => (f.where.type ? `\`${f.where.type}\` ` : "");
  const lines = [
    `# Effective ML findings${doc.scope ? `: ${doc.scope}` : ""}`, "",
    `${live.length} to act on (${live.filter((f) => f.severity === "blocking").length} blocking), ${deferred.length} deferred on a question, ${vetoed.length} vetoed.`, "",
    "| # | Sev | Principle | Where | Problem | Fix |", "|---|---|---|---|---|---|",
    ...live.map((f) => `| ${f.rank ?? "–"} | ${f.severity} | ${f.principle} | ${subject(f)}${f.where.file}:${f.where.line} | ${cell(f.why)} | ${cell(f.fix.summary)}${f.fix.breaks_api ? " ⚠ API" : ""} |`),
    "",
  ];
  for (const f of [...live, ...deferred].filter((x) => x.fix.snippet)) {
    lines.push(`### ${f.id} · ${f.principle} · \`${f.where.type ?? f.where.file}\``, "", cell(f.evidence), "", "```rust", f.fix.snippet.trim(), "```", "");
  }
  if (deferred.length) lines.push("## Deferred", "", "| Sev | Principle | Where | Problem | Fix once answered |", "|---|---|---|---|---|",
    ...deferred.map((f) => `| ${f.severity} | ${f.principle} | ${subject(f)}${f.where.file}:${f.where.line} | ${cell(f.why)} | ${cell(f.fix.summary)} |`), "");
  if (vetoed.length) lines.push("## Vetoed", "", ...vetoed.map((f) => `- ${f.id} (${f.principle}) \`${f.where.type ?? f.where.file}\`: ${f.verdict_reason ?? "no reason given"}`), "");
  if (doc.questions?.length) lines.push("## Open questions", "", ...doc.questions.map((q) => `- ${q}`), "");
  process.stdout.write(lines.join("\n"));
}

function diff(before, after, findingsPath) {
  if (!before || !after) die(TOOL, "diff: name before and after smells.jsonl");
  // Lines move when code changes; a smell is the same smell if its id and subject (text before ':') match.
  const key = (s) => `${s.id}|${s.file}|${s.what.split(":")[0]}`;
  const b = new Map(readJsonl(before).map((s) => [key(s), s]));
  const a = new Map(readJsonl(after).map((s) => [key(s), s]));
  const closed = [...b.keys()].filter((k) => !a.has(k));
  const added = [...a.keys()].filter((k) => !b.has(k));
  const open = [...b.keys()].filter((k) => a.has(k));
  const show = (label, keys, m) => keys.length && process.stdout.write(`${label} (${keys.length})\n${keys.map((k) => `  ${m.get(k).id} ${m.get(k).file}:${m.get(k).line} ${m.get(k).what}`).join("\n")}\n`);
  show("closed", closed, b);
  show("new", added, a);
  show("still open", open, a);
  let stillBlocking = 0;
  if (findingsPath) {
    const { doc } = load(findingsPath);
    process.stdout.write("findings\n");
    for (const f of doc.findings.filter((x) => x.verdict !== "veto")) {
      const linked = (f.smells ?? []).map((s) => s.split("@")[0]);
      const remains = [...a.values()].some((s) => s.file === f.where.file && (linked.includes(s.id) || s.id === f.principle)
        && (!f.where.type || s.what.includes(f.where.type.split("::").pop())));
      const status = remains ? "OPEN (smell remains)" : linked.length ? "closed (smell gone)" : "check by hand (no smell)";
      if (remains && f.severity === "blocking") stillBlocking++;
      process.stdout.write(`  ${f.id} ${f.severity} ${f.principle} ${f.where.type ?? f.where.file}: ${status}\n`);
    }
  }
  process.exit(added.length || stillBlocking ? 1 : 0);
}
