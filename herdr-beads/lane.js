// Who may run when, no herdr imports. bd's database is locked while bd runs, so
// two bd commands on one machine must never overlap.

/** @import { AsyncContext, Context } from "gpui-kit" */

/**
 * Runs `work` one at a time. Any number of asks made during a run become one
 * more run after it, so the last run always starts after the last ask. ask()
 * resolves when that last run has ended.
 * @param {(cx: AsyncContext) => Promise<void>} work handles its own errors
 */
export function createLane(work) {
  let busy = false, again = false;
  /** @type {Promise<void>} */
  let ended = Promise.resolve();
  return {
    get busy() { return busy; },
    /** @param {Context | AsyncContext} cx @returns {Promise<void>} */
    ask(cx) {
      if (busy) { again = true; return ended; }
      busy = true;
      /** @type {() => void} */
      let end;
      ended = new Promise((resolve) => { end = resolve; });
      cx.spawn(async (/** @type {AsyncContext} */ cx) => {
        try {
          do { again = false; await work(cx); } while (again);
        } finally { busy = false; end(); }
      });
      return ended;
    },
  };
}

/** @typedef {{ owner: object, done: Promise<void>, end: () => void }} Held */

/**
 * Turns shared by all copies of the mod, one line of waiters per key. Closing a
 * copy cancels its tasks, `finally` included, so the copy calls leave().
 * @param {number} limit ms after which a turn is taken from an owner that vanished without leave()
 */
export function createTurns(limit) {
  /** @type {Map<string | null, Held>} */
  const held = new Map();
  return {
    /** @template T @param {string | null} key @param {object} owner @param {AsyncContext} cx @param {() => Promise<T>} work @returns {Promise<T>} */
    async take(key, owner, cx, work) {
      for (let now; (now = held.get(key));) {
        await Promise.race([now.done, cx.sleep(limit)]);
        if (held.get(key) === now) now.end();
      }
      /** @type {() => void} */
      let resolve;
      /** @type {Held} */
      const mine = { owner, done: new Promise((r) => { resolve = r; }), end() { if (held.get(key) === mine) held.delete(key); resolve(); } };
      held.set(key, mine);
      try { return await work(); } finally { mine.end(); }
    },
    /** @param {object} owner */
    leave(owner) { for (const h of [...held.values()]) if (h.owner === owner) h.end(); },
  };
}
