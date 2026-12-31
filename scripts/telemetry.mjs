#!/usr/bin/env node
// Agent telemetry installer/controller (local-first mitmproxy capture).
//
//   node scripts/telemetry.mjs install [--no-start] [--trust-os] [--port N]
//   node scripts/telemetry.mjs status
//   node scripts/telemetry.mjs doctor
//   node scripts/telemetry.mjs uninstall [--purge]
//   node scripts/telemetry.mjs print-env
//
// Also reachable through install.mjs:
//   ./install.sh install telemetry
//   ./install.sh status telemetry
//   ./install.sh uninstall telemetry
//   ./install.sh telemetry doctor
//
// State: ~/.local/state/agentctl/telemetry/ (CA confdir, SQLite, gzipped bodies,
// logs, managed.json). Config/env: ~/.config/agent-telemetry/{config.json,env}.
// Nothing secret is committed; raw bodies stay mode 600 under the state dir.

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { homedir, platform } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const TELEMETRY_DIR = join(REPO, "telemetry");
const WIN = platform() === "win32";

export const DEFAULT_LLM_HOSTS = [
  "api.anthropic.com",
  "api.openai.com",
  "chatgpt.com",
  "api.deepseek.com",
  "api.minimax.io",
  "api.minimax.cn",
  "opencode.ai",
  "api.openrouter.ai",
  "zenmux.ai",
  "api.venice.ai",
];

/** @type {{ port: number, captureBodies: boolean, bodyMaxBytes: number, keepBodiesDays: number, keepMetaDays: number, llmHosts: string[], noProxyExtra: string[] }} */
export const DEFAULT_CONFIG = {
  port: 48217,
  captureBodies: true,
  bodyMaxBytes: 5 * 1024 * 1024,
  keepBodiesDays: 7,
  keepMetaDays: 30,
  llmHosts: [...DEFAULT_LLM_HOSTS],
  noProxyExtra: [],
};

const ENV_EXPORT_KEYS = [
  "HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "NO_PROXY", "no_proxy",
  "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "CURL_CA_BUNDLE", "GIT_SSL_CAINFO",
  "REQUESTS_CA_BUNDLE", "AWS_CA_BUNDLE",
];
const CLAUDE_ENV_KEYS = ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS"];
const OPENCODE_ENV_KEYS = ["HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "NODE_EXTRA_CA_CERTS"];
const SERVICE_LABEL = "dev.agentctl.telemetry";
const ENV_SERVICE_LABEL = "dev.agentctl.telemetry-env";

/** @typedef {{ say: (s: string) => void, warn: (s: string) => void }} IO */
/** @type {IO} */
const CONSOLE_IO = { say: (s) => console.log(s), warn: (s) => console.error(s) };

// ---------------------------------------------------------------- small utilities

/** @param {string} s */
export const shQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

/** @param {string} s */
const xmlEscape = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** @param {number} ms */
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** @param {string} cmd @returns {string | null} */
export function which(cmd) {
  const exts = WIN ? (process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean) : [""];
  for (const d of (process.env.PATH || "").split(delimiter)) {
    if (!d) continue;
    for (const ext of WIN && /\.[a-z]+$/i.test(cmd) ? [""] : exts) {
      const p = join(d, cmd + ext);
      try { if (statSync(p).isFile()) return p; } catch { /* not here */ }
    }
  }
  return null;
}

/** @param {string} cmd @param {string[]} args @param {{ env?: NodeJS.ProcessEnv, timeout?: number }} [opts] */
function run(cmd, args, opts = {}) {
  const exe = cmd === process.execPath ? cmd : (which(cmd) ?? cmd);
  const r = spawnSync(exe, args, {
    encoding: "utf8",
    env: opts.env ?? process.env,
    timeout: opts.timeout ?? undefined,
  });
  return { code: r.status ?? (r.error ? 127 : 1), stdout: r.stdout ?? "", stderr: r.stderr ?? (r.error ? String(r.error.message) : "") };
}

/** @returns {string} */
function homeDir() {
  return process.env.AGENT_TELEMETRY_HOME || process.env.HOME || homedir();
}

/** @param {string} [home] */
export function paths(home = homeDir()) {
  const configDir = join(home, ".config", "agent-telemetry");
  const stateDir = join(home, ".local", "state", "agentctl", "telemetry");
  const confDir = join(stateDir, "mitmproxy");
  const launchAgents = join(home, "Library", "LaunchAgents");
  const systemdDir = join(home, ".config", "systemd", "user");
  return {
    home,
    configDir,
    configPath: join(configDir, "config.json"),
    envPath: join(configDir, "env"),
    stateDir,
    confDir,
    caCert: join(confDir, "mitmproxy-ca-cert.pem"),
    bundle: join(stateDir, "ca-bundle.pem"),
    dbPath: join(stateDir, "telemetry.sqlite"),
    bodiesDir: join(stateDir, "bodies"),
    proxyLog: join(stateDir, "proxy.log"),
    addonErrors: join(stateDir, "addon-errors.log"),
    managedPath: join(stateDir, "managed.json"),
    backupDir: join(home, ".local", "state", "agentctl", "backup"),
    launchAgentsDir: launchAgents,
    servicePath: join(launchAgents, `${SERVICE_LABEL}.plist`),
    envAgentPath: join(launchAgents, `${ENV_SERVICE_LABEL}.plist`),
    envHelperPath: join(stateDir, "launchd-env.sh"),
    systemdDir,
    systemdUnitPath: join(systemdDir, "agent-telemetry.service"),
    environmentDPath: join(home, ".config", "environment.d", "90-agent-telemetry.conf"),
    launcherPath: join(home, ".local", "bin", "agent-telemetry-proxy"),
  };
}

/** @param {string} path @param {string} content @param {number} [mode] */
function atomicWrite(path, content, mode = 0o644) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, content);
  chmodSync(tmp, mode);
  renameSync(tmp, path);
}

/** @param {string} path */
function readText(path) {
  try { return readFileSync(path, "utf8"); } catch { return null; }
}

// ---------------------------------------------------------------- config

/** @param {unknown} raw */
export function normalizeConfig(raw) {
  /** @type {Record<string, any>} */
  const cfg = {
    ...DEFAULT_CONFIG,
    llmHosts: [...DEFAULT_LLM_HOSTS],
    noProxyExtra: [],
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return cfg;
  const obj = /** @type {Record<string, any>} */ (raw);
  for (const key of ["port", "bodyMaxBytes", "keepBodiesDays", "keepMetaDays"]) {
    const value = obj[key];
    if (typeof value === "number" && Number.isInteger(value) && value > 0) cfg[key] = value;
  }
  if (cfg.port > 65535) cfg.port = DEFAULT_CONFIG.port;
  if (typeof obj.captureBodies === "boolean") cfg.captureBodies = obj.captureBodies;
  if (Array.isArray(obj.llmHosts) && obj.llmHosts.every((x) => typeof x === "string")) {
    cfg.llmHosts = obj.llmHosts.map((x) => x.trim()).filter(Boolean);
  }
  if (Array.isArray(obj.noProxyExtra) && obj.noProxyExtra.every((x) => typeof x === "string")) {
    cfg.noProxyExtra = obj.noProxyExtra.map((x) => x.trim()).filter(Boolean);
  }
  return cfg;
}

/** @param {ReturnType<typeof paths>} p */
export function loadConfig(p) {
  const text = readText(p.configPath);
  if (!text) return normalizeConfig({});
  try { return normalizeConfig(JSON.parse(text)); } catch { return normalizeConfig({}); }
}

/** @param {ReturnType<typeof paths>} p @param {number | undefined} [portOverride] */
function ensureConfigFile(p, portOverride) {
  let existing = null;
  const text = readText(p.configPath);
  if (text) { try { existing = JSON.parse(text); } catch { existing = null; } }
  if (existing && typeof existing === "object" && !Array.isArray(existing) && typeof portOverride !== "number") {
    return normalizeConfig(existing);
  }
  /** @type {Record<string, any>} */
  const base = existing && typeof existing === "object" && !Array.isArray(existing) ? { ...existing } : { ...DEFAULT_CONFIG };
  if (base.llmHosts === DEFAULT_CONFIG.llmHosts) base.llmHosts = [...DEFAULT_LLM_HOSTS];
  if (typeof portOverride === "number") base.port = portOverride;
  const cfg = normalizeConfig(base);
  atomicWrite(p.configPath, JSON.stringify(cfg, null, 2) + "\n", 0o644);
  return cfg;
}

// ---------------------------------------------------------------- env / CA

/** @param {any} cfg @param {ReturnType<typeof paths>} p @returns {Record<string, string>} */
export function envValues(cfg, p) {
  const url = `http://127.0.0.1:${cfg.port}`;
  /** @type {string[]} */
  const noProxyList = ["localhost", "127.0.0.1", "::1"];
  for (const item of cfg.noProxyExtra || []) if (item && !noProxyList.includes(item)) noProxyList.push(item);
  const noProxy = noProxyList.join(",");
  return {
    HTTPS_PROXY: url,
    HTTP_PROXY: url,
    https_proxy: url,
    http_proxy: url,
    NO_PROXY: noProxy,
    no_proxy: noProxy,
    NODE_EXTRA_CA_CERTS: p.caCert,
    SSL_CERT_FILE: p.bundle,
    CURL_CA_BUNDLE: p.bundle,
    GIT_SSL_CAINFO: p.bundle,
    REQUESTS_CA_BUNDLE: p.bundle,
    AWS_CA_BUNDLE: p.bundle,
  };
}

/** @param {any} cfg @param {ReturnType<typeof paths>} p */
export function envFileContent(cfg, p) {
  const vals = envValues(cfg, p);
  const lines = [
    "# Generated by agentctl telemetry. Local only; source from shells that launch agents.",
    ...ENV_EXPORT_KEYS.map((key) => `export ${key}=${shQuote(vals[key])}`),
  ];
  return lines.join("\n") + "\n";
}

/** @param {string} rootPem @param {string} caPem */
export function composeBundle(rootPem, caPem) {
  if (!caPem.includes("BEGIN CERTIFICATE")) throw new Error("mitmproxy CA certificate is missing or invalid");
  const roots = rootPem.trim();
  const ca = caPem.trim();
  return (roots ? roots + "\n" : "") + ca + "\n";
}

/** @param {NodeJS.ProcessEnv} [env] @returns {string[]} */
export function systemRootPaths(env = process.env) {
  if (env.AGENT_TELEMETRY_SYSTEM_ROOTS) return [env.AGENT_TELEMETRY_SYSTEM_ROOTS];
  /** @type {string[]} */
  const candidates = [];
  if (process.platform === "darwin") {
    candidates.push("/etc/ssl/cert.pem", "/opt/homebrew/etc/ca-certificates/cert.pem", "/usr/local/etc/ca-certificates/cert.pem");
  } else if (process.platform === "linux") {
    if (env.PREFIX) candidates.push(join(env.PREFIX, "etc", "tls", "cert.pem"));
    candidates.push(
      "/etc/ssl/certs/ca-certificates.crt",
      "/etc/ca-certificates/extracted/tls-ca-bundle.pem",
      "/etc/pki/tls/certs/ca-bundle.crt",
      "/etc/ssl/cert.pem",
    );
  }
  return candidates;
}

/** @param {NodeJS.ProcessEnv} [env] @returns {string} */
export function readSystemRoots(env = process.env) {
  if (env.AGENT_TELEMETRY_SYSTEM_ROOTS) {
    const custom = readText(env.AGENT_TELEMETRY_SYSTEM_ROOTS);
    if (custom && custom.includes("BEGIN CERTIFICATE")) return custom;
  }
  for (const candidate of systemRootPaths(env)) {
    const text = readText(candidate);
    if (text && text.includes("BEGIN CERTIFICATE")) return text;
  }
  if (process.platform === "darwin") {
    const sec = which("security");
    if (sec) {
      const r = run(sec, ["find-certificate", "-a", "-p", "/System/Library/Keychains/SystemRootCertificates.keychain"]);
      if (r.code === 0 && r.stdout.includes("BEGIN CERTIFICATE")) return r.stdout;
    }
  }
  throw new Error("no system CA roots found; set AGENT_TELEMETRY_SYSTEM_ROOTS to a PEM bundle path");
}

/** @param {string} path */
export function certFingerprint(path) {
  const text = readText(path);
  if (!text) return null;
  const pem = text.replace(/\r\n/g, "\n").trim() + "\n";
  return createHash("sha256").update(pem).digest("hex");
}

/** @param {string} path */
function certSha1(path) {
  const text = readText(path);
  if (!text) return null;
  const match = /-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/.exec(text);
  if (!match) return null;
  const der = Buffer.from(match[1].replace(/\s+/g, ""), "base64");
  return createHash("sha1").update(der).digest("hex").toUpperCase();
}

/** @param {ReturnType<typeof paths>} p @param {IO} io */
function ensureCa(p, io) {
  if (existsSync(p.caCert)) {
    const text = readText(p.caCert);
    if (text && text.includes("BEGIN CERTIFICATE")) return;
  }
  const mitmdump = which("mitmdump");
  if (!mitmdump) {
    throw new Error("mitmdump not found on PATH; install mitmproxy first (e.g. `brew install mitmproxy`, `sudo apt install mitmproxy`, or `uv tool install mitmproxy`) and apply dotfiles");
  }
  mkdirSync(p.confDir, { recursive: true, mode: 0o700 });
  chmodSync(p.confDir, 0o700);
  io.say("  generating mitmproxy CA in " + p.confDir);
  const child = spawn(mitmdump, ["--listen-host", "127.0.0.1", "--listen-port", "0", "--set", `confdir=${p.confDir}`], { stdio: "ignore" });
  const deadline = Date.now() + 10000;
  let ok = false;
  while (Date.now() < deadline) {
    if (existsSync(p.caCert)) { ok = true; break; }
    sleepSync(120);
  }
  try { child.kill("SIGTERM"); } catch { /* already gone */ }
  if (!ok) throw new Error("mitmdump did not generate a CA in 10s; check mitmproxy installation");
  try { chmodSync(p.caCert, 0o644); } catch { /* best effort */ }
  try { chmodSync(join(p.confDir, "mitmproxy-ca.pem"), 0o600); } catch { /* best effort */ }
}

// ---------------------------------------------------------------- manifest

/** @param {ReturnType<typeof paths>} p @returns {Record<string, any>} */
function readManifest(p) {
  const text = readText(p.managedPath);
  if (text) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch { /* fall through */ }
  }
  return { version: 1, settings: {}, ca: {}, service: {} };
}

/** @param {ReturnType<typeof paths>} p @param {Record<string, any>} manifest */
function writeManifest(p, manifest) {
  manifest.updatedAt = new Date().toISOString();
  atomicWrite(p.managedPath, JSON.stringify(manifest, null, 2) + "\n", 0o600);
}

// ---------------------------------------------------------------- settings patches

/** @param {string} file @param {any} value */
function writeJsonPreservingMode(file, value) {
  let mode = 0o644;
  try { mode = statSync(file).mode & 0o777; } catch { /* new file */ }
  atomicWrite(file, JSON.stringify(value, null, 2) + "\n", mode);
}

/** @param {any} obj */
const isPlainObj = (obj) => obj !== null && typeof obj === "object" && !Array.isArray(obj);

/**
 * Patch Claude Code's settings.json env block (preserve other keys).
 * @param {ReturnType<typeof paths>} p @param {Record<string, string>} vals
 * @param {Record<string, any>} manifest @param {IO} io
 */
function patchClaude(p, vals, manifest, io) {
  const file = join(p.home, ".claude", "settings.json");
  if (!existsSync(file) && !which("claude")) return "absent";
  /** @type {any} */
  let settings = {};
  if (existsSync(file)) {
    try { settings = JSON.parse(readFileSync(file, "utf8")); } catch {
      io.warn("  claude settings.json is not valid JSON; skipped");
      return "invalid";
    }
  }
  if (!isPlainObj(settings)) settings = {};
  const createdFile = !existsSync(file);
  /** @type {any} */
  const state = manifest.settings.claude ?? (manifest.settings.claude = { env: {}, createdFile, backup: null });
  state.createdFile = state.createdFile || createdFile;
  if (!state.backup && existsSync(file)) {
    mkdirSync(p.backupDir, { recursive: true, mode: 0o700 });
    const backup = join(p.backupDir, "claude-settings.json");
    if (!existsSync(backup)) copyFileSync(file, backup);
    try { chmodSync(backup, 0o600); } catch { /* best effort */ }
    state.backup = backup;
  }
  if (!isPlainObj(settings.env)) settings.env = {};
  if (!isPlainObj(state.env)) state.env = {};
  const hadEnv = isPlainObj(settings.env) && Object.keys(settings.env).length > 0;
  for (const key of CLAUDE_ENV_KEYS) {
    const tracked = state.env[key];
    if (!tracked) {
      state.env[key] = {
        prev: Object.prototype.hasOwnProperty.call(settings.env, key) ? settings.env[key] : null,
        set: vals[key],
      };
    } else {
      tracked.set = vals[key];
    }
    settings.env[key] = vals[key];
  }
  state.createdEnv = Boolean(state.createdEnv || !hadEnv);
  writeJsonPreservingMode(file, settings);
  return "current";
}

/** @param {ReturnType<typeof paths>} p @returns {string} */
function checkClaude(p) {
  const file = join(p.home, ".claude", "settings.json");
  if (!existsSync(file) && !which("claude")) return "absent";
  if (!existsSync(file)) return "missing";
  let settings;
  try { settings = JSON.parse(readFileSync(file, "utf8")); } catch { return "invalid"; }
  if (!isPlainObj(settings) || !isPlainObj(settings.env)) return "differs";
  try {
    const text = readText(p.envPath);
    if (!text) return "differs";
    const expected = parseEnvFile(text);
    for (const key of CLAUDE_ENV_KEYS) {
      if (settings.env[key] !== expected[key]) return "differs";
    }
  } catch { return "differs"; }
  return "current";
}

/** @param {ReturnType<typeof paths>} p @param {Record<string, any>} manifest @param {IO} io */
function restoreClaude(p, manifest, io) {
  const state = manifest.settings?.claude;
  if (!state) return;
  const file = join(p.home, ".claude", "settings.json");
  if (!existsSync(file)) return;
  let settings;
  try { settings = JSON.parse(readFileSync(file, "utf8")); } catch {
    io.warn("  claude settings.json unreadable; not restoring");
    return;
  }
  if (!isPlainObj(settings) || !isPlainObj(settings.env)) return;
  for (const [key, entry] of Object.entries(state.env || {})) {
    const tracked = /** @type {any} */ (entry);
    if (settings.env[key] !== tracked.set) {
      if (Object.prototype.hasOwnProperty.call(settings.env, key)) {
        io.warn(`  claude env ${key} changed since install; left alone`);
      }
      continue;
    }
    if (tracked.prev === null || tracked.prev === undefined) delete settings.env[key];
    else settings.env[key] = tracked.prev;
  }
  if (state.createdEnv && Object.keys(settings.env).length === 0) delete settings.env;
  if (state.createdFile && Object.keys(settings).length === 0) {
    rmSync(file, { force: true });
  } else {
    writeJsonPreservingMode(file, settings);
  }
  delete manifest.settings.claude;
}

/**
 * pi has no CA setting, and settings httpProxy alone makes pi fail TLS
 * (UNABLE_TO_VERIFY_LEAF_SIGNATURE) whenever the process lacks
 * NODE_EXTRA_CA_CERTS.  Proxy + CA therefore come from the environment for
 * pi; clean up any httpProxy patch an earlier install applied.
 * @param {ReturnType<typeof paths>} p @param {Record<string, any>} manifest @param {IO} io
 */
function cleanupPi(p, manifest, io) {
  if (!manifest.settings?.pi) return "env-only";
  restorePi(p, manifest, io);
  io.say("  removed earlier pi httpProxy patch (pi uses the env for proxy and CA)");
  return "env-only";
}

/** @param {ReturnType<typeof paths>} p @returns {string} */
function checkPi(p) {
  const file = join(p.home, ".pi", "agent", "settings.json");
  if (!existsSync(file) && !which("pi")) return "absent";
  return "current";
}

/** @param {ReturnType<typeof paths>} p @param {Record<string, any>} manifest @param {IO} io */
function restorePi(p, manifest, io) {
  const state = manifest.settings?.pi;
  if (!state) return;
  const file = join(p.home, ".pi", "agent", "settings.json");
  if (!existsSync(file)) { delete manifest.settings.pi; return; }
  let settings;
  try { settings = JSON.parse(readFileSync(file, "utf8")); } catch {
    io.warn("  pi settings.json unreadable; not restoring");
    return;
  }
  const tracked = state.httpProxy;
  if (tracked && settings.httpProxy === tracked.set) {
    if (tracked.prev === null || tracked.prev === undefined) delete settings.httpProxy;
    else settings.httpProxy = tracked.prev;
  } else if (tracked && Object.prototype.hasOwnProperty.call(settings, "httpProxy")) {
    io.warn("  pi httpProxy changed since install; left alone");
  }
  if (state.createdFile && Object.keys(settings).length === 0) rmSync(file, { force: true });
  else writeJsonPreservingMode(file, settings);
  delete manifest.settings.pi;
}

/** @param {ReturnType<typeof paths>} p */
function opencodeBinary(p) {
  const onPath = which("opencode");
  if (onPath) return onPath;
  const local = join(p.home, ".opencode", "bin", "opencode");
  return existsSync(local) ? local : null;
}

/** @param {ReturnType<typeof paths>} p @param {Record<string, string>} vals @param {Record<string, any>} manifest @param {IO} io */
function patchOpencode(p, vals, manifest, io) {
  const bin = opencodeBinary(p);
  if (!bin) return "absent";
  const state = manifest.settings.opencode ?? (manifest.settings.opencode = { serviceEnv: {} });
  for (const key of OPENCODE_ENV_KEYS) {
    const r = run(bin, ["service", "set", "env", key, vals[key]], { timeout: 10000 });
    if (r.code !== 0) {
      io.warn(`  opencode service set env ${key} failed: ${(r.stderr || r.stdout).trim().split("\n")[0]}`);
      continue;
    }
    state.serviceEnv[key] = vals[key];
  }
  return Object.keys(state.serviceEnv).length ? "current" : "differs";
}

/** @param {ReturnType<typeof paths>} p @param {Record<string, any>} manifest @returns {string} */
function checkOpencode(p, manifest) {
  if (!opencodeBinary(p)) return "absent";
  const state = manifest.settings?.opencode;
  if (!state || !Object.keys(state.serviceEnv || {}).length) return "missing";
  return "current";
}

/** @param {ReturnType<typeof paths>} p @param {Record<string, any>} manifest @param {IO} io */
function restoreOpencode(p, manifest, io) {
  const state = manifest.settings?.opencode;
  if (!state) return;
  const bin = opencodeBinary(p);
  if (!bin) { delete manifest.settings.opencode; return; }
  for (const key of Object.keys(state.serviceEnv || {})) {
    const r = run(bin, ["service", "unset", "env", key], { timeout: 10000 });
    if (r.code !== 0) io.warn(`  opencode service unset env ${key} failed; remove it manually`);
  }
  delete manifest.settings.opencode;
}

/** @param {string} text @returns {Record<string, string>} */
function parseEnvFile(text) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const line of text.split("\n")) {
    const match = /^export\s+([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
    if (!match) continue;
    let value = match[2].trim();
    if (value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1).replace(/'\\''/g, "'");
    } else if (value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    out[match[1]] = value;
  }
  return out;
}

// ---------------------------------------------------------------- service rendering

/** @param {string} template @param {Record<string, string>} vars */
function fillTemplate(template, vars) {
  let out = template;
  for (const [key, value] of Object.entries(vars)) {
    out = out.replaceAll(`@@${key}@@`, value);
  }
  return out;
}

/** @param {Record<string, string>} vars @returns {string} */
export function renderLaunchdPlist(vars) {
  const template = readFileSync(join(TELEMETRY_DIR, "service", "dev.agentctl.telemetry.plist.tmpl"), "utf8");
  /** @type {Record<string, string>} */
  const escaped = {};
  for (const [k, v] of Object.entries(vars)) escaped[k] = xmlEscape(v);
  return fillTemplate(template, escaped);
}

/** @param {Record<string, string>} vars @returns {string} */
export function renderSystemdUnit(vars) {
  const template = readFileSync(join(TELEMETRY_DIR, "service", "agent-telemetry.service.tmpl"), "utf8");
  return fillTemplate(template, vars);
}

/** @param {string} helperPath @returns {string} */
export function renderEnvLaunchdPlist(helperPath) {
  const template = readFileSync(join(TELEMETRY_DIR, "service", "dev.agentctl.telemetry-env.plist.tmpl"), "utf8");
  return fillTemplate(template, { HELPER: xmlEscape(helperPath) });
}

/** @param {string} envPath @returns {string} */
export function renderEnvHelper(envPath) {
  const template = readFileSync(join(TELEMETRY_DIR, "service", "launchd-env-helper.sh.tmpl"), "utf8");
  const escaped = envPath.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$/g, "\\$").replace(/`/g, "\\`");
  return fillTemplate(template, { ENV_FILE: escaped });
}

/** @param {Record<string, string>} vars @returns {string} */
function renderFallbackLauncher(vars) {
  return [
    "#!/bin/sh",
    "# Generated by agentctl telemetry. Starts the local mitmproxy capture service.",
    `export AGENT_TELEMETRY_CONFIG=${shQuote(vars.CONFIG_FILE)}`,
    `export AGENT_TELEMETRY_STATE=${shQuote(vars.STATE_DIR)}`,
    `exec ${shQuote(vars.MITMDUMP)} --listen-host 127.0.0.1 --listen-port ${shQuote(vars.PORT)} --set ${shQuote("confdir=" + vars.CONFDIR)} --scripts ${shQuote(vars.ADDON)} "$@"`,
    "",
  ].join("\n");
}

/** @param {Record<string, string>} vals */
function environmentDContent(vals) {
  const keys = ["HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy", "NO_PROXY", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE", "CURL_CA_BUNDLE", "GIT_SSL_CAINFO", "REQUESTS_CA_BUNDLE", "AWS_CA_BUNDLE"];
  return "# Generated by agentctl telemetry\n" + keys.map((k) => `${k}=${vals[k]}`).join("\n") + "\n";
}

/** @returns {"darwin" | "systemd" | "manual"} */
function serviceKind() {
  if (process.platform === "darwin") return "darwin";
  if (process.platform === "linux" && which("systemctl")) return "systemd";
  return "manual";
}

/** @param {ReturnType<typeof paths>} p @param {any} cfg @param {Record<string, any>} manifest @param {boolean} start @param {IO} io */
function installService(p, cfg, manifest, start, io) {
  const mitmdump = which("mitmdump");
  if (!mitmdump) throw new Error("mitmdump not found on PATH; cannot install the proxy service");
  const addon = join(TELEMETRY_DIR, "addon.py");
  /** @type {Record<string, string>} */
  const vars = {
    MITMDUMP: mitmdump,
    PORT: String(cfg.port),
    CONFDIR: p.confDir,
    ADDON: addon,
    CONFIG_FILE: p.configPath,
    STATE_DIR: p.stateDir,
    PROXY_LOG: p.proxyLog,
  };
  const vals = envValues(cfg, p);
  const kind = serviceKind();
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  /** @type {any} */
  const service = { kind, files: [] };

  if (kind === "darwin") {
    mkdirSync(p.launchAgentsDir, { recursive: true });
    atomicWrite(p.servicePath, renderLaunchdPlist(vars), 0o644);
    service.files.push(p.servicePath);
    mkdirSync(p.stateDir, { recursive: true, mode: 0o700 });
    atomicWrite(p.envHelperPath, renderEnvHelper(p.envPath), 0o755);
    atomicWrite(p.envAgentPath, renderEnvLaunchdPlist(p.envHelperPath), 0o644);
    service.files.push(p.envAgentPath);
    service.helper = p.envHelperPath;
    if (start) {
      const launchctl = which("launchctl");
      if (!launchctl) {
        throw new Error("launchctl not found; cannot start the telemetry service");
      }
      run(launchctl, ["bootout", `gui/${uid}`, p.servicePath]);
      const r = run(launchctl, ["bootstrap", `gui/${uid}`, p.servicePath]);
      if (r.code !== 0) throw new Error(`launchctl bootstrap failed: ${r.stderr.trim()}`);
      run(launchctl, ["kickstart", "-k", `gui/${uid}/${SERVICE_LABEL}`]);
      run(launchctl, ["bootout", `gui/${uid}`, p.envAgentPath]);
      const envRes = run(launchctl, ["bootstrap", `gui/${uid}`, p.envAgentPath]);
      if (envRes.code !== 0) io.warn(`  could not load GUI env agent (${envRes.stderr.trim()}); new shells still source the env file`);
    }
  } else if (kind === "systemd") {
    mkdirSync(p.systemdDir, { recursive: true });
    atomicWrite(p.systemdUnitPath, renderSystemdUnit(vars), 0o644);
    service.files.push(p.systemdUnitPath);
    atomicWrite(p.environmentDPath, environmentDContent(vals), 0o644);
    service.files.push(p.environmentDPath);
    if (start) {
      const systemctl = which("systemctl");
      if (!systemctl) throw new Error("systemctl not found; cannot start the telemetry service");
      run(systemctl, ["--user", "daemon-reload"]);
      const r = run(systemctl, ["--user", "enable", "--now", "agent-telemetry.service"]);
      if (r.code !== 0) throw new Error(`systemctl --user enable --now failed: ${r.stderr.trim()}`);
    }
  } else {
    mkdirSync(dirname(p.launcherPath), { recursive: true });
    atomicWrite(p.launcherPath, renderFallbackLauncher(vars), 0o755);
    service.launcher = p.launcherPath;
    service.files.push(p.launcherPath);
    if (start) {
      io.warn("  no launchd/systemd service available (Termux/manual host): start the proxy with `agent-telemetry-proxy &`");
    }
  }
  manifest.service = service;
  return kind;
}

/** @param {ReturnType<typeof paths>} p @param {Record<string, any>} manifest @param {IO} io */
function removeService(p, manifest, io) {
  const kind = (manifest.service?.kind) || serviceKind();
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  if (kind === "darwin") {
    const launchctl = which("launchctl");
    if (launchctl) {
      run(launchctl, ["bootout", `gui/${uid}`, p.servicePath]);
      run(launchctl, ["bootout", `gui/${uid}`, p.envAgentPath]);
    }
    rmSync(p.servicePath, { force: true });
    rmSync(p.envAgentPath, { force: true });
    rmSync(p.envHelperPath, { force: true });
  } else if (kind === "systemd") {
    const systemctl = which("systemctl");
    if (systemctl) run(systemctl, ["--user", "disable", "--now", "agent-telemetry.service"]);
    rmSync(p.systemdUnitPath, { force: true });
    if (systemctl) run(systemctl, ["--user", "daemon-reload"]);
    rmSync(p.environmentDPath, { force: true });
  } else {
    rmSync(p.launcherPath, { force: true });
  }
  delete manifest.service;
  io.say("  removed telemetry service");
}

/** @param {ReturnType<typeof paths>} p @param {Record<string, any>} manifest @returns {string} */
function serviceStatus(p, manifest) {
  const kind = (manifest.service?.kind) || serviceKind();
  if (kind === "darwin") {
    if (!existsSync(p.servicePath)) return "missing";
    const launchctl = which("launchctl");
    if (!launchctl) return "differs";
    const uid = typeof process.getuid === "function" ? process.getuid() : 0;
    const r = run(launchctl, ["print", `gui/${uid}/${SERVICE_LABEL}`]);
    return r.code === 0 ? "current" : "differs";
  }
  if (kind === "systemd") {
    if (!existsSync(p.systemdUnitPath)) return "missing";
    const systemctl = which("systemctl");
    if (!systemctl) return "differs";
    const r = run(systemctl, ["--user", "is-active", "agent-telemetry.service"]);
    return r.stdout.trim() === "active" || r.code === 0 ? "current" : "differs";
  }
  if (!existsSync(p.launcherPath)) return "missing";
  return "differs";
}

// ---------------------------------------------------------------- network checks

/** @param {number} port @returns {boolean} */
export function portOpen(port) {
  const script =
    "const net=require('node:net');const s=net.connect({host:'127.0.0.1',port:Number(process.argv[1])});" +
    "s.setTimeout(700);s.on('connect',()=>{s.destroy();process.exit(0)});" +
    "s.on('error',()=>process.exit(1));s.on('timeout',()=>{s.destroy();process.exit(1)});";
  const r = run(process.execPath, ["-e", script, String(port)], { timeout: 1500 });
  return r.code === 0;
}

/** @param {number} port @param {number} [timeoutMs] */
function waitForPort(port, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (portOpen(port)) return true;
    sleepSync(250);
  }
  return false;
}

/** @param {ReturnType<typeof paths>} p @param {Record<string, string>} vals */
function curlThroughProxy(p, vals) {
  const curl = which("curl");
  if (!curl) return { ok: false, detail: "curl not found" };
  const r = run(curl, ["-sS", "--max-time", "8", "-o", "/dev/null", "-w", "%{http_code}", "-x", vals.HTTPS_PROXY, "--cacert", p.bundle, "https://example.com"]);
  if (r.code !== 0) return { ok: false, detail: (r.stderr || r.stdout).trim().split("\n")[0] || `curl exit ${r.code}` };
  return { ok: true, detail: `HTTP ${r.stdout.trim() || "?"}` };
}

/** @param {Record<string, string>} vals */
function herdrEnvStatus(vals) {
  const hc = which("hc");
  if (!hc) return { state: "absent", detail: "hc not on PATH" };
  const r = run(hc, ["exec", "env"], { timeout: 5000 });
  if (r.code !== 0) return { state: "differs", detail: "hc exec env failed" };
  const line = r.stdout.split("\n").find((l) => l.startsWith("HTTPS_PROXY="));
  if (!line) return { state: "differs", detail: "herdr-core has no HTTPS_PROXY" };
  const value = line.slice("HTTPS_PROXY=".length).trim();
  return value === vals.HTTPS_PROXY
    ? { state: "current", detail: value }
    : { state: "differs", detail: `${value} != ${vals.HTTPS_PROXY}` };
}

// ---------------------------------------------------------------- OS trust

/** @param {ReturnType<typeof paths>} p @param {Record<string, any>} manifest @param {IO} io */
function trustOs(p, manifest, io) {
  if (process.platform === "darwin") {
    const sec = which("security");
    if (!sec) { io.warn("  security tool not found; skipped OS trust"); return; }
    const keychain = join(p.home, "Library", "Keychains", "login.keychain-db");
    const r = run(sec, ["add-trusted-cert", "-r", "trustRoot", "-k", keychain, p.caCert]);
    if (r.code === 0) {
      manifest.ca = { ...(manifest.ca || {}), osTrusted: true, certSha1: certSha1(p.caCert) };
      io.say("  trusted the mitmproxy CA in the login keychain");
    } else {
      io.warn(`  could not add CA to login keychain: ${(r.stderr || r.stdout).trim().split("\n")[0]}`);
    }
    return;
  }
  if (process.platform === "linux") {
    io.say("  OS trust (optional, needs root): copy " + p.caCert + " to /usr/local/share/ca-certificates/agent-telemetry-ca.crt and run update-ca-certificates (or update-ca-trust)");
    return;
  }
  io.say("  OS trust is not automated on this platform; agents use the env CA bundle");
}

/** @param {ReturnType<typeof paths>} p @param {Record<string, any>} manifest */
function removeOsTrust(p, manifest) {
  if (process.platform === "darwin" && manifest.ca?.osTrusted) {
    const sec = which("security");
    const sha1 = manifest.ca.certSha1 || certSha1(p.caCert);
    if (sec && sha1) {
      const keychain = join(p.home, "Library", "Keychains", "login.keychain-db");
      run(sec, ["delete-certificate", "-Z", sha1, keychain]);
    }
    manifest.ca.osTrusted = false;
  }
}

// ---------------------------------------------------------------- main commands

/** @param {ReturnType<typeof paths>} p */
function ensureDirs(p) {
  mkdirSync(p.configDir, { recursive: true });
  mkdirSync(p.stateDir, { recursive: true, mode: 0o700 });
  mkdirSync(p.confDir, { recursive: true, mode: 0o700 });
  mkdirSync(p.bodiesDir, { recursive: true, mode: 0o700 });
  mkdirSync(p.backupDir, { recursive: true, mode: 0o700 });
  try { chmodSync(p.stateDir, 0o700); chmodSync(p.confDir, 0o700); chmodSync(p.bodiesDir, 0o700); } catch { /* best effort */ }
}

/**
 * @param {{ home?: string, io?: IO, noStart?: boolean, trustOs?: boolean, portOverride?: number }} [opts]
 * @returns {number}
 */
export function installTelemetry(opts = {}) {
  const io = opts.io ?? CONSOLE_IO;
  const p = paths(opts.home ?? homeDir());
  try {
    const mitmdump = which("mitmdump");
    if (!mitmdump) {
      io.warn("  error: mitmdump not found on PATH; install mitmproxy first (e.g. brew install mitmproxy, sudo apt install mitmproxy, or uv tool install mitmproxy)");
      return 1;
    }
    const cfg = ensureConfigFile(p, opts.portOverride);
    ensureDirs(p);
    const manifest = readManifest(p);

    io.say("telemetry:");
    ensureCa(p, io);
    const roots = readSystemRoots();
    atomicWrite(p.bundle, composeBundle(roots, readFileSync(p.caCert, "utf8")), 0o644);
    const vals = envValues(cfg, p);
    atomicWrite(p.envPath, envFileContent(cfg, p), 0o644);
    io.say(`  env file: ${p.envPath} (proxy ${vals.HTTPS_PROXY})`);

    const fingerprint = certFingerprint(p.caCert);
    const oldSha1 = manifest.ca?.certSha1;
    if (manifest.ca?.fingerprint && manifest.ca.fingerprint !== fingerprint) {
      io.say("  CA changed since last install; refreshing bundle/env/trust");
      if (process.platform === "darwin" && manifest.ca.osTrusted && oldSha1) {
        const sec = which("security");
        if (sec) run(sec, ["delete-certificate", "-Z", oldSha1, join(p.home, "Library", "Keychains", "login.keychain-db")]);
      }
    }
    manifest.ca = { ...(manifest.ca || {}), fingerprint, certSha1: certSha1(p.caCert) };

    patchClaude(p, vals, manifest, io);
    cleanupPi(p, manifest, io);
    patchOpencode(p, vals, manifest, io);
    writeManifest(p, manifest);

    const kind = installService(p, cfg, manifest, !opts.noStart, io);
    writeManifest(p, manifest);

    if (opts.trustOs) trustOs(p, manifest, io);
    writeManifest(p, manifest);

    if (!opts.noStart && kind !== "manual") {
      if (!waitForPort(cfg.port, 8000)) {
        const tail = (readText(p.proxyLog) || "").trim().split("\n").slice(-5).join("\n");
        io.warn(`  error: telemetry service did not start listening on 127.0.0.1:${cfg.port}${tail ? `\n${tail}` : ""}`);
        return 1;
      }
      const check = curlThroughProxy(p, vals);
      if (!check.ok) io.warn(`  warning: proxy started but curl check failed: ${check.detail}`);
      else io.say(`  proxy running at ${vals.HTTPS_PROXY} (${check.detail})`);
    }

    const herdr = herdrEnvStatus(vals);
    if (herdr.state === "absent") {
      io.say("  herdr: hc not found; skipping herdr-core env check");
    } else if (herdr.state === "current") {
      io.say("  herdr: core environment carries the proxy variables");
    } else {
      io.say("  herdr: core does not have the proxy variables yet. Run once: source " + p.envPath + " && hc server stop && hc server start");
    }
    if (process.platform === "darwin" && !manifest.ca?.osTrusted) {
      io.say("  optional OS trust: node scripts/telemetry.mjs install --trust-os (adds the CA to the login keychain)");
    }
    io.say("  new shells source " + p.envPath + " via dotfiles (07-telemetry.zsh); run `node scripts/telemetry.mjs doctor` to verify");
    return 0;
  } catch (e) {
    io.warn(`  error: ${e?.message || e}`);
    return 1;
  }
}

/** @param {{ home?: string, io?: IO }} [opts] */
export function statusTelemetry(opts = {}) {
  const io = opts.io ?? CONSOLE_IO;
  const p = paths(opts.home ?? homeDir());
  const cfg = loadConfig(p);
  const vals = envValues(cfg, p);
  const manifest = readManifest(p);
  let ok = true;
  /** @param {string} label @param {string} state @param {string} [note] @param {boolean} [critical] */
  const row = (label, state, note, critical = true) => {
    const mark = state === "current" ? "●" : state === "missing" ? "○" : state === "absent" ? "·" : "◐";
    io.say(`  ${mark} ${label.padEnd(22)} ${state}${note ? "  " + note : ""}`);
    if (critical && state !== "current" && state !== "absent") ok = false;
  };
  io.say("telemetry:");
  row("mitmdump", which("mitmdump") ? "current" : "missing", which("mitmdump") || "");
  const certText = readText(p.caCert);
  const bundleText = readText(p.bundle);
  const certOk = Boolean(certText && certText.includes("BEGIN CERTIFICATE"));
  const bundleOk = Boolean(bundleText && certText && bundleText.includes(certText.trim()));
  row("mitmproxy CA", certOk ? "current" : "missing", p.caCert);
  row("CA bundle", bundleOk ? "current" : "missing", p.bundle);
  const envText = readText(p.envPath);
  const expectedEnv = envFileContent(cfg, p);
  row("env file", !envText ? "missing" : envText === expectedEnv ? "current" : "differs", p.envPath);
  row("config", existsSync(p.configPath) ? "current" : "missing", `port ${cfg.port}`);
  row("service", serviceStatus(p, manifest), manifest.service?.kind ? `(${manifest.service.kind})` : "");
  const listening = portOpen(cfg.port);
  row(`proxy 127.0.0.1:${cfg.port}`, listening ? "current" : "missing");
  row("claude env", checkClaude(p));
  row("pi (env only)", checkPi(p), "proxy + CA from environment");
  row("opencode service env", checkOpencode(p, manifest));
  const herdr = herdrEnvStatus(vals);
  row("herdr-core env", herdr.state, herdr.detail);
  if (process.platform === "darwin") row("OS trust (optional)", manifest.ca?.osTrusted ? "current" : "missing", undefined, false);
  return ok ? 0 : 2;
}

/** @param {{ home?: string, io?: IO }} [opts] */
export function uninstallTelemetry(opts = {}) {
  return uninstallTelemetryArgs(opts, false);
}

/** @param {{ home?: string, io?: IO }} opts @param {boolean} purge */
function uninstallTelemetryArgs(opts, purge) {
  const io = opts.io ?? CONSOLE_IO;
  const p = paths(opts.home ?? homeDir());
  const manifest = readManifest(p);
  io.say("telemetry:");
  try {
    removeService(p, manifest, io);
    restoreClaude(p, manifest, io);
    restorePi(p, manifest, io);
    restoreOpencode(p, manifest, io);
    removeOsTrust(p, manifest);
    rmSync(p.envPath, { force: true });
    writeManifest(p, manifest);
    if (purge) {
      rmSync(p.stateDir, { recursive: true, force: true });
      rmSync(p.configDir, { recursive: true, force: true });
      io.say("  purged state, bodies, CA and config");
    } else {
      io.say("  kept telemetry state/data under " + p.stateDir + " (use --purge to delete)");
    }
    return 0;
  } catch (e) {
    io.warn(`  error: ${e?.message || e}`);
    return 1;
  }
}

/** @param {{ home?: string, io?: IO }} [opts] */
export function doctorTelemetry(opts = {}) {
  const io = opts.io ?? CONSOLE_IO;
  const p = paths(opts.home ?? homeDir());
  const cfg = loadConfig(p);
  const vals = envValues(cfg, p);
  const manifest = readManifest(p);
  let ok = true;
  io.say("telemetry doctor:");
  /** @param {string} label @param {boolean} pass @param {string} detail @param {boolean} critical */
  const row = (label, pass, detail, critical = true) => {
    io.say(`  ${pass ? "●" : "○"} ${label.padEnd(24)} ${detail}`);
    if (!pass && critical) ok = false;
  };
  row("mitmproxy CA", Boolean(readText(p.caCert)?.includes("BEGIN CERTIFICATE")), p.caCert);
  const bundle = readText(p.bundle);
  row("CA bundle + roots", Boolean(bundle && readText(p.caCert) && bundle.includes(readText(p.caCert).trim())), p.bundle);
  const shellProxy = process.env.HTTPS_PROXY || process.env.https_proxy || "";
  row("current shell env", shellProxy === vals.HTTPS_PROXY, shellProxy ? shellProxy : `not set (source ${p.envPath})`, false);
  const listening = portOpen(cfg.port);
  row("service listening", listening, `127.0.0.1:${cfg.port}`);
  if (listening) {
    const check = curlThroughProxy(p, vals);
    row("proxy TLS + curl", check.ok, check.detail);
  }
  const herdr = herdrEnvStatus(vals);
  if (herdr.state === "absent") row("herdr-core env", true, herdr.detail, false);
  else row("herdr-core env", herdr.state === "current", herdr.state === "current" ? herdr.detail : `${herdr.detail}; run: source ${p.envPath} && hc server stop && hc server start`, true);
  const claude = checkClaude(p);
  row("claude settings env", claude === "current" || claude === "absent", claude, false);
  const pi = checkPi(p);
  row("pi env-only", pi === "current" || pi === "absent", pi === "absent" ? "pi not found" : "no settings patch (env carries proxy + CA)", false);
  const oc = checkOpencode(p, manifest);
  row("opencode service env", oc === "current" || oc === "absent", oc, false);
  if (process.platform === "darwin") row("OS trust (optional)", Boolean(manifest.ca?.osTrusted), manifest.ca?.osTrusted ? "login keychain" : "env bundle works without it", false);
  return ok ? 0 : 1;
}

/** @param {{ home?: string }} [opts] */
function printEnv(opts = {}) {
  const p = paths(opts.home ?? homeDir());
  process.stdout.write(envFileContent(loadConfig(p), p));
  return 0;
}

/**
 * Entry point used by the CLI and install.mjs.
 * @param {string[]} argv
 * @param {IO} [io]
 * @returns {number}
 */
export function runTelemetry(argv, io = CONSOLE_IO) {
  const args = argv.filter((a) => typeof a === "string");
  const cmd = (args.find((a) => !a.startsWith("--")) || "status").toLowerCase();
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const rest = args.filter((a) => !a.startsWith("--") && a !== args.find((x) => !x.startsWith("--")));
  const home = homeDir();
  if (cmd === "install" || cmd === "sync") {
    let portOverride;
    const portIdx = args.findIndex((a) => a === "--port" || a.startsWith("--port="));
    if (portIdx >= 0) {
      const raw = args[portIdx].includes("=") ? args[portIdx].split("=")[1] : args[portIdx + 1];
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1 || n > 65535) { io.warn(`  error: invalid --port ${raw}`); return 1; }
      portOverride = n;
    }
    return installTelemetry({ home, io, noStart: flags.has("--no-start"), trustOs: flags.has("--trust-os"), portOverride });
  }
  if (cmd === "status") return statusTelemetry({ home, io });
  if (cmd === "uninstall") return uninstallTelemetryArgs({ home, io }, flags.has("--purge") || args.includes("--purge"));
  if (cmd === "doctor") return doctorTelemetry({ home, io });
  if (cmd === "print-env") return printEnv({ home });
  if (cmd === "help" || cmd === "-h") {
    io.say("usage: telemetry [install [--no-start] [--trust-os] [--port N] | status | doctor | uninstall [--purge] | print-env]");
    return 0;
  }
  io.warn(`  error: unknown telemetry command '${cmd}' (install | status | doctor | uninstall | print-env)`);
  return 1;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath && resolve(fileURLToPath(import.meta.url)) === invokedPath) {
  process.exit(runTelemetry(process.argv.slice(2)));
}
