// Shared by the autodidact scripts: one markdown-table parser, one locator grammar, one deck parser, one source
// registry parser, real-date checks, and the lookup for Peruse's block parser.
// Nothing here prints or exits except readOrExit, which the scripts call for their own input files.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Reads a text file with LF newlines; on failure prints `<tool>: can't read <path>` and exits 2.
 *  @param {string} path @param {string} tool @returns {string} */
export function readOrExit(path, tool) {
  try {
    return readFileSync(path, "utf8").replace(/\r\n?/g, "\n");
  } catch (e) {
    process.stderr.write(`${tool}: can't read ${path}: ${e.message}\n`);
    process.exit(2);
  }
}

// ---- Markdown tables ------------------------------------------------------------------------------------------

/** Splits one table row into trimmed cells. A literal pipe inside a cell is written `\|` and comes back as `|`.
 *  @param {string} line @returns {string[]} */
export function splitRow(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && s[i + 1] === "|") { cur += "|"; i++; }
    else if (c === "|") { cells.push(cur.trim()); cur = ""; }
    else cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

const TABLE_LINE = /^\s*\|/;
const SEPARATOR_CELL = /^:?-{2,}:?$/;

/** Every table in a markdown text: consecutive `|` lines. The first is the header; a `---` row is dropped.
 *  @param {string} text
 *  @returns {{ line: number, header: string[], rows: { line: number, cells: string[] }[], hasSeparator: boolean }[]} */
export function parseTables(text) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const tables = [];
  let i = 0;
  while (i < lines.length) {
    if (!TABLE_LINE.test(lines[i])) { i++; continue; }
    const start = i;
    while (i < lines.length && TABLE_LINE.test(lines[i])) i++;
    const header = splitRow(lines[start]);
    let first = start + 1;
    const hasSeparator = first < i && splitRow(lines[first]).every((c) => SEPARATOR_CELL.test(c));
    if (hasSeparator) first++;
    const rows = [];
    for (let k = first; k < i; k++) rows.push({ line: k, cells: splitRow(lines[k]) });
    tables.push({ line: start, header, rows, hasSeparator });
  }
  return tables;
}

const norm = (s) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Checks a header against the expected column names. Each expected name must be the start of its header cell
 *  (so "Source" matches "Source (author, year, title)"), and the column count must match.
 *  @param {string[]} header @param {string[]} expected @returns {string | null} a problem, or null when it matches */
export function headerProblem(header, expected) {
  if (header.length !== expected.length) {
    return `has ${header.length} columns; expected ${expected.length}: ${expected.join(" | ")}`;
  }
  const bad = expected.findIndex((name, i) => !norm(header[i]).startsWith(name.toLowerCase()));
  return bad < 0 ? null : `column ${bad + 1} is "${header[bad]}"; expected "${expected[bad]}"`;
}

/** The first table whose header matches `expected`, or the reason none does.
 *  @param {ReturnType<typeof parseTables>} tables @param {string[]} expected
 *  @returns {{ table: ReturnType<typeof parseTables>[number] } | { problem: string }} */
export function findTable(tables, expected) {
  const match = tables.find((t) => !headerProblem(t.header, expected));
  if (match) return { table: match };
  const first = tables[0];
  if (!first) return { problem: `no table with columns ${expected.join(" | ")}` };
  return { problem: `table at line ${first.line + 1} ${headerProblem(first.header, expected)}` };
}

/** Problem with a row's cell count, or null. @param {{ cells: string[] }} row @param {{ header: string[] }} table */
export function rowProblem(row, table) {
  return row.cells.length === table.header.length
    ? null
    : `row has ${row.cells.length} cells; the header has ${table.header.length} (write a literal pipe as \\|)`;
}

// ---- Locators and source IDs ----------------------------------------------------------------------------------

// The one locator grammar every checker uses. Accepted forms:
//   p. 5 · pp. 41–46 · ch. 3 · chapter 2 · §3 · § 3.2 · sec. 3 · section 2 · part 2 · para. 4 · paragraph 4 ·
//   Q3 (quest 3) · quest 3 · 02:10–07:30 · 1:02:03.
// A quiz ID such as Q3.2 is not a locator.
const LOCATOR_PARTS = [
  String.raw`\bpp?\.\s*\d`,
  String.raw`\bch(?:apter|\.?)\s*\d`,
  String.raw`§\s*\d`,
  String.raw`\bsec(?:tion|\.?)\s*\d`,
  String.raw`\bpart\s+\d`,
  String.raw`\bpara(?:graph|\.?)\s*\d`,
  String.raw`\bquest\.?\s*\d`,
  String.raw`(?<![\w.])Q\d+(?!\.?\d)`,
  String.raw`(?<![\d:])\d{1,2}:\d{2}(?::\d{2})?(?![\d:])`,
];
export const LOCATOR_RE = new RegExp(LOCATOR_PARTS.join("|"), "i");

/** True when the text contains a locator in the shared grammar. @param {string} text */
export const hasLocator = (text) => LOCATOR_RE.test(text);

/** The distinct source IDs (S<n>) in a text, in order of first appearance. @param {string} text @returns {string[]} */
export function sourceIds(text) {
  return [...new Set(text.match(/(?<!\w)S\d+(?!\w)/g) ?? [])];
}

/** Words that mark a licence or open-access note on an excerpt or a registry entry. */
export const LICENCE_RE = /\bCC[- ]?(?:0|BY)\b|licen[cs]e|public domain|open access/i;

/** True for YYYY-MM-DD that names a real calendar day (2026-02-30 is not). @param {string} s */
export function isRealDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

// ---- Study deck (cards.md) ------------------------------------------------------------------------------------

export const CARD_FIELDS = ["KC", "Front", "Back", "Source", "Author", "State", "Interval", "Due", "History"];
const CARD_HEAD = /^##\s+(C\d+\.\d+)(?:\s|$|·)/;
const CARD_FIELD = /^\s*[-*]\s+(KC|Front|Back|Source|Author|State|Interval|Due|History)\s*:\s*(.*?)\s*$/;

/** Parses cards.md. Each card: { id, line (0-based), fields (first value wins), fieldLines, dupFields }.
 *  dupFields lists a repeated field as { key, line, first } (0-based lines). @param {string} text */
export function parseDeck(text) {
  const cards = [];
  let cur = null;
  text.replace(/\r\n?/g, "\n").split("\n").forEach((l, i) => {
    if (/^##\s+/.test(l)) {
      cur = null;
      const m = CARD_HEAD.exec(l);
      if (m) {
        cur = { id: m[1], line: i, fields: {}, fieldLines: {}, dupFields: [] };
        cards.push(cur);
      }
      return;
    }
    if (!cur) return;
    const f = CARD_FIELD.exec(l);
    if (!f) return;
    const [, key, value] = f;
    if (key in cur.fieldLines) cur.dupFields.push({ key, line: i, first: cur.fieldLines[key] });
    else { cur.fieldLines[key] = i; cur.fields[key] = value; }
  });
  return cards;
}

// ---- Source registry (sources.md) -----------------------------------------------------------------------------

export const SOURCE_COLUMNS = ["ID", "Type", "Source", "Link", "Useful part", "Access", "Verified", "Used in"];

/** Parses the registry table and validates each row. `sources` maps ID to
 *  { id, line (0-based), type, source, link, locator, access, verified, usedIn }.
 *  @param {string} text @param {string} [file] name used in problem messages
 *  @returns {{ sources: Map<string, object>, problems: string[] }} */
export function parseRegistry(text, file = "sources.md") {
  const sources = new Map();
  const problems = [];
  const tables = parseTables(text);
  const registry = tables.filter((t) => !headerProblem(t.header, SOURCE_COLUMNS) || t.rows.some((r) => /^S\d+$/.test(r.cells[0] ?? "")));
  if (!registry.length) {
    problems.push(`${file}: no source rows found (expected a table starting with '| S1 | ...')`);
    return { sources, problems };
  }
  for (const t of registry) {
    const hp = headerProblem(t.header, SOURCE_COLUMNS);
    if (hp) { problems.push(`${file}:${t.line + 1}: source table header ${hp}`); continue; }
    for (const r of t.rows) {
      const id = r.cells[0] ?? "";
      if (!/^S\d+$/.test(id)) continue;
      const at = `${file}:${r.line + 1}: ${id}`;
      const rp = rowProblem(r, t);
      if (rp) { problems.push(`${at} ${rp}`); continue; }
      if (sources.has(id)) problems.push(`${file}:${r.line + 1}: duplicate source ID ${id}`);
      const [, type, source, link, locator, access, verified, usedIn] = r.cells;
      sources.set(id, { id, line: r.line, type, source, link, locator, access, verified, usedIn });
      if (!type) problems.push(`${at} missing type`);
      if (!source) problems.push(`${at} missing citation`);
      if (!/https?:\/\/|doi:|isbn/i.test(link)) problems.push(`${at} missing usable link/DOI/ISBN: "${link}"`);
      if (!locator) problems.push(`${at} missing useful-part locator`);
      if (!access) problems.push(`${at} missing access/licence`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(verified)) problems.push(`${at} verified date must be YYYY-MM-DD: "${verified}"`);
      else if (!isRealDate(verified)) problems.push(`${at} verified date is not a real calendar date: "${verified}"`);
      if (!usedIn) problems.push(`${at} missing Used in field`);
    }
  }
  return { sources, problems };
}

// ---- Peruse block parser --------------------------------------------------------------------------------------

/** Where Peruse's blocks.js may be: $PERUSE_BLOCKS alone when set (it is authoritative, so a bad path reports
 *  "not found"), otherwise herdr-peruse/mod/blocks.js in the nearest agentctl checkout above this script.
 *  @param {NodeJS.ProcessEnv} [env] @param {string} [from] @returns {string[]} */
export function peruseCandidates(env = process.env, from = import.meta.url) {
  if (env.PERUSE_BLOCKS) return [env.PERUSE_BLOCKS];
  const out = [];
  let dir = dirname(fileURLToPath(from));
  for (let up = 0; up < 12; up++) {
    out.push(join(dir, "herdr-peruse", "mod", "blocks.js"));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return out;
}

/** Loads Peruse's splitBlocks. Resolves to { splitBlocks, path } or { splitBlocks: null, tried }.
 *  @param {NodeJS.ProcessEnv} [env] */
export async function loadPeruseBlocks(env = process.env) {
  const tried = peruseCandidates(env);
  const path = tried.find((p) => existsSync(p));
  if (!path) return { splitBlocks: null, tried };
  const mod = await import(pathToFileURL(path).href);
  if (typeof mod.splitBlocks !== "function") return { splitBlocks: null, tried: [`${path} (no splitBlocks export)`] };
  return { splitBlocks: mod.splitBlocks, path };
}
