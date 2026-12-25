// Who may run when, no herdr imports. bd's database is locked while bd runs, so
// two bd commands on one machine must never overlap.

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { Exec, ExecResult } from "./types" */

/**
 * Runs `work` one at a time. Any number of asks made during a run become one
 * more run after it. ask() resolves when the first run that started after it has
 * ended, so later asks don't keep the asker waiting.
 * @param {(cx: AsyncContext) => Promise<void>} work handles its own errors
 */
export function createLane(work) {
  const gate = () => {
    /** @type {() => void} */
    let end;
    const done = new Promise((/** @type {(v?: any) => void} */ resolve) => { end = resolve; });
    return { done, end };
  };
  let busy = false;
  /** The run that was asked for during this one. @type {ReturnType<typeof gate> | null} */
  let next = null;
  return {
    get busy() { return busy; },
    /** @param {Context | AsyncContext} cx @returns {Promise<void>} */
    ask(cx) {
      if (busy) return (next ??= gate()).done;
      busy = true;
      const first = gate();
      cx.spawn(async (/** @type {AsyncContext} */ cx) => {
        try {
          for (let now = first; now; now = next) {
            next = null;
            try { await work(cx); } finally { now.end(); }
          }
        } finally { busy = false; }
      });
      return first.done;
    },
  };
}

/** The exec of a turn; `writes` for a command that changes something. @typedef {(argv: string[], cwd: string, writes?: boolean) => Promise<ExecResult>} TurnExec */
/** `flying`: a write is out. `until`: when the command in flight must have ended. @typedef {{ owner: object, done: Promise<void>, end: () => void, flying: boolean, until: number }} Held */

/**
 * Turns shared by all copies of the mod, one line of waiters per key.
 *
 * Closing a copy cancels its tasks, `finally` included, but not a command it
 * started, and nothing in Herdr tells when that one ends. So the copy calls
 * leave(): it gets no further turn and starts nothing more. After a read the turn
 * is free at once: bd's own lock covers what is left of it, and holding on would
 * stop every other copy for the whole limit. A write keeps it until its time is up.
 * @param {number} limit ms a command can take, with some to spare
 */
export function createTurns(limit) {
  /** @type {Map<string | null, Held>} */
  const held = new Map();
  /** @type {WeakSet<object>} */
  const gone = new WeakSet();
  const never = () => new Promise(() => {});
  return {
    /**
     * @template T @param {string | null} key @param {object} owner @param {AsyncContext} cx
     * @param {Exec} exec @param {(run: TurnExec) => Promise<T>} work runs its commands with `run`
     * @returns {Promise<T>}
     */
    async take(key, owner, cx, exec, work) {
      for (let now; (now = held.get(key));) {
        await Promise.race([now.done, cx.sleep(Math.max(1, now.until - Date.now()))]);
        if (held.get(key) === now && Date.now() >= now.until) now.end();
      }
      if (gone.has(owner)) return /** @type {Promise<any>} */ (never());
      /** @type {() => void} */
      let resolve;
      /** @type {Held} */
      const mine = { owner, flying: false, until: Date.now() + limit, done: new Promise((r) => { resolve = r; }),
        end() { if (held.get(key) === mine) held.delete(key); resolve(); } };
      held.set(key, mine);
      /** @type {TurnExec} */
      const run = (argv, cwd, writes = false) => {
        if (gone.has(owner)) return /** @type {Promise<ExecResult>} */ (never());
        mine.flying = writes;
        mine.until = Date.now() + limit;
        const result = exec(argv, cwd), landed = () => { mine.flying = false; mine.until = Date.now() + limit; if (gone.has(owner)) mine.end(); };
        result.then(landed, landed);
        return result;
      };
      try { return await work(run); } finally { mine.end(); }
    },
    /** @param {object} owner */
    leave(owner) {
      gone.add(owner);
      for (const h of [...held.values()]) if (h.owner === owner && !h.flying) h.end();
    },
  };
}
