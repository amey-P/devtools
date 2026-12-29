#!/usr/bin/env node
// Isolated visual+interactive verification driver for the bead+git preview (herdr-beads + herdr-git).
// It starts scripts/harness/preview.mjs on an isolated port, drives the rendered page with headless Chrome,
// saves evidence under artifacts/verify-herdr-beads-git/evidence/<run-id>/, and cleans up only what it started.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, closeSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { findChrome, freePort, httpJson, launchChrome, chromeSession, evalIn, pidAlive, stopGroup, sleep } from "../../../../scripts/harness/chrome.mjs";

const SCRIPT = fileURLToPath(import.meta.url);
const REPO = resolve(dirname(SCRIPT), "..", "..", "..", "..");
const SKILL = dirname(dirname(SCRIPT));
const FIXTURE = join(SKILL, "fixtures", "beads-git.mjs");
const PREVIEW = join(REPO, "scripts", "harness", "preview.mjs");
const EVIDENCE_ROOT = join(REPO, "artifacts", "verify-herdr-beads-git", "evidence");

const USAGE = `usage: preview-verify.mjs --run-id <id> <command> [args]

Lifecycle:
  launch [--scene NAME] [--theme dark|light]   start the isolated preview server and record its state
  doctor                                       read-only check of the isolated instance (12 checks)
  scenes                                       list the preview scenes from the running server
  cleanup                                      stop tracked server/Chrome, remove runtime, keep evidence

Drive the browser (headless Chrome over CDP, isolated profile):
  browser open <scene|path|url>                open a preview scene (or URL) and wait for it to render
  browser click --role <role> --name <name> [--index N] [--button left|right]
  browser click --selector <css> [--index N] [--button left|right]
  browser hover --selector <css> [--index N] | --role <role> --name <name>
  browser fill --selector <css> --value <text> | --placeholder <text> --value <text>
  browser key <key> [--shift] [--control] [--alt] [--platform]
  browser wait --text <text> [--absent] [--timeout MS]
  browser snapshot --path <file>               ARIA tree + URL/title
  browser screenshot --path <file>             PNG screenshot
  browser text [--path <file>]                 body innerText
  browser url                                  current URL and title
  browser eval <expr> [--path <file>]          read-only JS expression result as JSON (for box/contrast checks)

Inspect:
  state [--out <file>]                         launch state (never secrets)
  inspect [--out <file>]                       running preview /state + server log tail
  url [--scene NAME] [--theme dark|light]      print the origin / scene URL

Paths: evidence is artifacts/verify-herdr-beads-git/evidence/<run-id>/ and survives cleanup.
Runtime scratch is ${tmpdir()}/verify-herdr-beads-git-<run-id> and is removed by cleanup.`;

const readJson = (f, fb = null) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return fb; } };
const writeJson = (f, v) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(v, null, 2) + "\n"); };
const filePath = (p) => (isAbsolute(p) ? p : resolve(REPO, p));
const sanitizeRunId = (id) => {
  if (!id || !/^[A-Za-z0-9._-]+$/.test(id) || id === "." || id === ".." || id.length > 128) throw new Error("--run-id is required and must be one safe path component ([A-Za-z0-9._-], max 128)");
  return id;
};
function paths(runId) {
  return {
    runId,
    runtimeDir: join(tmpdir(), `verify-herdr-beads-git-${runId}`),
    stateFile: join(tmpdir(), `verify-herdr-beads-git-${runId}`, "state.json"),
    serverLog: join(tmpdir(), `verify-herdr-beads-git-${runId}`, "server.log"),
    chromeLogDir: join(tmpdir(), `verify-herdr-beads-git-${runId}`),
    chromeProfile: join(tmpdir(), `verify-herdr-beads-git-${runId}`, "chrome-profile"),
    evidenceDir: join(EVIDENCE_ROOT, runId),
  };
}
function loadState(runId) {
  const p = paths(runId);
  const state = readJson(p.stateFile);
  if (!state || state.runId !== runId) throw new Error(`no launched instance for run ${runId}; run launch first`);
  return { p, state };
}
const psCommand = (pid) => { const r = spawnSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" }); return r.status === 0 ? r.stdout.trim() : ""; };
const lsofPids = (port) => { const r = spawnSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" }); return r.status !== 0 ? [] : r.stdout.split(/\s+/).map(Number).filter(Boolean); };
function gitHead() { const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" }); return r.status === 0 ? r.stdout.trim() : null; }

async function launch(runId, flags) {
  const p = paths(runId);
  if (existsSync(p.runtimeDir)) throw new Error(`runtime ${p.runtimeDir} already exists; run cleanup first or use a new run id`);
  mkdirSync(p.runtimeDir, { recursive: true });
  mkdirSync(p.evidenceDir, { recursive: true });
  const port = await freePort();
  const scene = flags.scene || "beads-board";
  const theme = flags.theme === "light" ? "light" : "dark";
  const fd = openSync(p.serverLog, "a");
  const child = spawn(process.execPath, [PREVIEW, "--fixture", FIXTURE, "--scene", scene, "--theme", theme, "--port", String(port)], {
    cwd: REPO, detached: true, stdio: ["ignore", fd, fd], env: process.env,
  });
  closeSync(fd);
  child.unref();
  const origin = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 150; i++) {
    try { const r = await httpJson(`${origin}/state`, { timeout: 500 }); if (r.ok && r.json?.scene) { ready = true; break; } } catch {}
    if (!pidAlive(child.pid)) break;
    await sleep(100);
  }
  if (!ready) {
    let log = ""; try { log = readFileSync(p.serverLog, "utf8").trim().split("\n").slice(-8).join(" | "); } catch {}
    try { stopGroup(child.pid, "server", []); } catch {}
    rmSync(p.runtimeDir, { recursive: true, force: true });
    throw new Error(`preview server did not become ready${log ? `: ${log}` : ""}`);
  }
  const state = { runId, port, origin, serverPid: child.pid, scene, theme, fixture: FIXTURE, preview: PREVIEW, runtimeDir: p.runtimeDir, evidenceDir: p.evidenceDir,
    commit: gitHead(), node: process.version, launchedAt: new Date().toISOString(), chrome: null };
  writeJson(p.stateFile, state);
  const launchTxt = `run: ${runId}\norigin: ${origin}\nserver pid: ${child.pid}\nscene: ${scene}\ntheme: ${theme}\nfixture: ${FIXTURE}\npreview: ${PREVIEW}\ncommit: ${state.commit}\nnode: ${state.node}\nisolated: true\nevidence: ${p.evidenceDir}\nruntime: ${p.runtimeDir}\n`;
  writeFileSync(join(p.evidenceDir, "launch.txt"), launchTxt);
  console.log(`launched ${origin} pid=${child.pid} scene=${scene} theme=${theme}`);
  console.log(`evidence: ${p.evidenceDir}`);
}

function printDoctor(checks) {
  for (const c of checks) console.log(`${c.ok ? "OK  " : "FAIL"} ${c.name}${c.detail ? ` — ${c.detail}` : ""}`);
  const bad = checks.filter((c) => !c.ok).length;
  console.log(bad ? `doctor: FAIL (${bad} check${bad === 1 ? "" : "s"})` : `doctor: ok (${checks.length} checks)`);
}

async function doctor(runId) {
  const p = paths(runId);
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: String(detail ?? "") });
  const nodeMajor = Number(process.versions.node.split(".")[0]), nodeMinor = Number(process.versions.node.split(".")[1]);
  add("node >= 22.15", nodeMajor > 22 || (nodeMajor === 22 && nodeMinor >= 15), process.version);
  add("preview harness present", existsSync(PREVIEW) && existsSync(join(REPO, "scripts", "harness", "host.mjs")) && existsSync(join(REPO, "scripts", "harness", "preview-html.mjs")), PREVIEW);
  add("fixture exists", existsSync(FIXTURE), FIXTURE);
  add("bead and git mods present", existsSync(join(REPO, "herdr-beads", "main.js")) && existsSync(join(REPO, "herdr-git", "main.js")), "herdr-beads/main.js, herdr-git/main.js");
  let chrome = null; try { chrome = findChrome(); } catch {}
  add("Chrome/Chromium available", Boolean(chrome), chrome ?? "set CHROME_BIN");
  const state = readJson(p.stateFile);
  add("state file", !!state && state.runId === runId, p.stateFile);
  if (!state) { printDoctor(checks); process.exit(1); }
  const realRuntime = resolve(p.runtimeDir);
  add("isolated runtime", resolve(state.runtimeDir || "") === realRuntime && realRuntime.startsWith(resolve(tmpdir()) + sep), realRuntime);
  add("evidence dir", existsSync(state.evidenceDir || p.evidenceDir), state.evidenceDir || p.evidenceDir);
  const cmd = state.serverPid ? psCommand(state.serverPid) : "";
  add("server pid alive and ours", state.serverPid && pidAlive(state.serverPid) && cmd.includes(PREVIEW), `pid=${state.serverPid} cmd=${cmd.slice(0, 120)}`);
  const owners = state.port ? lsofPids(state.port) : [];
  add("port owned by our server", owners.includes(state.serverPid), `port=${state.port} listeners=${owners.join(",") || "none"}`);
  let live = null;
  if (state.origin) { try { live = await httpJson(`${state.origin}/state`, { timeout: 2000 }); } catch (e) { live = { ok: false, json: null, text: e?.message }; } }
  add("preview answers /state", live?.ok && typeof live.json?.scene === "string" && typeof live.json?.text === "string", live ? `${live.json?.scene ?? "?"} ${live.json?.size?.width}x${live.json?.size?.height} closed=${live.json?.closed}` : "no origin");
  add("scene known to fixture", Boolean(live?.json?.scene), live?.json?.scene);
  printDoctor(checks);
  process.exit(checks.every((c) => c.ok) ? 0 : 1);
}

async function scenes(runId) {
  const { state } = loadState(runId);
  const r = await httpJson(`${state.origin}/scenes`, { timeout: 3000 });
  if (!r.ok) throw new Error(`could not list scenes: ${r.status}`);
  for (const s of r.json.scenes) console.log(`${s.name.padEnd(24)} ${s.size.width}x${s.size.height}  ${s.title}`);
}

async function ensureChrome(p, state) {
  if (state.chrome?.pid && pidAlive(state.chrome.pid)) {
    try { const v = await httpJson(`http://127.0.0.1:${state.chrome.debugPort}/json/version`, { timeout: 800 }); if (v.ok && v.json?.webSocketDebuggerUrl) { state.chrome.ws = v.json.webSocketDebuggerUrl; return state.chrome; } } catch {}
    try { stopGroup(state.chrome.pid, "chrome", []); } catch {}
    state.chrome = null;
  }
  const chrome = await launchChrome({ profileDir: p.chromeProfile, logDir: p.chromeLogDir });
  state.chrome = chrome;
  writeJson(p.stateFile, state);
  return chrome;
}

async function browserCommand(runId, positional, flags) {
  const p = paths(runId);
  const { state } = loadState(runId);
  const action = positional[1];
  if (!action) throw new Error("browser needs an action (open, click, hover, fill, key, wait, snapshot, screenshot, text, url)");
  const chrome = await ensureChrome(p, state);
  const { cdp, sessionId } = await chromeSession(chrome, { width: 1500, height: 1000 });
  const idle = async () => { try { await evalIn(cdp, sessionId, "window.__previewIdle ? window.__previewIdle() : null"); } catch {} await sleep(60); };
  const waitPage = async () => {
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      try {
        const ready = await evalIn(cdp, sessionId, `document.readyState === 'complete' && !!document.getElementById('stage') && document.getElementById('stage').children.length > 0`);
        if (ready) { await idle(); return; }
      } catch {}
      await sleep(80);
    }
    throw new Error("preview page did not finish rendering");
  };
  const resolveRect = async (opts = {}) => {
    const expr = `(() => {
      const norm = (s) => String(s ?? '').replace(/\\s+/g, ' ').trim();
      const role = ${JSON.stringify(opts.role ?? null)}, name = ${JSON.stringify(opts.name ?? null)}, selector = ${JSON.stringify(opts.selector ?? null)}, index = ${Number(opts.index ?? 0)};
      let els = [];
      if (selector) els = [...document.querySelectorAll(selector)];
      else {
        const sel = role === 'link' ? 'a' : role === 'button' ? 'button,[role=button]' : role === 'textbox' ? 'textarea,input' : role === 'heading' ? 'h1,h2,h3,h4,h5,h6' : role === 'option' ? '[role=option]' : '[role=' + (role || 'button') + ']';
        els = [...document.querySelectorAll(sel)];
      }
      const accName = (el) => norm(el.getAttribute?.('aria-label') || el.getAttribute?.('title') || el.innerText || el.value || '');
      const visible = (el) => { const cs = getComputedStyle(el), r = el.getBoundingClientRect(); return cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05 && cs.pointerEvents !== 'none' && r.width > 0 && r.height > 0; };
      if (name != null) {
        const target = norm(name), vis = els.filter(visible);
        let matching = vis.filter((el) => accName(el) === target);
        if (!matching.length) matching = vis.filter((el) => accName(el).includes(target));
        if (!matching.length) return { ok: false, reason: 'no visible element matched name', available: vis.slice(0, 30).map((el) => ({ tag: el.tagName, id: el.getAttribute('data-id'), role: el.getAttribute('role'), text: accName(el).slice(0, 80) })), hiddenMatches: els.filter((el) => accName(el).includes(target)).length };
        els = matching;
      } else els = els.filter(visible);
      const el = els[index];
      if (!el) return { ok: false, reason: 'no element at index', count: els.length };
      el.scrollIntoView({ block: 'center', inline: 'nearest' });
      const r = el.getBoundingClientRect();
      return { ok: true, tag: el.tagName, id: el.getAttribute('data-id'), role: el.getAttribute('role'), text: accName(el).slice(0, 120), x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`;
    return evalIn(cdp, sessionId, expr);
  };
  try {
    if (action === "open") {
      let target = positional[2];
      if (!target) throw new Error("browser open needs a scene, path or url");
      if (/^https?:\/\//.test(target)) { /* absolute */ }
      else if (target.startsWith("/") || target.startsWith("?")) target = state.origin + target;
      else target = `${state.origin}/?scene=${encodeURIComponent(target)}&theme=${encodeURIComponent(flags.theme || state.theme || "dark")}`;
      const nav = await cdp.send("Page.navigate", { url: target }, sessionId);
      if (nav.errorText) throw new Error(`navigation failed: ${nav.errorText}`);
      await waitPage();
      const info = await evalIn(cdp, sessionId, `({url: location.href, title: document.title})`);
      console.log(`opened ${info.url} (${info.title})`);
    } else if (action === "click") {
      const opts = { role: flags.role ?? null, name: flags.name ?? null, selector: flags.selector ?? null, index: flags.index ?? 0 };
      if (!opts.selector && !opts.role) throw new Error("browser click needs --role/--name or --selector");
      const r = await resolveRect(opts);
      if (!r?.ok) throw new Error(`click failed: ${JSON.stringify(r)}`);
      const button = flags.button === "right" ? "right" : "left";
      await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x: r.x, y: r.y, button, clickCount: 1 }, sessionId);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: r.x, y: r.y, button, clickCount: 1 }, sessionId);
      await idle();
      console.log(`clicked ${r.tag}${r.id ? " [" + r.id + "]" : ""} "${r.text}"`);
    } else if (action === "hover") {
      const opts = { role: flags.role ?? null, name: flags.name ?? null, selector: flags.selector ?? null, index: flags.index ?? 0 };
      const r = await resolveRect(opts);
      if (!r?.ok) throw new Error(`hover failed: ${JSON.stringify(r)}`);
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: r.x, y: r.y, button: "none", buttons: 0 }, sessionId);
      await sleep(250);
      console.log(`hovered ${r.tag}${r.id ? " [" + r.id + "]" : ""} "${r.text}"`);
    } else if (action === "fill") {
      const value = String(flags.value ?? "");
      const expr = `(() => {
        const norm = (s) => String(s ?? '').replace(/\\s+/g, ' ').trim();
        const selector = ${JSON.stringify(flags.selector ?? null)}, placeholder = ${JSON.stringify(flags.placeholder ?? null)};
        let el = null;
        if (selector) el = document.querySelector(selector);
        else {
          const all = [...document.querySelectorAll('textarea,input')];
          el = all.find((e) => norm(e.placeholder) === norm(placeholder)) || all.find((e) => norm(e.placeholder).includes(norm(placeholder)));
        }
        if (!el) return { ok: false, reason: 'no input matched', placeholders: [...document.querySelectorAll('textarea,input')].map((e) => e.placeholder) };
        el.focus();
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, tag: el.tagName, value: el.value };
      })()`;
      const r = await evalIn(cdp, sessionId, expr);
      if (!r?.ok) throw new Error(`fill failed: ${JSON.stringify(r)}`);
      await idle();
      console.log(`filled ${r.tag} with ${JSON.stringify(value)}`);
    } else if (action === "key") {
      const key = positional[2];
      if (!key) throw new Error("browser key needs a key (escape, enter, tab, up/down/left/right, space, a character)");
      const map = { escape: ["Escape", "Escape", 27], enter: ["Enter", "Enter", 13], tab: ["Tab", "Tab", 9], up: ["ArrowUp", "ArrowUp", 38], down: ["ArrowDown", "ArrowDown", 40], left: ["ArrowLeft", "ArrowLeft", 37], right: ["ArrowRight", "ArrowRight", 39], space: [" ", "Space", 32], backspace: ["Backspace", "Backspace", 8] };
      const special = map[key.toLowerCase()] ?? (key.length === 1 ? [key, /[a-z]/i.test(key) ? "Key" + key.toUpperCase() : /\d/.test(key) ? "Digit" + key : key === "/" ? "Slash" : key === "?" ? "Slash" : key, key.toUpperCase().charCodeAt(0)] : [key, key, 0]);
      const [cdpKey, code, vk] = special;
      const modifiers = (flags.alt ? 1 : 0) | (flags.control ? 2 : 0) | (flags.platform ? 4 : 0) | (flags.shift ? 8 : 0);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: cdpKey, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers, text: cdpKey.length === 1 && !flags.control && !flags.alt && !flags.platform ? cdpKey : undefined }, sessionId);
      await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: cdpKey, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers }, sessionId);
      await idle();
      console.log(`key ${key}${flags.shift ? " (shift)" : ""}`);
    } else if (action === "wait") {
      const timeout = Number(flags.timeout ?? 8000);
      const deadline = Date.now() + timeout;
      let last = "", ok = false;
      while (Date.now() < deadline) {
        last = await evalIn(cdp, sessionId, `document.body ? document.body.innerText : ''`);
        const has = last.includes(String(flags.text ?? ""));
        ok = flags.absent ? !has : has;
        if (ok) break;
        await sleep(100);
      }
      if (!ok) throw new Error(`wait timed out after ${timeout}ms; body text tail: ${last.slice(-500)}`);
      console.log("wait: ok");
    } else if (action === "snapshot") {
      const meta = await evalIn(cdp, sessionId, `({url: location.href, title: document.title})`);
      await cdp.send("Accessibility.enable", {}, sessionId);
      const tree = await cdp.send("Accessibility.getFullAXTree", {}, sessionId);
      const lines = [`url: ${meta.url}`, `title: ${meta.title}`, "---"];
      const AX_STATE = new Set(["disabled", "checked", "selected", "pressed", "expanded", "required", "readonly", "invalid"]);
      for (const n of tree.nodes ?? []) {
        if (n.ignored) continue;
        const role = n.role?.value ?? "", name = n.name?.value ?? "", value = n.value?.value ?? "";
        if (!name && !value && !["button", "heading", "link", "textbox", "checkbox", "radio"].includes(role)) continue;
        if (role === "InlineTextBox" || role === "StaticText") continue;
        const states = (n.properties ?? []).filter((pr) => AX_STATE.has(pr.name)).map((pr) => ({ prop: pr.name, v: pr.value?.value }))
          .filter(({ v }) => v === true || (typeof v === "string" && v !== "" && v !== "false"))
          .map(({ prop, v }) => (v === true || v === "true" ? prop : `${prop}=${JSON.stringify(v)}`));
        lines.push(`${role}${name ? ` ${JSON.stringify(name)}` : ""}${value ? ` value=${JSON.stringify(value)}` : ""}${states.length ? ` [${states.join(", ")}]` : ""}`);
      }
      const textOut = lines.join("\n") + "\n";
      if (flags.path) { const out = filePath(flags.path); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, textOut); console.log(out); }
      else process.stdout.write(textOut);
    } else if (action === "screenshot") {
      if (!flags.path) throw new Error("browser screenshot needs --path");
      const out = filePath(flags.path); mkdirSync(dirname(out), { recursive: true });
      const shot = await cdp.send("Page.captureScreenshot", { format: "png", fromSurface: true }, sessionId);
      writeFileSync(out, Buffer.from(shot.data, "base64"));
      console.log(out);
    } else if (action === "text") {
      const info = await evalIn(cdp, sessionId, `({url: location.href, title: document.title, text: document.body ? document.body.innerText : ''})`);
      if (flags.path) { const out = filePath(flags.path); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, `url: ${info.url}\ntitle: ${info.title}\n---\n${info.text}\n`); console.log(out); }
      else process.stdout.write(info.text.endsWith("\n") ? info.text : info.text + "\n");
    } else if (action === "url") {
      const info = await evalIn(cdp, sessionId, `({url: location.href, title: document.title})`);
      console.log(`${info.url}\n${info.title}`);
    } else if (action === "eval") {
      const expr = positional[2];
      if (!expr) throw new Error("browser eval needs an expression");
      const value = await evalIn(cdp, sessionId, expr);
      const text = JSON.stringify(value, null, 2) + "\n";
      if (flags.path) { const out = filePath(flags.path); mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, text); console.log(out); }
      else process.stdout.write(text);
    } else {
      throw new Error(`unknown browser action ${action}`);
    }
  } finally {
    cdp.end();
    writeJson(p.stateFile, state);
  }
}

async function inspect(runId, flags) {
  const { p, state } = loadState(runId);
  let live = null;
  try { live = await httpJson(`${state.origin}/state`, { timeout: 2000 }); } catch (e) { live = { ok: false, error: String(e?.message ?? e) }; }
  let logTail = [];
  try { logTail = readFileSync(p.serverLog, "utf8").trim().split("\n").slice(-20); } catch {}
  const out = { runId, origin: state.origin, serverPid: state.serverPid, scene: state.scene, theme: state.theme, live: live?.json ?? live, serverLogTail: logTail };
  const text = JSON.stringify(out, null, 2) + "\n";
  if (flags.out) { const f = filePath(flags.out); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); console.log(f); }
  else process.stdout.write(text);
}

function cleanup(runId) {
  const p = paths(runId);
  const state = readJson(p.stateFile);
  const summary = { runId, stopped: [], evidenceDir: p.evidenceDir };
  if (!state) {
    const runtimeExists = existsSync(p.runtimeDir);
    if (runtimeExists) rmSync(p.runtimeDir, { recursive: true, force: true });
    const preserved = existsSync(p.evidenceDir) && statSync(p.evidenceDir).isDirectory() && readdirSync(p.evidenceDir).length > 0;
    const removed = !existsSync(p.runtimeDir);
    console.log(JSON.stringify({ ...summary, note: runtimeExists ? "no state file; removed runtime by run id" : "no state file; runtime already absent", runtimeExists, runtimeRemoved: removed, evidencePreserved: preserved }, null, 2));
    if (!preserved || !removed) process.exit(1);
    return;
  }
  const expected = join(tmpdir(), `verify-herdr-beads-git-${runId}`);
  if (resolve(state.runtimeDir || "") !== resolve(expected)) throw new Error("refusing cleanup: runtime path does not match the isolated temp directory");
  if (state.chrome?.pid && pidAlive(state.chrome.pid)) stopGroup(state.chrome.pid, "chrome", summary.stopped);
  if (state.serverPid && pidAlive(state.serverPid)) stopGroup(state.serverPid, "server", summary.stopped);
  if (state.port) for (let i = 0; i < 20 && lsofPids(state.port).length; i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  summary.portFree = state.port ? lsofPids(state.port).length === 0 : true;
  summary.remainingPids = [state.serverPid, state.chrome?.pid].filter((pid) => pid && pidAlive(pid));
  if (existsSync(p.runtimeDir)) rmSync(p.runtimeDir, { recursive: true, force: true });
  summary.runtimeRemoved = !existsSync(p.runtimeDir);
  summary.evidencePreserved = existsSync(state.evidenceDir || p.evidenceDir) && statSync(state.evidenceDir || p.evidenceDir).isDirectory() && readdirSync(state.evidenceDir || p.evidenceDir).length > 0;
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.portFree || summary.remainingPids.length || !summary.runtimeRemoved || !summary.evidencePreserved) process.exit(1);
}

async function main() {
  let argv = process.argv.slice(2);
  if (!argv.length || argv[0] === "--help" || argv[0] === "-h") { console.log(USAGE); return; }
  let runId = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--run-id") { if (i + 1 >= argv.length) throw new Error("--run-id needs a value"); runId = argv[i + 1]; argv = [...argv.slice(0, i), ...argv.slice(i + 2)]; break; }
    if (a.startsWith("--run-id=")) { runId = a.slice("--run-id=".length); argv = [...argv.slice(0, i), ...argv.slice(i + 1)]; break; }
  }
  runId = sanitizeRunId(runId);
  const { values: flags, positionals } = parseArgs({ args: argv, allowPositionals: true, options: {
    scene: { type: "string" }, theme: { type: "string" }, role: { type: "string" }, name: { type: "string" }, selector: { type: "string" },
    index: { type: "string" }, path: { type: "string" }, value: { type: "string" }, placeholder: { type: "string" }, text: { type: "string" },
    timeout: { type: "string" }, out: { type: "string" }, button: { type: "string" }, absent: { type: "boolean", default: false },
    shift: { type: "boolean", default: false }, control: { type: "boolean", default: false }, alt: { type: "boolean", default: false }, platform: { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  } });
  const cmd = positionals[0];
  if (cmd === "launch") return launch(runId, flags);
  if (cmd === "doctor") return doctor(runId);
  if (cmd === "scenes") return scenes(runId);
  if (cmd === "browser") return browserCommand(runId, positionals, flags);
  if (cmd === "inspect") return inspect(runId, flags);
  if (cmd === "state") {
    const { state } = loadState(runId);
    const text = JSON.stringify(state, null, 2) + "\n";
    if (flags.out) { const f = filePath(flags.out); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); console.log(f); } else process.stdout.write(text);
    return;
  }
  if (cmd === "url") {
    const { state } = loadState(runId);
    const q = new URLSearchParams();
    if (flags.scene) q.set("scene", flags.scene);
    if (flags.theme) q.set("theme", flags.theme);
    console.log(`${state.origin}/${q.toString() ? "?" + q.toString() : ""}`);
    return;
  }
  if (cmd === "cleanup") return cleanup(runId);
  throw new Error(`unknown command ${cmd}`);
}

main().catch((e) => { console.error(`preview-verify: ${e?.message ?? e}`); process.exit(1); });
