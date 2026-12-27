// Peruse in the browser: what the web server (serve.mjs) does with the spool, kept apart from HTTP so it's testable.
//
// The server is a second client of the spool (see the top of bridge.mjs), beside the review view (reader.js):
//   - it reads request.json / decision.json / sent.json / draft.json / cancelled to list reviews and their state,
//   - it writes decision.json exactly as the view does (first writer wins: whoever decides first, pane or page),
//     and the waiting bridge picks it up and closes the pane,
//   - in send mode it types notes into the agent with `hc send` and writes sent.json, as the view does.
// It never writes draft.json: the view owns it (the page keeps its own notes in the browser).
/** @import { Annotation, Decision, RawTree, ReviewConfig, ReviewRequest } from "../types.js" */

import { execFile, spawn } from "node:child_process";
import { existsSync, linkSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { splitBlocks, splitHtmlBlocks } from "../blocks.js";
import { toMarkdown } from "../feedback.js";
import { framing, notesFraming } from "../framing.js";

const appHome = () => process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");
export const spoolDir = () => join(appHome(), "data", "peruse");
const SERVE = join(dirname(fileURLToPath(import.meta.url)), "serve.mjs");

/** @param {string} p @returns {any} */
const readJson = (p) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };

/** Review ids are made by bridge.mjs (rv-…; pr-… from before the rename). Anything else is refused, so an id
 *  from a URL can't walk out of the spool. @param {string} id */
export const isReviewId = (id) => /^(rv|pr)-[a-z0-9]+-[a-z0-9]+$/.test(id);

// ---- state ------------------------------------------------------------------------------------------------

/** @typedef {"pending" | "draft" | "open" | "approved" | "changes" | "answered" | "clarify" | "sent" | "read" | "dismissed" | "replaced" | "interrupted"} State */
/** @typedef {{ id: string; dir: string; req: ReviewRequest; state: State; decision: Decision | null; sent: RawTree | null;
 *    draft: any; at: number; needsYou: boolean }} Review */

/** Where review `id` stands: the rules of spool.js readReview, for Node. Null when there's no such review.
 *  @param {string} id @returns {Review | null} */
export function readReview(id) {
  if (!isReviewId(id)) return null;
  const dir = join(spoolDir(), id);
  const req = readJson(join(dir, "request.json"));
  if (!req) return null;
  const decision = readJson(join(dir, "decision.json"));
  const sent = readJson(join(dir, "sent.json"));
  const draft = readJson(join(dir, "draft.json"));
  let cancelled = null;
  try { cancelled = readFileSync(join(dir, "cancelled"), "utf8").trim() || "interrupted"; } catch {}
  const notes = Array.isArray(draft) ? draft.length : 0;
  /** @type {State} */
  let state;
  if (decision?.decision === "approve") state = "approved";
  else if (decision?.decision === "answer") state = "answered";
  else if (decision?.decision === "clarify") state = "clarify";
  else if (decision?.decision === "read") state = "read";
  else if (decision?.decision === "deny") state = req.mode === "send" ? "sent" : "changes";
  else if (decision?.decision === "dismissed") state = "dismissed";
  else if (cancelled) state = cancelled === "replaced" ? "replaced" : "interrupted";
  else if (req.mode === "send") state = notes ? "draft" : sent ? "sent" : "open";
  else state = "pending";
  const at = decision?.at ?? sent?.at ?? req.created;
  return { id, dir, req, state, decision, sent, draft, at, needsYou: state === "pending" || state === "draft" || state === "open" };
}

/** Every review in the spool, newest first. @returns {Review[]} */
export function listReviews() {
  let ids = [];
  try { ids = readdirSync(spoolDir()); } catch { return []; }
  return ids.filter(isReviewId).map(readReview).filter((r) => r !== null).sort((a, b) => b.req.created - a.req.created);
}

/** What a list shows of a review. @param {Review} r */
export const summary = (r) => ({
  id: r.id, kind: r.req.kind, mode: r.req.mode, title: r.req.title, state: r.state, needsYou: r.needsYou, at: r.at,
  created: r.req.created, version: r.req.version, parent: r.req.parent ?? null, file: r.req.file ?? null,
});

// ---- content ----------------------------------------------------------------------------------------------

const MARKDOWN = /\.(md|mdx|markdown|txt|text)$/i;
const HTML = /\.x?html?$/i;

/** Non-markdown files become fenced chunks, as content.js asMarkdown does. @param {string} text @param {string | null} file */
function asMarkdown(text, file) {
  if (!file || MARKDOWN.test(file) || HTML.test(file)) return text;
  const ext = (/\.([\w+-]+)$/.exec(file)?.[1] ?? "").toLowerCase();
  const chunks = text.replace(/\r\n?/g, "\n").split(/\n\s*\n/).filter((c) => c.trim());
  return chunks.map((c) => { const ticks = /```/.test(c) ? "````" : "```"; return `${ticks}${ext}\n${c}\n${ticks}`; }).join("\n\n");
}

/** The review's text and its blocks, split exactly as the view splits them (so block indices match). A file the
 *  person opened is read fresh, as the view reloads it. @param {ReviewRequest} req */
export function contentOf(req) {
  let text = req.content ?? req.plan ?? "";
  if (req.kind === "file" && req.file) { try { text = readFileSync(req.file, "utf8"); } catch {} }
  const html = !!req.file && HTML.test(req.file);
  return { text, html, blocks: html ? splitHtmlBlocks(text) : splitBlocks(asMarkdown(text, req.file ?? null)) };
}

// ---- decisions --------------------------------------------------------------------------------------------

/** An HTTP-shaped failure. */
export class Refused extends Error {
  /** @param {number} status @param {string} message */
  constructor(status, message) { super(message); this.status = status; }
}

/** Annotations as the page sends them, checked and normalised to the view's shape.
 *  @param {unknown} list @returns {Annotation[]} */
export function cleanAnnotations(list) {
  if (!Array.isArray(list)) return [];
  const TYPES = ["comment", "delete", "replace", "general", "choice"];
  return list.filter((a) => a && TYPES.includes(a.type)).map((a, i) => ({
    id: String(a.id ?? `w${i + 1}`),
    block: Number.isInteger(a.block) ? a.block : null,
    type: a.type,
    quote: typeof a.quote === "string" ? a.quote : "",
    text: typeof a.text === "string" ? a.text : "",
    created: Number(a.created) || i,
    ...(a.type === "choice" ? { question: String(a.question ?? ""), picked: Array.isArray(a.picked) ? a.picked.map(String) : [] } : {}),
  })).filter((a) => a.type === "delete" || a.type === "choice" || a.text.trim());
}

/** The decision.json for `action` on review `r`, as the view would write it. Throws Refused when it can't be made.
 *  @param {Review} r @param {RawTree} body {action, annotations?, answers?, notes?, asks?}
 *  @param {ReviewConfig["prompts"]} prompts @returns {Decision} */
export function buildDecision(r, body, prompts) {
  const { req } = r;
  const action = body?.action;
  const anns = cleanAnnotations(body?.annotations);
  const home = homedir();
  const at = Date.now();
  if (req.mode !== "decision" && action !== "read") throw new Refused(400, "Nobody is waiting on this review: send notes instead.");
  switch (action) {
    case "approve":
      return { decision: "approve", at };
    case "approve-notes": {
      if (!anns.length) throw new Refused(400, "No notes to approve with.");
      return { decision: "approve", notes: toMarkdown(anns, notesFraming(req, prompts, home)), at };
    }
    case "deny": {
      if (!anns.length) throw new Refused(400, "Add a note first: say what should change.");
      return { decision: "deny", feedback: toMarkdown(anns, framing(req, prompts, home)), at };
    }
    case "dismiss":
      return { decision: "dismissed", at };
    case "answer": {
      if (req.kind !== "choice") throw new Refused(400, "Only a decision has answers.");
      const qs = req.questions ?? [];
      const given = body?.answers && typeof body.answers === "object" ? body.answers : {};
      const noteIn = body?.notes && typeof body.notes === "object" ? body.notes : {};
      /** @type {Record<string, string>} */
      const answers = {};
      /** @type {Record<string, string>} */
      const notes = {};
      for (const q of qs) {
        const a = given[q.question];
        // Labels picked (in the question's order), then any "Other" text, joined as choice.js answerOf does.
        const labels = Array.isArray(a?.picked) ? q.options.map((o) => o.label).filter((l) => a.picked.includes(l)) : [];
        if (typeof a?.other === "string" && a.other.trim()) labels.push(a.other.trim());
        if (!labels.length) throw new Refused(400, `Answer every question first ("${q.question}").`);
        answers[q.question] = labels.join(", ");
        const n = noteIn[q.question];
        if (typeof n === "string" && n.trim()) notes[q.question] = n.trim();
      }
      return Object.keys(notes).length ? { decision: "answer", answers, notes, at } : { decision: "answer", answers, at };
    }
    case "clarify": {
      if (req.kind !== "choice") throw new Refused(400, "Only a decision can be sent back for explanation.");
      const qs = req.questions ?? [];
      const askIn = body?.asks && typeof body.asks === "object" ? body.asks : {};
      const given = body?.answers && typeof body.answers === "object" ? body.answers : {};
      /** @type {Record<string, string>} */
      const asks = {};
      /** @type {Record<string, string>} */
      const picks = {};
      // Nothing has to be answered: the picks so far go along as what the person leans towards.
      for (const q of qs) {
        const k = askIn[q.question];
        if (typeof k === "string" && k.trim()) asks[q.question] = k.trim();
        const a = given[q.question];
        const labels = Array.isArray(a?.picked) ? q.options.map((o) => o.label).filter((l) => a.picked.includes(l)) : [];
        if (typeof a?.other === "string" && a.other.trim()) labels.push(a.other.trim());
        if (labels.length) picks[q.question] = labels.join(", ");
      }
      return { decision: "clarify", ...(Object.keys(asks).length ? { asks } : {}), ...(Object.keys(picks).length ? { picks } : {}), at };
    }
    case "read": {
      if (req.mode !== "send") throw new Refused(400, "This review needs a decision.");
      if (anns.length) throw new Refused(400, "Send or delete your notes first, then mark it read.");
      return { decision: "read", at };
    }
    default:
      throw new Refused(400, `Unknown action "${action}".`);
  }
}

/** Writes decision.json unless one exists (the pane may have decided first) or the review was cancelled.
 *  The write is a hard link of a finished temp file, so the bridge never reads half a file and two writers can't
 *  both win. @param {Review} r @param {Decision} d */
export function writeDecision(r, d) {
  if (existsSync(join(r.dir, "cancelled"))) throw new Refused(409, "This review was replaced or the agent stopped waiting.");
  const tmp = join(r.dir, `decision.json.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  writeFileSync(tmp, JSON.stringify(d));
  try { linkSync(tmp, join(r.dir, "decision.json")); }
  catch (e) {
    if (e.code === "EEXIST") throw new Refused(409, "Already decided in Herdr.");
    throw e;
  } finally { try { unlinkSync(tmp); } catch {} }
}

// ---- send mode --------------------------------------------------------------------------------------------

/** @param {string} cmd @param {string[]} args @param {number} [timeout]
 *  @returns {Promise<{ ok: boolean; stdout: string; stderr: string; code: string | number | null }>} */
const run = (cmd, args, timeout = 15000) => new Promise((resolve) => {
  execFile(cmd, args, { timeout, maxBuffer: 16 << 20 }, (err, stdout, stderr) =>
    resolve({ ok: !err, stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), code: err ? (err.code ?? null) : 0 }));
});

/** `herdr-app ls` as JSON, or null. @returns {Promise<RawTree | null>} */
export async function herdrLs() {
  for (const bin of ["herdr-app", join(homedir(), ".local", "bin", "herdr-app"), "/usr/local/bin/herdr-app"]) {
    const r = await run(bin, ["ls"]);
    if (r.code === "ENOENT") continue;
    if (!r.ok) return null;
    try { return JSON.parse(r.stdout); } catch { return null; }
  }
  return null;
}

/** Every terminal in a `herdr-app ls` reply, with the tab it's in. @param {RawTree | null} ls */
export function terminalsOf(ls) {
  /** @type {{ terminal: string; tab: string; app: string | null; status: string | null }[]} */
  const out = [];
  for (const space of ls?.spaces ?? []) for (const tab of space.tabs ?? []) for (const t of tab.terminals ?? []) {
    out.push({ terminal: t.terminal, tab: tab.id, app: t.app ?? null, status: t.status ?? null });
    for (const s of t.sub_agents ?? []) {
      const addr = typeof s === "string" ? s : s?.terminal;
      if (addr) out.push({ terminal: addr, tab: tab.id, app: null, status: null });
    }
  }
  return out;
}

/** Send mode: types the notes into the agent (finish.js send), or, with no agent and a file, appends them to
 *  <file>.notes.md (finish.js saveNotes). Writes sent.json. @param {Review} r @param {unknown} annotations
 *  @param {ReviewConfig["prompts"]} prompts */
export async function sendNotes(r, annotations, prompts) {
  const { req } = r;
  if (req.mode !== "send") throw new Refused(400, "This review needs a decision, not notes.");
  if (existsSync(join(r.dir, "decision.json"))) throw new Refused(409, "Already marked read.");
  const anns = cleanAnnotations(annotations);
  if (!anns.length) throw new Refused(400, "No notes to send.");
  const md = toMarkdown(anns, framing(req, prompts, homedir()));
  const all = terminalsOf(await herdrLs());
  // The view's target (reader.js get target): request.target; null means the person opened it, so the agent in the
  // review's tab, if any. Older requests without a target go to the terminal that asked.
  const to = req.target === null ? all.filter((t) => t.tab === req.tab && t.app).pop()?.terminal ?? null : req.target ?? req.terminal ?? null;
  if (to) {
    if (all.find((t) => t.terminal === to)?.status === "blocked") throw new Refused(409, "The agent is waiting on a prompt. Answer it first, then send.");
    const s = await run("hc", ["send", to, md], 120000);
    if (!s.ok) throw new Refused(502, `Could not send: ${(s.stderr || s.stdout || "hc send failed").trim()}`);
    const sent = { at: Date.now(), md, to, count: anns.length, via: "web" };
    writeFileSync(join(r.dir, "sent.json"), JSON.stringify(sent));
    return sent;
  }
  if (!req.file) throw new Refused(409, "No agent to send to. Copy the notes instead.");
  const file = `${req.file}.notes.md`;
  let prev = "";
  try { prev = readFileSync(file, "utf8"); } catch {}
  const stamp = new Date().toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const entry = `## ${stamp}\n\n${md.trim()}\n`;
  writeFileSync(file, prev ? `${prev.replace(/\s*$/, "")}\n\n${entry}` : `# Notes on ${basename(req.file)}\n\n${entry}`);
  const sent = { at: Date.now(), md, to: /** @type {string | null} */ (null), count: anns.length, savedTo: file, via: "web" };
  writeFileSync(join(r.dir, "sent.json"), JSON.stringify(sent));
  return sent;
}

/** A review the server should stay up for: it needs the person and the terminal that asked is still there.
 *  @param {Review[]} reviews @param {RawTree | null} ls */
export function anyLive(reviews, ls) {
  const alive = new Set(terminalsOf(ls).map((t) => t.terminal));
  return reviews.some((r) => r.needsYou && (!r.req.terminal || alive.has(r.req.terminal)));
}

// ---- the server process -----------------------------------------------------------------------------------

/** Starts the web server in the background. One already listening makes the new one exit at once, so this is
 *  cheap to call on every review. Never throws. @param {ReviewConfig & { web?: { enabled?: boolean } }} [cfg] */
export function startWeb(cfg) {
  if (cfg?.web?.enabled === false) return;
  try { spawn(process.execPath, [SERVE], { detached: true, stdio: "ignore", env: process.env }).unref(); } catch {}
}

/** Starts the server if needed and waits until it answers on `port` (about 4 s at most).
 *  @param {number} port @returns {Promise<boolean>} */
export async function waitForWeb(port) {
  const up = async () => {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(800) }); return (/** @type {any} */ (await r.json()))?.app === "peruse"; }
    catch { return false; }
  };
  if (await up()) return true;
  spawn(process.execPath, [SERVE], { detached: true, stdio: "ignore", env: { ...process.env, PERUSE_WEB_PORT: String(port) } }).unref();
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (await up()) return true;
  }
  return false;
}

/** Has `tailscale serve` proxy <port> on the tailnet to the server: HTTPS when the tailnet has HTTPS certificates
 *  turned on, plain HTTP otherwise (tailnet traffic is encrypted by WireGuard either way). It stays set up in
 *  Tailscale until `tailscale serve --https=<port> off` (or `--http=<port> off`). @param {number} port
 *  @returns {Promise<{ ok: boolean; url?: string; error?: string }>} */
export async function tailscaleServe(port) {
  const bins = ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale"];
  for (const bin of bins) {
    const st = await run(bin, ["status", "--json"]);
    if (st.code === "ENOENT") continue;
    let self = null, https = false;
    try { const j = JSON.parse(st.stdout); self = j?.Self; https = Array.isArray(j?.CertDomains) && j.CertDomains.length > 0; } catch {}
    const name = String(self?.DNSName ?? "").replace(/\.$/, "");
    if (!name) return { ok: false, error: "couldn't read this machine's tailnet name (is Tailscale running and logged in?)" };
    const scheme = https ? "https" : "http";
    const s = await run(bin, ["serve", "--bg", `--${scheme}=${port}`, `http://127.0.0.1:${port}`], 30000);
    if (!s.ok) return { ok: false, error: (s.stderr || s.stdout || "failed").trim() };
    return { ok: true, url: `${scheme}://${name}:${port}/` };
  }
  return { ok: false, error: "the tailscale CLI isn't installed" };
}
