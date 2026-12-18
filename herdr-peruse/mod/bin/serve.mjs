#!/usr/bin/env node
// Peruse in the browser: the same reviews as the Herdr pane, with the same actions, on http://127.0.0.1:<web.port>/.
//
// Started in the background by the bridge whenever a review opens (web.mjs startWeb), or by `peruse.mjs web`.
// One instance: a second one finds the port taken and exits. It exits on its own once no review needs the person
// and none of the agents that asked are still there, for 2 hours ($PERUSE_WEB_GRACE_MS).
//
// Reach: it listens on 127.0.0.1 only. From other devices, `peruse.mjs web --tailscale` has `tailscale serve` proxy
// the same port on the tailnet (HTTPS if the tailnet has certificates, else HTTP). Requests must name a local host,
// a tailnet name or address, or a one-label name (no DNS rebinding), and writes must come from such an origin.
//
//   GET  /  ·  /r/<id>                     the page (web/index.html; it routes itself)
//   GET  /app.js  ·  /marked.js        its scripts
//   GET  /api/health                       {ok, app: "peruse"}
//   GET  /api/reviews                      every review, newest first (web.mjs summary)
//   GET  /api/reviews/<id>                 {review, request, blocks, html, decision, sent, draft}
//   GET  /api/reviews/<id>/state           {state, at}: the page polls it
//   POST /api/reviews/<id>/decide          {action: approve | approve-notes | deny | answer | clarify | dismiss | read, annotations?, answers?, notes?, asks?}
//   POST /api/reviews/<id>/send            {annotations}: send mode, types the notes into the agent
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.mjs";
import { Refused, buildDecision, contentOf, herdrLs, anyLive, listReviews, readReview, sendNotes, summary, writeDecision } from "./web.mjs";

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "web");
const cfg = loadConfig();
const PORT = Number(process.env.PERUSE_WEB_PORT) || cfg.web?.port || 47391;
const GRACE = Number(process.env.PERUSE_WEB_GRACE_MS) || 2 * 3600e3;
const TICK = Math.min(5 * 60e3, Math.max(1000, GRACE / 4));
const MAX_BODY = 2 << 20;

/** The files the page is made of: nothing else is served.
 *  @type {Record<string, [file: string, type: string]>} */
const ASSETS = {
  "/app.js": ["app.js", "text/javascript; charset=utf-8"],
  "/marked.js": ["marked.js", "text/javascript; charset=utf-8"],
};
// Agent content is untrusted: no inline or outside scripts, no framing by other sites.
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; "
  + "frame-src 'self' about:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** A host name the server answers to: this machine, or its tailnet name. @param {string | undefined} host */
function allowedHost(host) {
  if (!host) return false;
  let name;
  try { name = new URL(`http://${host}`).hostname.toLowerCase(); } catch { return false; }
  if (name === "127.0.0.1" || name === "localhost" || name === "[::1]" || name.endsWith(".ts.net")) return true;
  // A Tailscale address (100.64.0.0/10), or a one-label name such as the short MagicDNS name (http://mac-mini:<port>):
  // neither can be pointed at this machine by an outside site's DNS.
  const ip = /^100\.(\d+)\.\d+\.\d+$/.exec(name);
  if (ip && Number(ip[1]) >= 64 && Number(ip[1]) <= 127) return true;
  return /^[a-z0-9-]+$/.test(name);
}

/** @param {import("node:http").ServerResponse} res @param {number} status @param {unknown} body */
function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

/** @param {import("node:http").IncomingMessage} req @returns {Promise<any>} */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    /** @type {Buffer[]} */
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Refused(413, "Too large.")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); }
      catch { reject(new Refused(400, "Not JSON.")); }
    });
    req.on("error", reject);
  });
}

let lastLive = Date.now();

/** @param {import("node:http").IncomingMessage} req @param {import("node:http").ServerResponse} res */
async function handle(req, res) {
  if (!allowedHost(req.headers.host)) { res.writeHead(403, { "content-type": "text/plain" }); res.end("Host not allowed.\n"); return; }
  lastLive = Date.now();
  const url = new URL(req.url ?? "/", "http://local");
  const path = url.pathname;
  const method = req.method === "HEAD" ? "GET" : req.method ?? "GET";

  if (method === "POST") {
    const origin = req.headers.origin;
    if (!origin || !allowedHost(safeHost(origin))) { json(res, 403, { error: "Cross-origin request refused." }); return; }
  } else if (method !== "GET" && method !== "HEAD") { json(res, 405, { error: "Method not allowed." }); return; }

  if (method === "GET" && (path === "/" || /^\/r\/[\w-]+$/.test(path))) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": CSP,
      "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" });
    res.end(readFileSync(join(WEB, "index.html")));
    return;
  }
  const asset = Object.hasOwn(ASSETS, path) ? ASSETS[path] : null;
  if (method === "GET" && asset) {
    res.writeHead(200, { "content-type": asset[1], "cache-control": "no-cache", "x-content-type-options": "nosniff" });
    res.end(readFileSync(join(WEB, asset[0])));
    return;
  }
  if (path === "/api/health") { json(res, 200, { ok: true, app: "peruse" }); return; }
  if (path === "/api/reviews" && method === "GET") { json(res, 200, { reviews: listReviews().map(summary) }); return; }

  const m = /^\/api\/reviews\/([\w-]+)(?:\/(state|decide|send))?$/.exec(path);
  if (!m) { json(res, 404, { error: "Not found." }); return; }
  const r = readReview(m[1]);
  if (!r) { json(res, 404, { error: "No such review." }); return; }
  const what = m[2] ?? "";

  if (method === "GET" && what === "") {
    const { blocks, html } = contentOf(r.req);
    const { content: _c, plan: _p, ...request } = r.req;
    json(res, 200, { review: summary(r), request, blocks, html, decision: r.decision, sent: r.sent, draft: r.draft });
    return;
  }
  if (method === "GET" && what === "state") { json(res, 200, { state: r.state, at: r.at }); return; }
  if (method === "POST" && what === "decide") {
    const body = await readBody(req);
    const d = buildDecision(r, body, loadConfig().prompts);
    writeDecision(r, d);
    json(res, 200, { ok: true, decision: d });
    return;
  }
  if (method === "POST" && what === "send") {
    const body = await readBody(req);
    const sent = await sendNotes(r, body?.annotations, loadConfig().prompts);
    json(res, 200, { ok: true, sent });
    return;
  }
  json(res, 405, { error: "Method not allowed." });
}

/** The host:port of an Origin header ("" when it isn't a URL). @param {string} origin */
function safeHost(origin) {
  try { return new URL(origin).host; } catch { return ""; }
}

const server = createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (res.headersSent) { res.end(); return; }
    json(res, e instanceof Refused ? e.status : 500, { error: e instanceof Refused ? e.message : `Server error: ${e?.message ?? e}` });
  });
});

server.on("error", (e) => {
  // Another instance has the port: it serves the same spool, so this one isn't needed.
  if (/** @type {NodeJS.ErrnoException} */ (e).code === "EADDRINUSE") process.exit(0);
  console.error(`peruse web: ${e.message}`);
  process.exit(1);
});

server.listen(PORT, "127.0.0.1", () => {
  if (process.env.PERUSE_WEB_VERBOSE) console.log(`peruse web on http://127.0.0.1:${PORT}/`);
});

// Stay up while a review needs the person and the agent that asked is still around; then, after the grace, leave.
setInterval(async () => {
  if (anyLive(listReviews(), await herdrLs())) lastLive = Date.now();
  if (Date.now() - lastLive >= GRACE) process.exit(0);
}, TICK);
