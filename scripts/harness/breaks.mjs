#!/usr/bin/env node
// Do the tests notice when the mod breaks? Breaks scratch copies of it on purpose, one way each, and runs the tests:
//
//   node scripts/harness/breaks.mjs <mod folder> <test file> <breaks file>
//
// The test file loads the mod from $HARNESS_MOD when it is set. A breaks file: herdr-peruse/test/notch.breaks.mjs.
// Fails if a break survives, if only other tests than the named one catch it, if its text is no longer in the mod, or if
// every test fails (then the copy doesn't even load, which proves nothing).
import { execFile } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

/** @typedef {[file: string, text: string, replacement: string]} Edit */
const [mod, tests, list] = process.argv.slice(2);
if (!list) { console.error("usage: breaks.mjs <mod folder> <test file> <breaks file>"); process.exit(2); }
/** @type {[what: string, test: string, ...edits: Edit[]][]} */
const breaks = (await import(pathToFileURL(resolve(list)).href)).default;
const work = mkdtempSync(join(tmpdir(), "breaks-"));

/** The tests that fail on this copy of the mod, and whether any pass. @param {string} dir
 *  @returns {Promise<{ failed: string[], some: boolean }>} */
const run = (dir) => new Promise((done) => {
  execFile(process.execPath, ["--test", "--test-reporter=tap", tests], { env: { ...process.env, HARNESS_MOD: dir }, maxBuffer: 1 << 26 },
    (_e, out) => done({ failed: [...out.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((m) => m[1]), some: /^\s*ok \d+ - /m.test(out) }));
});
/** What went wrong with one break, or null. @param {typeof breaks[number]} b @param {number} i */
async function survives([, test, ...edits], i) {
  const dir = join(work, String(i));
  cpSync(mod, dir, { recursive: true });
  for (const [file, text, replacement] of edits) {
    const s = readFileSync(join(dir, file), "utf8");
    if (!s.includes(text)) return `${file} no longer has: ${text}`;
    writeFileSync(join(dir, file), s.replace(text, () => replacement));
  }
  const { failed, some } = await run(dir);
  if (!some) return "every test fails: does it load?";
  if (failed.some((f) => f.includes(test))) return null;
  return failed.length ? `caught only by: ${failed.join("; ")}` : "no test noticed";
}

let bad = 0;
try {
  cpSync(mod, join(work, "whole"), { recursive: true });
  const whole = await run(join(work, "whole"));
  if (whole.failed.length || !whole.some) throw new Error(`the tests fail on the mod as it is: ${whole.failed.join("; ")}`);
  const todo = [...breaks.entries()];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next = todo.shift(); next; next = todo.shift()) {
      const why = await survives(next[1], next[0]);
      if (why) bad++;
      console.log(`${why ? "✗" : "✓"} ${next[1][0]}${why ? `: ${why}` : ""}`);
    }
  }));
} finally { rmSync(work, { recursive: true, force: true }); }
console.log(bad ? `\n${bad} of ${breaks.length} not caught` : `\nall ${breaks.length} caught`);
process.exitCode = bad ? 1 : 0;
