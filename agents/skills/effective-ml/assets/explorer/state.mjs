// state.mjs: the page's state, one store, and its URL hash. Pure: no DOM.
//
//   #tab=enums&open=c:norma,d:norma/bus&more=f:norma/key.rs&focus=Order&depth=2&select=Order&budget=80
//
// `open: null` means "not chosen yet": the page fills the node budget. `budget: null` means "fit the window".

export function initial(crates) {
  return {
    tab: "types",
    open: null,
    more: new Set(),
    selected: null,
    focus: null,
    depth: 1,
    pinned: new Set(),
    hidden: new Set(),
    budget: null,
    showVetoed: false,
    f: { private: false, struct: true, enum: true, alias: true, flagged: false },
    crates: new Set(crates),
  };
}

/** A store: `set(patch | state => patch)` merges and notifies once per microtask. */
export function createStore(state) {
  const subs = new Set();
  let queued = false;
  return {
    get: () => state,
    set(patch) {
      state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) };
      if (queued) return;
      queued = true;
      queueMicrotask(() => { queued = false; subs.forEach((f) => f(state)); });
    },
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
  };
}

const TABS = ["types", "enums", "prims"];

/** `nameOf(id)` spells a type for people (its name when unique); groups keep their ids. */
export function encodeHash(s, nameOf) {
  const p = new URLSearchParams();
  if (s.tab !== "types") p.set("tab", s.tab);
  if (s.open) p.set("open", [...s.open].join(","));
  if (s.more.size) p.set("more", [...s.more].join(","));
  if (s.focus) { p.set("focus", nameOf(s.focus)); p.set("depth", String(s.depth)); }
  if (s.selected && s.selected !== s.focus) p.set("select", nameOf(s.selected));
  if (s.budget != null) p.set("budget", String(s.budget));
  return p.toString().replace(/%2C/g, ",").replace(/%3A/g, ":").replace(/%2F/g, "/");
}

/**
 * Hash → state patch, plus `unknown`: the ids the hash names that the page doesn't have (a type that was renamed
 * or removed since the link was made). `find(text)` turns a type name, `crate::Name` or id back into an id (or
 * null). Group ids (`c:`, `d:`, `f:`) can't be checked without the tree, so they pass through; unknown ids are
 * dropped from the patch.
 */
export function decodeHash(hash, find) {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const out = {};
  const unknown = [];
  const list = (k) => (p.get(k) ? new Set(p.get(k).split(",").filter(Boolean)) : null);
  const known = (set) => {
    if (!set) return null;
    const ids = new Set();
    for (const x of set) {
      const id = /^[cdf]:/.test(x) ? x : find(x);
      if (id) ids.add(id); else unknown.push(x);
    }
    return ids;
  };
  if (TABS.includes(p.get("tab"))) out.tab = p.get("tab");
  if (list("open")) out.open = known(list("open"));
  if (list("more")) out.more = known(list("more"));
  const named = (k) => {
    if (!p.get(k)) return null;
    const id = find(p.get(k));
    if (!id) unknown.push(p.get(k));
    return id;
  };
  const focus = named("focus");
  if (focus) { out.focus = focus; out.depth = Number(p.get("depth")) || 1; out.selected = focus; }
  const sel = named("select");
  if (sel) out.selected = sel;
  const budget = Number(p.get("budget"));
  if (budget > 0) out.budget = budget;
  return { ...out, unknown };
}

/** Budget that fits the window: about one box per 16000 px² (labels stay readable at fit), kept between 20 and 100. */
export const autoBudget = (w, h) => Math.max(20, Math.min(100, Math.round((w * h) / 16000)));
