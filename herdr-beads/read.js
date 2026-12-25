// Reads the beads of the folder shown, and what follows from a new state.
import { inSidebar } from "./main.js";
import { loadSnapshot, settle, where as whereNow } from "./load.js";
import { buildModel, view as filtered } from "./model.js";
import { repoName, samePath } from "./git/paths.js";
import { locate, message } from "./place.js";
import { spotOf } from "./select.js";
import { watch } from "./watch.js";

/** @import { AsyncContext, Context } from "gpui-kit" */
/** @import { BeadsState } from "./types" */
/** @import { Place } from "./place.js" */
/** @typedef {import("./main.js").default} Beads */

const REMEMBER = 8;
// Shared by all copies: the board opens with what the sidebar last read, and
// reads again behind it.
/** What each database last showed, or each folder that has none. @type {Map<string, { place: Place, state: BeadsState }>} */
const seen = new Map();
/** The database that folders led to, to show it before bd has said so again. @type {Map<string, string>} */
const ledTo = new Map();
/** For tests. */
export const forgetSeen = () => { seen.clear(); ledTo.clear(); };
/** What to show at once for a folder. @param {string} context */
export const remembered = (context) => ledTo.get(context) ?? context;

/** @param {Beads} v @param {AsyncContext} cx */
export async function readBeads(v, cx) {
  const current = v.guard(), { candidates } = v.at;
  cx.notify();
  try {
    let place = v.place;
    // Looked up again after a failure, and while there is nothing: `bd init` may have run.
    const look = !place?.where || v.relocate || v.state.kind !== "ready";
    if (look) {
      // Before it, so that one asked for meanwhile still happens.
      v.relocate = false;
      place = await locate(candidates, (on) => v.io(on, cx));
      if (!current()) return;
    }
    if (!place) { settled(v, null, { kind: "no-repo" }, cx); return; }
    // An unreachable machine fails both; its own error says more than "no bd".
    if (place.noBd) { failed(v, place, place.on && place.gitError ? "failed" : "no-bd", place.gitError ?? "bd not found", cx); return; }
    if (place.error) { failed(v, place, "failed", place.error, cx); return; }
    if (!place.where && !place.repo && place.gitError) { failed(v, place, "failed", place.gitError, cx); return; }
    if (place.where) {
      // Shown first, so that git can start beside bd.
      if (look) setPlace(v, place, cx);
      if (!v.stale && v.state.kind === "ready") {
        v.settledGen = v.generation;
        settled(v, place, v.state, cx);
        return;
      }
      const { cwd, on } = place, known = place.where;
      v.stale = false;
      // All in one turn: a write in between would give a list and a ready set that disagree.
      const snap = await v.inTurn(on, cx, async (exec, bd) => {
        // `.beads` may lead to another database since it was looked up.
        const at = look ? known : await whereNow(exec, bd, cwd);
        return at && loadSnapshot(exec, bd, cwd, at);
      });
      if (!current()) { v.stale = true; return; }
      place = { ...place, where: snap ? snap.where : null };
      if (snap) {
        const again = v.stale;
        setPlace(v, place, cx);
        v.stale = again;
        v.settledGen = v.generation;
        settled(v, place, { kind: "ready", snap }, cx);
        return;
      }
    }
    settled(v, place, { kind: place.repo ? "no-beads" : "no-repo" }, cx);
  } catch (e) {
    v.stale = true;
    v.forgetBd(v.place?.on ?? null);
    if (current()) failed(v, v.place, "failed", message(e), cx);
  } finally {
    cx.notify();
  }
}

/** @param {Beads} v @param {Place | null} place @param {import("./types").Failure} why @param {string} error @param {AsyncContext} cx */
function failed(v, place, why, error, cx) {
  settled(v, place, settle(v.state, { kind: "error", why, error }), cx);
}

/** @param {Beads} v @param {Place} place @param {Context | AsyncContext} cx */
function setPlace(v, place, cx) {
  const before = v.db, failed = Boolean(place.error || place.noBd);
  // A failed lookup knows less than the last good one.
  if (!failed || !v.place?.where) v.place = place;
  if (before && v.db !== before) {
    // Nothing about the old beads may stay, not even as stale.
    v.forgetBeads();
    v.result = null;
    v.state = { kind: "loading" };
    v.stale = true;
    // What memory shows of the new ones is not confirmed yet.
    v.settledGen = -1;
    if (v.db) recall(v, v.db, cx);
  }
  const { repo, gitError, on } = place;
  if (repo && (on !== v.git.on || !samePath(repo.gitDir, v.git.repo?.gitDir))) {
    v.scanned = null;
    v.git = { ...v.git, repo, on, name: repoName(repo.commonDir), rows: [], here: null, error: null };
    v.links = new Map();
    v.linksKey = "";
    v.gitLane.ask(cx);
  } else if (!v.git.repo) v.git = { ...v.git, on, error: gitError };
  watch(v, cx);
}

/** Everything that follows from a new state. @param {Beads} v @param {Place | null} place @param {BeadsState} state @param {Context | AsyncContext} cx */
function settled(v, place, state, cx) {
  if (place) setPlace(v, place, cx);
  else v.place = null;
  v.state = state;
  const snap = state.kind === "ready" || state.kind === "stale" ? state.snap : null;
  if (!snap) v.forgetBeads();
  else if (snap !== v.model?.snap) {
    const before = v.shown;
    v.model = buildModel(snap);
    v.cards.clear();
    if (v.filter.epic && !v.model.isParent(v.filter.epic)) v.filter = { ...v.filter, epic: null };
    v.view = filtered(v.model, v.filter);
    // While a reason is being typed its bead stays, listed or not.
    if (v.closing) v.spot = spotOf(v.view, v.sel) ?? v.spot;
    else {
      v.relist(v.parent && v.model.isParent(v.parent) ? v.parent : null);
      if (before && v.shown !== before) v.jumped = v.shown;
    }
    v.linksLane.ask(cx);
    if (v.shown) v.detailLane.ask(cx);
  }
  if (snap) arrive(v, cx);
  if (v.place && state.kind !== "loading") {
    const key = v.db ?? v.context;
    ledTo.delete(v.context);
    ledTo.set(v.context, key);
    if (ledTo.size > 4 * REMEMBER) ledTo.delete(ledTo.keys().next().value);
    seen.delete(key);
    seen.set(key, { place: v.place, state });
    if (seen.size > REMEMBER) seen.delete(seen.keys().next().value);
  }
  v.fit();
  cx.notify();
}

/** Shows what a database, or a folder without one, last showed. @param {Beads} v @param {string} key @param {Context | AsyncContext} cx */
export function recall(v, key, cx) {
  const last = seen.get(key);
  if (last) settled(v, last.place, last.state, cx);
}

/** Goes where the sidebar asked, once. @param {Beads} v @param {Context | AsyncContext} cx */
function arrive(v, cx) {
  const at = v.asked, id = at?.sel ?? at?.epic;
  if (!at || !v.model || inSidebar()) return;
  const there = !id || ((!at.db || at.db === v.db) && v.model.byId.has(id));
  // Beads shown from memory may just not have it yet.
  if (!there && v.settledGen !== v.generation) return;
  v.asked = null;
  if (!there) {
    // Another bead in its place would be taken for it.
    v.unpicked = true;
    v.setSel(null);
    v.say(`${id} is not among the beads of this folder`, { bad: true });
    return;
  }
  if (at.epic) v.open(at.epic, cx);
  if (at.sel) v.open(at.sel, cx);
  else if (at.column) v.jump(at.column, cx);
  v.detailLane.ask(cx);
}
