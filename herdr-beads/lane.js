// One reader at a time, no herdr imports. bd's database is locked while it is
// read, so two reads of one repo must never overlap.

/** @import { AsyncContext, Context } from "gpui-kit" */

/**
 * Runs `work` one at a time. Any number of asks made during a run become one
 * more run after it, so the last run always starts after the last ask.
 * @param {(cx: AsyncContext) => Promise<void>} work handles its own errors
 */
export function createLane(work) {
  let busy = false, again = false;
  return {
    get busy() { return busy; },
    /** @param {Context | AsyncContext} cx */
    ask(cx) {
      if (busy) { again = true; return; }
      busy = true;
      cx.spawn(async (/** @type {AsyncContext} */ cx) => {
        try {
          do { again = false; await work(cx); } while (again);
        } finally { busy = false; }
      });
    },
  };
}
