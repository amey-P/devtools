// The lab without Herdr: lab.mjs runs against a stand-in herdr-app and ffmpeg in a home of its own, and its dev
// copy's main.js (lab-mod.js) in the Node harness.
//   node --test scripts/harness/test/lab.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "../host.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const temp = (t) => { const d = mkdtempSync(join(tmpdir(), "lab-test-")); t.after(() => rmSync(d, { recursive: true, force: true })); return d; };

const HERDR = `const fs = require("fs"), path = require("path");
const [cmd, ...a] = process.argv.slice(2), dir = process.env.FAKE, data = path.join(process.env.HERDR_APP_HOME, "data", "motion-dev");
if (cmd === "status") console.log("{}");
else if (cmd === "check") fs.cpSync(a[0], path.join(dir, "built"), { recursive: true });
else if (cmd === "do") {
  fs.cpSync(data, path.join(dir, "seeded"), { recursive: true });
  const write = (f, v) => fs.writeFileSync(path.join(data, f), JSON.stringify(v));
  if (process.env.UNFIT) write("unfit.json", { width: 800, height: 600 });
  else { write("done.json", { blocked: [], errors: [], keyboard: false }); write("started.json", { t0: Date.now(), x: 344, y: 60, width: 1400 }); }
} else if (cmd === "shot") { const png = Buffer.alloc(24); png.writeUInt32BE(2800, 16); fs.writeFileSync(a[0], png); }
`;
const FFMPEG = `const fs = require("fs"), a = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE + "/ffmpeg.log", JSON.stringify(a) + "\\n");
fs.writeFileSync(a.at(-1), "png");
`;

/** Runs lab.mjs where the only herdr-app and ffmpeg it can find are the stand-ins. */
async function lab(t, scenario, args = [], env = {}, named = ["--name", "peruse"]) {
  const dir = temp(t), bin = join(dir, "bin"), home = join(dir, "home"), out = join(dir, "out");
  mkdirSync(bin);
  for (const [name, code] of [["herdr-app", HERDR], ["ffmpeg", FFMPEG]]) {
    writeFileSync(join(bin, name), `#!${process.execPath}\n${code}`);
    chmodSync(join(bin, name), 0o755);
  }
  const r = await new Promise((done) => execFile(process.execPath,
    [join(root, "scripts/harness/lab.mjs"), join(root, "herdr-peruse/mod"), ...named, "--scenario", `${join(root, "herdr-peruse/test", scenario)}`, "--out", out, ...args],
    { env: { PATH: bin, HERDR_APP_HOME: home, FAKE: dir, TMPDIR: dir, ...env }, timeout: 40_000 },
    (e, stdout, stderr) => done({ code: e ? e.code : 0, stdout, stderr })));
  const built = (f) => readFileSync(join(dir, "built", f), "utf8");
  const calls = () => readFileSync(join(dir, "ffmpeg.log"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const vf = (a) => a[a.indexOf("-vf") + 1];
  return { ...r, dir, home, out, built, calls, vf, plan: () => JSON.parse(built("_plan.js").match(/PLAN = (.*);/)[1]) };
}
/** It left nothing of itself behind, the full screenshot included. */
const cleaned = ({ home, dir }) => {
  assert.deepEqual([join(home, "mods/motion-dev"), join(home, "data/motion-dev")].filter(existsSync), []);
  assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith("motion-lab-")), []);
};

test("a notch scenario keeps its 440x330 stage, and the real agents", async (t) => {
  const r = await lab(t, "notch.scenario.js#card", ["--slow", "1"]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual([r.plan().width, r.plan().height], [440, 330]);
  assert.equal(r.vf(r.calls()[0]), "crop=880:660:688:120,scale=440:-1");
  assert.match(r.vf(r.calls().at(-1)), /^tile=6x6/);
  assert.doesNotMatch(r.built("_herdr.js"), /const agents/);
  cleaned(r);
});

test("--still: a full-size picture per step, named after it, at normal speed", async (t) => {
  const r = await lab(t, "inbox.scenario.js#wide", ["--still"]);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(readdirSync(r.out), ["00-open.png", "01-question.png", "02-plan.png", "03-draft.png", "04-resolved.png"]);
  assert.deepEqual([r.plan().width, r.plan().height, r.plan().slow], [1040, 700, 1]);
  assert.ok(r.plan().end <= 15_000);
  assert.ok(r.calls().every((a) => r.vf(a) === "crop=2080:1400:688:120"));
  assert.match(r.built("_herdr.js"), /export const agents = \(\) => \[\{"address":"t-api"/);
  // The dev copy's reviews point at the dev copy's files.
  const { file } = JSON.parse(readFileSync(join(r.dir, "seeded/rv-notes/request.json"), "utf8"));
  assert.equal(file, join(r.home, "data/motion-dev/rv-notes/handbook.md"));
  cleaned(r);
});

test("a stage the window can't hold is refused with the sizes, and earlier pictures stay", async (t) => {
  const r = await lab(t, "inbox.scenario.js#narrow", ["--still"], { UNFIT: "1" });
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /the 560x700 stage doesn't fit the 800x600 Herdr window/);
  assert.equal(existsSync(r.out), false);
  cleaned(r);
});

test("without the installed name it refuses, before it writes or opens anything", async (t) => {
  const r = await lab(t, "inbox.scenario.js#wide", ["--still"], {}, []);
  assert.notEqual(r.code, 0);
  assert.match(r.stderr, /outside .*motion-dev.*--name/);
  assert.deepEqual([existsSync(join(r.home, "data/peruse")), existsSync(join(r.dir, "seeded"))], [false, false]);
  cleaned(r);
});

test("the dev copy's launcher opens the stage only where it fits", async (t) => {
  const mod = temp(t);
  cpSync(join(root, "scripts/harness/lab-mod.js"), join(mod, "main.js"));
  for (const [f, s] of Object.entries({
    "_main.js": "export default class {}", "_herdr.js": "export const stage = {};", "_scenario.js": "export const s = { props: {}, steps: [] };",
    "_fs.js": `import { writeFile } from "fs/promises"; export { writeFile };`,
    "_plan.js": `export const PLAN = { name: "peruse", scenario: "s", slow: 1, end: 1000, width: 1040, height: 700 };`,
  })) writeFileSync(join(mod, f), s);
  for (const [viewport, fits] of [[{ width: 1056, height: 760 }, true], [{ width: 1055, height: 900 }, false], [{ width: 1400, height: 759 }, false]]) {
    const host = await load(mod, { name: "motion-dev" });
    t.after(() => host.close());
    host.state.viewport = viewport;
    mkdirSync(dirname(host.at("data/motion-dev/x")), { recursive: true });
    await host.open();
    assert.equal(host.did.opened.length, fits ? 1 : 0, JSON.stringify(viewport));
    assert.equal(host.read("data/motion-dev/unfit.json") === null, fits);
    host.close();
  }
});
