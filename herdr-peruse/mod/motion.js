// Motion for the Herdr mods: the values, how things move (and don't, under reduced motion), and what is on show.
// No imports, so Node tests it. The original is shared/motion.js; a mod can't import from outside its own folder,
// so each one that uses it has an identical copy (shared/test/motion.test.mjs checks them).
//
// The three parts stand alone. The smallest use:
//   const m = motion(layoutOptions());
//   m.to(div().id("bar").h(open ? 80 : 0), "height", SOFT)
/** @import { Element } from "gpui-kit"
 *  @import { LoopPolicy, SpringPolicy, TransitionPolicy } from "gpui-shell" */

/** What Herdr can animate. @typedef {"opacity" | "width" | "height" | "left" | "top"} Prop */
/** @typedef {TransitionPolicy | SpringPolicy} Policy */
/** `entering`: drawn at its start for a moment. `leaving`: on its way out, still drawn. `gone`: out.
 *  @typedef {"entering" | "shown" | "leaving" | "gone"} Phase */

// ---- values: open with a little bounce, close without any; what happens many times a minute barely moves.

/** A shape opening. @type {SpringPolicy} */ export const OPEN = { response: 380, damping: 0.78 };
/** A shape closing. @type {SpringPolicy} */ export const CLOSE = { response: 280, damping: 1 };
/** Windows gliding into place. @type {SpringPolicy} */ export const SPRING = { response: 300, damping: 1 };
/** Knobs. @type {SpringPolicy} */ export const SPRING_SNAPPY = { response: 220, damping: 1 };
/** A window fading in. @type {TransitionPolicy} */ export const ENTER = { duration: 260, easing: "ease-out" };
/** @type {TransitionPolicy} */ export const SOFT = { duration: 220, easing: "ease-out" };
/** @type {TransitionPolicy} */ export const QUICK = { duration: 140, easing: "ease-out" };
/** A list row, each STAGGER ms after the one above. @type {TransitionPolicy} */
export const ROW_IN = { duration: 100, easing: "ease-out" };
export const STAGGER = 30;
/** Leaving. @type {TransitionPolicy} */ export const EXIT = { duration: 120, easing: "ease-in" };
/** Frequent actions, and all that is left under reduced motion. @type {TransitionPolicy} */
export const INSTANT = { duration: 90, easing: "ease-out" };
/** How long something must have been on show before it acts on a press: a double-click's second click lands on
 *  whatever has just appeared there. */
export const GUARD_MS = 350;

/** Always this in the repo. scripts/harness/lab.mjs changes it in its own copy, to look at slow or reduced motion.
 *  @type {{ slow: number, reduced: boolean | null }} */
const LAB = { slow: 1, reduced: null };

/** @template {Policy} P @param {P} p @returns {P} */
const paced = (p) => (LAB.slow === 1 ? p
  : { ...p, ...("duration" in p ? { duration: p.duration * LAB.slow, delay: (p.delay ?? 0) * LAB.slow } : { response: p.response * LAB.slow }) });

// ---- moving

/** How things move under these layout options (herdr's layoutOptions(); the switch is `reduce_motion`).
 *  @param {Record<string, boolean | string>} options */
export function motion(options) {
  const reduced = LAB.reduced ?? options.reduce_motion === true;
  return {
    /** For real design differences; the calls below already handle the rest. */
    reduced,
    /** Animates later changes of `prop`: a spring or an ease, by its policy. Reduced: opacity fades briefly, the rest
     *  jumps. @template {Element} E @param {E} el @param {Prop} prop @param {Policy} policy
     *  @param {number} [delay] ms, for an ease @returns {E} */
    to(el, prop, policy, delay = 0) {
      if (reduced) return prop === "opacity" ? el.transition(prop, paced(INSTANT)) : el;
      if (!("duration" in policy)) return el.spring(prop, paced(policy));
      return el.transition(prop, paced(delay ? { ...policy, delay } : policy));
    },
    /** Breathes for as long as it is drawn. Reduced: still.
     *  @template {Element} E @param {E} el @param {LoopPolicy} loop @returns {E} */
    pulse: (el, loop) => (reduced ? el : el.loop("opacity", loop)),
    /** How far to slide in from. Reduced: 0. @param {number} px */
    shift: (px) => (reduced ? 0 : px),
    /** How long to wait for a move to finish. @param {number} ms */
    wait: (ms) => (reduced ? Math.min(ms, INSTANT.duration + 20) : ms) * LAB.slow,
  };
}
/** @typedef {ReturnType<typeof motion>} Motion */

// ---- what is on show

/** A frame: how long something new is drawn at its start. Herdr only animates a later change. */
const FRAME = 16;

/** Which things are on show, by key, and which are on their way in or out. Time is always passed in, and nothing
 *  depends on when a timer fires: it only asks tick() what is due by now, so a late, early or left-over one is harmless.
 *  @template [T=unknown] */
export class Presence {
  constructor() {
    /** @type {Map<string, { phase: Phase, since: number, due: number }>} */
    this.known = new Map();
    /** @type {{ key: string, value: T }[]} */
    this.rows = [];
    /** Rows that left, and where they were. @type {Map<string, { key: string, value: T, index: number }>} */
    this.left = new Map();
  }

  /** @param {string} key @returns {Phase | null} null: never drawn */
  phase(key) { return this.known.get(key)?.phase ?? null; }

  /** It is being drawn: new things enter, and are shown `after` ms from now. Call it while rendering.
   *  @param {string} key @param {number} now @param {number} [after] @returns {Phase} */
  see(key, now, after = FRAME) {
    if (!this.known.has(key)) this.known.set(key, { phase: "entering", since: now, due: now + after });
    return this.known.get(key).phase;
  }

  /** Already shown, with no entrance. @param {string} key */
  mark(key) { this.known.set(key, { phase: "shown", since: -Infinity, due: Infinity }); }

  /** Next time it is drawn, it is new. @param {string} key */
  forget(key) { this.known.delete(key); }

  /** Sends it out; it is gone `ms` from now, unless enter() calls it back. @param {string} key @param {number} now @param {number} ms */
  leave(key, now, ms) { if (!this.out(key)) this.known.set(key, { phase: "leaving", since: now, due: now + ms }); }

  /** Calls it back if it was sent out: it turns round from where it is. (Anything else enters when it is first drawn.)
   *  @param {string} key @param {number} now */
  enter(key, now) { if (this.out(key)) this.known.set(key, { phase: "shown", since: now, due: Infinity }); }

  /** Whether it was sent out: leaving or gone. @param {string} key */
  out(key) { const p = this.phase(key); return p === "leaving" || p === "gone"; }

  /** Whether it is open. Something on its way out is not. @param {string} key */
  live(key) { const p = this.phase(key); return p === "entering" || p === "shown"; }

  /** Whether it acts on a press now: never on its way out, nor before anyone could have read it.
   *  @param {string} key @param {number} now @param {number} [guard] ms */
  takes(key, now, guard = GUARD_MS) { return this.live(key) && now - this.known.get(key).since >= guard; }

  /** The list as it is now. Rows that went keep their place while they leave, for `ms` (0: at once); one that comes
   *  back is new. @param {{ key: string, value: T }[]} rows @param {number} now @param {number} ms */
  sync(rows, now, ms) {
    const keys = new Set(rows.map((r) => r.key));
    this.rows.forEach(({ key, value }, index) => {
      if (keys.has(key)) return;
      this.forget(key);
      if (ms <= 0) return;
      this.leave(key, now, ms);
      this.left.set(key, { key, value, index });
    });
    for (const key of keys) if (this.out(key)) { this.forget(key); this.left.delete(key); }
    this.rows = rows;
  }

  /** What to draw: the rows, then those leaving. @returns {{ key: string, value: T, index: number, leaving: boolean }[]} */
  items() { return [...this.rows.map((r, index) => ({ ...r, index, leaving: false })), ...[...this.left.values()].map((r) => ({ ...r, leaving: true }))]; }

  /** When something is next due, or null. @returns {number | null} */
  next() { const at = Math.min(...[...this.known.values()].map((e) => e.due)); return at === Infinity ? null : at; }

  /** Moves on everything due by now. @param {number} now @returns {string[]} the keys that changed */
  tick(now) {
    const due = [...this.known].filter(([, e]) => e.due <= now);
    for (const [key, e] of due) {
      e.phase = e.phase === "entering" ? "shown" : "gone";
      e.due = Infinity;
      if (e.phase === "gone") this.left.delete(key);
    }
    return due.map(([key]) => key);
  }
}

/** Redraws a view when its Presence is due, with one-shot timers. Call the function it returns after any change.
 *  @param {Presence<any>} presence @param {import("gpui-kit").AsyncContext} acx
 *  @param {(keys: string[], cx: import("gpui-kit").AsyncContext) => void} [changed] @returns {() => void} */
export function follow(presence, acx, changed = () => {}) {
  let armed = Infinity;
  const arm = () => {
    const at = presence.next();
    if (at === null || at >= armed) return;
    armed = at;
    acx.timer.after(Math.max(0, at - Date.now()), (cx) => {
      if (armed === at) armed = Infinity;
      const keys = presence.tick(Date.now());
      if (keys.length) { changed(keys, cx); cx.notify(); }
      arm();
    });
  };
  return arm;
}
