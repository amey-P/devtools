#!/usr/bin/env node
// Headless verification driver for the Fleet mod.
//   node .agents/skills/verify-herdr-fleet/drive.mjs doctor [--native]
//   node .agents/skills/verify-herdr-fleet/drive.mjs native-check
//   node .agents/skills/verify-herdr-fleet/drive.mjs list
//   node .agents/skills/verify-herdr-fleet/drive.mjs run <scenario> [--out DIR] [--run-id ID]
//   node .agents/skills/verify-herdr-fleet/drive.mjs cleanup --run-id ID | --all
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
const LOADER = join(HERE, "driver", "loader.mjs");
const TMP_ROOT = join(tmpdir(), "herdr-fleet-verify");
const RUNS_DIR = join(TMP_ROOT, "runs");
const RUNS_ROOT = resolve(RUNS_DIR);
const MAX_RUN_ID_LENGTH = 128;

// Re-exec with the module hook if invoked directly without --import.
if (!process.env.FLEET_HARNESS_LOADER) {
  const r = spawnSync(process.execPath, ["--import", LOADER, fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env },
  });
  process.exit(r.status ?? 2);
}

const { Run, FLEET_MAIN } = await import("./driver/driver.mjs");
const { SCENARIOS } = await import("./driver/scenarios/index.mjs");
const { FIXTURES, overview } = await import("./driver/fixtures.mjs");

const FEATURE_MAP = {
  overview: { file: "features/overview.md", ids: ["overview-empty", "overview-cards", "overview-counts", "overview-spaces", "overview-arrows", "overview-autoscope", "overview-resize"] },
  dossier: { file: "features/dossier.md", ids: ["dossier-open", "dossier-content", "dossier-links", "dossier-actions", "dossier-close", "dossier-persist", "dossier-topology"] },
  spaceScope: { file: "features/space-scope.md", ids: ["scope-auto", "scope-rail", "scope-rail-click", "scope-keys", "scope-label-open", "scope-stub"] },
  messages: { file: "features/messages.md", ids: ["msg-discover", "msg-edge", "msg-jump", "msg-log", "msg-link", "msg-persist", "msg-none"] },
  filterAndNavigation: { file: "features/filter-and-navigation.md", ids: ["nav-filter", "nav-filter-commit", "nav-toggles", "nav-blocked", "nav-keys", "nav-mouse", "nav-close", "nav-empty"] },
  liveUpdates: { file: "features/live-updates.md", ids: ["live-poll", "live-ended", "live-ended-details", "live-ended-actions", "live-expiry", "live-finished-toggle", "live-delayed-read", "live-read-queue", "live-spark"] },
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

/** A run id must be one safe path component under RUNS_DIR. */
function validateRunId(id) {
  if (typeof id !== "string" || id.length === 0) return "must be a non-empty string";
  if (id.length > MAX_RUN_ID_LENGTH) return `is too long (max ${MAX_RUN_ID_LENGTH} characters)`;
  if (id === "." || id === "..") return 'must not be "." or ".."';
  if (/[\\/]/.test(id)) return "must not contain path separators";
  if (id.startsWith(".")) return "must not start with a dot";
  if (!/^[A-Za-z0-9._-]+$/.test(id)) return "may only contain letters, digits, dot, underscore and hyphen";
  return null;
}

function resolveRunDir(id) {
  const error = validateRunId(id);
  if (error) throw new Error(`invalid run id "${id}": ${error}`);
  const dir = resolve(RUNS_ROOT, id);
  if (!dir.startsWith(RUNS_ROOT + sep)) throw new Error(`run dir escapes ${RUNS_ROOT}: ${dir}`);
  return dir;
}

function assertContained(dir) {
  const resolved = resolve(dir);
  if (!resolved.startsWith(RUNS_ROOT + sep)) {
    throw new Error(`refusing to touch path outside runs directory: ${resolved}`);
  }
  return resolved;
}

function herdrAppVersion() {
  const r = spawnSync("herdr-app", ["--version"], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "herdr-app unavailable";
}

function makeRunId() {
  return new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14) + "-" + Math.random().toString(16).slice(2, 6);
}

function makeRun({ runId, outDir, fixtureName = "overview" }) {
  const workDir = resolveRunDir(runId);
  mkdirSync(RUNS_ROOT, { recursive: true });
  try {
    mkdirSync(workDir);
  } catch (e) {
    if (e && e.code === "EEXIST") {
      throw new Error(`run id "${runId}" already exists at ${workDir}; refusing to reuse or delete existing state`);
    }
    throw e;
  }
  return { runId, workDir, outDir, fixtureName, fixture: (FIXTURES[fixtureName] ?? FIXTURES.overview)() };
}

async function loadFleet() {
  const mod = await import(new URL("../../../herdr-fleet/fleet/main.js", import.meta.url).href);
  return mod.default;
}

const REQUIRED_FILES = [
  "herdr-fleet/fleet/main.js", "herdr-fleet/fleet/mod.json", "herdr-fleet/fleet/graph.js",
  "herdr-fleet/fleet/tree.js", "herdr-fleet/fleet/messages.js", "herdr-fleet/fleet/activity.js", "herdr-fleet/fleet/ui.js",
  ".agents/skills/verify-herdr-fleet/drive.mjs", ".agents/skills/verify-herdr-fleet/driver/loader.mjs",
  ".agents/skills/verify-herdr-fleet/driver/driver.mjs", ".agents/skills/verify-herdr-fleet/driver/element.mjs",
  ".agents/skills/verify-herdr-fleet/driver/fixtures.mjs", ".agents/skills/verify-herdr-fleet/driver/fakes/herdr.mjs",
  ".agents/skills/verify-herdr-fleet/driver/scenarios/index.mjs",
];

/** Pure shim checks: no herdr-app process, no live window, no real host calls. */
async function checkShim() {
  let ok = true;
  const say = (good, text) => { console.log(`${good ? "PASS" : "FAIL"} ${text}`); if (!good) ok = false; };
  const [major, minor] = process.versions.node.split(".").map(Number);
  say(major > 22 || (major === 22 && minor >= 15), `node ${process.versions.node} (need >= 22.15 for module.registerHooks)`);
  for (const rel of REQUIRED_FILES) say(existsSync(join(REPO, rel)), `file ${rel}`);

  let Fleet = null;
  try {
    const resolved = fileURLToPath(FLEET_MAIN);
    const expected = join(REPO, "herdr-fleet/fleet/main.js");
    const mod = await import(FLEET_MAIN);
    Fleet = mod.default;
    say(resolved === expected && typeof Fleet === "function", `FLEET_MAIN imports herdr-fleet/fleet/main.js (${resolved})`);
  } catch (e) {
    say(false, `FLEET_MAIN import: ${e.stack ?? e}`);
  }

  // Harness smoke render against the real mod module, using only the recording host shims.
  try {
    if (typeof Fleet !== "function") throw new Error("Fleet module did not load");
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
  return ok;
}

async function doctor() {
  const ok = await checkShim();
  console.log("INFO live-window verification: unavailable by design (no proven dedicated core/app home)");
  console.log(ok ? "doctor: PASS" : "doctor: FAIL");
  return ok ? 0 : 1;
}

/**
 * Opt-in native check: herdr-app check is a real host process, not an init-only sandbox. Copy the
 * mod to a disposable directory so Herdr's generated files cannot touch the checkout, run check
 * there, and remove the copy.
 */
async function nativeCheck() {
  let ok = true;
  const say = (good, text) => { console.log(`${good ? "PASS" : "FAIL"} ${text}`); if (!good) ok = false; };
  console.log("NOTE native-check runs the real herdr-app check host on a disposable copy; it renders the initial view and runs init() (guarded by checking()), and is not an init-only sandbox.");
  const [major, minor] = process.versions.node.split(".").map(Number);
  say(major > 22 || (major === 22 && minor >= 15), `node ${process.versions.node} (need >= 22.15 for module.registerHooks)`);
  for (const rel of ["herdr-fleet/fleet/main.js", "herdr-fleet/fleet/mod.json"]) say(existsSync(join(REPO, rel)), `file ${rel}`);

  const copyDir = mkdtempSync(join(tmpdir(), "herdr-fleet-check-"));
  try {
    const modCopy = join(copyDir, "fleet");
    cpSync(join(REPO, "herdr-fleet/fleet"), modCopy, {
      recursive: true,
      filter: (src) => !/(?:\.d\.ts|jsconfig\.json|tsconfig\.json)$/.test(src),
    });
    const r = spawnSync("herdr-app", ["check", modCopy], { encoding: "utf8", timeout: 20000 });
    if (r.error && r.error.code === "ENOENT") {
      say(false, "herdr-app not on PATH");
    } else {
      const combined = `${r.stdout ?? ""}${r.stderr ?? ""}`;
      const passed = r.status === 0;
      say(passed, `herdr-app check on a disposable copy${passed ? "" : `: ${combined.trim().split("\n").slice(-3).join(" | ")}`}`);
      const hcWarning = /mod called hc|runs for real/i.test(combined);
      if (hcWarning) say(false, "native check reported a real hc call (checking() guard did not suppress it)");
      else if (/WARN/.test(combined)) {
        console.log(`  note: ${combined.trim().split("\n").filter((l) => l.startsWith("WARN")).slice(0, 2).join(" | ")}`);
      }
    }
  } finally {
    rmSync(copyDir, { recursive: true, force: true });
  }
  say(!existsSync(copyDir), "disposable mod copy removed");
  console.log(`INFO live-window verification: unavailable by design (no proven dedicated core/app home)`);
  console.log(ok ? "native-check: PASS" : "native-check: FAIL");
  return ok ? 0 : 1;
}

async function runScenario(name, opts) {
  const scenario = SCENARIOS[name];
  if (!scenario) {
    console.error(`unknown scenario "${name}"; known: ${Object.keys(SCENARIOS).join(", ")}`);
    return 2;
  }
  const runId = opts.runId ?? makeRunId();
  const idError = validateRunId(runId);
  if (idError) {
    console.error(`invalid --run-id ${JSON.stringify(runId)}: ${idError}`);
    return 2;
  }
  const outDir = opts.out ? resolve(opts.out) : join(REPO, "artifacts", "verify-herdr-fleet", runId);
  let base;
  try {
    base = makeRun({ runId, outDir, fixtureName: "overview" });
  } catch (e) {
    console.error(`cannot create run "${runId}": ${e.message}`);
    return 2;
  }
  const Fleet = await loadFleet();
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
    if (existsSync(RUNS_ROOT)) {
      for (const entry of readdirSync(RUNS_ROOT, { withFileTypes: true })) {
        const target = resolve(RUNS_ROOT, entry.name);
        if (!target.startsWith(RUNS_ROOT + sep)) continue;
        rmSync(target, { recursive: true, force: true });
      }
    }
    console.log("cleaned all harness temp work dirs; artifacts kept under artifacts/verify-herdr-fleet/");
    return 0;
  }
  if (!opts.runId) {
    console.error("cleanup needs --run-id <id> or --all");
    return 2;
  }
  const idError = validateRunId(opts.runId);
  if (idError) {
    console.error(`invalid --run-id ${JSON.stringify(opts.runId)}: ${idError}`);
    return 2;
  }
  let dir;
  try {
    dir = assertContained(resolveRunDir(opts.runId));
  } catch (e) {
    console.error(e.message);
    return 2;
  }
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
if (cmd === "doctor") code = opts.native ? await nativeCheck() : await doctor();
else if (cmd === "native-check") code = await nativeCheck();
else if (cmd === "list") {
  console.log(`scenarios: ${Object.keys(SCENARIOS).join(", ")}`);
  console.log(`fixtures: ${Object.keys(FIXTURES).join(", ")}`);
  code = 0;
} else if (cmd === "run") {
  if (!opts._[1]) console.error("usage: run <scenario>");
  else code = await runScenario(opts._[1], opts);
} else if (cmd === "cleanup") code = cleanup(opts);
else {
  console.log("usage: drive.mjs doctor [--native] | native-check | list | run <scenario> [--out DIR] [--run-id ID] | cleanup --run-id ID|--all");
  code = 2;
}
process.exit(code);
