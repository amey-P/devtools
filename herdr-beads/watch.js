// Reads again when bd wrote, by any hand.
import { checking, watchFolder } from "herdr";
import { norm } from "./git/paths.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @typedef {import("./main.js").default} Beads */

const DEBOUNCE = 300;

/** @param {Beads} v */
export function unwatch(v) {
  v.watchGen++;
  v.watched = null;
  v.watcher?.cancel();
  v.watcher = null;
}

/** Watches `.beads` for bd's own mark of a write. Local only: remote ones poll. @param {Beads} v @param {Context | AsyncContext} cx */
export function watch(v, cx) {
  const dir = v.place?.where?.path;
  if (!dir || checking() || v.place.on || v.watched === dir) return;
  unwatch(v);
  v.watched = dir;
  const gen = v.watchGen;
  cx.spawn(async (/** @type {AsyncContext} */ cx) => {
    try {
      while (v.watchGen === gen) {
        v.watcher = watchFolder(dir);
        const changed = await v.watcher;
        if (v.watchGen !== gen) return;
        // Every read rewrites Dolt's own files: reacting to anything else, or to
        // a batch that only says "something", would read forever.
        if (changed.some((p) => norm(p).endsWith("/last-touched"))) schedule(v, cx);
      }
    } catch { /* the poll still covers it */ }
  });
}

/** One read for a burst of writes. @param {Beads} v @param {AsyncContext} cx */
function schedule(v, cx) {
  // On return one read covers all of them.
  if (v.away()) { v.missed = true; return; }
  if (v.pending) return;
  v.pending = true;
  cx.timer.after(DEBOUNCE, (cx) => { v.pending = false; v.reread(cx); });
}
