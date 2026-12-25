// The board's counting and ordering rules, no herdr imports: every surface
// reads one Model built here, so their numbers can't disagree.

/** @import { Bead, Column, Counts, Dependent, Epic, Filter, Model, Snapshot, View, Waiting } from "./types" */

/** @type {readonly Column[]} */
export const COLUMNS = ["run", "ready", "blocked", "closed"];

/** @param {Record<Column, Bead[]>} columns @returns {Counts} */
function count(columns) {
  const n = { run: columns.run.length, ready: columns.ready.length, blocked: columns.blocked.length, closed: columns.closed.length };
  return { ...n, total: n.run + n.ready + n.blocked + n.closed };
}

/** @param {Bead} a @param {Bead} b */
const byPriority = (a, b) => a.priority - b.priority;
/** @param {Bead} a @param {Bead} b */
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** @param {Bead} a @param {Bead} b */
const oldest = (a, b) => a.created - b.created || byId(a, b);

/** @param {Snapshot} snap @returns {Model} */
export function buildModel(snap) {
  const all = new Map(snap.beads.map((b) => [b.id, b]));
  /** @type {Map<string, Bead[]>} */
  const kids = new Map();
  /** @type {Map<string, Bead[]>} */
  const waiters = new Map();
  /** @param {Map<string, Bead[]>} map @param {string} key @param {Bead} bead */
  const add = (map, key, bead) => { const list = map.get(key); if (list) list.push(bead); else map.set(key, [bead]); };
  for (const b of snap.beads) {
    if (b.parent && b.parent !== b.id && all.has(b.parent)) add(kids, b.parent, b);
    if (b.status !== "closed") for (const id of new Set(b.waitsOn)) if (id !== b.id) add(waiters, id, b);
  }

  const isParent = (/** @type {string} */ id) => kids.has(id);
  /** @param {Bead} b @returns {Column} */
  const place = (b) => b.status === "closed" ? "closed" : b.status === "in_progress" ? "run" : snap.ready.has(b.id) ? "ready" : "blocked";

  // A blocker ID that isn't in the list is open unless bd calls the waiter ready.
  /** @param {Bead} b @returns {string[]} */
  const openBlockers = (b) => b.waitsOn.filter((id) => {
    if (id === b.id) return false;
    const other = all.get(id);
    return other ? other.status !== "closed" : !snap.ready.has(b.id);
  });

  // bd holds back the children of a blocked or deferred parent, but not of one
  // whose status is only set to "blocked". `except` asks what would still hold
  // once that bead closed.
  /** @param {Bead} b @param {string | null} except */
  const heldAbove = (b, except) => {
    const seen = new Set([b.id]);
    for (let p = b.parent ? all.get(b.parent) : undefined; p && !seen.has(p.id); p = p.parent ? all.get(p.parent) : undefined) {
      seen.add(p.id);
      if (p.status === "closed") continue;
      if (p.status === "deferred" || openBlockers(p).some((id) => id !== except)) return true;
    }
    return false;
  };

  /** @param {string} id @returns {Dependent[]} */
  const dependents = (id) => (waiters.get(id) ?? []).map((bead) => ({ bead, others: openBlockers(bead).filter((o) => o !== id).length }));

  /** @type {Map<string, Bead[]>} */
  const freed = new Map();
  for (const [id] of waiters) {
    const blocker = all.get(id);
    if (!blocker || blocker.status === "closed") continue;
    const list = dependents(id)
      .filter((d) => !d.others && d.bead.status === "open" && !snap.ready.has(d.bead.id) && !heldAbove(d.bead, id))
      .map((d) => d.bead);
    if (list.length) freed.set(id, list);
  }
  const unblocks = (/** @type {string} */ id) => freed.get(id) ?? [];

  /** @type {Record<Column, Bead[]>} */
  const columns = { run: [], ready: [], blocked: [], closed: [] };
  for (const b of all.values()) if (!isParent(b.id)) columns[place(b)].push(b);
  columns.run.sort((a, b) => byPriority(a, b) || (b.started ?? 0) - (a.started ?? 0) || byId(a, b));
  columns.ready.sort((a, b) => byPriority(a, b) || unblocks(b.id).length - unblocks(a.id).length || oldest(a, b));
  columns.blocked.sort((a, b) => byPriority(a, b) || oldest(a, b));
  columns.closed.sort((a, b) => (b.closed ?? 0) - (a.closed ?? 0) || byId(a, b));

  /** @type {Epic[]} */
  const epics = [...kids.keys()].map((id) => /** @type {Bead} */ (all.get(id))).sort((a, b) => byPriority(a, b) || oldest(a, b)).map((bead) => {
    let closed = 0, total = 0, open = 0;
    for (const d of descendants(kids, bead.id)) {
      if (d.status !== "closed") open++;
      if (kids.has(d.id)) continue;
      total++;
      if (d.status === "closed") closed++;
    }
    return { bead, progress: { closed, total }, finished: bead.status !== "closed" && !open };
  });

  const prefix = snap.where.prefix + "-";
  return {
    snap,
    byId: all,
    columns,
    counts: count(columns),
    epics,
    isParent,
    columnOf(id) {
      const b = all.get(id);
      return b && !isParent(id) ? place(b) : null;
    },
    /** @returns {Waiting | null} */
    waiting(id) {
      const b = all.get(id);
      if (!b || isParent(id) || place(b) !== "blocked") return null;
      const blockers = openBlockers(b).map((o) => all.get(o)).filter(Boolean);
      if (blockers.length) return { kind: "beads", blockers };
      const parent = b.parent ? all.get(b.parent) : undefined;
      if (b.status === "open" && parent && heldAbove(b, null)) return { kind: "parent", parent };
      return { kind: "status", status: b.status };
    },
    dependents,
    unblocks,
    children: (id) => kids.get(id) ?? [],
    short: (id) => (id.startsWith(prefix) ? id.slice(prefix.length) : id),
  };
}

/** Every bead under `id`, each once, even if parents form a cycle.
 * @param {ReadonlyMap<string, readonly Bead[]>} kids @param {string} id @returns {Bead[]} */
function descendants(kids, id) {
  const seen = new Set([id]);
  /** @type {Bead[]} */
  const out = [];
  const queue = [id];
  for (let i = 0; i < queue.length; i++) {
    for (const child of kids.get(queue[i]) ?? []) {
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      out.push(child);
      queue.push(child.id);
    }
  }
  return out;
}

/** @param {Model} model @param {Filter} filter @returns {View} */
export function view(model, filter) {
  const query = filter.query.trim().toLowerCase();
  const filtered = Boolean(filter.epic || filter.readyOnly || query);
  if (!filtered) return { columns: model.columns, counts: model.counts, filtered };
  let under = null;
  if (filter.epic) {
    const kids = new Map(model.epics.map((e) => [e.bead.id, model.children(e.bead.id)]));
    under = new Set(descendants(kids, filter.epic).map((b) => b.id));
  }
  /** @param {Column} column */
  const pick = (column) => filter.readyOnly && column !== "ready" ? [] : model.columns[column].filter((b) =>
    (!under || under.has(b.id)) && (!query || b.id.toLowerCase().includes(query) || b.title.toLowerCase().includes(query)));
  const columns = { run: pick("run"), ready: pick("ready"), blocked: pick("blocked"), closed: pick("closed") };
  return { columns, counts: count(columns), filtered };
}
