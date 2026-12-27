// A review's draft.json (its notes, or a decision form's answers) and the one place the open review writes it. Writes run
// one after another, only when there is something to save, and over what another window saved meanwhile: that is merged in,
// or, when it can't be read, kept beside it.
import * as fs from "fs/promises";
import { notify, readTextFile, writeTextFile } from "herdr";

/** How often a write starts over because the file changed under it. */
const TRIES = 5;
/** @param {unknown} a @param {unknown} b */
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** `value`: the draft as it is in the window now. `parse`: a file's text as a draft; throws when it isn't one. `merge`:
 *  what `mine` changed since `base`, over `theirs`. `take`: shows a draft that another window changed; false: not now.
 *  @template T
 *  @param {string} dir the review's folder
 *  @param {{ value: () => T, parse: (text: string) => T, format: (draft: T) => string,
 *    merge: (base: T | null, mine: T | null, theirs: T | null) => T, take: (draft: T) => boolean }} o */
export function draftWriter(dir, { value, parse, format, merge, take }) {
  const path = `${dir}/draft.json`;
  /** What the window and the file last agreed on. @type {T} */
  let base = merge(null, null, null);
  /** The file's text as last read or written. @type {string | null} */
  let disk = null;
  let tail = Promise.resolve(), lost = false;
  /** Why the last write failed. @type {string | null} */
  let why = null;
  let told = false; // the person knows

  /** @param {boolean} look also when there is nothing to save: something may have changed there */
  async function sync(look) {
    for (let tries = 1; ; tries++) {
      const mine = value(), dirty = !same(mine, base);
      if (!look && !dirty) return;
      /** @type {string | null} */
      let text = null;
      let theirs = base, unreadable = false;
      try { text = disk = await readTextFile(path); }
      catch (e) { // not text, or too long
        if (!dirty) throw e;
        if (tries < TRIES) continue;
        await moveAside(e?.message ?? String(e));
        disk = null;
        unreadable = true;
      }
      try { if (text !== null) theirs = parse(text); }
      catch {
        if (!dirty) return;
        if (tries < TRIES) continue; // it may be half written
        await writeTextFile(aside(), text, null);
        unreadable = true;
      }
      if (unreadable && !lost) sayLost();
      const next = merge(base, mine, theirs);
      if (unreadable || !same(next, merge(base, base, theirs))) {
        const out = format(next);
        disk = out; // for last(), while this is on its way
        try { await writeTextFile(path, out, text); }
        catch (e) { disk = text; if (tries < TRIES) continue; throw e; }
      }
      base = mine;
      // Changed again meanwhile: the save that asked for brings the rest along.
      if (!same(next, mine) && same(value(), mine) && take(next)) base = next;
      return;
    }
  }
  const aside = () => `${dir}/draft-${Date.now()}.json`;
  /** A draft that can't be read as text goes, once all its bytes are in a copy. @param {string} cause */
  async function moveAside(cause) {
    const copy = aside();
    let kept = false;
    try {
      const bytes = await fs.readFile(path);
      await fs.writeFile(copy, bytes);
      kept = (await fs.readFile(copy)).length === bytes.length;
    } catch {}
    if (!kept) throw new Error(`what was saved before can't be read or copied (${cause})`);
    await fs.unlink(path);
  }
  function sayLost() {
    lost = true;
    notify({ title: "Peruse", body: "What was saved for this review can't be read. Saving something new keeps a copy of it in the review's folder.", level: "warning" });
  }
  /** @param {boolean} look */
  const queue = (look) => tail = tail.then(() => sync(look)).then(() => { why = null; told = false; }, (e) => { why = e?.message ?? String(e); });

  return {
    /** The saved draft, to start from. */
    async load() {
      try { disk = await readTextFile(path); }
      catch { // whether it can be copied shows only then
        notify({ title: "Peruse", body: "What was saved for this review can't be read.", level: "warning" });
        return base;
      }
      try { if (disk !== null) base = merge(null, null, parse(disk)); }
      catch { sayLost(); }
      return base;
    },
    /** After every change. A failure is said once, until a save works again. */
    async save() {
      await queue(false);
      if (!why || told) return;
      told = true;
      notify({ title: "Peruse", body: `Couldn't save your notes: ${why}. They stay in this window, and the next change tries again.`, level: "error" });
    },
    /** The file may have changed. */
    look: () => queue(true),
    /** Once all that is in the window is on disk: null, or why it isn't, which the caller says.
     *  @returns {Promise<string | null>} */
    async saved() {
      told = true;
      do await queue(false); while (!why && !same(value(), base));
      return why;
    },
    /** The window is going now, and with it whatever it waits for: one write, over the text last seen there (after a
     *  copy, when that isn't a draft). Herdr gives a closing window a moment for what it awaits itself. */
    async last() {
      const mine = value();
      if (same(mine, base)) return;
      let theirs = base, unreadable = false;
      try { if (disk !== null) theirs = parse(disk); } catch { unreadable = true; }
      try {
        if (unreadable) await writeTextFile(aside(), disk, null);
        await writeTextFile(path, format(merge(base, mine, theirs)), disk);
      } catch { await queue(false); }
    },
  };
}
