// What a review follows on disk while it is open: the settings, its decision, its file or the agent's replies, and a
// decision form's draft, which the inbox and the notch write too. `v` is the review (reader.js).
/** @import { AsyncContext } from "gpui-kit"
 *  @import { Reader } from "./reader.js" */
import * as fs from "fs/promises";
import { readTextFile, watchFolder, window, writeTextFile } from "herdr";
import { readConfig, scaler } from "./config.js";
import { mergeDraft, saveChoice } from "./quick.js";
import { spool } from "./spool.js";
import { dirOf, readJson } from "./util.js";
import { createGate } from "./visible.js";

/** Starts following whatever this review can change by. @param {Reader} v @param {AsyncContext} cx */
export function watch(v, cx) {
  watchConfig(v, cx);
  if (v.id) watchSpool(v, cx);
  if (v.liveFile) watchFile(v, cx);
  if (v.kind === "reply") watchReplies(v, cx);
}

/** Settings saved anywhere (the settings screen, the CLI) apply to this open review.
 *  @param {Reader} v @param {AsyncContext} cx */
function watchConfig(v, cx) {
  cx.spawn(async (cx) => {
    let last = JSON.stringify(v.cfg);
    for (;;) {
      try { await watchFolder(spool()); } catch { return; }
      const cfg = await readConfig();
      const now = JSON.stringify(cfg);
      if (now === last) continue;
      last = now;
      v.cfg = cfg;
      v.sz = scaler(cfg);
      cx.notify();
    }
  });
}

/** @param {Reader} v @param {AsyncContext} cx */
function watchSpool(v, cx) {
  cx.spawn(async (cx) => {
    for (;;) {
      try { await watchFolder(v.dir); } catch { return; }
      if (await refreshStatus(v)) { cx.notify(); v.closeSoon(cx); }
      else if (v.choice) await takeForm(v, cx);
    }
  });
}

/** Fallback poll for the open file. Pauses while the window is hidden; one reload on return.
 *  @param {Reader} v @param {AsyncContext} cx */
function pollContent(v, cx) {
  const gate = createGate();
  cx.timer.every(2000, (cx) => { if (gate.step(window()?.visible ?? false) === "resume") cx.spawn(async (cx) => v.reloadContent(cx, false)); });
  cx.timer.every(3000, (cx) => { if (!gate.paused) cx.spawn(async (cx) => v.reloadContent(cx, false)); });
}

/** @param {Reader} v @param {AsyncContext} cx */
function watchFile(v, cx) {
  if (v.launch?.on) {
    pollContent(v, cx);
    return;
  }
  cx.spawn(async (cx) => {
    for (;;) {
      try { await watchFolder(dirOf(v.file)); } catch { pollContent(v, cx); return; }
      await v.reloadContent(cx, false);
    }
  });
}

/** Reopens the reply review whenever the agent's reply file changes.
 *  @param {Reader} v @param {AsyncContext} cx */
function watchReplies(v, cx) {
  if (v.id) return;
  const dir = `${spool()}/replies`;
  cx.spawn(async (cx) => {
    await fs.mkdir(dir, { recursive: true }).catch(() => {});
    for (;;) {
      try { await watchFolder(dir); } catch { return; }
      await v.reloadContent(cx, false);
    }
  });
}

/** @param {Reader} v */
export async function refreshStatus(v) {
  if (v.status !== "open") return false;
  const d = await readJson(`${v.dir}/decision.json`);
  if (d?.decision) { v.status = d.decision === "dismissed" ? "cancelled" : "sent"; v.sent = d; v.dropEditor(); return true; }
  if (await fs.exists(`${v.dir}/cancelled`)) {
    let why = "";
    try { why = (await fs.readFile(`${v.dir}/cancelled`, "utf8")).trim(); } catch {}
    v.status = "cancelled";
    v.sent = { decision: "cancelled", reason: why };
    v.dropEditor();
    return true;
  }
  return false;
}

/** The form over what the inbox or the notch saved meanwhile (quick.js saveChoice), one save at a time. @param {Reader} v */
export function saveForm(v) {
  v.choiceSaves++;
  v.choiceSaving = v.choiceSaving.then(async () => {
    const mine = v.choice.toDraftCopy();
    let took = false; // something of another view's came along
    try {
      const there = await saveChoice(`${v.dir}/draft.json`, v.choice.qs, v.choiceBase, mine, { readText: (p) => readTextFile(p), writeText: writeTextFile });
      v.choiceBase = mine;
      took = JSON.stringify(there) !== JSON.stringify(mine);
    } catch {}
    v.choiceSaves--;
    if (took && v.appear.acx) await takeForm(v, v.appear.acx);
  });
}

/** Takes in a draft that changed on disk, under what was changed here, unless a field has the keyboard.
 *  @param {Reader} v @param {AsyncContext} cx */
async function takeForm(v, cx) {
  const draft = (await readJson(`${v.dir}/draft.json`))?.choice, was = v.choice;
  if (!draft || v.status !== "open") return;
  const next = mergeDraft(was.qs, v.choiceBase, was.toDraft(), draft);
  if (JSON.stringify(next) === JSON.stringify(was.toDraft())) return;
  if (v.choiceSaves || was.typing) { cx.timer.after(500, (cx) => cx.spawn((cx) => takeForm(v, cx))); return; }
  v.choiceBase = mergeDraft(was.qs, null, null, draft);
  v.choice = v.newChoice(next);
  Object.assign(v.choice, { fq: was.fq, fo: was.fo, compare: was.compare });
  was.release();
  cx.notify();
}
