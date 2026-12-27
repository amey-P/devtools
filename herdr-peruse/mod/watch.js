// What a review follows on disk while it is open: the settings, its decision, its file or the agent's replies, and its
// draft, which another window (or for a decision form, the inbox and the notch) writes too. `v` is the review (reader.js).
/** @import { AsyncContext } from "gpui-kit"
 *  @import { Reader } from "./reader.js" */
import * as fs from "fs/promises";
import { watchFolder, window } from "herdr";
import { readConfig, scaler } from "./config.js";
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
      else if (v.status === "open") await v.draft.look();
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
