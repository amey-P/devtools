#!/usr/bin/env node
// Scan selected services in catalog order. Incremental log reads and cached
// limits are local. Only --limits resolves credentials or contacts vendors.
// --services a,b overrides enabled defaults. --reset-cache clears history.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { dayOf, priceFor, readers, vendors } from "./vendors.mjs";

/** @import { Limits, ProviderUsage, ScanResult, Service, Totals } from "./types.js" */
/** @import { FileState, Reader, ReadJson, Rec, RequestDef, Snapshot, Usage } from "./vendors.mjs" */
/** One cache entry for a session file: provider key, inode, bytes consumed, records kept, st. */
/** @typedef {{ p: string, ino: number, off: number, recs: Rec[], st: FileState }} FileEnt */
/** The scan cache in ~/.cache/herdr-agent-usage/scan.json. */
/** @typedef {{ v: number, files: Record<string, FileEnt>, services: Record<string, Snapshot> }} Cache */
/** [session file, its stat] pairs, as walk() returns them. */
/** @typedef {[string, import("node:fs").Stats][]} FileHits */
/** What rollup() contributes to one provider's entry. */
/** @typedef {Pick<ProviderUsage, "today" | "week" | "daily" | "models" | "estimated">} Rollup */

const HOME = os.homedir();
const DAYS = 7;
const KEEP_MS = (DAYS + 1) * 86400_000;
const CACHE_DIR = path.join(process.env.XDG_CACHE_HOME || path.join(HOME, ".cache"), "herdr-agent-usage");
const CACHE_FILE = path.join(CACHE_DIR, "scan.json");
const CACHE_VERSION = 3;

/** @returns {Service[]} */
function loadServices() {
  const i = process.argv.indexOf("--services");
  const only = i < 0 ? null : new Set((process.argv[i + 1] ?? "").split(",").map((s) => s.trim()));
  /** @type {Service[]} */
  const list = JSON.parse(fs.readFileSync(new URL("./services.json", import.meta.url), "utf8")).services;
  if (!Array.isArray(list) || !list.length || list.some((s) => !s?.key || !Object.hasOwn(vendors, s.key)))
    throw new Error("Invalid catalog");
  return list.filter((s) => only ? only.has(s.key) : s.enabled !== false);
}

// ---------------------------------------------------------------- files

/** @param {string} dir @param {number} cutoff @param {FileHits} out @returns {FileHits} */
function walk(dir, cutoff, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, cutoff, out);
    else if (e.isFile() && e.name.endsWith(".jsonl")) {
      try { const s = fs.statSync(p); if (s.mtimeMs >= cutoff) out.push([p, s]); } catch {}
    }
  }
  return out;
}

/** @param {string} file @param {number} offset @param {number} size @returns {string} */
function readFrom(file, offset, size) {
  const len = size - offset;
  if (len <= 0) return "";
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(len);
    let got = 0;
    while (got < len) {
      const n = fs.readSync(fd, buf, got, len - got, offset + got);
      if (n <= 0) break;
      got += n;
    }
    return buf.subarray(0, got).toString("utf8");
  } finally { fs.closeSync(fd); }
}

/** @returns {Cache} */
function loadCache() {
  try {
    /** @type {any} */ // the cache file as raw JSON (type-checked by `v` below)
    const c = JSON.parse(fs.readFileSync(CACHE_FILE, "utf8"));
    if (c.v === CACHE_VERSION) return c;
  } catch {}
  return { v: CACHE_VERSION, files: {}, services: {} };
}

/** @param {Cache} c @returns {void} */
function saveCache(c) {
  try {
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    const tmp = `${CACHE_FILE}.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(c));
    fs.renameSync(tmp, CACHE_FILE);
  } catch {}
}

/** @param {string} name @param {Reader} prov @param {Cache} cache @param {number} now @returns {Snapshot | null} */
function scanSource(name, prov, cache, now) {
  const cutoff = now - KEEP_MS;
  const keepDay = dayOf(cutoff);
  /** @type {Set<string>} */
  const seen = new Set();
  let newest = null;
  for (const dir of prov.dirs) {
    for (const [file, st] of walk(dir, cutoff, [])) {
      seen.add(file);
      let ent = cache.files[file];
      if (!ent || ent.p !== name || st.size < ent.off || st.ino !== ent.ino) {
        ent = cache.files[file] = { p: name, ino: st.ino, off: 0, recs: [], st: {} };
      }
      if (st.size > ent.off) {
        let text = "";
        try { text = readFrom(file, ent.off, st.size); } catch {}
        const end = text.lastIndexOf("\n");
        if (end >= 0) {
          for (const line of text.slice(0, end).split("\n")) {
            if (!line) continue;
            let o; try { o = JSON.parse(line); } catch { continue; }
            const r = prov.parseLine(o, ent.st);
            if (r && r[0] >= keepDay && r[1] !== "<synthetic>") ent.recs.push(r);
          }
          ent.off += Buffer.byteLength(text.slice(0, end + 1), "utf8");
        }
      }
      ent.recs = ent.recs.filter((r) => r[0] >= keepDay);
      const snap = ent.st.snapshot;
      if (snap && (!newest || Date.parse(snap.at) > Date.parse(newest.at))) {
        const windows = snap.limits.windows.filter((w) => !w.resets_at || Date.parse(w.resets_at) > now);
        if (windows.length) newest = { at: snap.at, limits: { ...snap.limits, windows } };
      }
    }
  }
  // Forget files that aged out or vanished.
  for (const [f, ent] of Object.entries(cache.files)) if (ent.p === name && !seen.has(f)) delete cache.files[f];
  return newest;
}

/** @param {Cache} cache @param {number} now @param {Usage} usage @returns {Rollup} */
function rollup(cache, now, { source, prefix }) {
  /** @type {string[]} */
  const days = [];
  for (let i = DAYS - 1; i >= 0; i--) days.push(dayOf(now - i * 86400_000));
  const byDay = Object.fromEntries(days.map((d) => [d, { in: 0, out: 0, cw: 0, cr: 0, cost: 0, msgs: 0 }]));
  /** @type {Record<string, { tokens: number, cost: number }>} */
  const models = Object.create(null);
  /** @type {Map<string, Rec>} */
  const latest = new Map(); // dedupe: last record per key wins (streamed lines repeat usage)
  /** @type {Rec[]} */
  const plain = [];
  for (const ent of Object.values(cache.files)) {
    if (ent.p !== source) continue;
    for (const r of ent.recs) { if (r[8]) latest.set(r[8], r); else plain.push(r); }
  }
  let estimated = false;
  for (const r of [...latest.values(), ...plain]) {
    const b = byDay[r[0]];
    if (!b || (prefix && !r[1].startsWith(prefix))) continue;
    const [, model, i, o, w5, w1, cr, cost] = r;
    let c = cost;
    if (c == null) {
      const pr = priceFor(model);
      if (pr) {
        estimated = true;
        c = (i * pr[0] + o * pr[1] + w5 * pr[2] + w1 * pr[3] + cr * pr[4]) / 1e6;
      } else c = 0;
    }
    b.in += i; b.out += o; b.cw += w5 + w1; b.cr += cr; b.cost += c; b.msgs += 1;
    const m = (models[model] ??= { tokens: 0, cost: 0 });
    m.tokens += i + o + w5 + w1 + cr; m.cost += c;
  }
  /** @type {(list: string[]) => Totals} */
  const total = (list) => list.reduce((a, d) => {
    const b = byDay[d];
    for (const k of /** @type {(keyof Totals)[]} */ (Object.keys(a))) a[k] += b[k];
    return a;
  }, { in: 0, out: 0, cw: 0, cr: 0, cost: 0, msgs: 0 });
  const top = Object.entries(models).sort((a, b) => b[1].tokens - a[1].tokens).slice(0, 4)
    .map(([model, v]) => ({ model, ...v }));
  return {
    today: total([days[days.length - 1]]),
    week: total(days),
    daily: days.map((d) => { const b = byDay[d]; return { day: d, tokens: b.in + b.out + b.cw + b.cr, cost: b.cost }; }),
    models: top,
    estimated,
  };
}

// ---------------------------------------------------------------- limits

const jsonFiles = new Map();
/** @type {ReadJson} */
function readJson(file) {
  if (!jsonFiles.has(file)) {
    let value = null;
    try { value = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
    jsonFiles.set(file, value);
  }
  return jsonFiles.get(file);
}

/** @param {RequestDef} def @returns {Promise<Limits>} */
async function fetchLimits(def) {
  try {
    const auth = def.auth(readJson);
    if (!auth) return { state: "signed-out" };
    const { bearer, headers, plan, expiresAtMs } = auth;
    if (expiresAtMs != null && expiresAtMs <= Date.now()) return { state: "stale", plan };
    const url = typeof def.url === "function" ? def.url(readJson) : def.url;
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${bearer}`, "User-Agent": "herdr-agent-usage", ...headers },
      signal: AbortSignal.timeout(10_000), redirect: "error",
    });
    if (res.status === 401) return { state: "stale", plan };
    if (!res.ok) return { state: "error", plan, error: `HTTP ${res.status}` };
    return { source: "api", plan, ...def.parse(await res.json(), Date.now()) };
  } catch {
    // Network and JSON errors can include request details or response fragments.
    return { state: "error", error: "Request failed" };
  }
}

async function main() {
  if (process.argv.includes("--reset-cache")) {
    fs.rmSync(CACHE_DIR, { recursive: true, force: true });
    return;
  }
  const now = Date.now();
  /** @type {ScanResult} */
  const out = { at: new Date(now).toISOString(), providers: {} };
  let services;
  try { services = loadServices(); }
  catch { return { ...out, error: "Could not load services.json" }; }
  if (!services.length) return out;
  const cache = loadCache();
  /** @type {Map<string, Snapshot | null>} */
  const snapshots = new Map();
  for (const { key, label, icon, brand, program, apps } of services) {
    const { usage } = vendors[key];
    const meta = { label: label ?? key, icon, brand, program, apps };
    out.providers[key] = { meta };
    if (!usage) continue;
    try {
      const { source } = usage;
      if (!snapshots.has(source)) snapshots.set(source, scanSource(source, readers[source], cache, now));
      Object.assign(out.providers[key], rollup(cache, now, usage));
    } catch {
      out.providers[key].error = "Could not read usage";
    }
  }

  // Cache remote results separately so new log snapshots can supersede a
  // fallback between refreshes without changing the time it was observed.
  await Promise.all(services.map(async ({ key }) => {
    const { limits, usage } = vendors[key];
    if (!limits) return;
    if (process.argv.includes("--limits")) {
      const result = await fetchLimits(limits);
      cache.services[key] = { at: new Date().toISOString(), limits: result };
    }
    let hit = cache.services[key];
    const snap = limits.fallback === "snapshot" && snapshots.get(usage.source);
    if (snap && !hit?.limits.windows?.length) {
      hit = { at: snap.at, limits: { ...snap.limits, source: "logs", as_of: snap.at,
        error: hit?.limits.error ?? hit?.limits.state } };
    }
    if (hit) Object.assign(out.providers[key], { limits: hit.limits, limits_at: hit.at });
  }));
  saveCache(cache);
  return out;
}

main().then((out) => {
  if (out) process.stdout.write(JSON.stringify(out));
}).catch(() => {
  if (process.argv.includes("--reset-cache")) { process.exitCode = 1; return; }
  process.stdout.write(JSON.stringify({ at: new Date().toISOString(), error: "Scan failed", providers: {} }));
});
