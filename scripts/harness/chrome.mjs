// Small headless-Chrome-over-CDP helper shared by harness verification drivers (Node built-in WebSocket).
// Every session uses its own throwaway browser profile and is closed by its owner; never attaches to personal tabs.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";

/** @param {number} ms */
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function findChrome() {
  const candidates = [process.env.CHROME_BIN,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].filter(Boolean);
  for (const c of candidates) if (existsSync(c)) return c;
  for (const name of ["google-chrome", "chromium", "chromium-browser"]) {
    const r = spawnSync("which", [name], { encoding: "utf8" });
    if (r.status === 0 && r.stdout.trim()) return r.stdout.trim();
  }
  throw new Error("Chrome/Chromium not found; set CHROME_BIN to a headless-capable browser");
}

export function freePort() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.on("error", rej);
    s.listen(0, "127.0.0.1", () => { const p = /** @type {import("node:net").AddressInfo} */ (s.address()).port; s.close(() => res(p)); });
  });
}

/** @param {string} url @param {RequestInit & { timeout?: number }} [opts] */
export function httpJson(url, opts = {}) {
  return fetch(url, { signal: AbortSignal.timeout(opts.timeout ?? 3000), ...opts }).then(async (r) => {
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: r.status, ok: r.ok, json, text };
  });
}

/** @param {number | null | undefined} pid */
export function pidAlive(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch { return false; }
}

/** @param {number} pid @param {string} label @param {any[]} [stopped] */
export function stopGroup(pid, label, stopped) {
  if (!pid) return;
  try { process.kill(-pid, "SIGTERM"); stopped?.push({ label, pid, signal: "SIGTERM" }); }
  catch { try { process.kill(pid, "SIGTERM"); stopped?.push({ label, pid, signal: "SIGTERM" }); } catch {} }
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline && pidAlive(pid)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  if (pidAlive(pid)) {
    try { process.kill(-pid, "SIGKILL"); stopped?.push({ label, pid, signal: "SIGKILL" }); }
    catch { try { process.kill(pid, "SIGKILL"); stopped?.push({ label, pid, signal: "SIGKILL" }); } catch {} }
  }
}

export class CDP {
  /** @param {string} url */
  constructor(url) { this.url = url; /** @type {WebSocket | null} */ this.ws = null; this.seq = 0; /** @type {Map<number, { resolve: Function, reject: Function }>} */ this.pending = new Map(); /** @type {((msg: any) => void) | null} */ this.onEvent = null; }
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
      this.onEvent?.(msg);
    });
  }
  /** @param {string} method @param {any} [params] @param {string} [sessionId] */
  send(method, params = {}, sessionId = undefined) {
    const id = ++this.seq;
    /** @type {any} */ const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.ws.send(JSON.stringify(payload)); } catch (e) { this.pending.delete(id); reject(e); }
    });
  }
  end() { try { this.ws?.close(); } catch {} }
}

/** Start headless Chrome with its own temp profile. Returns a tracked handle; the caller owns and kills it. */
/** @param {{ profileDir: string, logDir: string }} o */
export async function launchChrome({ profileDir, logDir }) {
  const bin = findChrome();
  const debugPort = await freePort();
  mkdirSync(profileDir, { recursive: true });
  mkdirSync(logDir, { recursive: true });
  const logOut = join(logDir, "chrome.out.log");
  const logErr = join(logDir, "chrome.err.log");
  const outFd = openSync(logOut, "a"); const errFd = openSync(logErr, "a");
  const args = ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
    "--disable-background-networking", "--disable-component-update", "--disable-sync", "--mute-audio",
    `--user-data-dir=${profileDir}`, `--remote-debugging-port=${debugPort}`, "--remote-allow-origins=*", "about:blank"];
  const cp = spawn(bin, args, { detached: true, stdio: ["ignore", outFd, errFd] });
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
  if (!ws) { try { process.kill(-cp.pid, "SIGKILL"); } catch {} throw new Error(`headless Chrome did not start; see ${logErr}`); }
  /** @type {any} */
  const handle = { pid: cp.pid, debugPort, ws, profile: profileDir, targetId: null };
  return handle;
}

/** Attach a flattened page session to the tracked Chrome handle. */
/** @param {any} chrome @param {{ width: number, height: number }} [viewport] */
export async function chromeSession(chrome, viewport = { width: 1500, height: 1000 }) {
  const cdp = new CDP(chrome.ws);
  await cdp.connect();
  if (!chrome.targetId) {
    const t = await cdp.send("Target.createTarget", { url: "about:blank" });
    chrome.targetId = t.targetId;
  }
  /** @type {string} */
  let sessionId;
  try {
    const a = await cdp.send("Target.attachToTarget", { targetId: chrome.targetId, flatten: true });
    sessionId = a.sessionId;
  } catch {
    const t = await cdp.send("Target.createTarget", { url: "about:blank" });
    chrome.targetId = t.targetId;
    const a = await cdp.send("Target.attachToTarget", { targetId: chrome.targetId, flatten: true });
    sessionId = a.sessionId;
  }
  await cdp.send("Page.enable", {}, sessionId);
  await cdp.send("Runtime.enable", {}, sessionId);
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false }, sessionId);
  return { cdp, sessionId };
}

/** @param {any} cdp @param {string} sid @param {string} expression */
export async function evalIn(cdp, sid, expression) {
  const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sid);
  if (r.exceptionDetails) throw new Error(`page error: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ""}`);
  return r.result?.value;
}
