#!/usr/bin/env node
// Looks at a mod's motion in real frames: runs a dev copy, slowed down, at one side of the live Herdr window, plays
// a scenario (the one the Node tests play) and saves what it looked like after each step.
//
//   node scripts/harness/lab.mjs herdr-peruse/mod --name peruse --scenario herdr-peruse/test/notch.scenario.js#list
//     --slow 4     how many times slower (motion.js LAB); --reduced: under reduced motion
//     --still      one look per step once it has settled, at normal speed: full-size PNGs named after the steps
//     --out DIR    default artifacts/motion/<scenario>: one PNG per moment, and sheet.png (a row per step)
//
// A scenario may also have `size` (the stage, default 440x330; one the Herdr window can't hold is refused before the
// stage opens) and `agents()` (the agents the copy is told are running, instead of the real ones).
//
// Safe beside real work: it writes only mods/motion-dev and data/motion-dev in Herdr's home and removes both. The
// copy can't take the keyboard, run commands, notify, open windows or write elsewhere, and closes within 15 s. A
// screenshot shows the whole window, so each is cut down to the opaque stage at once and the original deleted.
// It shows shape, order and clipping. Feel at full speed, clicks and keys need a person.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const LIMIT = 15_000;
/** When to look, in ms after a step (at normal speed); the last look is just before the next step. */
const LOOKS = [20, 60, 120, 200, 320];
const SIZE = { width: 440, height: 330 };

const { values: o, positionals: [dir] } = parseArgs({ allowPositionals: true, options: {
  name: { type: "string" }, scenario: { type: "string" }, slow: { type: "string", default: "4" }, reduced: { type: "boolean", default: false }, still: { type: "boolean", default: false }, out: { type: "string" } } });
if (!dir || !o.scenario?.includes("#")) { console.error("usage: lab.mjs <mod folder> --scenario <file>#<name> [--name <installed name>] [--slow 4] [--reduced] [--still] [--out DIR]"); process.exit(2); }
const name = o.name ?? /** @type {string} */ (resolve(dir).split("/").pop());
const [file, scenario] = /** @type {[string, string]} */ (o.scenario.split("#"));
const slow = o.still ? 1 : Number(o.slow);
const out = resolve(o.out ?? join("artifacts", "motion", scenario + (o.reduced ? "-reduced" : "") + (o.still ? "-still" : "")));
const home = resolve(process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app"));
const mod = join(home, "mods", "motion-dev"), data = join(home, "data", "motion-dev");
const work = mkdtempSync(join(tmpdir(), "motion-lab-")), copy = join(work, "mod");

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
/** @param {string} cmd @param {string[]} args */
function sh(cmd, ...args) {
  const r = spawnSync(cmd, args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")}: ${r.stderr || r.stdout || r.error}`);
  return r.stdout;
}
const where = () => { const { space, tab, focused_pane } = JSON.parse(sh("herdr-app", "status")); return JSON.stringify({ space, tab, focused_pane }); };

/** The mod, its Herdr and file calls fenced in, its paths its own, its motion slowed.
 *  @param {number} end @param {{ width: number, height: number }} size @param {unknown[]} [agents] */
function build(end, size, agents) {
  cpSync(resolve(dir), copy, { recursive: true, filter: (f) => !/\.d\.ts$|\/(js|ts)config\.json$|node_modules/.test(f) });
  let slowed = false;
  for (const f of readdirSync(copy).filter((f) => /\.js$/.test(f))) {
    let s = readFileSync(join(copy, f), "utf8")
      .replace(/from "herdr"/g, 'from "./_herdr.js"').replace(/from "fs\/promises"/g, 'from "./_fs.js"')
      .replace(/from "(gpui-kit|gpui-base)"/g, 'from "./_$1.js"')
      .replaceAll(`mods/${name}/`, "mods/motion-dev/").replaceAll(`data/${name}`, "data/motion-dev");
    if (f === "motion.js") {
      const lab = s.replace("const LAB = { slow: 1, reduced: null };", `const LAB = { slow: ${slow}, reduced: ${o.reduced} };`);
      slowed = lab !== s;
      s = lab;
    }
    writeFileSync(join(copy, f), s);
  }
  if (!slowed) console.warn("no motion.js in it: its motion plays at its own speed");
  renameSync(join(copy, "main.js"), join(copy, "_main.js"));
  cpSync(new URL("lab-mod.js", import.meta.url), join(copy, "main.js"));
  cpSync(resolve(file), join(copy, "_scenario.js"));
  writeFileSync(join(copy, "_plan.js"), `export const PLAN = ${JSON.stringify({ name, scenario, slow, end, ...size })};\n`);
  writeFileSync(join(copy, "mod.json"), JSON.stringify({ place: "none", title: "Motion lab", overlay: { kind: "window", frame: "none", width: 2, height: 2, key: "motion-dev-launch" } }));
  writeFileSync(join(copy, "_herdr.js"), `export * from "herdr";
/** What the mod tried to do outside its window, and whether it closed itself (the stage stays) or ever had the keyboard. */
export const stage = { closed: false, keyboard: false, blocked: [], errors: [] };
const block = (name, result) => (...a) => { stage.blocked.push([name, a[0]]); return result; };
export const run = block("run", null), notify = block("notify", ""), openOverlay = block("openOverlay", ""), hc = block("hc", Promise.resolve(null));
export const exec = block("exec", Promise.resolve({ code: 1, stdout: "", stderr: "" })), setShared = block("setShared", null), setAgentOrder = block("setAgentOrder", null);
export const closeOverlay = () => { stage.closed = true; return null; };
import { writeTextFile as write, window as host } from "herdr";
// The person is working beside it: their presses and window switches aren't part of the scenario.
export const window = () => ({ ...host(), active: true, visible: true });
import { mine } from "./_fs.js";
export const writeTextFile = (p, ...a) => write(mine(p), ...a);
${agents ? `export const agents = () => ${JSON.stringify(agents)};\n` : ""}`);
  // On the copy's own elements only: the prototype may be shared with the person's other mods.
  for (const [kit, makers] of /** @type {const} */ ([["gpui-kit", ["div"]], ["gpui-base", ["v_flex", "h_flex"]]])) {
    writeFileSync(join(copy, `_${kit}.js`), `export * from "${kit}";\nimport * as kit from "${kit}";
const alone = (make) => (...a) => { const el = make(...a); el.on_mouse_down_out = () => el; return el; };
${makers.map((n) => `export const ${n} = alone(kit.${n});`).join("\n")}\n`);
  }
  writeFileSync(join(copy, "_fs.js"), `import * as fs from "fs/promises";
import { appHome } from "herdr";
export * from "fs/promises";
export const mine = (p) => { if (!String(p).startsWith(appHome() + "/data/motion-dev") || String(p).includes("..")) throw new Error("motion-dev may not write " + p); return p; };
export const writeFile = async (p, ...a) => fs.writeFile(mine(p), ...a), mkdir = async (p, ...a) => fs.mkdir(mine(p), ...a);
export const unlink = async (p) => fs.unlink(mine(p)), rmdir = async (p) => fs.rmdir(mine(p));
`);
}

/** Takes away the dev copy and its data. */
const clean = () => { for (const d of [mod, data, work]) rmSync(d, { recursive: true, force: true }); };

const { [scenario]: play } = await import(pathToFileURL(resolve(file)).href);
/** @type {import("./host.mjs").Step[]} */
const steps = play.steps;
const last = /** @type {import("./host.mjs").Step} */ (steps.at(-1))[0];
const end = Math.min(LIMIT, o.still ? last + 2000 : (last + 700) * slow + 600);
const size = play.size ?? SIZE;
if ((last + 400) * slow > LIMIT) { console.error(`${scenario} takes ${last} ms: at ${slow}x slower it wouldn't fit in ${LIMIT / 1000} s`); process.exit(2); }
if (existsSync(mod) || existsSync(data)) { console.error(`${mod} or ${data} is already there: another run, or left by one. Look, then remove them.`); process.exit(1); }

for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => { clean(); process.exit(130); }); // its window closes by itself
let opened = 0;
try {
  build(end, size, play.agents?.());
  sh("herdr-app", "check", copy);
  mkdirSync(data, { recursive: true });
  /** Where a scenario's path is for the dev copy. @param {string} p */
  const at = (p) => join(home, p.replace(`data/${name}/`, "data/motion-dev/"));
  play.seed?.({ at, write: (/** @type {string} */ p, /** @type {unknown} */ v) => {
    const to = at(p);
    if (!resolve(to).startsWith(`${data}/`)) throw new Error(`${scenario} would write ${to}, outside ${data}: is --name (${name}) the mod's installed name?`);
    mkdirSync(join(to, ".."), { recursive: true });
    writeFileSync(to, typeof v === "string" ? v : JSON.stringify(v));
  } });
  cpSync(copy, mod, { recursive: true });
  await sleep(700); // Herdr finds the new mod
  const before = where();
  sh("herdr-app", "do", "mod.open", "--name", "motion-dev");
  opened = Date.now();
  while (!existsSync(join(data, "started.json"))) {
    if (existsSync(join(data, "unfit.json"))) {
      await sleep(20);
      const room = JSON.parse(readFileSync(join(data, "unfit.json"), "utf8"));
      opened = 0; // the stage never opened: nothing to wait for
      throw new Error(`the ${size.width}x${size.height} stage doesn't fit the ${room.width}x${room.height} Herdr window: enlarge the window, or give the scenario a smaller size`);
    }
    if (Date.now() - opened > 5000) throw new Error("the dev window didn't start");
    await sleep(10);
  }
  await sleep(20);
  const { t0, x, y, width } = JSON.parse(readFileSync(join(data, "started.json"), "utf8"));
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  // A still is taken a little before the next step: the screenshot takes a while itself.
  const looks = steps.flatMap(([ms, step], row) => {
    const next = steps[row + 1]?.[0];
    const afters = o.still ? [next === undefined ? 500 : next - ms - 250] : [...LOOKS, (next ?? ms + 500) - ms - 15];
    return afters.map((after) => ({ at: ms + after, step, after, next }));
  });
  for (const [i, look] of looks.entries()) {
    await sleep(t0 + look.at * slow - Date.now());
    const full = join(work, "full.png");
    const at = Math.round((Date.now() - t0) / slow);
    const file = String(i).padStart(2, "0") + (o.still ? `-${look.step.replace(/[^\w.-]+/g, "-")}` : "") + ".png";
    try {
      sh("herdr-app", "shot", full);
      // Once the stage has gone, the crop would be of the person's own window.
      if (Date.now() > t0 + end - 100) throw new Error(`the stage may have closed before "${look.step}" was captured: use fewer or shorter steps`);
      if (o.still && look.next !== undefined && Date.now() - t0 >= look.next) {
        console.warn(`${file} may show the next step: space the steps further apart`);
        process.exitCode = 1;
      }
      const scale = readFileSync(full).readUInt32BE(16) / width; // the PNG's own width
      const crop = [size.width, size.height, x, y].map((n) => Math.round(n * scale)).join(":");
      sh("ffmpeg", "-loglevel", "error", "-y", "-i", full, "-vf", `crop=${crop}${o.still ? "" : `,scale=${size.width}:-1`}`, join(out, file));
    } finally { rmSync(full, { force: true }); }
    console.log(`${String(i).padStart(2, "0")}  ${look.step} +${look.after} ms (taken at ${at - (look.at - look.after)})`);
  }
  if (!o.still) sh("ffmpeg", "-loglevel", "error", "-y", "-i", join(out, "%02d.png"), "-vf", `tile=${LOOKS.length + 1}x${steps.length}:padding=6`, "-frames:v", "1", join(out, "sheet.png"));
  const after = where();
  while (!existsSync(join(data, "done.json")) && Date.now() - opened < LIMIT) await sleep(50);
  const done = JSON.parse(readFileSync(join(data, "done.json"), "utf8"));
  console.log(`\n${o.still ? out : join(out, "sheet.png")}\nblocked: ${JSON.stringify(done.blocked)}\nerrors: ${JSON.stringify(done.errors)}\nkeyboard: ${done.keyboard ? "it had it (clicked?)" : "never had it"}${before === after ? "" : "; you were elsewhere at the end than at the start"}`);
  if (done.errors.length || done.keyboard) process.exitCode = 1;
} finally {
  if (opened) await sleep(opened + end + 800 - Date.now()); // its window has gone before its files do
  clean();
}
