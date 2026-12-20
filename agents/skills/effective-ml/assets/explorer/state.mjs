// state.mjs: the page's state, one store, and its URL hash. Pure: no DOM.
//
//   #at=t:norma::Price&depth=2&private=1&crates=norma,tabula
//   #at=f:norma/bus/key.rs      (a file: its crate and folders open, the rest closed)
//   #at=c:norma | #at=w         (a crate, or the workspace)
//
// `at` is where the reader came in: w (workspace), c:<crate>, f:<file id> or t:<type>. A type is also the focus.
// Older hashes still decode: #focus=Order&depth=2&open=c:norma,d:norma/bus&more=…&tab=enums&select=…&budget=80.
//
// `open: null` means "not chosen yet": the page fills the node budget. `budget: null` means "fit the window".

export function initial(crates) {
  return {
    tab: "types",
    at: null,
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

/** `w`, `c:<crate>`, `f:<crate>/<file>` or `t:<type>` → {kind, id}; null if malformed. A type id goes through `find`. */
export function parseAt(text, find) {
  if (text === "w") return { kind: "w", id: null };
  const m = text.match(/^([cft]):(.+)$/);
  if (!m) return null;
  if (m[1] === "t") { const id = find(m[2]); return id ? { kind: "t", id } : null; }
  return { kind: m[1], id: m[2] };
}

/** The group ids a crate or file place opens, outermost first: `f:norma/bus/key.rs` → c:norma, d:norma/bus, f:norma/bus/key.rs. */
export function openChain(at) {
  if (at.kind === "c") return [`c:${at.id}`];
  if (at.kind !== "f") return [];
  const [crate, ...rest] = at.id.split("/");
  const dirs = rest.slice(0, -1);
  const chain = [`c:${crate}`];
  dirs.forEach((_, i) => chain.push(`d:${crate}/${dirs.slice(0, i + 1).join("/")}`));
  chain.push(`f:${at.id}`);
  return chain;
}

/** Hash → state patch, plus `unknown`: the ids the hash names that the page doesn't have (a type that was renamed
 *  or removed since the link was made, a crate that is not in view). `find(text)` turns a type name, `crate::Name`
 *  or id back into an id (or null); `crates` lists the crates in view. Group ids (`c:`, `d:`, `f:`) can't be checked
 *  without the tree, so they pass through. Unknown ids are dropped from the patch. */
export function decodeHash(hash, find, crates = null) {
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

  const at = p.get("at");
  if (at) {
    const a = parseAt(at, find);
    if (!a) unknown.push(at);
    else if (a.kind === "t") { out.at = a; out.focus = a.id; out.depth = Number(p.get("depth")) || 1; out.selected = a.id; }
    else {
      out.at = a;
      if (a.kind === "c" || a.kind === "f") out.open = new Set(openChain(a));
    }
  }
  const budget = Number(p.get("budget"));
  if (budget > 0) out.budget = budget;
  if (p.get("private") === "1") out.f = { private: true };
  if (crates && p.get("crates")) {
    const names = p.get("crates").split(",").filter(Boolean);
    names.filter((c) => !crates.includes(c)).forEach((c) => unknown.push(c));
    out.crates = new Set(names.filter((c) => crates.includes(c)));
  }
  return { ...out, unknown };
}

/** State → hash. `at` is the focus's type when there is one, else the stored `at`. `allCrates` makes a
 *  crates= filter appear only when it narrows the view. */
export function encodeHash(s, nameOf, allCrates = []) {
  const p = new URLSearchParams();
  if (s.tab !== "types") p.set("tab", s.tab);
  const at = s.focus ? { kind: "t", id: s.focus } : s.at;
  if (at && at.kind === "t") p.set("at", `t:${nameOf(at.id)}`);
  else if (at && at.kind !== "w") p.set("at", `${at.kind}:${at.id}`);
  if (!at) {
    if (s.open) p.set("open", [...s.open].join(","));
    if (s.more.size) p.set("more", [...s.more].join(","));
  }
  if (s.focus) p.set("depth", String(s.depth));
  if (s.selected && s.selected !== s.focus) p.set("select", nameOf(s.selected));
  if (s.budget != null) p.set("budget", String(s.budget));
  if (s.f?.private) p.set("private", "1");
  if (allCrates.length && s.crates && s.crates.size < allCrates.length) p.set("crates", [...s.crates].join(","));
  return p.toString().replace(/%2C/g, ",").replace(/%3A/g, ":").replace(/%2F/g, "/");
}

/** Smallest a label may render at fit (px), and the size labels are drawn at (draw.mjs FONT). */
export const MIN_LABEL_PX = 11;
export const LABEL_PX = 12;
/** A typical leaf box, the smallest a type's box can be (draw.mjs: title on one line, sub below). */
export const MIN_LEAF = { width: 120, height: 38 };
/** Share of a layout's bounding box that boxes cover; the rest is gaps and edges. */
const PACKING = 0.6;

/**
 * The most boxes a canvas can show at fit with every label still at MIN_LABEL_PX. At fit the layout scales down
 * to at most MIN_LABEL_PX / LABEL_PX, so the layout may cover the canvas area divided by that scale squared; the
 * boxes cover PACKING of it.
 */
export function legibleCap(w, h, box = MIN_LEAF) {
  const scale = MIN_LABEL_PX / LABEL_PX;
  const area = (w * h) / (scale * scale);
  return Math.max(5, Math.floor((area * PACKING) / (box.width * box.height)));
}

/** The budget a layout at `n` boxes must shrink to so its fit scale `k` reaches the legible scale. The layout's
 *  size grows about with the square root of its boxes, so the box count goes with the square of the scale. */
export function legibleBudget(n, k, min = MIN_LABEL_PX / LABEL_PX) {
  if (k == null || k >= min) return n;
  return Math.max(5, Math.floor(n * (k / min) ** 2 * 0.95));
}

/** Budget that fits the window: about one box per 16000 px², kept between 20 and 100, and never above the cap
 *  at which labels stay legible at fit. */
export const autoBudget = (w, h) => Math.min(legibleCap(w, h), Math.max(20, Math.min(100, Math.round((w * h) / 16000))));
