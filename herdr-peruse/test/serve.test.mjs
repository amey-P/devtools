// The web server (mod/bin/serve.mjs) over HTTP, against a temp herdr-app home.
//   node --test herdr-peruse/test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SERVE = new URL("../mod/bin/serve.mjs", import.meta.url).pathname;
const HOME = mkdtempSync(join(tmpdir(), "peruse-serve-"));
const SPOOL = join(HOME, "data", "peruse");

/** A free port. @returns {Promise<number>} */
const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });

/** @param {number} port @param {string} method @param {string} path @param {{ host?: string; origin?: string; body?: unknown }} [o] */
function call(port, method, path, { host = `127.0.0.1:${port}`, origin, body } = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const r = request({ host: "127.0.0.1", port, method, path, headers: { host, ...(origin ? { origin } : {}), ...(data ? { "content-type": "application/json" } : {}) } }, (res) => {
      let t = "";
      res.on("data", (c) => (t += c));
      res.on("end", () => { let j = null; try { j = JSON.parse(t); } catch {} resolve({ status: res.statusCode, json: j, text: t, headers: res.headers }); });
    });
    r.on("error", reject);
    if (data) r.write(data);
    r.end();
  });
}

/** @param {Record<string, any>} req */
function review(id, req = {}) {
  const dir = join(SPOOL, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "request.json"), JSON.stringify({ id, kind: "plan", mode: "decision", terminal: "t-none", target: "t-none",
    title: "A plan", content: "# Plan\n\n- one\n- two\n", file: null, created: Date.now(), version: 1, ...req }));
  return dir;
}

/** Starts a server; resolves once it answers. */
async function start(env = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, [SERVE], { env: { PATH: process.env.PATH, HERDR_APP_HOME: HOME, PERUSE_WEB_PORT: String(port), ...env }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try { if ((await call(port, "GET", "/api/health")).json?.ok) return { port, child }; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  child.kill();
  throw new Error("server didn't start");
}

const { port, child } = await start();
after(() => child.kill());
const ORIGIN = `http://127.0.0.1:${port}`;

test("lists and shows reviews, split into the view's blocks", async () => {
  review("rv-s1-aaaa");
  const list = await call(port, "GET", "/api/reviews");
  assert.equal(list.status, 200);
  assert.ok(list.json.reviews.some((r) => r.id === "rv-s1-aaaa" && r.state === "pending"));
  const one = await call(port, "GET", "/api/reviews/rv-s1-aaaa");
  assert.deepEqual(one.json.blocks.map((b) => b.kind), ["heading", "item", "item"]);
  assert.equal(one.json.request.content, undefined);
});

test("refuses foreign hosts and cross-origin writes", async () => {
  review("rv-s2-aaaa");
  assert.equal((await call(port, "GET", "/api/reviews", { host: "evil.example" })).status, 403);
  assert.equal((await call(port, "GET", "/api/reviews", { host: `box.tail1234.ts.net:${port}` })).status, 200);
  assert.equal((await call(port, "GET", "/api/reviews", { host: `mac-mini:${port}` })).status, 200);
  assert.equal((await call(port, "GET", "/api/reviews", { host: `100.101.102.103:${port}` })).status, 200);
  assert.equal((await call(port, "GET", "/api/reviews", { host: `8.8.8.8:${port}` })).status, 403);
  assert.equal((await call(port, "GET", "/api/reviews", { host: `peruse.attacker.com:${port}` })).status, 403);
  assert.equal((await call(port, "POST", "/api/reviews/rv-s2-aaaa/decide", { body: { action: "approve" } })).status, 403);
  assert.equal((await call(port, "POST", "/api/reviews/rv-s2-aaaa/decide", { origin: "https://evil.example", body: { action: "approve" } })).status, 403);
});

test("decides once: a second decision gets 409", async () => {
  const dir = review("rv-s3-aaaa");
  const deny = await call(port, "POST", "/api/reviews/rv-s3-aaaa/decide", { origin: ORIGIN,
    body: { action: "deny", annotations: [{ id: "a1", block: 1, type: "comment", quote: "- one", text: "smaller" }] } });
  assert.equal(deny.status, 200, deny.text);
  const d = JSON.parse(readFileSync(join(dir, "decision.json"), "utf8"));
  assert.equal(d.decision, "deny");
  assert.match(d.feedback, /# Plan Feedback[\s\S]*smaller/);
  assert.equal((await call(port, "POST", "/api/reviews/rv-s3-aaaa/decide", { origin: ORIGIN, body: { action: "approve" } })).status, 409);
  assert.equal((await call(port, "GET", "/api/reviews/rv-s3-aaaa/state")).json.state, "changes");
});

test("unknown paths and ids are 404s", async () => {
  assert.equal((await call(port, "GET", "/../config.json")).status, 404);
  assert.equal((await call(port, "GET", "/api/reviews/..%2f..%2fetc")).status, 404);
  assert.equal((await call(port, "GET", "/web/index.html")).status, 404);
});

test("a second server on the same port leaves; an idle one exits after the grace", async () => {
  const dup = spawn(process.execPath, [SERVE], { env: { PATH: process.env.PATH, HERDR_APP_HOME: HOME, PERUSE_WEB_PORT: String(port) }, stdio: "ignore" });
  assert.equal(await new Promise((r) => dup.on("exit", r)), 0);
  // Nothing live in its own spool (the asking terminal is gone): it exits.
  const home = mkdtempSync(join(tmpdir(), "peruse-idle-"));
  const p = await freePort();
  const idle = spawn(process.execPath, [SERVE], { env: { PATH: process.env.PATH, HERDR_APP_HOME: home, PERUSE_WEB_PORT: String(p), PERUSE_WEB_GRACE_MS: "1500" }, stdio: "ignore" });
  const code = await new Promise((r) => { idle.on("exit", r); setTimeout(() => { idle.kill(); r("still running"); }, 8000); });
  assert.equal(code, 0);
});
