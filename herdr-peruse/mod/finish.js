// How a round of review ends: the notes go to the agent (or a file), or the decision is written. `v` is the open review
// (reader.js), whose state these change.
/** @import { SentRecord } from "./types"
 *  @import { AsyncContext, Context } from "gpui-kit"
 *  @import { Reader } from "./reader.js" */
import * as fs from "fs/promises";
import { agents, exec, home, notify, readTextFile, writeTextFile } from "herdr";
import { toMarkdown } from "./feedback.js";
import { notesFraming } from "./framing.js";
import { unsent } from "./notes.js";
import { base, soon } from "./util.js";
import { refreshStatus } from "./watch.js";

/** Writes decision.json and starts the floating window's goodbye. Callers: the decision buttons,
 *  the choice form and the dismiss command.
 *  @param {Reader} v @param {"approve" | "deny" | "dismissed" | "answer" | "clarify" | "read"} decision @param {AsyncContext} cx
 *  @param {{ feedback?: string; notes?: string } | { answers: Record<string, string>; notes?: Record<string, string> }
 *    | { asks?: Record<string, string>; picks?: Record<string, string> }} [extra] */
export async function decide(v, decision, cx, extra = {}) {
  if (v.status !== "open") return;
  if (!(await fs.exists(`${v.dir}`))) return;
  const d = { decision, at: Date.now(), ...extra };
  try {
    // Create-only: the first writer wins (the notch, the inbox and the web page write this file too).
    await writeTextFile(`${v.dir}/decision.json`, JSON.stringify(d), null);
  } catch (e) {
    // Already decided: show that outcome instead.
    if (await refreshStatus(v)) { cx.notify(); v.closeSoon(cx); }
    else notify({ title: "Peruse", body: `Could not send: ${e?.message ?? e}`, level: "error" });
    return;
  }
  v.status = "sent";
  v.sent = d;
  v.dropEditor();
  // No toast: this view shows the result card itself before it closes.
  cx.notify();
  if (decision === "dismissed") return;
  if (decision === "read") { if (v.floating) cx.timer.after(900, () => v.closeWindow()); return; }
  v.closeSoon(cx);
}

/** Send mode: type the feedback into the agent's terminal, then start a fresh round.
 *  @param {Reader} v @param {Context} cx */
export function send(v, cx) {
  if (v.status !== "open" || v.mode !== "send" || v.sending) return;
  if (v.editing) v.saveEdit(cx);
  if (!v.anns.length) { v.hopHome(cx); v.startEdit(null, "general", cx); return; }
  const to = v.target;
  const agent = agents().find((a) => a.address === to);
  if (!to) { saveNotes(v, cx); return; }
  if (agent?.status === "blocked") {
    notify({ title: "Peruse", body: `${v.agentName} is waiting on a prompt. Answer it first, then send.`, level: "warning" });
    return;
  }
  round(v, cx, "send", async (md) => {
    const r = await exec("hc", ["send", to, md], { timeout: 120000 });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout || "hc send failed").trim());
    return { to };
  });
}

/** One round of notes goes out (`deliver`); then a fresh one starts, with what was written or changed meanwhile. The sent
 *  card says so, so no toast. @param {Reader} v @param {Context} cx @param {string} what for "Could not …"
 *  @param {(md: string) => Promise<{ to: string | null, savedTo?: string }>} deliver */
function round(v, cx, what, deliver) {
  v.sending = true;
  cx.notify();
  v.round = new Promise((over) => cx.spawn(async (cx) => {
    // First, with what another window wrote. Should it fail, or take too long, sending is still the best that can happen to the notes.
    await soon(v.appear.acx, v.draft.save(), () => {});
    const notes = v.anns, md = v.feedback;
    /** @type {Promise<void> | undefined} */
    let record;
    try {
      if (!notes.length) return;
      const where = await deliver(md);
      v.lastSent = /** @type {SentRecord} */ ({ at: Date.now(), md, count: notes.length, ...where });
      record = fs.writeFile(`${v.dir}/sent.json`, JSON.stringify(v.lastSent)).catch(() => {});
      v.anns = unsent(v.anns, notes);
      if (!v.anns.some((a) => a.id === v.selected)) v.selected = null;
      v.draft.save();
    } catch (e) { notify({ title: "Peruse", body: `Could not ${what}: ${e?.message ?? e}`, level: "error" }); }
    finally { v.sending = false; cx.notify(); Promise.resolve(record).then(over); }
  }));
}

/** How often adding to the notes file starts over because the file changed under it. */
const TRIES = 5;
/** No agent to send to: append the notes to <file>.notes.md beside the file (no file: copy them), then start a
 *  fresh round, as a send does. @param {Reader} v @param {Context} cx */
function saveNotes(v, cx) {
  if (!v.file) { copyFeedback(v, cx); return; }
  const to = `${v.file}.notes.md`;
  round(v, cx, "save the notes", async (md) => {
    const stamp = new Date().toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    const entry = `## ${stamp}\n\n${md.trim()}\n`;
    for (let tries = 1; ; tries++) {
      const prev = await readTextFile(to); // null only when there is no such file
      try { await writeTextFile(to, prev ? `${prev.replace(/\s*$/, "")}\n\n${entry}` : `# Notes on ${base(v.file)}\n\n${entry}`, prev); }
      catch (e) { if (tries < TRIES) continue; throw e; }
      return { to: null, savedTo: to };
    }
  });
}

/** Done reading: a document with nothing (more) to send is marked read and leaves "Needs you" in the inbox.
 *  @param {Reader} v @param {Context} cx */
export function done(v, cx) {
  if (v.status !== "open" || v.mode !== "send") return;
  if (v.editing || v.anns.length) {
    notify({ title: "Peruse", body: "Send or delete your notes first, then mark it read.", level: "info", timeout: 2500 });
    return;
  }
  if (!v.id) { v.closeWindow(); return; }
  cx.spawn(async (cx) => decide(v, "read", cx));
}

/** A choice: send the answers once every question has one.
 *  @param {Reader} v @param {Context} cx */
export function submitChoice(v, cx) {
  if (v.status !== "open" || !v.choice) return;
  const f = v.choice;
  if (!f.complete) {
    const i = f.firstOpen;
    if (i >= 0) { f.fq = i; f.fo = 0; }
    notify({ title: "Peruse", body: `Answer every question first (${f.answered} of ${f.qs.length} answered).`, level: "info", timeout: 2500 });
    cx.notify();
    return;
  }
  const r = f.result();
  cx.spawn(async (cx) => decide(v, "answer", cx, r));
}

/** Explain first: no answer; the questions go back to the agent with what's unclear, and it explains them in a
 *  document (bridge.mjs clarifyText). Needs nothing answered. @param {Reader} v @param {Context} cx */
export function clarify(v, cx) {
  if (v.status !== "open" || !v.choice) return;
  const r = v.choice.clarifyResult();
  cx.spawn(async (cx) => decide(v, "clarify", cx, r));
}

/** The Approve decision. `mode`: "notes" approves with the notes, "discard" drops them; a bare Approve
 *  with notes opens the menu. @param {Reader} v @param {Context} cx @param {"notes" | "discard" | null} [mode] */
export function approve(v, cx, mode = null) {
  if (v.choice) { submitChoice(v, cx); return; }
  if (v.status !== "open" || v.mode !== "decision") return;
  if (v.editing) v.saveEdit(cx);
  // With notes, a bare Approve asks how (the menu): it never drops them on its own.
  if (v.anns.length && !mode) { v.approveMenu = true; cx.notify(); return; }
  v.approveMenu = false;
  const notes = mode === "notes" ? toMarkdown(v.anns, notesFraming(v.framed, v.cfg?.prompts, home()), v.where) : "";
  cx.spawn(async (cx) => decide(v, "approve", cx, notes ? { notes } : {}));
}

/** @param {Reader} v @param {Context} cx */
export function deny(v, cx) {
  if (v.choice) { submitChoice(v, cx); return; }
  if (v.mode === "send") { send(v, cx); return; }
  if (v.status !== "open") return;
  if (v.editing) v.saveEdit(cx);
  if (!v.anns.length) { v.hopHome(cx); v.startEdit(null, "general", cx); return; }
  v.approveMenu = false;
  const feedback = v.feedback;
  cx.spawn(async (cx) => decide(v, "deny", cx, { feedback }));
}

/** Let the waiting agent fall back to its own prompt. @param {Reader} v @param {Context} cx */
export function dismiss(v, cx) {
  if (v.status !== "open" || v.mode !== "decision") return;
  if (v.editing) v.saveEdit(cx);
  cx.spawn(async (cx) => {
    await decide(v, "dismissed", cx);
    v.closeWindow();
  });
}

/** @param {Reader} v @param {Context} cx */
export function copyFeedback(v, cx) { const md = v.feedback; if (md) copy(md, "Feedback copied.", cx); }

/** Puts `text` on the clipboard and says so. @param {string} text @param {string} says @param {Context} cx */
export function copy(text, says, cx) {
  cx.write_to_clipboard(text);
  notify({ title: "Peruse", body: says, level: "success", timeout: 2000 });
}
