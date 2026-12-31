import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync, rmSync,
} from "node:fs";
import { platform, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  composeBundle, DEFAULT_CONFIG, envFileContent, normalizeConfig, paths, renderEnvHelper,
  renderEnvLaunchdPlist, renderLaunchdPlist, renderSystemdUnit, shQuote,
} from "../telemetry.mjs";

const SCRIPT = fileURLToPath(new URL("../telemetry.mjs", import.meta.url));
const ROOT_PEM = "-----BEGIN CERTIFICATE-----\nUk9PVEZJWFRVUkU=\n-----END CERTIFICATE-----\n";
const CA_PEM = "-----BEGIN CERTIFICATE-----\nQ0FGSVhUVVJF\n-----END CERTIFICATE-----\n";
const CA2_PEM = "-----BEGIN CERTIFICATE-----\nQ0EyRklYVFVSRQ==\n-----END CERTIFICATE-----\n";

function fixture(t, { config, claudeSettings, piSettings } = {}) {
  const home = mkdtempSync(join(tmpdir(), "agent-telemetry-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  const mitmdump = join(bin, "mitmdump");
  writeFileSync(mitmdump, "#!/bin/sh\nexit 0\n");
  chmodSync(mitmdump, 0o755);
  const p = paths(home);
  mkdirSync(p.confDir, { recursive: true });
  writeFileSync(p.caCert, CA_PEM);
  writeFileSync(join(p.confDir, "mitmproxy-ca.pem"), "PRIVATE KEY\n");
  const roots = join(home, "roots.pem");
  writeFileSync(roots, ROOT_PEM);
  mkdirSync(dirname(p.configPath), { recursive: true });
  if (config) writeFileSync(p.configPath, JSON.stringify(config, null, 2) + "\n");
  mkdirSync(join(home, ".claude"), { recursive: true });
  writeFileSync(join(home, ".claude", "settings.json"),
    JSON.stringify(claudeSettings ?? { hooks: { Stop: [] }, env: { FOO: "bar", HTTPS_PROXY: "http://old:1" } }, null, 2) + "\n");
  mkdirSync(join(home, ".pi", "agent"), { recursive: true });
  writeFileSync(join(home, ".pi", "agent", "settings.json"),
    JSON.stringify(piSettings ?? { defaultProvider: "deepseek", httpProxy: "http://old:1" }, null, 2) + "\n");
  const env = {
    ...process.env,
    HOME: home,
    AGENT_TELEMETRY_HOME: home,
    PATH: bin,
    AGENT_TELEMETRY_SYSTEM_ROOTS: roots,
  };
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { env, encoding: "utf8" });
  const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
  return { home, bin, p, env, run, readJson };
}

test("bundles and normalizes config", () => {
  assert.equal(composeBundle(ROOT_PEM, CA_PEM), ROOT_PEM.trim() + "\n" + CA_PEM);
  assert.equal(composeBundle("", CA_PEM), CA_PEM);
  assert.throws(() => composeBundle(ROOT_PEM, "not a cert"), /missing or invalid/);
  const cfg = normalizeConfig({ port: 99999, captureBodies: false, bodyMaxBytes: -1, keepMetaDays: 3, llmHosts: ["a.com"], noProxyExtra: ["corp"] });
  assert.equal(cfg.port, DEFAULT_CONFIG.port);
  assert.equal(cfg.captureBodies, false);
  assert.equal(cfg.bodyMaxBytes, DEFAULT_CONFIG.bodyMaxBytes);
  assert.equal(cfg.keepMetaDays, 3);
  assert.deepEqual(cfg.llmHosts, ["a.com"]);
  assert.deepEqual(cfg.noProxyExtra, ["corp"]);
  assert.match(shQuote("a'b c"), /'a'\\''b c'/);
  const p = paths("/tmp/home with space");
  assert.match(renderEnvHelper(p.envPath), /home with space/);
  const plist = renderLaunchdPlist({ MITMDUMP: "/bin/mitm&dump", PORT: "48217", CONFDIR: "/c", ADDON: "/a.py", CONFIG_FILE: "/cfg.json", STATE_DIR: "/state", PROXY_LOG: "/p.log" });
  assert.match(plist, /mitm&amp;dump/);
  assert.match(renderEnvLaunchdPlist(p.envHelperPath), /telemetry-env/);
  const unit = renderSystemdUnit({ MITMDUMP: "/bin/mitmdump", PORT: "48217", CONFDIR: "/c", ADDON: "/a.py", CONFIG_FILE: "/cfg.json", STATE_DIR: "/state", PROXY_LOG: "/p.log" });
  assert.match(unit, /ExecStart=\/bin\/mitmdump --listen-host 127\.0\.0\.1 --listen-port 48217/);
});

test("install writes env, config, bundle, service and patches agent settings", (t) => {
  const { home, p, run, readJson, bin } = fixture(t);
  const r = run("install", "--no-start");
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const envText = readFileSync(p.envPath, "utf8");
  assert.match(envText, /export HTTPS_PROXY='http:\/\/127\.0\.0\.1:48217'/);
  assert.match(envText, /export https_proxy='http:\/\/127\.0\.0\.1:48217'/);
  assert.match(envText, /export NO_PROXY='localhost,127\.0\.0\.1,::1'/);
  assert.match(envText, new RegExp(`export NODE_EXTRA_CA_CERTS='${p.caCert.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}'`));
  assert.match(envText, /export SSL_CERT_FILE=/);
  assert.equal(statSync(p.envPath).mode & 0o777, 0o644);
  const bundle = readFileSync(p.bundle, "utf8");
  assert.match(bundle, /Uk9PVEZJWFRVUkU=/);
  assert.match(bundle, /Q0FGSVhUVVJF/);
  const cfg = readJson(p.configPath);
  assert.equal(cfg.port, 48217);
  assert.equal(cfg.captureBodies, true);
  assert.ok(cfg.llmHosts.includes("api.anthropic.com"));

  const claude = readJson(join(home, ".claude", "settings.json"));
  assert.deepEqual(claude.hooks, { Stop: [] });
  assert.equal(claude.env.FOO, "bar");
  assert.equal(claude.env.HTTPS_PROXY, "http://127.0.0.1:48217");
  assert.equal(claude.env.HTTP_PROXY, "http://127.0.0.1:48217");
  assert.equal(claude.env.NO_PROXY, "localhost,127.0.0.1,::1");
  assert.equal(claude.env.NODE_EXTRA_CA_CERTS, p.caCert);
  const pi = readJson(join(home, ".pi", "agent", "settings.json"));
  assert.equal(pi.defaultProvider, "deepseek");
  // pi is env-only: its own httpProxy setting is not touched (it has no CA setting).
  assert.equal(pi.httpProxy, "http://old:1");

  const manifest = readJson(p.managedPath);
  assert.equal(manifest.settings.claude.env.HTTPS_PROXY.prev, "http://old:1");
  assert.equal(manifest.settings.claude.env.HTTP_PROXY.prev, null);
  assert.equal(manifest.settings.pi, undefined);
  assert.equal(manifest.ca.fingerprint.length, 64);
  const backup = readFileSync(join(p.backupDir, "claude-settings.json"), "utf8");
  assert.match(backup, /"http:\/\/old:1"/);

  if (platform() === "darwin") {
    assert.ok(existsSync(p.servicePath));
    const plist = readFileSync(p.servicePath, "utf8");
    assert.match(plist, /dev\.agentctl\.telemetry/);
    assert.match(plist, new RegExp(join(bin, "mitmdump").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    assert.match(plist, /--listen-port/);
    assert.match(plist, /<string>48217<\/string>/);
    assert.ok(existsSync(p.envAgentPath));
    assert.ok(existsSync(p.envHelperPath));
  } else {
    assert.ok(existsSync(p.systemdUnitPath));
    assert.ok(existsSync(p.environmentDPath));
  }
});

test("install is idempotent and preserves previous values", (t) => {
  const { home, p, run, readJson } = fixture(t);
  assert.equal(run("install", "--no-start").status, 0);
  const beforeClaude = readFileSync(join(home, ".claude", "settings.json"), "utf8");
  const beforePi = readFileSync(join(home, ".pi", "agent", "settings.json"), "utf8");
  const beforeManifest = readJson(p.managedPath);
  assert.equal(run("install", "--no-start").status, 0);
  assert.equal(readFileSync(join(home, ".claude", "settings.json"), "utf8"), beforeClaude);
  assert.equal(readFileSync(join(home, ".pi", "agent", "settings.json"), "utf8"), beforePi);
  const afterManifest = readJson(p.managedPath);
  assert.equal(afterManifest.settings.claude.env.HTTPS_PROXY.prev, beforeManifest.settings.claude.env.HTTPS_PROXY.prev);
  assert.equal(afterManifest.settings.pi, undefined);
});

test("install migrates away an older pi httpProxy patch", (t) => {
  const fx = fixture(t, { piSettings: { defaultProvider: "deepseek" } });
  const piPath = join(fx.home, ".pi", "agent", "settings.json");
  // Simulate state/leftovers from an install that patched pi httpProxy.
  const patched = fx.readJson(piPath);
  patched.httpProxy = "http://127.0.0.1:48217";
  writeFileSync(piPath, JSON.stringify(patched, null, 2) + "\n");
  mkdirSync(fx.p.stateDir, { recursive: true });
  writeFileSync(fx.p.managedPath, JSON.stringify({
    version: 1,
    settings: {
      claude: { env: {}, createdFile: false, backup: null },
      pi: { createdFile: false, backup: null, httpProxy: { prev: null, set: "http://127.0.0.1:48217" } },
    },
    ca: {}, service: {},
  }, null, 2) + "\n");
  const r = fx.run("install", "--no-start");
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /removed earlier pi httpProxy patch/);
  const pi = fx.readJson(piPath);
  assert.equal(pi.httpProxy, undefined);
  assert.equal(pi.defaultProvider, "deepseek");
  assert.equal(fx.readJson(fx.p.managedPath).settings.pi, undefined);
});

test("existing config port is respected and --port overrides it", (t) => {
  const { p, run, readJson } = fixture(t, { config: { port: 9191, noProxyExtra: ["corp.local"] } });
  assert.equal(run("install", "--no-start").status, 0);
  const envText = readFileSync(p.envPath, "utf8");
  assert.match(envText, /export HTTPS_PROXY='http:\/\/127\.0\.0\.1:9191'/);
  assert.match(envText, /export NO_PROXY='localhost,127\.0\.0\.1,::1,corp\.local'/);
  assert.equal(readJson(p.configPath).port, 9191);
  assert.equal(run("print-env").status, 0);
  // print-env reflects the configured port too
  const out = run("print-env").stdout;
  assert.match(out, /127\.0\.0\.1:9191/);

  const other = fixture(t);
  assert.equal(other.run("install", "--no-start", "--port", "9292").status, 0);
  assert.equal(other.readJson(other.p.configPath).port, 9292);
  assert.match(readFileSync(other.p.envPath, "utf8"), /127\.0\.0\.1:9292/);
});

test("CA rotation refreshes bundle and fingerprint", (t) => {
  const { p, run, readJson } = fixture(t);
  assert.equal(run("install", "--no-start").status, 0);
  const oldFp = readJson(p.managedPath).ca.fingerprint;
  writeFileSync(p.caCert, CA2_PEM);
  assert.equal(run("install", "--no-start").status, 0);
  const manifest = readJson(p.managedPath);
  assert.notEqual(manifest.ca.fingerprint, oldFp);
  const bundle = readFileSync(p.bundle, "utf8");
  assert.match(bundle, /Q0EyRklYVFVSRQ==/);
  assert.doesNotMatch(bundle, /Q0FGSVhUVVJF/);
});

test("uninstall restores settings and removes generated files, keeping data unless purged", (t) => {
  const { home, p, run, readJson } = fixture(t);
  assert.equal(run("install", "--no-start").status, 0);
  // Simulate state data to ensure plain uninstall keeps it.
  mkdirSync(p.stateDir, { recursive: true });
  writeFileSync(p.dbPath, "keep-me");
  const r = run("uninstall");
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const claude = readJson(join(home, ".claude", "settings.json"));
  assert.equal(claude.env.FOO, "bar");
  assert.equal(claude.env.HTTPS_PROXY, "http://old:1");
  assert.equal(claude.env.HTTP_PROXY, undefined);
  assert.equal(claude.env.NO_PROXY, undefined);
  assert.equal(claude.env.NODE_EXTRA_CA_CERTS, undefined);
  assert.deepEqual(claude.hooks, { Stop: [] });
  const pi = readJson(join(home, ".pi", "agent", "settings.json"));
  assert.equal(pi.httpProxy, "http://old:1");
  assert.equal(existsSync(p.envPath), false);
  assert.equal(existsSync(p.servicePath), false);
  assert.equal(existsSync(p.envAgentPath), false);
  assert.equal(existsSync(p.envHelperPath), false);
  assert.equal(existsSync(p.dbPath), true);
  assert.equal(existsSync(p.caCert), true);

  // Reinstall and purge state + config.
  assert.equal(run("install", "--no-start").status, 0);
  const purge = run("uninstall", "--purge");
  assert.equal(purge.status, 0, purge.stderr + purge.stdout);
  assert.equal(existsSync(p.stateDir), false);
  assert.equal(existsSync(p.configDir), false);
});

test("uninstall leaves user-edited keys alone and reports it", (t) => {
  const { home, p, run, readJson } = fixture(t);
  assert.equal(run("install", "--no-start").status, 0);
  const claudePath = join(home, ".claude", "settings.json");
  const settings = readJson(claudePath);
  settings.env.HTTPS_PROXY = "http://custom:9";
  writeFileSync(claudePath, JSON.stringify(settings, null, 2) + "\n");
  const r = run("uninstall");
  assert.equal(r.status, 0);
  const after = readJson(claudePath);
  assert.equal(after.env.HTTPS_PROXY, "http://custom:9");
  assert.match(r.stdout + r.stderr, /changed since install|left alone/);
});

test("status and doctor report missing pieces without crashing", (t) => {
  const { run, p } = fixture(t);
  const status = run("status");
  assert.equal(status.status, 2);
  assert.match(status.stdout, /telemetry:/);
  assert.match(status.stdout, /mitmdump/);
  const doctor = run("doctor");
  assert.equal(doctor.status, 1);
  assert.match(doctor.stdout, /telemetry doctor:/);
  assert.match(doctor.stdout, /claude settings env/);
  // env file absent before install
  assert.equal(existsSync(p.envPath), false);
});
