// main.mjs: boots the explorer and wires the modules together. State lives in one store; every change runs
// update(): filter types → the tab's tree → cut within the node budget → lift edges → ELK → scene → draw.
// All three tabs (views/*.mjs) go through the same budget; the open set is shared (their ids don't clash).
//
//   data → tree → disclose → edges → scene → layout → render      (panel, search, minimap read the result)
//
// window.explorer is a handle for agents driving the page: state(), select(id), reveal(id), open(id),
// close(id), setTab(tab), setBudget(n), reset(), view() → {boxes, budget, size}.

import { index, neighbourhood } from "./data.mjs";
import { cut, fillBudget, openGroup, close as closeIn, reveal as revealIn, refit, capFor, isChip, chipId } from "./disclose.mjs";
import { lift } from "./edges.mjs";
import { elkGraph, layout } from "./layout.mjs";
import { viewOf, toScene } from "./scene.mjs";
import * as typesTab from "./views/types.mjs";
import * as enumsTab from "./views/enums.mjs";
import * as primsTab from "./views/prims.mjs";
import { leafSize, headerWidth } from "./draw.mjs";
import { createRenderer } from "./render.mjs";
import { createMinimap } from "./minimap.mjs";
import { createPanel } from "./panel.mjs";
import { createSearch } from "./search.mjs";
import { initial, createStore, encodeHash, decodeHash, autoBudget, legibleCap, legibleBudget, MIN_LABEL_PX, LABEL_PX } from "./state.mjs";

const $ = (s) => document.querySelector(s);
const D = JSON.parse($("#data").textContent);
const X = index(D);
const elk = new window.ELK();

const { nameOf, find } = X;

const { unknown, ...fromHash } = decodeHash(location.hash, find, X.crates);
const start = initial(X.crates);
const store = createStore({ ...start, ...fromHash, f: { ...start.f, ...(fromHash.f ?? {}) } });
const panel = createPanel(X, { detail: $("#detail"), findings: $("#findings"), legend: $("#legend") });
if (unknown.length) say(`unknown: ${unknown.join(", ")}`);

/** A one-line notice over the canvas; the × hides it. Text is set as text, never as HTML. */
function say(text) {
  const box = $("#notice");
  box.replaceChildren();
  const span = Object.assign(document.createElement("span"), { textContent: text });
  const close = Object.assign(document.createElement("button"), { textContent: "×", title: "Dismiss" });
  close.onclick = () => { box.hidden = true; };
  box.append(span, close);
  box.hidden = false;
}

// ---- derived: which types, which tree ------------------------------------------------------------------
const passes = (s) => (t) => (!X.multi || s.crates.has(t.crate)) && s.f[t.kind] !== false && (s.f.private || t.vis !== "private")
  && (!s.f.flagged || X.flagged(t.id)) && !s.hidden.has(t.id);

function shownTypes(s) {
  const ok = passes(s);
  if (!s.focus) return D.types.filter(ok);
  const keep = neighbourhood(X, s.focus, s.depth, ok);
  return D.types.filter((t) => keep.has(t.id));
}

const TABS = { types: typesTab, enums: enumsTab, prims: primsTab };
let treeKey = null, tree = null, built = null, types = [];
const filled = new Set(); // tabs whose budget was filled since the last reset
function treeFor(s) {
  const key = JSON.stringify([s.tab, [...s.crates], s.f, [...s.hidden], s.focus, s.depth]);
  if (key !== treeKey) { treeKey = key; types = shownTypes(s); built = TABS[s.tab].build(X, types); tree = built.tree; }
  return tree;
}

const lru = new Map();
let tick = 0;
const touch = (id) => { for (const g of [id, ...(tree?.ancestors(id) ?? [])]) lru.set(g, ++tick); };
const viewportBudget = () => autoBudget($("#canvas").clientWidth, $("#canvas").clientHeight);
// `proven` is the largest budget a layout at this window size showed legible (measured, not estimated).
const proven = { cap: null };
const budgetOf = (s) => s.budget ?? Math.min(viewportBudget(), proven.cap ?? Infinity);
const opts = (s) => ({ more: s.more, rank: X.rank, lru, cap: capFor(budgetOf(s)), protect: [s.selected, ...s.pinned].filter(Boolean) });

// ---- render pipeline ------------------------------------------------------------------------------------
const renderer = createRenderer($("#canvas"), {
  click: onBoxClick,
  dblclick: (b) => b.target && b.kind === "type" && expandNeighbours(b.target),
  toggle: (b) => (b.group ? closeGroup(b.group) : onBoxClick(b)),
  hover: (b) => highlight(b?.id ?? store.get().selected),
  background: () => { store.set({ selected: null }); panel.showHint(); },
  zoom: (t) => minimap.viewport(t),
  selected: () => store.get().selected,
});
const minimap = createMinimap($("#minimap"), renderer);

let seq = 0, lastTab = null, lastKey = null, lastPos = new Map(), current = null;
const after = { fit: true, center: null };

/** The scale fit would zoom to for this layout (renderer.fit's rule, on the new positions). */
function fitScaleOf(pos) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of pos.values()) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  if (!(x1 > x0 && y1 > y0)) return null;
  const c = $("#canvas");
  return Math.min(1.2, (c.clientWidth - 40) / (x1 - x0), (c.clientHeight - 40) / (y1 - y0));
}

async function update() {
  let s = store.get();
  const t = treeFor(s);
  if (s.open == null || !filled.has(s.tab)) {
    filled.add(s.tab);
    store.set({ open: refit(t, s.open ?? new Set(), budgetOf(s), opts(s)) });
    return; // the store calls update again with the filled set
  }
  writeHash(s);
  syncControls(s);
  // Relayout only when the boxes on screen change, not on every selection.
  const c = cut(t, s.open, opts(s));
  const key = JSON.stringify([treeKey, c.leaves, c.containers]);
  if (key === lastKey) {
    current = { ...current, cut: c };
    if (after.center) renderer.center(after.center);
    after.center = null;
    highlight(s.selected);
    return;
  }
  lastKey = key;

  const my = ++seq;
  const tab = TABS[s.tab];
  const L = lift(built.edges, c.rep, { canHub: (id) => tab.hubs && !!t.get(id)?.leaf });
  const view = viewOf(tab, X, t, c, L);
  current = { cut: c, lifted: L };
  $("#empty").textContent = built.empty || (view.info.size ? "" : "nothing in view: loosen the filters");
  const canvas = $("#canvas");
  const graph = elkGraph(view, view.edges, {
    size: (id) => leafSize(view.info.get(id)),
    header: (id) => headerWidth(view.info.get(id)),
    aspect: Math.max(0.6, canvas.clientWidth / Math.max(canvas.clientHeight, 1)),
  });
  const pos = await layout(elk, graph);
  if (my !== seq) return; // a newer update started while ELK ran

  const sameTab = lastTab === s.tab;
  // Labels must stay legible at fit: if this layout had to be shrunk below the legible scale, lay out a smaller cut.
  const k = fitScaleOf(pos);
  if (s.budget == null && c.size > 5 && k != null && k < MIN_LABEL_PX / LABEL_PX) {
    proven.cap = legibleBudget(c.size, k);
    lastKey = null;
    store.set({ open: refit(t, s.open, budgetOf(s), opts(s)) });
    return;
  }
  renderer.draw(toScene(view, pos, { from: sameTab ? lastPos : new Map() }), { animate: sameTab });
  lastPos = pos;
  lastTab = s.tab;
  minimap.draw();
  $("#count").textContent = `${c.size} / ${budgetOf(s)} boxes`;
  if (after.fit || !sameTab) renderer.fit({ animate: sameTab, ids: after.fitIds });
  else if (after.center && pos.has(after.center)) renderer.center(after.center);
  after.fit = false;
  after.fitIds = null;
  after.center = null;
  highlight(s.selected);
}
store.subscribe(() => update().catch((e) => { console.error(e); $("#empty").textContent = `layout failed: ${e.message}`; }));

/** Fades everything but `id`, its edges and the boxes at their other ends. */
function highlight(id) {
  const sc = renderer.scene();
  // An open container keeps its contents lit: it is context, not a node with neighbours.
  if (!id || !sc.boxes.some((b) => b.id === id && b.role === "leaf")) return renderer.highlight(null);
  const hot = sc.edges.filter((e) => e.from === id || e.to === id);
  renderer.highlight(new Set([id, ...hot.flatMap((e) => [e.from, e.to])]), new Set(hot.map((e) => e.id)));
}

// ---- actions --------------------------------------------------------------------------------------------
function showDetail(id) {
  const s = store.get();
  if (X.byId.has(id)) {
    const hidden = X.neighbours(id).filter((n) => current?.cut?.rep.get(n) !== n).length;
    panel.showType(X.byId.get(id), { where: tree.get(id) ? panel.crumbs(tree, id) : "", hidden, depth: s.depth, focused: s.focus === id });
  } else if (s.tab === "types" && tree.isGroup(id)) {
    panel.showGroup(tree, id, { open: s.open?.has(id) });
  }
}

/** Selects a type or group and makes it visible as its own box (types tab), optionally centring it. */
function select(id, { center = false } = {}) {
  const s = store.get();
  if (!X.byId.has(id) && !tree.get(id)) return;
  touch(id);
  const patch = { selected: id };
  const c = current?.cut;
  const onScreen = c && (c.rep.get(id) === id || c.children.has(id));
  if (tree.get(id) && !onScreen) patch.open = revealIn(tree, s.open, id, budgetOf(s), { ...opts(s), protect: [id, ...s.pinned] });
  if (center) after.center = id;
  store.set(patch);
  showDetail(id);
  if (center && current?.cut?.rep.get(id) === id) renderer.center(id);
}

function openGroup_(id) {
  const s = store.get();
  touch(id);
  store.set({ open: openGroup(tree, s.open, id, budgetOf(s), opts(s)), selected: id });
  after.center = id;
  showDetail(id);
}

function closeGroup(id) {
  const s = store.get();
  store.set({ open: closeIn(tree, s.open, id), selected: id });
  after.center = id;
  showDetail(id);
}

/** Shows `id` and every type it holds or is held by, each in its own box; they stay pinned until reset. */
function expandNeighbours(id) {
  const s = store.get();
  const pinned = new Set([id, ...X.neighbours(id).filter((n) => tree.get(n))]);
  let open = s.open;
  for (const n of pinned) open = revealIn(tree, open, n, budgetOf(s), { ...opts(s), protect: [...pinned] });
  touch(id);
  after.fit = true;
  after.fitIds = pinned;
  store.set({ open, pinned, selected: id });
  setTimeout(() => showDetail(id));
}

function onBoxClick(b) {
  const s = store.get();
  if (b.kind === "chip") { store.set({ more: new Set([...s.more, b.group]) }); return; }
  if (b.group && b.role === "leaf") return openGroup_(b.group);
  if (b.prim) return panel.showPrim(D.prims.find((p) => p.prim === b.prim));
  const id = b.target ?? b.group;
  if (!id) return;
  touch(id);
  store.set({ selected: id });
  showDetail(id);
}

function setTab(tab) {
  document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("on", x.dataset.tab === tab));
  store.set({ tab });
  panel.legend(tab);
  treeFor(store.get()); // so a select() right after this acts on the new tab's tree
  current = null;
}

function setBudget(n) {
  const s = store.get();
  const budget = n == null ? null : Math.max(5, Number(n));
  after.fit = true;
  store.set({ budget, open: refit(tree, s.open ?? new Set(), budget ?? viewportBudget(), opts(s)) });
}

function reset() {
  const s = store.get();
  after.fit = true;
  filled.clear();
  store.set({ open: null, more: new Set(), focus: null, selected: null, pinned: new Set(), hidden: new Set(), depth: s.depth });
  panel.showHint();
}

function writeHash(s) {
  const h = encodeHash(s, nameOf, X.crates);
  history.replaceState(null, "", h ? `#${h}` : location.pathname + location.search);
}

function syncControls(s) {
  const b = budgetOf(s);
  // The slider reaches 1.5 times the legible cap for this canvas; a budget set above it is still honoured.
  $("#budget").max = Math.round(legibleCap($("#canvas").clientWidth, $("#canvas").clientHeight) * 1.5);
  $("#budget").value = b;
  $("#budget-n").textContent = s.budget == null ? `${b} auto` : b;
  document.querySelectorAll("#tabs button").forEach((x) => x.classList.toggle("on", x.dataset.tab === s.tab));
}

// ---- wiring ---------------------------------------------------------------------------------------------
const search = createSearch($("#search"), $("#matches"), {
  entries: () => [
    ...types.map((t) => ({ id: t.id, name: nameOf(t.id), hint: `${X.multi ? `${t.crate} · ` : ""}${t.kind} · ${t.vis}` })),
    ...[...tree.nodes.values()].filter((n) => tree.isGroup(n.id)).map((n) => ({ id: n.id, name: n.label, hint: `${n.kind} · ${tree.pathOf(n.id)}` })),
  ],
  pick: (id) => { if (!tree.get(id)) setTab("types"); select(id, { center: true }); },
});

document.addEventListener("click", (ev) => {
  const go = ev.target.closest("[data-go]");
  if (go) { ev.preventDefault(); if (!tree.get(go.dataset.go)) setTab("types"); return select(go.dataset.go, { center: true }); }
  const copy = ev.target.closest("[data-copy]");
  if (copy) { navigator.clipboard?.writeText(copy.dataset.copy); copy.textContent = "copied"; setTimeout(() => (copy.textContent = "copy"), 900); return; }
  const tab = ev.target.closest("#tabs button");
  if (tab) return setTab(tab.dataset.tab);
  const act = ev.target.closest("button[data-act]")?.dataset.act;
  const s = store.get();
  if (act === "auto") return setBudget(null);
  if (!act || !s.selected) return;
  const id = s.selected;
  if (act === "expand") expandNeighbours(id);
  if (act === "focus") { after.fit = true; store.set(s.focus === id ? { focus: null, open: null } : { focus: id, open: null }); setTimeout(() => showDetail(id)); }
  if (act === "hide") { store.set({ hidden: new Set([...s.hidden, id]), selected: null, focus: s.focus === id ? null : s.focus }); panel.showHint(); }
  if (act === "toggle") (s.open?.has(id) ? closeGroup : openGroup_)(id);
  if (act === "only") {
    after.center = id;
    const base = new Set([id, ...tree.ancestors(id)]);
    store.set({ open: fillBudget(tree, budgetOf(s), { ...opts(s), open: base, within: id }) });
  }
});

document.addEventListener("input", (ev) => {
  const el = ev.target;
  const s = store.get();
  if (el.dataset.act === "depth") {
    el.nextElementSibling.textContent = el.value;
    store.set(s.focus ? { depth: Number(el.value), open: null } : { depth: Number(el.value) });
  }
  if (el.dataset.act === "vetoed") { store.set({ showVetoed: el.checked }); panel.findings(el.checked); }
  if (el.dataset.f) store.set({ f: { ...s.f, [el.dataset.f]: el.checked } });
  if (el.dataset.crate) {
    const crates = new Set(s.crates);
    crates[el.checked ? "add" : "delete"](el.dataset.crate);
    store.set({ crates });
  }
  if (el.id === "budget") setBudget(el.value);
});

document.addEventListener("keydown", (ev) => {
  if (ev.target.matches("input")) return;
  const s = store.get();
  const id = s.selected;
  if (ev.key === "/") { ev.preventDefault(); search.focus(); }
  else if (ev.key === "Escape") { if (id) { store.set({ selected: null }); panel.showHint(); } else reset(); }
  else if (ev.key === "f") renderer.fit();
  else if ((ev.key === "+" || ev.key === "=") && id) (tree.isGroup(id) ? openGroup_ : expandNeighbours)(id);
  else if (ev.key === "-" && id) {
    const g = tree.isGroup(id) && s.open?.has(id) ? id : tree.get(id)?.parent;
    if (g && g !== "root") closeGroup(g);
  }
});

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { proven.cap = null; if (store.get().budget == null) setBudget(null); }, 250);
});
$("#fit").onclick = () => renderer.fit();
$("#reset").onclick = reset;

$("#crate").textContent = X.multi ? `${X.crates.length} crates · ${D.types.length} types` : `${D.crate} · ${D.types.length} types`;
if (X.multi) $("#crates").innerHTML = X.crates.map((c) => `<label><input type="checkbox" data-crate="${c}" checked> ${c}</label>`).join("");
panel.legend(store.get().tab);
panel.findings(false);
panel.showHint();
treeFor(store.get());
if (store.get().selected) { after.center = store.get().selected; setTimeout(() => showDetail(store.get().selected)); }
store.set({}); // first update

window.explorer = {
  state: () => store.get(),
  select: (id) => select(find(id) ?? id, { center: true }),
  reveal: (id) => select(find(id) ?? id, { center: true }),
  open: (id) => openGroup_(id),
  close: (id) => closeGroup(id),
  setTab, setBudget, reset,
  view: () => ({ boxes: renderer.scene().boxes.length, size: current?.cut?.size, budget: budgetOf(store.get()), seq }),
  chipId, isChip,
};
