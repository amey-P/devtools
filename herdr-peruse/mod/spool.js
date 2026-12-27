// The review folders (<app home>/data/peruse/<id>/, see bin/bridge.mjs): where each review stands, and opening its window.
/** @import { Decision, ReviewConfig, ReviewRequest, ReviewRecord, ReviewState } from "./types"
 *  @import { Carried } from "./wide.js" */
import * as fs from "fs/promises";
import { appHome, openOverlay, closeOverlay, agents, notify, panes, spaces, focused, run, settings, terminals } from "herdr";
import { fnv1a32, safe } from "./links.js";
import { readJson } from "./util.js";

export const spool = () => `${appHome()}/data/peruse`;
/** @param {string} n @returns {boolean} */
export const isReviewId = (n) => /^(rv|pr)-[\w-]+$/.test(n);
/** The reviews in the spool: real folders directly in it, never a link. Rejects when it can't be read.
 *  @returns {Promise<string[]>} */
export const reviewIds = async () => (await fs.readdir(spool(), { withFileTypes: true })).filter((e) => e.isDirectory() && isReviewId(e.name)).map((e) => e.name);
export const openInboxAction = { name: "mod.open", args: { name: "peruse-inbox" } };

/** A decision, as the state it leaves its review in (readReview). @type {Record<Decision["decision"], ReviewState>} */
export const STATE_OF = { approve: "approved", deny: "changes", answer: "answered", clarify: "clarify", read: "read", dismissed: "dismissed" };

/** Writes review `id`'s meta.json (where it opened, or what the launcher should do with it). Every writer writes the
 *  whole object, so meta never keeps stale fields from an earlier open.
 *  @param {string} id @param {Record<string, unknown>} meta */
export async function writeMeta(id, meta) {
  await fs.writeFile(`${spool()}/${id}/meta.json`, JSON.stringify(meta)).catch(() => {});
}

/** The name a review's tab gets. @param {ReviewRequest | null} req @returns {string} */
const tabName = (req) => req?.kind === "plan" ? "Plan review" : req?.kind === "choice" ? "Decision" : "Peruse";

/** A wide review's window, as shares of Herdr's. */
const WIDE_WINDOW = { width: 0.94, height: 0.9 };
/** @typedef {{ window: { width: number, height: number }, ui?: { wide?: boolean } }} Sizes */
/** Where a window of this size is centred, or undefined when there is nothing to measure.
 *  @param {number} width a share of Herdr's window, or px @param {number} height */
function centred(width, height) {
  try {
    const room = window.viewport_size(), zoom = Number(settings().zoom) || 1;
    /** @param {number} side @param {number} full */
    const start = (side, full) => Math.max(0, Math.round((full - (side <= 1 ? side * full : side * zoom)) / 2));
    if (room.width > 0 && room.height > 0) return { x: start(width, room.width), y: start(height, room.height) };
  } catch {}
}

/** The keys whose last window was wide (every copy of the mod shares this). @type {Set<string>} */
const wasWide = new Set();

/** Opens a review's floating window at its size; every review window opens here. Normally it goes where its key's last
 *  window was. A wide one is centred, and so is one that replaces another (`from`) or follows a wide one: the
 *  old place is wrong for its size. @param {string} key @param {Record<string, unknown>} props @param {Sizes} cfg
 *  @param {{ wide?: boolean, from?: Carried }} [o] @returns {string | null} the overlay id; empty when nothing opened; null
 *  when the window that was there went and no other came, which the person has been told */
export function openWindow(key, props, cfg, { from, wide = from ? from.wide : !!cfg.ui?.wide } = {}) {
  const { width, height } = wide ? WIDE_WINDOW : cfg.window;
  const at = wide || from || wasWide.has(key) ? centred(width, height) : undefined;
  const open = (/** @type {{ x: number, y: number } | undefined} */ at) => openOverlay({ kind: "window", mod: "peruse", props: { ...props, float: true, ...(from ? { from } : {}) }, key, width, height, ...(at ? { at } : {}) });
  const id = open(at);
  if (!id) return id;
  if (wide) wasWide.add(key); else wasWide.delete(key);
  if (!at) return id;
  // Seen in Herdr: a window that replaces one under its key keeps the old place, but closed and opened again in one turn it lands at `at`.
  closeOverlay(id);
  for (const where of [at, undefined]) try { const again = open(where); if (again) return again; } catch {}
  notify({ title: "Peruse", body: props.id ? "Herdr didn't open the window again. The review and your notes are in the review inbox (ctrl-shift-i)."
    : "Herdr didn't open the window again. Your notes are kept: open the file or reply again to go on.", level: "error", ...(props.id ? { action: openInboxAction } : {}) });
  return null;
}

/** The key of a file's window, and of the window with the last reply in a tab. @param {string} file */
export const fileKey = (file) => `peruse-file-${fnv1a32(file)}`;
/** @param {string | null | undefined} tab */
export const replyKey = (tab) => `peruse-reply-${safe(tab ?? "")}`;

/** Opens (or reopens) review `id` as a floating window, one spot per agent, and records where it is
 *  so the bridge can close it after a decision. `extra`: more props ({gentle: true}: fade in, leave the keyboard;
 *  `from`: what the window it replaces was showing, reader.js).
 *  Reopening with the same key replaces the window in place (no duplicate).
 *  Returns what openWindow() does (empty when nothing opened: meta.json is then left alone).
 *  @param {string} id @param {ReviewRequest | null} req @param {ReviewConfig} cfg
 *  @param {{ gentle?: boolean, from?: Carried, pane?: string | null, tab?: string | null }} extra @returns {Promise<string>} */
export async function openReviewWindow(id, req, cfg, extra = {}) {
  const { from, ...props } = extra;
  // A decision form has no text to widen.
  const overlay = openWindow(`peruse-${safe(req?.terminal ?? id)}`, { id, ...props }, cfg, req?.kind === "choice" ? { wide: false } : { from });
  if (overlay !== "") await writeMeta(id, overlay ? { overlay, pane: null } : { inbox: true, pane: null });
  return overlay;
}

/** Shows the space, then the tab, then `focus` (an agent terminal, else a pane). pane.focus and agent.focus don't
 *  select a space or tab of their own, so select them first, in that order. Missing ones are skipped.
 *  @param {{ space?: string | null, tab?: string | null }} at @param {{ terminal?: string | null, pane?: string | null }} focus */
function goTo(at, focus) {
  if (at.space && spaces().some((s) => s.id === at.space)) run("space.select", { id: at.space });
  if (at.tab && spaces().some((s) => s.tabs.some((t) => t.id === at.tab))) run("tab.select", { id: at.tab });
  if (focus.terminal) run("agent.focus", { terminal: focus.terminal });
  else if (focus.pane) run("pane.focus", { pane: focus.pane });
}

/** Opens review `id` at `target`, reusing a surface it is already open in (never duplicating it). Two steps: where
 *  it goes, then which surface shows it.
 *  Where: `"origin"` is the review's own place (req: its space, tab and the agent that asked); unless `gentle`, go
 *  there first (left click, ctrl-shift-r, inbox), focusing the review's pane if it is open, else the agent.
 *  `"here"` is where the person is (right click): never switches space or tab.
 *  Surface: a pane it is open in is reused (origin only); a float opens (or replaces its same-key window in
 *  place); a split opens beside the place's pane, else a tab in its space. `gentle` or `"here"`: it fades in without
 *  the keyboard; `gentle` (an arrival) also gives focus back to the pane the person was in after a split.
 *  A split or tab can't report its pane here (run() returns nothing): meta {opening} tells the bridge it is handled,
 *  and the review records its pane itself (recordOwnPane).
 *  @param {string} id @param {ReviewRequest | null} req @param {ReviewConfig} cfg
 *  @param {{ target?: "origin" | "here", gentle?: boolean }} opts @returns {Promise<string | null>} */
export async function openReviewPlaced(id, req, cfg, { target = "origin", gentle = false } = {}) {
  const here = target === "here";
  const quiet = here || gentle;
  const f = focused();
  const at = here
    ? { space: f?.space ?? null, tab: f?.tab ?? null, pane: f?.pane ?? null }
    : { space: req?.space ?? null, tab: req?.tab ?? null, pane: agents().find((a) => a.address === req?.terminal)?.pane ?? null };
  const meta = here ? null : await readJson(`${spool()}/${id}/meta.json`);
  const open = meta?.pane ? panes().find((p) => p.pane === meta.pane) : null;
  if (!here && !gentle) {
    if (open) goTo({ space: spaces().find((s) => s.tabs.some((t) => t.id === open.tab))?.id, tab: open.tab }, { pane: open.pane });
    else goTo(at, { terminal: req?.terminal, pane: at.pane });
  }
  if (open) return null;
  if (cfg.window.place === "float") return openReviewWindow(id, req, cfg, quiet ? { gentle: true } : {});
  const props = quiet ? { id, gentle: true } : { id };
  await writeMeta(id, { pane: null, opening: Date.now() });
  if (cfg.window.place !== "tab" && at.pane) {
    run("pane.split", { pane: at.pane, direction: cfg.window.place === "down" ? "down" : "right", mod: "peruse", props });
    if (gentle && f?.pane) run("pane.focus", { pane: f.pane });
  } else run("tab.new", { space: at.space, mod: "peruse", props, name: tabName(req) });
  return null;
}

/** A review in a split or tab that the pill (or inbox) opened: run() couldn't say which pane it got, so its own copy
 *  records it, for the bridge to close after a decision. The bridge records its own splits (meta {here} → {pane}).
 *  @param {string} id @returns {Promise<{ pane: string, tab: string } | null>} the pane, when it was recorded now */
export async function recordOwnPane(id) {
  const meta = await readJson(`${spool()}/${id}/meta.json`);
  if (!meta?.opening || meta.pane) return null;
  const ids = (await reviewIds().catch(() => /** @type {string[]} */ ([]))).filter((n) => n !== id);
  const claimed = new Set((await Promise.all(ids.map((n) => readJson(`${spool()}/${n}/meta.json`)))).map((m) => m?.pane).filter(Boolean));
  const mine = panes().filter((x) => x.mod === "peruse" && !claimed.has(x.pane));
  const own = mine.find((x) => x.focused) ?? mine[mine.length - 1];
  if (!own) return null;
  await writeMeta(id, { pane: own.pane, tab: own.tab });
  return { pane: own.pane, tab: own.tab };
}

/** Whether an agent may still wait there: its terminal runs, whether or not the program in it reports to Herdr.
 *  @param {string} terminal @returns {boolean} */
export const running = (terminal) => agents().some((a) => a.address === terminal) || terminals().some((a) => a.address === terminal);

/** Where review `id` stands, from its spool files (see bin/bridge.mjs):
 *  pending (an agent waits for a decision) · draft (send mode, unsent notes) · open (send mode, nothing unsent)
 *  · approved · changes · answered (a choice) · clarify (a choice sent back: Explain first) · sent · read (Done reading) · dismissed · replaced · interrupted. Null when it has no request.
 *  @param {string} id @returns {Promise<ReviewRecord | null>} */
export async function readReview(id) {
  const dir = `${spool()}/${id}`;
  const req = await readJson(`${dir}/request.json`);
  if (!req) return null;
  const [decision, sent, draft, seen] = await Promise.all(["decision", "sent", "draft", "seen"].map((n) => readJson(`${dir}/${n}.json`)));
  let cancelled = null;
  try { cancelled = (await fs.readFile(`${dir}/cancelled`, "utf8")).trim() || "interrupted"; } catch {}
  const notes = Array.isArray(draft) ? draft.length : 0;
  /** @type {ReviewState} */
  let state;
  // The agent looks for `cancelled` first: an answer that came after it stopped waiting never reached it.
  if (cancelled && req.mode !== "send" && decision?.decision !== "dismissed") state = cancelled === "replaced" ? "replaced" : "interrupted";
  else if (decision?.decision === "approve") state = "approved";
  else if (decision?.decision === "answer") state = "answered";
  else if (decision?.decision === "clarify") state = "clarify";
  else if (decision?.decision === "read") state = "read";
  else if (decision?.decision === "deny") state = req.mode === "send" ? "sent" : "changes";
  else if (decision?.decision === "dismissed") state = "dismissed";
  else if (cancelled) state = cancelled === "replaced" ? "replaced" : "interrupted";
  else if (req.mode === "send") state = notes ? "draft" : sent ? "sent" : "open";
  else state = "pending";
  const at = decision?.at ?? sent?.at ?? req.created;
  return { id, dir, req, state, decision, sent, seen, notes, at, needsYou: state === "pending" || state === "draft" || state === "open" };
}

/** draft.json as it is now. `lost`: it is there and can't be read, which is not the same as no notes.
 *  @param {string} dir @returns {Promise<{ draft: any, lost: boolean }>} */
export async function readDraft(dir) {
  const path = `${dir}/draft.json`;
  try { return { draft: JSON.parse(await fs.readFile(path, "utf8")), lost: false }; }
  catch { return { draft: null, lost: await fs.exists(path) }; }
}

/** Whether the full review has it open: in the pane it recorded (meta.json) while that is there; or in a window, of
 *  which Herdr lists none, but the review notes when it was opened and when it was closed undecided (seen.json).
 *  @param {string} dir @returns {Promise<boolean>} */
export async function openElsewhere(dir) {
  const [meta, seen] = await Promise.all([readJson(`${dir}/meta.json`), readJson(`${dir}/seen.json`)]);
  if (meta?.pane) return panes().some((p) => p.pane === meta.pane);
  return !!(meta?.overlay || meta?.opening) && (seen?.opened_at ?? 0) > (seen?.deferred_at ?? 0);
}

/** What says where a review stands: these go last, and come back if one of them won't. */
const STANDING = ["sent.json", "decision.json", "cancelled", "request.json"];
/** Deletes a review's folder, and only a real folder directly in the spool. A link inside it goes, not what it points
 *  at. When something can't be deleted the review is still whole enough to be listed, as over, and tried again.
 *  @param {string} id */
export async function removeReview(id) {
  const dir = `${spool()}/${id}`;
  if (!(await fs.exists(dir))) return;
  if (!(await reviewIds()).includes(id)) throw new Error(`${id} is not a review`);
  /** @param {string} d @param {string[]} [but] */
  const empty = async (d, but = []) => {
    for (const e of await fs.readdir(d, { withFileTypes: true })) {
      if (but.includes(e.name)) continue;
      if (e.isDirectory()) { await empty(`${d}/${e.name}`); await fs.rmdir(`${d}/${e.name}`); }
      else await fs.unlink(`${d}/${e.name}`);
    }
  };
  await empty(dir, STANDING);
  /** @type {[path: string, text: string][]} */
  const gone = [];
  try {
    for (const name of STANDING) {
      const path = `${dir}/${name}`;
      if (!(await fs.exists(path))) continue;
      const text = await fs.readFile(path, "utf8");
      await fs.unlink(path);
      gone.push([path, text]);
    }
  } catch (e) {
    for (const [path, text] of gone) await fs.writeFile(path, text).catch(() => {});
    throw e;
  }
  await fs.rmdir(dir);
}
