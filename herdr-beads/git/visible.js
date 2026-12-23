// Pause gate for periodic polling while the Herdr window isn't visible.
// Feed it window()?.visible from a short timer: step() says whether to run the tick's work
// ("run"), skip it ("skip"), or do one catch-up refresh because the window just came back
// ("resume"). This file is copied byte-for-byte into herdr-git/, herdr-usage/agent-usage/
// and herdr-peruse/mod/ (a test keeps the copies identical); edit all three together.

/** @returns {{ step(visible: boolean | null): "run" | "skip" | "resume", readonly paused: boolean }} */
export function createGate() {
  let hidden = false;
  return {
    /** @param {boolean | null} visible @returns {"run" | "skip" | "resume"} */
    step(visible) {
      if (visible === true) {
        if (hidden) { hidden = false; return "resume"; }
        return "run";
      }
      hidden = true;
      return "skip";
    },
    get paused() { return hidden; },
  };
}
