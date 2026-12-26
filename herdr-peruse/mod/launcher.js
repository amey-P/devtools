// The launcher: what `mod.open {name: "peruse"}` (no props, as a window-sized overlay) runs. It takes the reviews the
// bridge queued in data/peruse/.float/ and decides how each arrives, without interrupting (config window.arrive):
//   "inbox"          a toast; it waits in the inbox
//   "pill"           a pill at the top of the window (pill.js); click it (or +N to unstack several), or ctrl-shift-r, to
//                    open the newest one
//   "auto" (default) it waits, and opens quietly as soon as the person is in its workspace: at once when it arrives there,
//                    else when they switch to it (pill.js openDue). A floating window fades in; a split or tab opens
//                    beside the agent and gives focus back. Until then: the pill.
//   "open"           at once, in the review's workspace, taking the keyboard per window.focus
// A request without req.space is never due by workspace (it waits on the pill).
// With none queued (ctrl-shift-r), it opens the newest review waiting on the pill, else the focused tab's reply review.
// Then it closes.
/** @import { AsyncContext, Context, Element } from "gpui-kit"
 *  @import { ReviewConfig, ReviewRequest } from "./types" */
import { div } from "gpui-kit";
import * as fs from "fs/promises";
import { focused, notify, run, openOverlay, closeOverlay } from "herdr";
import { arriveAction } from "./arrival.js";
import { readConfig } from "./config.js";
import { safe } from "./links.js";
import { newestOnPill, notchLive, openDue, openNotch } from "./pill.js";
import { isReviewId, openInboxAction, openReviewPlaced, openReviewWindow, spool, writeMeta } from "./spool.js";
import { agentNameOf, readJson } from "./util.js";

export class Launcher {
  /** @param {string} overlay @param {Context | AsyncContext} cx */
  constructor(overlay, cx) {
    // It is window-sized (mod.json overlay 1×1): its first size centres the pill.
    this.width = 0;
    this.sized = new Promise((resolve) => { this.onSized = resolve; });
    cx.spawn(async (cx) => this.run(overlay, cx));
  }

  /** @returns {Element} */
  render() {
    return div().id("launcher").size_full().on_size_change((size) => { if (!this.width) { this.width = size.width; this.onSized(null); } });
  }

  /** @param {string} overlay @param {AsyncContext} cx */
  async run(overlay, cx) {
    const cfg = await readConfig(), queue = `${spool()}/.float`;
    /** @type {string[]} */
    let ids = [];
    try { ids = (await fs.readdir(queue)).filter(isReviewId); } catch {}
    for (const id of ids) {
      try { await fs.unlink(`${queue}/${id}`); } catch { continue; } // another launcher took it
      const req = await readJson(`${spool()}/${id}/request.json`);
      if (req) await this.arrive(id, req, cfg);
    }
    if (ids.length) { if ((await openDue(cfg)).length) await this.openPill(cx); }
    else {
      // The same rule as the pill's left click and an inbox row: it goes to the review.
      const waiting = await newestOnPill();
      if (waiting) await openReviewPlaced(waiting.id, waiting.req, cfg, { target: "origin" });
      else this.openReply(cfg);
    }
    closeOverlay(overlay);
  }

  /** @param {string} id @param {ReviewRequest} req @param {ReviewConfig} cfg */
  async arrive(id, req, cfg) {
    // Opened by the person (peruse.mjs open): now, whatever `arrive` says.
    const action = req.opener === "person" ? "open" : arriveAction(cfg.window.arrive);
    if (action === "inbox") {
      const who = agentNameOf(req) ?? "An agent";
      notify({ title: req.kind === "plan" ? `Plan from ${who}` : req.kind === "choice" ? `Question from ${who}` : req.kind === "doc" ? `Something to read from ${who}` : `Review request from ${who}`,
        body: `${req.title ?? "Review"}: waiting in the review inbox.`, level: "info", action: openInboxAction });
      await writeMeta(id, { inbox: true, pane: null });
    } else if (action === "wait") await writeMeta(id, { pill: true, pane: null }); // openDue opens it if it is due here
    else if (cfg.window.place === "float") await openReviewWindow(id, req, cfg);
    else await writeMeta(id, { direct: true, pane: null }); // the bridge opens the split or tab, beside the agent
  }

  /** The focused tab's last reply, where the config says. @param {ReviewConfig} cfg */
  openReply({ window: { place, width, height } }) {
    const f = focused(), props = { kind: "reply", pane: f?.pane ?? null, tab: f?.tab ?? null };
    if (place === "float") openOverlay({ kind: "window", mod: "peruse", props: { ...props, float: true }, key: `peruse-reply-${safe(f?.tab ?? "")}`, width, height });
    else if (place === "tab") run("tab.new", { space: f?.space, mod: "peruse", props, name: "Peruse" });
    else run("pane.split", { direction: place === "down" ? "down" : "right", mod: "peruse", props });
  }

  /** Shows the notch. A live one is left alone: it watches the spool and refreshes itself. @param {AsyncContext} cx */
  async openPill(cx) {
    if (notchLive()) return;
    await Promise.race([this.sized, new Promise((r) => cx.timer.after(300, () => r()))]);
    openNotch(this.width || 1200);
  }
}
