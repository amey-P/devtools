// Ways to break the notch, each of which a test of notch.test.mjs must catch:
//   node scripts/harness/breaks.mjs herdr-peruse/mod herdr-peruse/test/notch.test.mjs herdr-peruse/test/notch.breaks.mjs
//   [what breaks, part of the name of the test that catches it, ...[file, text, replacement]]
export default [
  // The seven bugs the motion once caused.
  ["no guard after a swap", "second click", ["quick.js", "return now - this.shownAt < GUARD_MS;", "return false;"]],
  ["any pick on a complete answer sends", "after Undo", ["quick.js", "if (!was && this.answer.complete)", "if (this.answer.complete)"]],
  ["closing can't be called back", "while the notch closes", ["pill.js", 'else this.appear.on.enter("notch");', ""], ["pill.js", "if (items.length) {\n        this.show(items);", "if (false) {\n        this.show(items);"]],
  ["closing counts as open", "launcher", ["arrival.js", "!closed && !closing && age", "!closed && age"]],
  ["the keyboard is kept", "keyboard goes back", ["pill.js", "if (!this.h.is_focused()) return;", "return;"]],
  ["leaving rows take clicks", "fading out", ["pill.js", "if (!leaving) {\n      row = row.tooltip", "if (true) {\n      row = row.tooltip"]],
  ["✕ on a card clears all", "that review only", ["pill.js", "(one ? this.laterOne(cx) : this.later(cx))", "this.later(cx)"]],
  ["the last answer wins", "never overwritten", ["pill.js", "writeTextFile(p, text, null)", "fs.writeFile(p, text)"], ["pill.js", 'if (!s || s.note || s.card.hold.state === "sending") return;', "return;"], ["quick.js", 'if (await over()) return "gone";', ""]],
  // The rest of what a person would lose.
  ["an old countdown sends", "whole hold", ["pill.js", "!s.note && s.card.hold === hold;", "!s.note;"]],
  ["a clock set back stops the send", "during the hold", ["pill.js", "s.card.hold = hold.send(Math.max(Date.now(), hold.until));", "if (!hold.due(Date.now())) return;\n    s.card.hold = hold.send(Date.now());"]],
  ["a clock set back freezes the notch", "coming or going", ["motion.js", "presence.tick(Math.max(at, Date.now()))", "presence.tick(Date.now())"]],
  ["sending can overwrite", "last moment", ["pill.js", "writeTextFile(p, text, null)", "fs.writeFile(p, text)"]],
  ["guard too short", "second click", ["motion.js", "GUARD_MS = 350", "GUARD_MS = 130"]],
  ["picks aren't saved", "full view", ["pill.js", "await fs.writeFile(path, text).catch(() => {});", ""]],
  ["an old load wins", "slow read", ["pill.js", "if (generation !== this.generation) return;", ""]],
  ["never recentres", "resized", ["pill.js", "Math.abs(w - this.w) <= 1", "true"]],
  ["recentres into the old place", "resized Herdr window", ["pill.js", "closeOverlay(this.overlay);\n    openNotch(w);", "openNotch(w);"]],
  ["a resize loses the card", "half-answered", ["pill.js", "live.carry = true;", ""]],
  // The motion itself.
  ["nothing eases", "rows come in", ["motion.js", "return el.transition(prop, paced(delay ? { ...policy, delay } : policy));", "return el;"]],
  ["nothing springs", "one spring", ["motion.js", "return el.spring(prop, paced(policy));", "return el;"]],
  ["nothing enters", "arrives later enters", ["motion.js", '{ phase: "entering", due: now + after }', '{ phase: "shown", due: Infinity }']],
  ["rows come in together", "rows come in", ["motion.js", "export const STAGGER = 30;", "export const STAGGER = 0;"]],
  ["rows go at once", "before it is taken away", ["pill.js", "this.motion.wait(EXIT.duration + 100)", "20"]],
  ["reduced motion ignored", "reduced motion", ["motion.js", "LAB.reduced ?? options.reduce_motion === true", "false"]],
  ["Peruse's old motion setting is dropped", "reduced motion", ["config.js", 'raw.ui?.motion === "reduced"', "false"]],
];
