#!/usr/bin/env node
// Headless verification driver for the Fleet mod.
//   node .agents/skills/verify-herdr-fleet/drive.mjs doctor
//   node .agents/skills/verify-herdr-fleet/drive.mjs list
//   node .agents/skills/verify-herdr-fleet/drive.mjs run <scenario> [--out DIR] [--run-id ID]
//   node .agents/skills/verify-herdr-fleet/drive.mjs cleanup --run-id ID | --all
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
const LOADER = join(HERE, "driver", "loader.mjs");
const TMP_ROOT = join(tmpdir(), "herdr-fleet-verify");
const RUNS_DIR = join(TMP_ROOT, "runs");

// Re-exec with the module hook if invoked directly without --import.
if (!process.env.FLEET_HARNESS_LOADER) {
  const r = spawnSync(process.execPath, ["--import", LOADER, fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env },
  });
  process.exit(r.status ?? 2);
}

const { Run } = await import("./driver/driver.mjs");
const { SCENARIOS } = await import("./driver/scenarios.mjs");
const { FIXTURES, overview } = await import("./driver/fixtures.mjs");

const FEATURE_MAP = {
  overview: { file: "features/overview.md", ids: ["overview-empty", "overview-cards", "overview-counts", "overview-spaces", "overview-arrows", "overview-autoscope", "overview-resize"] },
  dossier: { file: "features/dossier.md", ids: ["dossier-open", "dossier-content", "dossier-links", "dossier-actions", "dossier-close", "dossier-persist"] },
  spaceScope: { file: "features/space-scope.md", ids: ["scope-auto", "scope-rail", "scope-rail-click", "scope-keys", "scope-label-open", "scope-stub"] },
  messages: { file: "features/messages.md", ids: ["msg-discover", "msg-edge", "msg-jump", "msg-log", "msg-link", "msg-persist"] },
  filterAndNavigation: { file: "features/filter-and-navigation.md", ids: ["nav-filter", "nav-filter-commit", "nav-toggles", "nav-blocked", "nav-keys", "nav-mouse", "nav-close", "nav-empty"] },
};

function parseArgs(argv) {
  const args = [...argv];
  const out = { _: [] };
  while (args.length) {
    const a = args.shift();
    if (a === "--all") out.all = true;
    else if (a === "--out") out.out = args.shift();
    else if (a === "--run-id") out.runId = args.shift();
    else if (a.startsWith("--")) out[a.slice(2)] = args.shift() ?? true;
    else out._.push(a);
  }
  return out;
}

function herdrAppVersion() {
  const r = spawnSync("herdr-app", ["--version"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "herdr-app unavailable";
}

function makeRunId() {
  return new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14) + "-" + Math.random().toString(16).slice(2, 6);
}

function makeRun({ runId, outDir, fixtureName = "overview" }) {
  const workDir = join(RUNS_DIR, runId);
  if (existsSync(workDir)) rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  return { runId, workDir, outDir, fixtureName, fixture: (FIXTURES[fixtureName] ?? FIXTURES.overview)() };
}

async function loadFleet() {
  const mod = await import(new URL("../../../herdr-fleet/fleet/main.js", import.meta.url).href);
  return mod.default;
}

async function doctor() {
  let ok = true;
  const say = (good, text) => { console.log(`${good ? "PASS" : "FAIL"} ${text}`); if (!good) ok = false; };
  const [major, minor] = process.versions.node.split(".").map(Number);
  say(major > 22 || (major === 22 && minor >= 15), `node ${process.versions.node} (need >= 22.15 for module.registerHooks)`);
  for (const rel of [
    "herdr-fleet/fleet/main.js", "herdr-fleet/fleet/mod.json", "herdr-fleet/fleet/graph.js",
    "herdr-fleet/fleet/tree.js", "herdr-fleet/fleet/messages.js", "herdr-fleet/fleet/activity.js", "herdr-fleet/fleet/ui.js",
    ".agents/skills/verify-herdr-fleet/drive.mjs", ".agents/skills/verify-herdr-fleet/driver/loader.mjs",
  ]) say(existsSync(join(REPO, rel)), `file ${rel}`);

  // Harness smoke render against the real mod module.
  try {
    const Fleet = await loadFleet();
    const tmp = mkdtempSync(join(tmpdir(), "herdr-fleet-doctor-"));
    try {
      const run = new Run({ fleet: Fleet, outDir: join(tmp, "out"), workDir: join(tmp, "work"), fixtureName: "overview", fixture: overview() });
      await run.init();
      const card = Boolean(run.byId("card-t1"));
      const header = run.hasText("F L E E T");
      say(card && header, `harness smoke render (card t1: ${card}, header: ${header})`);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  } catch (e) {
    say(false, `harness smoke render: ${e.stack ?? e}`);
  }

  // herdr-app check loads the mod once. It runs init() (real read-only hc calls) and Herdr may
  // write jsconfig.json / *.d.ts, so run it on a disposable copy, never the repo folder.
  const copyDir = mkdtempSync(join(tmpdir(), "herdr-fleet-check-"));
  try {
    const modCopy = join(copyDir, "fleet");
    cpSync(join(REPO, "herdr-fleet/fleet"), modCopy, {
      recursive: true,
      filter: (src) => !/(?:\.d\.ts|jsconfig\.json|tsconfig\.json)$/.test(src),
    });
    const r = spawnSync("herdr-app", ["check", modCopy], { encoding: "utf8", timeout: 20000 });
    if (r.error && r.error.code === "ENOENT") say(false, "herdr-app not on PATH");
    else say(r.status === 0, `herdr-app check on a disposable copy${r.status === 0 ? "" : `: ${(r.stdout + r.stderr).trim().split("\n").slice(-3).join(" | ")}`}`);
    if (r.status === 0 && /WARN/.test(r.stderr + r.stdout)) console.log(`  note: ${r.stderr.trim().split("\n").filter((l) => l.startsWith("WARN")).slice(0, 2).join(" | ")}`);
  } finally {
    rmSync(copyDir, { recursive: true, force: true });
  }

  console.log(`INFO live-window verification: unavailable by design (no proven dedicated core/app home)`);
  console.log(ok ? "doctor: PASS" : "doctor: FAIL");
  return ok ? 0 : 1;
}

async function runScenario(name, opts) {
  const scenario = SCENARIOS[name];
  if (!scenario) {
    console.error(`unknown scenario "${name}"; known: ${Object.keys(SCENARIOS).join(", ")}`);
    return 2;
  }
  const runId = opts.runId ?? makeRunId();
  const outDir = opts.out ? resolve(opts.out) : join(REPO, "artifacts", "verify-herdr-fleet", runId);
  const Fleet = await loadFleet();
  const base = makeRun({ runId, outDir, fixtureName: "overview" });
  const run = new Run({ fleet: Fleet, outDir, workDir: base.workDir, fixtureName: "overview", fixture: base.fixture });
  const feature = FEATURE_MAP[name] ?? null;
  const meta = {
    runId,
    scenario: name,
    feature,
    entryPoint: "Fleet overlay (ctrl-shift-a / palette / herdr-app mod.open {name: \"fleet\"}); events fired on the real mod handlers",
    startedAt: new Date().toISOString(),
    repo: REPO,
    node: process.versions.node,
    herdrApp: herdrAppVersion(),
    artifacts: outDir,
    workDir: base.workDir,
    note: "Headless harness: real fleet/main.js handlers driven with host shims; GPUI layout/paint and QuickJS host are not exercised.",
  };
  let code = 0;
  let error = null;
  try {
    await run.init();
    await scenario(run);
  } catch (e) {
    code = e.assertion ? 1 : 2;
    error = { message: String(e.message ?? e), stack: String(e.stack ?? "") };
  }
  try {
    await run.writeArtifacts({ ...meta, finishedAt: new Date().toISOString(), exitCode: code, error });
    writeFileSync(join(outDir, "error.txt"), error ? `${error.message}\n${error.stack}\n` : "");
  } catch (e) {
    console.error(`failed to write artifacts: ${e.message}`);
    code = code || 2;
  }
  const passes = run.steps.flatMap((s) => s.assertions).filter((a) => a.ok).length;
  const fails = run.steps.flatMap((s) => s.assertions).filter((a) => !a.ok).length;
  console.log(`scenario ${name}: ${code === 0 ? "PASS" : "FAIL"} (${passes} passed, ${fails} failed) run ${runId}`);
  if (error) console.log(`  ${error.message}`);
  console.log(`  artifacts: ${outDir}`);
  console.log(`  temp work dir: ${base.workDir} (cleanup: drive.mjs cleanup --run-id ${runId})`);
  return code;
}

function cleanup(opts) {
  if (opts.all) {
    if (existsSync(RUNS_DIR)) {
      for (const id of readdirSync(RUNS_DIR)) rmSync(join(RUNS_DIR, id), { recursive: true, force: true });
    }
    console.log("cleaned all harness temp work dirs; artifacts kept under artifacts/verify-herdr-fleet/");
    return 0;
  }
  if (!opts.runId) {
    console.error("cleanup needs --run-id <id> or --all");
    return 2;
  }
  const dir = join(RUNS_DIR, opts.runId);
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  const artifacts = join(REPO, "artifacts", "verify-herdr-fleet", opts.runId);
  console.log(`removed temp work dir ${dir}`);
  if (existsSync(artifacts)) console.log(`artifacts kept at ${artifacts}`);
  else console.log(`no artifacts found at ${artifacts}`);
  return 0;
}

const opts = parseArgs(process.argv.slice(2));
const cmd = opts._[0] ?? "help";
let code = 2;
if (cmd === "doctor") code = await doctor();
else if (cmd === "list") {
  console.log(`scenarios: ${Object.keys(SCENARIOS).join(", ")}`);
  console.log(`fixtures: ${Object.keys(FIXTURES).join(", ")}`);
  code = 0;
} else if (cmd === "run") {
  if (!opts._[1]) console.error("usage: run <scenario>");
  else code = await runScenario(opts._[1], opts);
} else if (cmd === "cleanup") code = cleanup(opts);
else {
  console.log("usage: drive.mjs doctor | list | run <scenario> [--out DIR] [--run-id ID] | cleanup --run-id ID|--all");
  code = 2;
}
process.exit(code);
