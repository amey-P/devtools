#!/usr/bin/env node
// Isolated verification driver for herdr-peruse.
// Every run gets its own HERDR_APP_HOME, spool, web port, browser profile and fake Herdr
// terminal boundary. It never talks to the user's live Herdr window or ~/.config/herdr-app.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, existsSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync,
  readlinkSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { createServer as createNetServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT = fileURLToPath(import.meta.url);
const REPO = resolve(dirname(SCRIPT), "..", "..", "..", "..");
const APP_DIR = join(REPO, "herdr-peruse");
const SKILL_DIR = dirname(dirname(SCRIPT));
const EVIDENCE_ROOT = join(REPO, "artifacts", "verify-herdr-peruse", "evidence");
const USER_APP_HOME = join(homedir(), ".config", "herdr-app");

const USAGE = `usage: peruse-verify.mjs --run-id <id> <command> [args]

Isolation / lifecycle:
  launch [--agent pi|none]            install mods into a fresh isolated app home and start its web server
  doctor                              read-only check of the isolated instance (pid, port, health, installed build)
  cleanup                             stop tracked server/clients/browser, remove runtime, keep evidence

Publish real reviews through Peruse's production entry points (fake Herdr boundary on PATH):
  publish plan <file>                 Claude plan hook (plugins/peruse/bin/claude-plan.mjs), waits for a decision
  publish doc <file> [--wait]         peruse.mjs <file> (send mode, or decision mode with --wait)
  publish open <file>                 peruse.mjs open <file> (person file view)
  publish ask <ask.mjs args...>       ask.mjs (quick decision)
  publish ask-hook <spec.json>        Claude AskUserQuestion hook (plugins/peruse/bin/claude-ask.mjs)
  set-agent <pi|none> [--status idle|blocked]   change the fake Herdr terminal the boundary reports

Drive the browser UI (headless Chrome over CDP):
  browser open <path|url>             navigate to the isolated server
  browser click --role <role> --name <name> [--index N]
  browser click --selector <css> [--index N] [--name <name>]
  browser hover --selector <css> [--index N] [--name <name>]
  browser fill --placeholder <text> --value <text>
  browser fill --selector <css> --value <text>
  browser wait --text <text> [--absent] [--timeout MS]
  browser snapshot --path <file>      ARIA tree + URL/title
  browser screenshot --path <file>    PNG screenshot
  browser text                        body innerText
  browser url                         current URL and title

Inspect / collect side effects:
  state [--out <file>]                launch state (never secrets)
  url                                 print the isolated origin URL
  fixture <name>                      copy a skill fixture into the isolated runtime work dir and print its path
  config [install.mjs config args...] run the real settings CLI (bare config shows all settings)
  web-url                             run installed peruse.mjs web against the running server
  inspect <review-id> [--out <file>]  request/decision/sent/cancelled files + hc send log
  hc-log [--out <file>]               everything the fake hc send received
  wait-hc --text <text> [--timeout MS]  wait until the fake hc send log contains text
  client-result <key> [--timeout MS]  wait for a waiting publisher/ask client and print exit + stdout/stderr

Paths: evidence is written under artifacts/verify-herdr-peruse/evidence/<run-id>/ and survives cleanup.
Runtime scratch lives under the OS temp dir and is removed by cleanup.`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") { positional.push(...argv.slice(i)); break; }
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const bools = new Set(["absent", "help", "wait"]);
      if (bools.has(key)) flags[key] = true;
      else {
        if (i + 1 >= argv.length) throw new Error(`missing value for ${a}`);
        flags[key] = argv[++i];
      }
    } else positional.push(a);
  }
  return { positional, flags };
}

function sanitizeRunId(id) {
  if (!id || !/^[A-Za-z0-9._-]+$/.test(id)) {
    throw new Error("--run-id is required and may contain only letters, digits, dot, underscore and hyphen");
  }
  return id;
}

function paths(runId) {
  const runtimeDir = join(tmpdir(), `verify-herdr-peruse-${runId}`);
  return {
    runId,
    runtimeDir,
    stateFile: join(runtimeDir, "state.json"),
    appHome: join(runtimeDir, "app-home"),
    spoolDir: join(runtimeDir, "app-home", "data", "peruse"),
    fakeBin: join(runtimeDir, "bin"),
    fakeConfig: join(runtimeDir, "fake-herdr.json"),
    homeDir: join(runtimeDir, "home"),
    hcLog: join(runtimeDir, "hc-sent.jsonl"),
    clientsDir: join(runtimeDir, "clients"),
    evidenceDir: join(EVIDENCE_ROOT, runId),
    repoRoot: REPO,
    appDir: APP_DIR,
  };
}

function readJson(file, fallback = null) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return fallback; }
}
function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
}
function loadState(runId) {
  const p = paths(runId);
  const state = readJson(p.stateFile);
  if (!state || state.runId !== runId) throw new Error(`no launched instance for run ${runId}; run launch first`);
  return { p, state };
}
function saveState(p, state) { writeJson(p.stateFile, state); }
function fileSha(file) {
  try { return createHash("sha256").update(readFileSync(file)).digest("hex"); } catch { return null; }
}
function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}
function psCommand(pid) {
  const r = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
  return r.status === 0 ? r.stdout.trim() : "";
}
function lsofPids(port) {
  const r = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" });
  if (r.status !== 0) return [];
  return r.stdout.split(/\s+/).map((x) => Number(x)).filter(Boolean);
}
function freePort() {
  return new Promise((res, rej) => {
    const s = createNetServer();
    s.on("error", rej);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
  });
}
async function httpJson(url, opts = {}) {
  const r = await fetch(url, { signal: AbortSignal.timeout(opts.timeout ?? 3000), ...opts });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: r.status, ok: r.ok, json, text, headers: r.headers };
}
function shellQuote(s) { return `'${String(s).replace(/'/g, `'\\''`)}'`; }

function writeFakeShims(p) {
  mkdirSync(p.fakeBin, { recursive: true });
  const herdrApp = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const runtime = ${JSON.stringify(p.runtimeDir)};
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('fake-herdr-app 1.0 verify'); process.exit(0); }
if (args[0] === 'check') { console.log('check ok (verify stub)'); process.exit(0); }
const cfgPath = path.join(runtime, 'fake-herdr.json');
function cfg() {
  try { return JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch { return {}; }
}
if (args[0] === 'ls') {
  const c = cfg();
  const app = c.app === undefined ? 'pi' : c.app;
  const tree = { spaces: [{ id: c.space || 's-verify', name: c.spaceName || 'verify-space', tabs: [{ id: c.tab || 'tb-verify', name: c.tabName || 'verify-tab', terminals: [{ terminal: c.terminal || 't-verify', app: app || null, status: c.status || 'idle', name: 'verify-agent', sub_agents: [] }] }] }] };
  console.log(JSON.stringify(tree));
  process.exit(0);
}
if (args[0] === 'do') {
  const cmd = args[1] || '';
  if (cmd === 'mod.open') {
    const home = process.env.HERDR_APP_HOME;
    if (home) {
      const queue = path.join(home, 'data', 'peruse', '.float');
      let ids = [];
      try { ids = fs.readdirSync(queue); } catch {}
      for (const id of ids) {
        const dir = path.join(home, 'data', 'peruse', id);
        try {
          fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ overlay: 'verify-overlay' }));
          fs.rmSync(path.join(queue, id), { force: true });
        } catch {}
      }
    }
    console.log(JSON.stringify({ ok: true }));
    process.exit(0);
  }
  console.log(JSON.stringify({ ok: true, pane: 'verify-pane', tab: cfg().tab || 'tb-verify' }));
  process.exit(0);
}
console.log(JSON.stringify({ ok: true, stub: true }));
`;
  const hc = `#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const runtime = ${JSON.stringify(p.runtimeDir)};
const args = process.argv.slice(2);
if (args[0] === '--version') { console.log('hc verify stub'); process.exit(0); }
if (args[0] === 'send') {
  const rec = { at: Date.now(), to: args[1] || null, text: args.slice(2).join(' ') };
  fs.appendFileSync(path.join(runtime, 'hc-sent.jsonl'), JSON.stringify(rec) + '\\n');
  process.exit(0);
}
console.log(JSON.stringify({ ok: true, stub: true }));
`;
  const runner = `import { spawn } from 'node:child_process';
import { closeSync, mkdirSync, openSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const [outDir, stdinPath, cmd, ...args] = process.argv.slice(2);
mkdirSync(outDir, { recursive: true });
const inFd = stdinPath && stdinPath !== '-' ? openSync(stdinPath, 'r') : 'ignore';
const outFd = openSync(join(outDir, 'stdout'), 'a');
const errFd = openSync(join(outDir, 'stderr'), 'a');
let child;
try {
  child = spawn(cmd, args, { stdio: [inFd, outFd, errFd], env: process.env });
} catch (e) {
  writeFileSync(join(outDir, 'exit.json'), JSON.stringify({ error: e.message, at: Date.now() }));
  process.exit(0);
}
child.on('error', (e) => { writeFileSync(join(outDir, 'exit.json'), JSON.stringify({ error: e.message, at: Date.now() })); process.exit(0); });
child.on('exit', (code, signal) => { writeFileSync(join(outDir, 'exit.json'), JSON.stringify({ code, signal, at: Date.now() })); process.exit(0); });
`;
  writeFileSync(join(p.fakeBin, "herdr-app"), herdrApp);
  writeFileSync(join(p.fakeBin, "hc"), hc);
  writeFileSync(join(p.runtimeDir, "run-client.mjs"), runner);
  chmodSync(join(p.fakeBin, "herdr-app"), 0o755);
  chmodSync(join(p.fakeBin, "hc"), 0o755);
}

function childEnv(p, state) {
  const base = { ...process.env };
  // Ensure the verification boundary and isolated home always win over the caller's environment.
  base.PATH = `${p.fakeBin}:${base.PATH ?? ""}`;
  // Fake HOME keeps bridge helpers (sendLater looks in ~/.local/bin/hc) away from the real user's hc.
  base.HOME = p.homeDir;
  base.HERDR_APP_HOME = p.appHome;
  base.HC_TERMINAL_ID = state.fake.terminal;
  base.VERIFY_HERDR_RUNTIME = p.runtimeDir;
  delete base.HERDR_PERUSE_PLACE;
  delete base.HERDR_REVIEW_PLACE;
  delete base.PERUSE_WEB_PORT;
  delete base.PERUSE_WEB_GRACE_MS;
  return base;
}

function writeFakeConfig(p, cfg) { writeJson(p.fakeConfig, cfg); }
function defaultFakeConfig() {
  return { terminal: "t-verify", app: "pi", status: "idle", space: "s-verify", spaceName: "verify-space", tab: "tb-verify", tabName: "verify-tab" };
}

async function launch(runId, flags) {
  const p = paths(runId);
  if (existsSync(p.stateFile)) {
    const old = readJson(p.stateFile);
    if (old && pidAlive(old.serverPid)) throw new Error(`run ${runId} is already launched (pid ${old.serverPid}); use doctor or a new run-id`);
  }
  if (existsSync(p.runtimeDir)) rmSync(p.runtimeDir, { recursive: true, force: true });
  if (p.appHome === USER_APP_HOME || p.appHome === resolve(USER_APP_HOME)) throw new Error("refusing to use the user's live Herdr app home");
  mkdirSync(p.runtimeDir, { recursive: true });
  mkdirSync(p.evidenceDir, { recursive: true });
  mkdirSync(p.clientsDir, { recursive: true });
  mkdirSync(p.homeDir, { recursive: true });
  mkdirSync(join(p.appHome, "data", "peruse"), { recursive: true });
  writeFakeShims(p);
  const fake = defaultFakeConfig();
  if (flags.agent === "none") fake.app = null;
  writeFakeConfig(p, fake);

  const state = {
    runId, repoRoot: REPO, runtimeDir: p.runtimeDir, appHome: p.appHome, spoolDir: p.spoolDir,
    evidenceDir: p.evidenceDir, fakeBin: p.fakeBin, fake, port: null, origin: null, serverPid: null,
    serverScript: null, launchedAt: Date.now(), clients: {}, chrome: null, installLog: [], config: null,
  };
  saveState(p, state);

  const env = childEnv(p, state);
  env.PATH = `${p.fakeBin}:${process.env.PATH ?? ""}`;
  // Install the repo's mods into the isolated app home (real installer path).
  const install = spawnSync(process.execPath, [join(APP_DIR, "install.mjs"), "install"], { env, encoding: "utf8", cwd: REPO });
  state.installLog.push({ step: "install", code: install.status, stdout: install.stdout, stderr: install.stderr });
  if (install.status !== 0) {
    saveState(p, state);
    throw new Error(`isolated install failed (${install.status}): ${(install.stderr || install.stdout).trim()}`);
  }
  const port = await freePort();
  const cfgRes = spawnSync(process.execPath, [join(APP_DIR, "install.mjs"), "config", "web.port", String(port)], { env, encoding: "utf8", cwd: REPO });
  state.installLog.push({ step: "config", code: cfgRes.status, stdout: cfgRes.stdout, stderr: cfgRes.stderr });
  if (cfgRes.status !== 0) {
    saveState(p, state);
    throw new Error(`isolated config failed: ${(cfgRes.stderr || cfgRes.stdout).trim()}`);
  }
  const serveScript = join(p.appHome, "mods", "peruse", "bin", "serve.mjs");
  if (!existsSync(serveScript)) {
    saveState(p, state);
    throw new Error(`installed web server missing at ${serveScript}`);
  }
  const logOut = join(p.runtimeDir, "server.out.log");
  const logErr = join(p.runtimeDir, "server.err.log");
  const outFd = openSync(logOut, "a");
  const errFd = openSync(logErr, "a");
  const serverEnv = {
    ...env,
    HERDR_APP_HOME: p.appHome,
    PERUSE_WEB_PORT: String(port),
    PERUSE_WEB_GRACE_MS: "86400000",
    PERUSE_WEB_VERBOSE: "1",
  };
  const server = spawn(process.execPath, [serveScript], { env: serverEnv, detached: true, stdio: ["ignore", outFd, errFd], cwd: REPO });
  closeSync(outFd); closeSync(errFd);
  server.unref();
  state.port = port;
  state.origin = `http://127.0.0.1:${port}`;
  state.serverPid = server.pid;
  state.serverScript = serveScript;
  saveState(p, state);

  let health = null;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await httpJson(`${state.origin}/api/health`, { timeout: 500 });
      if (r.ok && r.json?.ok && r.json?.app === "peruse") { health = r.json; break; }
    } catch {}
    if (!pidAlive(state.serverPid)) break;
    await sleep(100);
  }
  const launchText = [
    `run-id: ${runId}`,
    `repo: ${REPO}`,
    `isolated HERDR_APP_HOME: ${p.appHome}`,
    `spool: ${p.spoolDir}`,
    `server: pid ${state.serverPid} ${serveScript}`,
    `port: ${port} origin: ${state.origin}`,
    `health: ${JSON.stringify(health)}`,
    `fake Herdr boundary: ${p.fakeBin} (terminal ${face(state)})`,
    `install exit: ${install.status}`,
    `config exit: ${cfgRes.status}`,
    `server stdout: ${join(p.runtimeDir, "server.out.log")}`,
    `server stderr: ${join(p.runtimeDir, "server.err.log")}`,
    `evidence: ${p.evidenceDir}`,
  ].join("\n") + "\n";
  writeFileSync(join(p.evidenceDir, "launch.txt"), launchText);
  saveState(p, state);
  if (!health) {
    const err = existsSync(logErr) ? readFileSync(logErr, "utf8") : "";
    throw new Error(`isolated server did not become healthy on ${state.origin}: ${err.trim()}`);
  }
  console.log(`launched run=${runId} origin=${state.origin} pid=${state.serverPid} home=${p.appHome} evidence=${p.evidenceDir}`);
}

function face(state) {
  return `${state.fake.terminal} app=${state.fake.app === null ? "none" : state.fake.app} status=${state.fake.status}`;
}

async function doctor(runId) {
  const p = paths(runId);
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: String(detail ?? "") });
  const state = readJson(p.stateFile);
  add("state file", !!state && state.runId === runId, p.stateFile);
  if (!state) { printDoctor(checks); process.exit(1); }
  const resolvedHome = resolve(state.appHome || "");
  const realRuntime = resolve(p.runtimeDir);
  add("isolated app home", resolvedHome !== resolve(USER_APP_HOME) && resolvedHome.startsWith(realRuntime + sep), resolvedHome);
  add("isolated spool", resolve(state.spoolDir || "").startsWith(realRuntime + sep), state.spoolDir);
  add("evidence dir", existsSync(state.evidenceDir || p.evidenceDir), state.evidenceDir || p.evidenceDir);
  const cmdline = state.serverPid ? psCommand(state.serverPid) : "";
  add("server pid alive and ours", state.serverPid && pidAlive(state.serverPid) && cmdline.includes(join(state.appHome, "mods", "peruse", "bin", "serve.mjs")), `pid=${state.serverPid} cmd=${cmdline}`);
  const owners = state.port ? lsofPids(state.port) : [];
  add("port owned by our server", owners.includes(state.serverPid), `port=${state.port} listeners=${owners.join(",") || "none"}`);
  const statusRun = spawnSync(process.execPath, [join(APP_DIR, "install.mjs"), "status"], {
    env: { ...process.env, HERDR_APP_HOME: state.appHome, PATH: `${state.fakeBin}:${process.env.PATH ?? ""}` },
    encoding: "utf8", cwd: REPO,
  });
  add("installed copy current", statusRun.status === 0, statusRun.status === 0
    ? statusRun.stdout.trim().split("\n").join(" | ")
    : `${statusRun.stdout.trim()} ${statusRun.stderr.trim()}`.trim());
  add("config port matches", readJson(join(state.appHome, "data", "peruse", "config.json"))?.web?.port === state.port, JSON.stringify(readJson(join(state.appHome, "data", "peruse", "config.json"))?.web));
  add("fake boundary shims", existsSync(join(state.fakeBin, "herdr-app")) && existsSync(join(state.fakeBin, "hc")), state.fakeBin);
  let health = null;
  if (state.origin) {
    try { health = await httpJson(`${state.origin}/api/health`, { timeout: 2000 }); } catch (e) { health = { ok: false, json: null, text: e?.message ?? "error" }; }
  }
  add("web health", health?.ok && health.json?.app === "peruse", health ? JSON.stringify(health.json) : "no origin");
  printDoctor(checks);
  process.exit(checks.every((c) => c.ok) ? 0 : 1);
}


function printDoctor(checks) {
  for (const c of checks) console.log(`${c.ok ? "OK  " : "FAIL"} ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);
  const bad = checks.filter((c) => !c.ok).length;
  console.log(bad ? `doctor: FAIL (${bad} check${bad === 1 ? "" : "s"})` : `doctor: ok (${checks.length} checks)`);
}

function setAgent(runId, positional, flags) {
  const p = paths(runId);
  const { state } = loadState(runId);
  const which = positional[1];
  if (which !== "pi" && which !== "none") throw new Error("set-agent expects pi or none");
  state.fake.app = which === "pi" ? "pi" : null;
  if (flags.status) state.fake.status = flags.status;
  writeFakeConfig(p, state.fake);
  saveState(p, state);
  console.log(`fake Herdr terminal: ${face(state)}`);
}

function spoolIds(spoolDir) {
  try {
    return readdirSync(spoolDir).filter((id) => /^(rv|pr)-/.test(id) && existsSync(join(spoolDir, id, "request.json")));
  } catch { return []; }
}

async function waitForNewReview(p, before, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const ids = spoolIds(p.spoolDir).filter((id) => !before.has(id));
    if (ids.length) {
      // Newest created wins if a replacement happened.
      let best = null;
      for (const id of ids) {
        const req = readJson(join(p.spoolDir, id, "request.json"));
        if (req && (!best || req.created > best.created)) best = { id, created: req.created };
      }
      if (best) return best.id;
    }
    await sleep(100);
  }
  throw new Error("no new review appeared in the isolated spool");
}

async function runBlockingClient(p, state, key, cmd, args, stdinText = null) {
  const dir = join(p.clientsDir, key);
  mkdirSync(dir, { recursive: true });
  const stdinPath = join(dir, "stdin.json");
  writeFileSync(stdinPath, stdinText ?? "");
  const env = childEnv(p, state);
  const child = spawn(process.execPath, [join(p.runtimeDir, "run-client.mjs"), dir, stdinText === null ? "-" : stdinPath, cmd, ...args], {
    env, cwd: REPO, detached: true, stdio: "ignore",
  });
  child.unref();
  state.clients[key] = { pid: child.pid, dir, cmd, args, startedAt: Date.now() };
  saveState(p, state);
  return { pid: child.pid, dir };
}

function readClient(dir) {
  const exit = readJson(join(dir, "exit.json"));
  let stdout = ""; let stderr = "";
  try { stdout = readFileSync(join(dir, "stdout"), "utf8"); } catch {}
  try { stderr = readFileSync(join(dir, "stderr"), "utf8"); } catch {}
  return { exit, stdout, stderr };
}

async function publishAskRaw(runId, askArgs) {
  const p = paths(runId);
  const { state } = loadState(runId);
  const installed = join(p.appHome, "mods", "peruse", "bin");
  if (!askArgs.length) throw new Error("publish ask needs ask.mjs arguments");
  const before = new Set(spoolIds(p.spoolDir));
  const key = `ask-${Object.keys(state.clients).filter((k) => k.startsWith("ask-")).length + 1}`;
  await runBlockingClient(p, state, key, process.execPath, [join(installed, "ask.mjs"), ...askArgs]);
  let id;
  try {
    id = await waitForNewReview(p, before, 10000);
  } catch (e) {
    const r = readClient(join(p.clientsDir, key));
    if (r.exit || r.stderr) throw new Error(`${e.message}; client ${key}: ${JSON.stringify(r)}`);
    throw e;
  }
  console.log(`review=${id} client=${key}`);
}

async function publish(runId, positional, flags) {
  const p = paths(runId);
  const { state } = loadState(runId);
  const sub = positional[1];
  if (!sub) throw new Error("publish needs: plan|doc|open|ask");
  const installed = join(p.appHome, "mods", "peruse", "bin");
  const before = new Set(spoolIds(p.spoolDir));
  let key = null;
  let blocking = false;
  let syncResult = null;

  if (sub === "plan") {
    const file = positional[2];
    if (!file) throw new Error("publish plan needs a markdown file");
    const abs = isAbsolute(file) ? file : resolve(REPO, file);
    const content = readFileSync(abs, "utf8");
    key = `plan-${Object.keys(state.clients).filter((k) => k.startsWith("plan-")).length + 1}`;
    const payload = JSON.stringify({ tool_input: { plan: content, planFilePath: abs }, cwd: join(p.runtimeDir, "work"), session_id: `verify-${runId}` });
    mkdirSync(join(p.runtimeDir, "work"), { recursive: true });
    await runBlockingClient(p, state, key, process.execPath, [join(REPO, "plugins", "peruse", "bin", "claude-plan.mjs")], payload);
    blocking = true;
  } else if (sub === "doc") {
    const file = positional[2];
    if (!file) throw new Error("publish doc needs a markdown file");
    const abs = isAbsolute(file) ? file : resolve(REPO, file);
    const args = [join(installed, "peruse.mjs"), abs];
    if (flags.wait) {
      args.push("--wait");
      key = `doc-${Object.keys(state.clients).filter((k) => k.startsWith("doc-")).length + 1}`;
      await runBlockingClient(p, state, key, process.execPath, args);
      blocking = true;
    } else {
      syncResult = spawnSync(process.execPath, args, { cwd: REPO, env: childEnv(p, state), encoding: "utf8" });
    }
  } else if (sub === "open") {
    const file = positional[2];
    if (!file) throw new Error("publish open needs a file");
    const abs = isAbsolute(file) ? file : resolve(REPO, file);
    syncResult = spawnSync(process.execPath, [join(installed, "peruse.mjs"), "open", abs], { cwd: REPO, env: childEnv(p, state), encoding: "utf8" });
  } else if (sub === "ask") {
    const askArgs = positional.slice(2);
    if (!askArgs.length) throw new Error("publish ask needs ask.mjs arguments");
    key = `ask-${Object.keys(state.clients).filter((k) => k.startsWith("ask-")).length + 1}`;
    await runBlockingClient(p, state, key, process.execPath, [join(installed, "ask.mjs"), ...askArgs]);
    blocking = true;
  } else if (sub === "ask-hook") {
    const file = positional[2];
    if (!file) throw new Error("publish ask-hook needs a questions spec JSON file");
    const abs = isAbsolute(file) ? file : resolve(REPO, file);
    const spec = JSON.parse(readFileSync(abs, "utf8"));
    const questions = Array.isArray(spec) ? spec : spec.questions;
    if (!Array.isArray(questions) || !questions.length) throw new Error("ask-hook spec needs questions");
    key = `askhook-${Object.keys(state.clients).filter((k) => k.startsWith("askhook-")).length + 1}`;
    const payload = JSON.stringify({ tool_input: { questions }, cwd: join(p.runtimeDir, "work"), session_id: `verify-ask-${runId}` });
    mkdirSync(join(p.runtimeDir, "work"), { recursive: true });
    await runBlockingClient(p, state, key, process.execPath, [join(REPO, "plugins", "peruse", "bin", "claude-ask.mjs")], payload);
    blocking = true;
  } else {
    throw new Error(`unknown publish target ${sub}`);
  }

  let id;
  try {
    id = await waitForNewReview(p, before, blocking ? 10000 : 5000);
  } catch (e) {
    if (syncResult) throw new Error(`${e.message}; client exit=${syncResult.status} stdout=${syncResult.stdout.trim()} stderr=${syncResult.stderr.trim()}`);
    if (key) { const r = readClient(join(p.clientsDir, key)); if (r.exit || r.stderr) throw new Error(`${e.message}; client ${key}: ${JSON.stringify(r)}`); }
    throw e;
  }
  if (syncResult && syncResult.status !== 0) throw new Error(`publisher failed exit=${syncResult.status}: ${(syncResult.stderr || syncResult.stdout).trim()}`);
  if (syncResult) writeFileSync(join(p.evidenceDir, `publish-${id}.txt`), `command: ${sub} ${positional.slice(2).join(" ")}\nexit: ${syncResult.status}\nstdout: ${syncResult.stdout}\nstderr: ${syncResult.stderr}\n`);
  console.log(blocking ? `review=${id} client=${key}` : `review=${id}`);
}

async function clientResult(runId, positional, flags) {
  const { state } = loadState(runId);
  const key = positional[1];
  if (!key || !state.clients[key]) throw new Error(`unknown client key ${key}; known: ${Object.keys(state.clients).join(", ")}`);
  const dir = state.clients[key].dir;
  const timeout = Number(flags.timeout ?? 15000);
  const deadline = Date.now() + timeout;
  let result = readClient(dir);
  while (!result.exit && Date.now() < deadline) { await sleep(100); result = readClient(dir); }
  const pending = !result.exit;
  const out = pending
    ? { key, pending: true, stdout: result.stdout, stderr: result.stderr }
    : { key, exit: result.exit, stdout: result.stdout, stderr: result.stderr };
  if (flags.out) {
    const outPath = isAbsolute(flags.out) ? flags.out : resolve(REPO, flags.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, JSON.stringify(out, null, 2) + "\n");
  }
  console.log(JSON.stringify(out));
  if (pending) process.exit(2);
}

function configCli(runId, args) {
  const p = paths(runId);
  const { state } = loadState(runId);
  const r = spawnSync(process.execPath, [join(APP_DIR, "install.mjs"), "config", ...args], { env: childEnv(p, state), cwd: REPO, encoding: "utf8" });
  process.stdout.write(r.stdout || "");
  process.stderr.write(r.stderr || "");
  process.exit(r.status ?? 1);
}

function webUrl(runId) {
  const p = paths(runId);
  const { state } = loadState(runId);
  const r = spawnSync(process.execPath, [join(p.appHome, "mods", "peruse", "bin", "peruse.mjs"), "web"], { env: childEnv(p, state), cwd: REPO, encoding: "utf8", timeout: 8000 });
  if (r.status !== 0) throw new Error(`peruse web failed exit=${r.status}: ${(r.stderr || r.stdout).trim()}`);
  const url = r.stdout.trim();
  if (url !== `${state.origin}/`) throw new Error(`peruse web printed ${JSON.stringify(url)}, expected ${state.origin}/`);
  console.log(url);
}

function copyFixture(runId, name) {
  const p = paths(runId);
  loadState(runId);
  if (!name || name.includes("/") || name.includes("..")) throw new Error("fixture expects a fixture file name");
  const src = join(SKILL_DIR, "fixtures", name);
  if (!existsSync(src)) throw new Error(`no fixture ${name}; available: ${readdirSync(join(SKILL_DIR, "fixtures")).join(", ")}`);
  const work = join(p.runtimeDir, "work");
  mkdirSync(work, { recursive: true });
  const dest = join(work, name);
  writeFileSync(dest, readFileSync(src));
  // Also remove an old notes file beside a reused fixture name so every run starts clean.
  try { rmSync(`${dest}.notes.md`, { force: true }); } catch {}
  console.log(dest);
}

function printUrl(runId) {
  const { state } = loadState(runId);
  console.log(`${state.origin}/`);
}

function inspectReview(runId, id, flags) {
  const p = paths(runId);
  const { state } = loadState(runId);
  if (!/^(rv|pr)-[a-z0-9-]+$/.test(id)) throw new Error("invalid review id");
  const dir = join(p.spoolDir, id);
  if (!existsSync(dir)) throw new Error(`no review ${id} in ${p.spoolDir}`);
  const rawReq = readJson(join(dir, "request.json"));
  let request = rawReq;
  if (rawReq) {
    const { content, plan, ...summary } = rawReq;
    request = { ...summary, contentLength: (content ?? plan ?? "").length };
  }
  const decision = readJson(join(dir, "decision.json"));
  const sent = readJson(join(dir, "sent.json"));
  let cancelled = null;
  try { cancelled = readFileSync(join(dir, "cancelled"), "utf8"); } catch {}
  const files = readdirSync(dir).sort();
  const hcSent = [];
  try {
    for (const line of readFileSync(p.hcLog, "utf8").split("\n").filter(Boolean)) {
      try { hcSent.push(JSON.parse(line)); } catch {}
    }
  } catch {}
  const notesFile = sent?.savedTo && existsSync(sent.savedTo) ? { path: sent.savedTo, content: readFileSync(sent.savedTo, "utf8") } : null;
  const out = { id, dir, files, request, decision, sent, cancelled, hcSent, notesFile, evidenceDir: state.evidenceDir };
  const text = JSON.stringify(out, null, 2) + "\n";
  if (flags.out) {
    const outPath = isAbsolute(flags.out) ? flags.out : resolve(REPO, flags.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, text);
    console.log(outPath);
  } else process.stdout.write(text);
}

function hcLog(runId, flags) {
  const p = paths(runId);
  loadState(runId);
  let lines = [];
  try { lines = readFileSync(p.hcLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch {}
  const text = JSON.stringify(lines, null, 2) + "\n";
  if (flags.out) {
    const outPath = isAbsolute(flags.out) ? flags.out : resolve(REPO, flags.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, text);
    console.log(outPath);
  } else process.stdout.write(text);
}

async function waitHc(runId, flags) {
  const p = paths(runId);
  loadState(runId);
  if (!flags.text) throw new Error("wait-hc needs --text");
  const timeout = Number(flags.timeout ?? 6000);
  const deadline = Date.now() + timeout;
  let last = [];
  while (Date.now() < deadline) {
    try {
      last = readFileSync(p.hcLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    } catch { last = []; }
    if (last.some((r) => String(r.text ?? "").includes(flags.text))) {
      console.log(JSON.stringify(last.filter((r) => String(r.text ?? "").includes(flags.text)), null, 2));
      return;
    }
    await sleep(100);
  }
  throw new Error(`wait-hc timed out after ${timeout}ms; entries=${JSON.stringify(last)}`);
}

// ---- browser (headless Chrome + CDP) ---------------------------------------------------------------------

function findChrome() {
  const candidates = [
    process.env.CHROME_BIN,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
  ].filter(Boolean);
  for (const c of candidates) { if (existsSync(c)) return c; }
  for (const name of ["google-chrome", "chromium", "chromium-browser"]) {
    const r = spawnSync("which", [name], { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  throw new Error("Chrome/Chromium not found; set CHROME_BIN to a headless-capable browser");
}

class CDP {
  constructor(url) {
    this.url = url; this.ws = null; this.seq = 0; this.pending = new Map(); this.close = null;
  }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((res, rej) => {
      const t = setTimeout(() => rej(new Error("CDP websocket connect timeout")), 5000);
      this.ws.addEventListener("open", () => { clearTimeout(t); res(); }, { once: true });
      this.ws.addEventListener("error", (e) => { clearTimeout(t); rej(new Error(`CDP websocket error: ${e?.message ?? "error"}`)); }, { once: true });
    });
    this.ws.addEventListener("message", (ev) => {
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`${msg.error.message ?? "CDP error"}${msg.error.data ? `: ${msg.error.data}` : ""}`));
        else resolve(msg.result ?? {});
        return;
      }
      if (msg.method === "Page.javascriptDialogOpening") {
        this.send("Page.handleJavaScriptDialog", { accept: true }, msg.sessionId).catch(() => {});
      }
    });
  }
  send(method, params = {}, sessionId = undefined) {
    const id = ++this.seq;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.ws.send(JSON.stringify(payload)); } catch (e) { this.pending.delete(id); reject(e); }
    });
  }
  end() { try { this.ws?.close(); } catch {} }
}

async function ensureChrome(p, state) {
  if (state.chrome?.pid && pidAlive(state.chrome.pid) && state.chrome.ws) {
    try {
      const ver = await httpJson(`http://127.0.0.1:${state.chrome.debugPort}/json/version`, { timeout: 1000 });
      if (ver.ok && ver.json?.webSocketDebuggerUrl) { state.chrome.ws = ver.json.webSocketDebuggerUrl; return state.chrome; }
    } catch {}
    // dead but pid still around: fall through and start a new one after killing the tracked group
    try { process.kill(-state.chrome.pid, "SIGKILL"); } catch {}
    state.chrome = null;
  }
  const chromeBin = findChrome();
  const debugPort = await freePort();
  const profile = join(p.runtimeDir, "chrome-profile");
  mkdirSync(profile, { recursive: true });
  const logOut = join(p.runtimeDir, "chrome.out.log");
  const logErr = join(p.runtimeDir, "chrome.err.log");
  const outFd = openSync(logOut, "a"); const errFd = openSync(logErr, "a");
  const args = [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-background-networking", "--disable-component-update", "--disable-sync", "--mute-audio",
    `--user-data-dir=${profile}`, `--remote-debugging-port=${debugPort}`, "--remote-allow-origins=*",
    "about:blank",
  ];
  const cp = spawn(chromeBin, args, { detached: true, stdio: ["ignore", outFd, errFd] });
  closeSync(outFd); closeSync(errFd);
  cp.unref();
  let ws = null;
  for (let i = 0; i < 100; i++) {
    try {
      const ver = await httpJson(`http://127.0.0.1:${debugPort}/json/version`, { timeout: 500 });
      if (ver.ok && ver.json?.webSocketDebuggerUrl) { ws = ver.json.webSocketDebuggerUrl; break; }
    } catch {}
    if (!pidAlive(cp.pid)) break;
    await sleep(100);
  }
  if (!ws) {
    try { process.kill(-cp.pid, "SIGKILL"); } catch {}
    throw new Error(`headless Chrome did not start; see ${logErr}`);
  }
  state.chrome = { pid: cp.pid, debugPort, ws, profile };
  saveState(p, state);
  return state.chrome;
}

async function cdpSession(p, state) {
  const chrome = await ensureChrome(p, state);
  const cdp = new CDP(chrome.ws);
  await cdp.connect();
  if (!state.chrome.targetId) {
    const t = await cdp.send("Target.createTarget", { url: "about:blank" });
    state.chrome.targetId = t.targetId;
    saveState(p, state);
  }
  let sessionId;
  try {
    const a = await cdp.send("Target.attachToTarget", { targetId: state.chrome.targetId, flatten: true });
    sessionId = a.sessionId;
  } catch {
    const t = await cdp.send("Target.createTarget", { url: "about:blank" });
    state.chrome.targetId = t.targetId;
    saveState(p, state);
    const a = await cdp.send("Target.attachToTarget", { targetId: state.chrome.targetId, flatten: true });
    sessionId = a.sessionId;
  }
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }, sessionId);
  return { cdp, sessionId };
}

async function evalIn(cdp, sid, expression) {
  const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sid);
  if (r.exceptionDetails) throw new Error(`page error: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ""}`);
  return r.result?.value;
}

async function waitForPage(p, cdp, sid, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const ready = await evalIn(cdp, sid, `(() => {
        const a = document.getElementById('app');
        const t = a ? a.innerText.trim() : '';
        return document.readyState === 'complete' && t.length > 0 && !t.includes('Loading…');
      })()`);
      if (ready) return;
    } catch {}
    await sleep(80);
  }
  throw new Error("page did not finish rendering");
}

async function browserCommand(runId, positional, flags) {
  const p = paths(runId);
  const { state } = loadState(runId);
  const action = positional[1];
  if (!action) throw new Error("browser needs an action (open, click, fill, wait, snapshot, screenshot, text, url)");
  const { cdp, sessionId: sid } = await cdpSession(p, state);
  try {
    if (action === "open") {
      let target = positional[2];
      if (!target) throw new Error("browser open needs a path or url");
      if (!/^https?:\/\//.test(target)) target = state.origin + (target.startsWith("/") ? target : `/${target}`);
      const nav = await cdp.send("Page.navigate", { url: target }, sid);
      if (nav.errorText) throw new Error(`navigation failed: ${nav.errorText}`);
      await waitForPage(p, cdp, sid);
      const info = await evalIn(cdp, sid, `({url: location.href, title: document.title})`);
      console.log(`opened ${info.url} (${info.title})`);
    } else if (action === "hover") {
      const rect = await evalIn(cdp, sid, `(() => {
        const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
        const selector = ${JSON.stringify(flags.selector ?? null)};
        const name = ${JSON.stringify(flags.name ?? null)};
        const index = ${Number(flags.index ?? 0)};
        let els = selector ? [...document.querySelectorAll(selector)] : [...document.querySelectorAll('button,[role=button],a')];
        if (name != null) els = els.filter((el) => norm(el.getAttribute?.('aria-label') || el.getAttribute?.('title') || el.innerText || '').includes(norm(name)));
        const el = els[index];
        if (!el) return { ok: false, count: els.length };
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        const r = el.getBoundingClientRect();
        return { ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName };
      })()`);
      if (!rect?.ok) throw new Error(`hover failed: no target (${JSON.stringify(rect)})`);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: rect.x, y: rect.y, button: "none", buttons: 0 }, sid);
      await sleep(120);
      console.log(`hovered ${rect.tag} at ${Math.round(rect.x)},${Math.round(rect.y)}`);
    } else if (action === "click") {
      const expr = `(() => {
        const norm = (s) => String(s ?? '').replace(/\\s+/g, ' ').trim();
        const role = ${JSON.stringify(flags.role ?? null)};
        const name = ${JSON.stringify(flags.name ?? null)};
        const selector = ${JSON.stringify(flags.selector ?? null)};
        const index = ${Number(flags.index ?? 0)};
        let els = [];
        if (selector) els = [...document.querySelectorAll(selector)];
        else {
          const sel = role === 'link' ? 'a' : role === 'button' ? 'button,[role=button]' : role === 'textbox' ? 'textarea,input' : role === 'option' ? '.opt' : role === 'heading' ? 'h1,h2,h3,h4,h5,h6' : '*';
          els = [...document.querySelectorAll(sel)];
        }
        const accName = (el) => norm(el.getAttribute?.('aria-label') || el.getAttribute?.('title') || el.innerText || el.value || '');
        const visible = (el) => {
          const cs = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05 && cs.pointerEvents !== 'none' && r.width > 0 && r.height > 0;
        };
        if (name != null) {
          const target = norm(name);
          const vis = els.filter(visible);
          let matching = vis.filter((el) => accName(el) === target);
          if (!matching.length) matching = vis.filter((el) => accName(el).includes(target));
          if (!matching.length) return { ok: false, reason: 'no visible element matched name', available: vis.slice(0, 40).map((el) => ({ tag: el.tagName, text: accName(el).slice(0, 80) })), hiddenMatches: els.filter((el) => accName(el).includes(target)).length };
          els = matching;
        }
        const el = els[index];
        if (!el) return { ok: false, reason: 'index out of range', count: els.length };
        el.scrollIntoView({ block: 'center', inline: 'nearest' });
        el.click();
        return { ok: true, tag: el.tagName, text: accName(el).slice(0, 100) };
      })()`;
      const r = await evalIn(cdp, sid, expr);
      if (!r?.ok) throw new Error(`click failed: ${JSON.stringify(r)}`);
      console.log(`clicked ${r.tag} "${r.text}"`);
    } else if (action === "fill") {
      const expr = `(() => {
        const norm = (s) => String(s ?? '').replace(/\\s+/g, ' ').trim();
        const placeholder = ${JSON.stringify(flags.placeholder ?? null)};
        const selector = ${JSON.stringify(flags.selector ?? null)};
        const value = ${JSON.stringify(String(flags.value ?? ""))};
        let el = null;
        if (selector) el = document.querySelector(selector);
        else {
          const all = [...document.querySelectorAll('textarea,input')];
          el = all.find((e) => norm(e.placeholder) === norm(placeholder)) || all.find((e) => norm(e.placeholder).includes(norm(placeholder)));
        }
        if (!el) return { ok: false, reason: 'no input matched', placeholders: [...document.querySelectorAll('textarea,input')].map((e) => e.placeholder) };
        el.focus();
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
        setter.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, tag: el.tagName, value: el.value };
      })()`;
      const r = await evalIn(cdp, sid, expr);
      if (!r?.ok) throw new Error(`fill failed: ${JSON.stringify(r)}`);
      console.log(`filled ${r.tag}`);
    } else if (action === "wait") {
      const timeout = Number(flags.timeout ?? 10000);
      const deadline = Date.now() + timeout;
      let last = "";
      let ok = false;
      while (Date.now() < deadline) {
        const text = await evalIn(cdp, sid, `document.body ? document.body.innerText : ''`);
        last = text;
        if (flags.selector) {
          const found = await evalIn(cdp, sid, `!!document.querySelector(${JSON.stringify(flags.selector)})`);
          ok = flags.absent ? !found : found;
        } else {
          const has = text.includes(String(flags.text ?? ""));
          ok = flags.absent ? !has : has;
        }
        if (ok) break;
        await sleep(100);
      }
      if (!ok) throw new Error(`wait timed out after ${timeout}ms; body text tail: ${last.slice(-500)}`);
      console.log("wait: ok");
    } else if (action === "snapshot") {
      const meta = await evalIn(cdp, sid, `({url: location.href, title: document.title})`);
      await cdp.send("Accessibility.enable", {}, sid);
      const tree = await cdp.send("Accessibility.getFullAXTree", {}, sid);
      const lines = [`url: ${meta.url}`, `title: ${meta.title}`, "---"];
      const AX_STATE = new Set(["disabled", "checked", "selected", "pressed", "expanded", "required", "readonly", "invalid"]);
      for (const n of tree.nodes ?? []) {
        if (n.ignored) continue;
        const role = n.role?.value ?? "";
        const name = n.name?.value ?? "";
        const value = n.value?.value ?? "";
        if (!name && !value && !["button", "heading", "link", "textbox", "checkbox", "radio"].includes(role)) continue;
        if (role === "InlineTextBox") continue;
        const states = (n.properties ?? [])
          .filter((pr) => AX_STATE.has(pr.name))
          .map((pr) => ({ prop: pr.name, v: pr.value?.value }))
          .filter(({ v }) => v === true || (typeof v === "string" && v !== "" && v !== "false"))
          .map(({ prop, v }) => (v === true || v === "true" ? prop : `${prop}=${JSON.stringify(v)}`));
        const valueText = value ? ` value=${JSON.stringify(value)}` : "";
        const stateText = states.length ? ` [${states.join(", ")}]` : "";
        lines.push(`${role}${name ? ` ${JSON.stringify(name)}` : ""}${valueText}${stateText}`);
      }
      const textOut = lines.join("\n") + "\n";
      if (flags.path) {
        const outPath = isAbsolute(flags.path) ? flags.path : resolve(REPO, flags.path);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, textOut);
        console.log(outPath);
      } else process.stdout.write(textOut);
    } else if (action === "screenshot") {
      if (!flags.path) throw new Error("browser screenshot needs --path");
      const outPath = isAbsolute(flags.path) ? flags.path : resolve(REPO, flags.path);
      mkdirSync(dirname(outPath), { recursive: true });
      const shot = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true }, sid);
      writeFileSync(outPath, Buffer.from(shot.data, "base64"));
      console.log(outPath);
    } else if (action === "text") {
      const info = await evalIn(cdp, sid, `({url: location.href, title: document.title, text: document.body ? document.body.innerText : ''})`);
      if (flags.path) {
        const outPath = isAbsolute(flags.path) ? flags.path : resolve(REPO, flags.path);
        mkdirSync(dirname(outPath), { recursive: true });
        writeFileSync(outPath, `url: ${info.url}\ntitle: ${info.title}\n---\n${info.text}\n`);
        console.log(outPath);
      } else process.stdout.write(info.text.endsWith("\n") ? info.text : info.text + "\n");
    } else if (action === "url") {
      const info = await evalIn(cdp, sid, `({url: location.href, title: document.title})`);
      console.log(`${info.url}\n${info.title}`);
    } else {
      throw new Error(`unknown browser action ${action}`);
    }
  } finally {
    cdp.end();
  }
}

function cleanup(runId) {
  const p = paths(runId);
  const state = readJson(p.stateFile);
  const summary = { runId, stopped: [], evidenceDir: p.evidenceDir };
  if (!state) {
    const runtimeExists = existsSync(p.runtimeDir);
    if (runtimeExists) rmSync(p.runtimeDir, { recursive: true, force: true });
    const preserved = verifyEvidence(p.evidenceDir);
    const removed = !existsSync(p.runtimeDir);
    console.log(JSON.stringify({ ...summary, note: runtimeExists ? "no state file; removed runtime by run id" : "no state file; runtime already absent", runtimeExists, runtimeRemoved: removed, evidencePreserved: preserved }, null, 2));
    if (!preserved || !removed) process.exit(1);
    return;
  }
  // Safety: only ever remove the exact temp runtime directory for this sanitized run id.
  const expectedRuntime = join(tmpdir(), `verify-herdr-peruse-${runId}`);
  if (resolve(p.runtimeDir) !== resolve(expectedRuntime) || resolve(p.appHome) === resolve(USER_APP_HOME)) {
    throw new Error("refusing cleanup: runtime path does not match the isolated temp directory");
  }
  // Stop waiting publishers first so their signal handlers cancel reviews.
  for (const [key, client] of Object.entries(state.clients ?? {})) {
    if (!client?.pid || !pidAlive(client.pid)) continue;
    stopGroup(client.pid, key, summary.stopped);
  }
  if (state.chrome?.pid && pidAlive(state.chrome.pid)) stopGroup(state.chrome.pid, "chrome", summary.stopped);
  if (state.serverPid && pidAlive(state.serverPid)) stopGroup(state.serverPid, "server", summary.stopped);
  // Give the port a moment to unbind.
  if (state.port) {
    for (let i = 0; i < 20 && lsofPids(state.port).length; i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  }
  summary.portFree = state.port ? lsofPids(state.port).length === 0 : true;
  summary.remainingPids = [state.serverPid, state.chrome?.pid, ...Object.values(state.clients ?? {}).map((c) => c?.pid)]
    .filter((pid) => pid && pidAlive(pid));
  if (existsSync(p.runtimeDir)) rmSync(p.runtimeDir, { recursive: true, force: true });
  summary.runtimeRemoved = !existsSync(p.runtimeDir);
  const preserved = verifyEvidence(p.evidenceDir);
  summary.evidencePreserved = preserved;
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.portFree || summary.remainingPids.length || !summary.runtimeRemoved || !preserved) process.exit(1);
}

function stopGroup(pid, label, stopped) {
  try {
    process.kill(-pid, "SIGTERM");
    stopped.push({ label, pid, signal: "SIGTERM" });
  } catch {
    try { process.kill(pid, "SIGTERM"); stopped.push({ label, pid, signal: "SIGTERM" }); } catch {}
  }
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline && pidAlive(pid)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  if (pidAlive(pid)) {
    try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch {} }
    stopped.push({ label, pid, signal: "SIGKILL" });
  }
}

function verifyEvidence(dir) {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return false;
  try { return readdirSync(dir).length > 0; } catch { return false; }
}

function writeStateOut(runId, flags) {
  const { p, state } = loadState(runId);
  const { chrome, ...safe } = state;
  const out = { ...safe, chrome: chrome ? { pid: chrome.pid, debugPort: chrome.debugPort, targetId: chrome.targetId } : null, fakeBin: p.fakeBin, fakeConfig: p.fakeConfig, hcLog: p.hcLog };
  const text = JSON.stringify(out, null, 2) + "\n";
  if (flags.out) {
    const outPath = isAbsolute(flags.out) ? flags.out : resolve(REPO, flags.out);
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, text);
    console.log(outPath);
  } else process.stdout.write(text);
}

async function main() {
  let raw = process.argv.slice(2);
  if (!raw.length || raw[0] === "--help" || raw[0] === "-h") { console.log(USAGE); process.exit(0); }
  let runId = null;
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i];
    if (a === "--run-id") {
      if (i + 1 >= raw.length) throw new Error("--run-id needs a value");
      runId = raw[i + 1];
      raw = [...raw.slice(0, i), ...raw.slice(i + 2)];
      break;
    }
    if (a.startsWith("--run-id=")) {
      runId = a.slice("--run-id=".length);
      raw = [...raw.slice(0, i), ...raw.slice(i + 1)];
      break;
    }
  }
  runId = sanitizeRunId(runId);
  // ask.mjs has its own flags (-o/--option, --multi, --header, --title, --place, --text): pass them through raw.
  if (raw[0] === "publish" && raw[1] === "ask") return publishAskRaw(runId, raw.slice(2));
  if (raw[0] === "config") return configCli(runId, raw.slice(1));
  const { positional, flags } = parseArgs(raw);
  const cmd = positional[0];
  if (!cmd) throw new Error("missing command");
  if (cmd === "launch") return launch(runId, flags);
  if (cmd === "doctor") return doctor(runId);
  if (cmd === "cleanup") return cleanup(runId);
  if (cmd === "set-agent") return setAgent(runId, positional, flags);
  if (cmd === "publish") return publish(runId, positional, flags);
  if (cmd === "client-result") return clientResult(runId, positional, flags);
  if (cmd === "inspect") return inspectReview(runId, positional[1], flags);
  if (cmd === "hc-log") return hcLog(runId, flags);
  if (cmd === "wait-hc") return waitHc(runId, flags);
  if (cmd === "state") return writeStateOut(runId, flags);
  if (cmd === "url") return printUrl(runId);
  if (cmd === "fixture") return copyFixture(runId, positional[1]);
  if (cmd === "web-url") return webUrl(runId);
  if (cmd === "browser") return browserCommand(runId, positional, flags);
  throw new Error(`unknown command ${cmd}`);
}

main().catch((e) => {
  console.error(`peruse-verify: ${e?.message ?? e}`);
  process.exit(1);
});
