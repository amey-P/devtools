// Puts a bead's ID and title into a terminal's prompt, without sending it.
// terminal.paste takes no terminal: it goes to the one that has the keyboard. So
// the terminal is focused first, and the paste goes out only once Herdr says that
// this very terminal has it.
import { focused, panes, run, terminals } from "herdr";
import { samePath, within } from "./git/paths.js";
import { introduced, writing } from "./actions.js";
import { closeBoard } from "./header.js";
import { machineOf } from "./place.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @typedef {import("./main.js").default} Beads */
/** @typedef {{ terminal: string | null, name: string, title: string, cwd: string | null }} Seat */

const STEP = 30, STEPS = 30;

/** One line, with nothing in it that a terminal acts on. @param {{ id: string, title: string }} bead */
export const pasteLine = ({ id, title }) =>
  `${id} ${title}`.replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/ {2,}/g, " ").trim();

/** Which terminal terminal.paste would go to. @param {{ terminal: string | null, shown?: string | null } | null} f */
export const receiver = (f) => f?.shown ?? f?.terminal ?? null;

/**
 * The terminal's name for the button, with its title when another one in these folders has the same name.
 * @param {string | null} terminal @param {Seat[]} seats @param {string[]} folders the repo's worktrees
 * @returns {{ name: string, title: string } | null} null when it is gone
 */
export function target(terminal, seats, folders) {
  const me = terminal && seats.find((s) => s.terminal === terminal);
  if (!me) return null;
  const inRepo = (/** @type {Seat} */ s) => folders.some((f) => s.cwd && (samePath(s.cwd, f) || within(s.cwd, f)));
  const twin = seats.some((s) => s.terminal && s.terminal !== terminal && s.name === me.name && inRepo(s));
  return { name: twin && me.title ? `${me.name} · ${me.title}` : me.name, title: me.title };
}

/** Every terminal: those in panes, then the ones without a pane. @returns {Seat[]} */
function seats() {
  const shown = panes().filter((p) => p.terminal).map((p) => ({ terminal: p.terminal, name: p.program?.name ?? p.app ?? "terminal", title: p.name || p.title || "", cwd: p.cwd }));
  const known = new Set(shown.map((s) => s.terminal));
  return [...shown, ...terminals().filter((t) => !known.has(t.address))
    .map((t) => ({ terminal: t.address, name: t.program?.name ?? "terminal", title: t.name ?? "", cwd: t.cwd ?? null }))];
}

/**
 * Keeps `v.terminal` at the last terminal that had the keyboard. The board itself
 * having it changes nothing. In another tab, or before any was seen, it is the
 * tab's focused pane, or none.
 * @param {Beads} v @param {ReturnType<typeof focused>} now
 */
export function followTerminal(v, now) {
  const tab = now?.tab ?? null, has = receiver(now);
  if (has) v.terminal = has;
  else if (tab !== v.terminalTab) v.terminal = panes().find((p) => p.focused && p.terminal && p.tab === tab)?.terminal ?? null;
  v.terminalTab = tab;
}

/** @param {Beads} v */
export function pasteTarget(v) {
  const root = v.git.repo?.root, folders = v.git.rows.length ? v.git.rows.map((w) => w.path) : root ? [root] : [];
  return target(v.terminal, seats().filter((s) => s.terminal === v.terminal || machineOf(s.terminal ?? "") === v.git.on), folders);
}

/** @param {Beads} v @param {string} id the bead the control was drawn for @param {Context} cx */
export function pasteBead(v, id, cx) {
  if (id !== v.shown || v.pasting || introduced(v)) return;
  const bead = v.model?.byId.get(id), to = pasteTarget(v), { terminal } = v;
  if (!bead) return;
  // The board closes after a paste, and bd's answer would go with it.
  if (writing()?.owner === v) { v.say("not pasted: wait for bd first", { bad: true }); return; }
  if (!to || !terminal) { v.say("No terminal to paste into", { bad: true }); return; }
  const line = pasteLine(bead), sameFolder = v.guard();
  cx.write_to_clipboard(line);
  if (cx.read_from_clipboard() !== line) { v.say("Could not copy", { bad: true }); return; }
  v.pasting = true;
  cx.spawn(async (/** @type {AsyncContext} */ cx) => {
    /** Why it must not be pasted any more. */
    const stop = () => {
      v.moved(cx);
      return v.terminal !== terminal ? "another terminal took the keyboard" : !sameFolder() ? "the folder changed"
        : cx.read_from_clipboard() !== line ? "the clipboard changed" : null;
    };
    try {
      run("agent.focus", { terminal });
      for (let i = 0; ; i++) {
        const no = stop() ?? (i === STEPS ? `${to.name} did not take the focus` : null);
        if (no) { v.say(`Not pasted: ${no}`, { bad: true }); return; }
        if (receiver(focused()) === terminal) break;
        // A plain shell is no agent.
        if (i === STEPS / 2) run("pane.focus", { terminal });
        await cx.sleep(STEP);
      }
      run("terminal.paste");
      // The terminal has the keyboard now, and the board would hide what is typed into it.
      await cx.sleep(STEP * 3);
      closeBoard(v);
    } finally {
      v.pasting = false;
      cx.notify();
    }
  });
}
