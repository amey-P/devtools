#!/usr/bin/env node
// Capture a real Fleet screenshot in an isolated Herdr window.
//   node .agents/skills/verify-herdr-fleet/visual.mjs capture --state overview|empty --out FILE
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "../../..");
const APP = process.env.HERDR_APP_BIN || "/Applications/Herdr.app/Contents/MacOS/Herdr";
const STATES = new Set(["overview", "empty"]);
const SEEDS = [
  { space: "Web", status: "working", title: "Claude Code - worker", script: "worker" },
  { space: "Docs", status: "idle", title: "Claude Code - docs", script: "idle" },
  { space: "Blocked", status: "blocked", title: "Claude Code - child", script: "blocked" },
];

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--state") out.state = argv[++i];
    else if (argv[i] === "--out") out.out = argv[++i];
    else out._.push(argv[i]);
  }
  return out;
}

function gitCommit() {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : null;
}

function run(cmd, argv, env, opts = {}) {
  return spawnSync(cmd, argv, { env, encoding: "utf8", timeout: 15000, ...opts });
}

function waitForSocket(path, child, log) {
  const start = Date.now();
  while (Date.now() - start < 12000) {
    if (existsSync(path)) return;
    if (child.exitCode !== null) {
      const tail = existsSync(log) ? readTail(log) : "";
      throw new Error(`isolated Herdr exited before its socket was ready${tail ? `: ${tail}` : ""}`);
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 150);
  }
  throw new Error(`timed out waiting for isolated Herdr socket ${path}`);
}

function readTail(path) {
  try {
    return readFileSync(path, "utf8").trim().split("\n").slice(-4).join(" | ");
  } catch {
    return "";
  }
}


function writeSeedScripts(root) {
  for (const seed of SEEDS) {
    const file = join(root, `${seed.script}.sh`);
    writeFileSync(file, `#!/bin/sh\nprintf '\\033]7501;state=${seed.status}\\007'\nprintf '\\033]0;${seed.title}\\007'\nsleep 180\n`);
    chmodSync(file, 0o755);
  }
}

async function capture(opts) {
  const state = opts.state || "overview";
  if (!STATES.has(state)) throw new Error(`unknown visual state "${state}"; known: ${[...STATES].join(", ")}`);
  if (!existsSync(APP)) throw new Error(`Herdr app binary not found at ${APP}; set HERDR_APP_BIN`);
  const out = resolve(opts.out || join(REPO, "artifacts", "verify-herdr-fleet", "visual", `${state}.png`));
  mkdirSync(dirname(out), { recursive: true });

  // Keep this path short: HC_SESSION sockets have a tight path limit.
  const base = ["/tmp", tmpdir()].find((p) => existsSync(p)) || tmpdir();
  const root = mkdtempSync(join(base, "hfv-"));
  const appHome = join(root, "app");
  const log = join(root, "app.log");
  const env = {
    ...process.env,
    HOME: join(root, "home"),
    XDG_CONFIG_HOME: join(root, "xc"),
    XDG_STATE_HOME: join(root, "xs"),
    XDG_DATA_HOME: join(root, "xd"),
    XDG_CACHE_HOME: join(root, "xk"),
    HERDR_APP_HOME: appHome,
    HC_SESSION: `fv${process.pid}`,
    TMPDIR: root,
  };
  for (const key of ["HOME", "XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_DATA_HOME", "XDG_CACHE_HOME", "TMPDIR"]) {
    mkdirSync(env[key], { recursive: true });
  }
  mkdirSync(join(appHome, "mods"), { recursive: true });
  cpSync(join(REPO, "herdr-fleet", "fleet"), join(appHome, "mods", "fleet"), { recursive: true });
  writeSeedScripts(root);

  let child = null;
  const meta = {
    state,
    out,
    commit: gitCommit(),
    startedAt: new Date().toISOString(),
    isolated: true,
    appHome,
    coreSession: env.HC_SESSION,
    herdrApp: APP,
    node: process.versions.node,
    seeded: state === "overview" ? SEEDS.map(({ space, status, title }) => ({ space, status, title })) : [],
    actions: state === "overview"
      ? ["close welcome", "app.zoom_out twice", "space.new Web worker", "space.new Docs idle", "space.new Blocked blocked", "mod.open fleet", "shot"]
      : ["close welcome", "app.zoom_out twice", "mod.open fleet", "shot"],
    note: "Real isolated Herdr window and real Fleet mod. Own app home, scratch XDG paths and dedicated core session; the person's window is never used.",
  };

  try {
    const fd = openSync(log, "w");
    child = spawn(APP, [], { env, stdio: ["ignore", fd, fd], detached: false });
    waitForSocket(join(appHome, "herdr-app.sock"), child, log);
    await new Promise((r) => setTimeout(r, 800));
    run("herdr-app", ["do", "overlay.close"], env);
    // Leave room for three areas even on the default 1280px display.
    for (let i = 0; i < 2; i++) {
      const zoom = run("herdr-app", ["do", "app.zoom_out"], env);
      if (zoom.status !== 0) throw new Error(`zoom failed: ${zoom.stderr || zoom.stdout}`);
    }
    if (state === "overview") {
      for (let i = 0; i < SEEDS.length; i++) {
        const seed = SEEDS[i];
        const r = run("herdr-app", ["do", "space.new", "--name", seed.space, "--folder", "/tmp", "--argv", JSON.stringify([join(root, `${seed.script}.sh`)]), "--focus", i === 0 ? "true" : "false"], env);
        if (r.status !== 0) throw new Error(`seeding ${seed.space} failed: ${(r.stderr || r.stdout || "").trim()}`);
      }
      // Let the blocked-agent notification clear before it can obscure the footer.
      await new Promise((r) => setTimeout(r, 11000));
    }
    const opened = run("herdr-app", ["do", "mod.open", "--name", "fleet"], env);
    if (opened.status !== 0) throw new Error(`mod.open failed: ${(opened.stderr || opened.stdout || "").trim()}`);
    await new Promise((r) => setTimeout(r, 1800));
    const shot = run("herdr-app", ["shot", out], env);
    if (shot.status !== 0 || !existsSync(out)) throw new Error(`shot failed: ${(shot.stderr || shot.stdout || "").trim()}`);
  } finally {
    if (child && child.exitCode === null) {
      try { child.kill("SIGTERM"); } catch {}
      await new Promise((r) => setTimeout(r, 700));
      if (child.exitCode === null) { try { child.kill("SIGKILL"); } catch {} }
      await new Promise((r) => setTimeout(r, 200));
    }
    run("hc", ["server", "stop"], env);
    meta.finishedAt = new Date().toISOString();
    meta.appPid = child?.pid ?? null;
    writeFileSync(out.replace(/\.png$/i, "") + ".json", JSON.stringify(meta, null, 2) + "\n");
    rmSync(root, { recursive: true, force: true });
  }
  console.log(out);
  console.log(out.replace(/\.png$/i, "") + ".json");
}

const a = args(process.argv.slice(2));
if (a._[0] !== "capture") {
  console.error("usage: visual.mjs capture --state overview|empty --out FILE");
  process.exit(2);
}
try {
  await capture(a);
} catch (e) {
  console.error(`visual capture failed: ${e.message}`);
  process.exit(1);
}
