// main.mjs: boots the explorer and wires the modules together. State lives in one store. `at` is the altitude:
// w (the workspace: crates as a layered DAG, views/crates.mjs), c:<crate> and f:<file> (the type tree cut to a
// crate or a file), t:<type> (the type at the centre, views/ego.mjs). Every change runs update(). The type tree goes
// filter → tree → disclose → edges → scene → layout → render; the other two lay out their own boxes.
//
// window.explorer is a handle for agents driving the page: state(), select(id), reveal(id), open(id), close(id),
// go("w" | "c:<crate>" | "f:<file>" | "t:<type>"), setBudget(n), reset(), view().

import { index, neighbourhood } from "./data.mjs";
import { cut, fillBudget, openGroup, close as closeIn, reveal as revealIn, refit, capFor, isChip, chipId } from "./disclose.mjs";
import { twinsOf } from "./channels.mjs";
import { lift, touching } from "./edges.mjs";
import { elkGraph, layout } from "./layout.mjs";
import { viewOf, toScene } from "./scene.mjs";
import * as typesTab from "./views/types.mjs";
import { crateView, crateGraph, neighbourStubs } from "./views/crates.mjs";
import { egoScene } from "./views/ego.mjs";
import { primMatrix, enumRows, drawPrimMatrix, drawEnumStrip } from "./charts.mjs";
import { leafSize, headerWidth } from "./draw.mjs";
import { createRenderer } from "./render.mjs";
import { createMinimap } from "./minimap.mjs";
import { createPanel } from "./panel.mjs";
import { createSearch } from "./search.mjs";
import { initial, createStore, encodeHash, decodeHash, autoBudget, legibleCap, legibleBudget, openChain, parseAt, MIN_LABEL_PX, LABEL_PX } from "./state.mjs";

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
/** The altitude: where the reader is. A null `at` is the workspace; a focus without one is the type's ego. */
const WORKSPACE = { kind: "w", id: null };
const atOf = (s) => s.at ?? (s.focus ? { kind: "t", id: s.focus } : WORKSPACE);

const passes = (s, crates) => (t) => (!X.multi || crates.has(t.crate)) && s.f[t.kind] !== false && (s.f.private || t.vis !== "private")
  && (!s.f.flagged || X.flagged(t.id)) && !s.hidden.has(t.id);

function shownTypes(s) {
  const at = atOf(s);
  const ok = passes(s, at.kind === "c" ? new Set([at.id]) : s.crates);
  if (!s.focus) return D.types.filter(ok);
  const keep = neighbourhood(X, s.focus, s.depth, ok);
  return D.types.filter((t) => keep.has(t.id));
}

let treeKey = null, tree = null, built = null, types = [];
let filled = false; // the type tree's budget was filled since the last reset
let openedFor = null; // the altitude whose open set is in the store
function treeFor(s) {
  const key = JSON.stringify([atOf(s), [...s.crates], s.f, [...s.hidden], s.focus, s.depth]);
  if (key !== treeKey) { treeKey = key; types = shownTypes(s); built = typesTab.build(X, types); tree = built.tree; }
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

/** The open set an altitude starts from: a crate opens its crate and folders (files stay closed), a file opens its chain. */
function openFor(at, t) {
  if (at.kind === "c") return new Set([`c:${at.id}`, ...[...t.nodes.values()].filter((n) => n.kind === "folder" && t.ancestors(n.id).includes(`c:${at.id}`)).map((n) => n.id)]);
  if (at.kind === "f") return new Set(openChain(at));
  return new Set();
}

// ---- render pipeline ------------------------------------------------------------------------------------
const renderer = createRenderer($("#canvas"), {
  click: onBoxClick,
  dblclick: (b) => b.target && b.kind === "type" && (atOf(store.get()).kind === "t" ? goAt({ kind: "t", id: b.target }) : expandNeighbours(b.target)),
  toggle: (b) => (b.group ? closeGroup(b.group) : onBoxClick(b)),
  hover: (b) => highlight(b?.id ?? store.get().selected),
  background: () => { store.set({ selected: null }); panel.showHint(hintScope()); },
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
  const s = store.get();
  treeFor(s);
  writeHash(s);
  syncControls(s);
  const at = atOf(s);
  renderCrumbs(at);
  panel.legend(at.kind === "w" ? "w" : "types");
  drawCharts(at);
  if (!s.selected && (at.kind === "w" || at.kind === "c")) panel.showHint(hintScope());
  if (at.kind === "w") return drawWorkspace(s);
  if (at.kind === "t") return drawEgo(s, at.id);
  return drawTypes(s, at);
}

/** The breadcrumb: W › crate › file › type, each one a link to that altitude; the last is where the reader is. */
function renderCrumbs(at) {
  const nav = $("#crumbs");
  const parts = [{ label: "W", at: "w" }];
  if (at.kind === "c" || at.kind === "f" || at.kind === "t") parts.push({ label: at.kind === "t" ? X.byId.get(at.id).crate : at.id.split("/")[0], at: `c:${at.kind === "t" ? X.byId.get(at.id).crate : at.id.split("/")[0]}` });
  if (at.kind === "f" || at.kind === "t") {
    const file = at.kind === "f" ? at.id : tree.get(at.id)?.parent?.slice(2);
    if (file) parts.push({ label: file.split("/").slice(1).join("/") || file, at: `f:${file}` });
  }
  if (at.kind === "t") parts.push({ label: X.nameOf(at.id), at: `t:${X.nameOf(at.id)}` });
  nav.replaceChildren(...parts.map((p, i) => {
    const last = i === parts.length - 1;
    const el = Object.assign(document.createElement(last ? "span" : "a"), { textContent: p.label, className: last ? "here" : "" });
    if (!last) el.dataset.at = p.at;
    return el;
  }));
}

/** The crate the scorecard and charts are about: the one at C, else every crate (null). */
const hintScope = () => { const at = atOf(store.get()); return at.kind === "c" ? at.id : null; };

/** The two charts beside the workspace and crate views; hidden on the file and type views. */
function drawCharts(at) {
  const box = $("#charts");
  const show = at.kind === "w" || at.kind === "c";
  box.hidden = !show;
  if (!show) return;
  const only = at.kind === "c" ? at.id : null;
  const crates = Object.keys(D.metrics?.crates ?? {}).sort();
  drawPrimMatrix($("#chart-prims"), primMatrix(D.metrics?.prims, crates, only), only ? [only] : crates);
  drawEnumStrip($("#chart-enums"), enumRows(D.metrics?.types, nameOf, only), { onPick: (id) => goTo(id) });
}

/** The workspace: the crate DAG, fitted. Nothing in it depends on the filters or the budget. */
async function drawWorkspace(s) {
  const my = ++seq;
  const view = crateView(D, passes(s, s.crates));
  const pos = await layout(elk, crateGraph(view, (inf) => leafSize(inf)));
  if (my !== seq) return;
  renderer.draw(toScene(view, pos), { animate: false });
  lastPos = pos; lastTab = null; lastKey = null; current = null;
  $("#stage").classList.add("no-minimap");
  $("#empty").textContent = view.nodes.length ? "" : "no crates in this workspace";
  $("#count").textContent = `${view.nodes.length} crates${view.hidden ? ` · ${view.hidden} not drawn` : ""}`;
  renderer.fit({ animate: false, maxK: 2.2 }); // a handful of crates: let them fill the canvas
  highlight(s.selected);
}

/** Scale the fit would zoom to for a set of boxes (renderer.fit's rule). */
function fitScaleOfBoxes(boxes) {
  if (!boxes.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
  const c = $("#canvas");
  return Math.min(1.2, (c.clientWidth - 40) / (x1 - x0), (c.clientHeight - 40) / (y1 - y0));
}

/** A type and its holders and held types, in columns by depth. Columns are cut (then the depth) until the fit
 *  keeps every label at the legible size. */
function drawEgo(s, id) {
  if (!X.byId.has(id)) { say(`no type ${id}`); return goAt(WORKSPACE); }
  const legible = MIN_LABEL_PX / LABEL_PX;
  let sc = egoScene(D, X, id, s.depth);
  let k = fitScaleOfBoxes(sc.boxes);
  for (const cap of [8, 6, 4, 3]) {
    if (k == null || k >= legible) break;
    sc = egoScene(D, X, id, s.depth, { cap });
    k = fitScaleOfBoxes(sc.boxes);
  }
  for (let d = s.depth - 1; d >= 1 && k != null && k < legible; d--) {
    sc = egoScene(D, X, id, d, { cap: 3 });
    k = fitScaleOfBoxes(sc.boxes);
  }
  renderer.draw(sc, { animate: false });
  lastPos = new Map(); lastTab = null; lastKey = null; current = null;
  $("#stage").classList.toggle("no-minimap", false);
  minimap.draw();
  $("#empty").textContent = "";
  $("#count").textContent = `${sc.boxes.length} boxes · depth ${s.depth}`;
  renderer.fit({ animate: false });
  highlight(s.selected);
}

/** A crate's neighbours, as dashed stub boxes under it, each joined by a link with its count. */
function addStubs(view, pkg) {
  for (const n of neighbourStubs(D, pkg)) {
    const id = `stub:${n.crate}`;
    view.info.set(id, { role: "leaf", kind: "stub", crate: n.crate, title: n.crate, sub: `${n.count} link${n.count > 1 ? "s" : ""}`, cls: ["stub"] });
    view.children.get("root").push(id);
    view.edges.push({ id: `stub:${pkg}>${n.crate}`, from: `c:${pkg}`, to: id, count: n.count, labels: [], vias: n.vendor ? ["vendor"] : [],
      cross: true, stub: false });
  }
}

/** A visible type whose twin is off screen gets a dashed link to a stub for the twin (the twin is one click away). */
function addTwinStubs(view, c, X) {
  const shown = new Set(view.info.keys());
  const stubs = new Set();
  for (const id of c.leaves) {
    if (isChip(id) || !view.info.get(id) || view.info.get(id).kind !== "type") continue;
    for (const w of twinsOf(X.D.metrics, id)) {
      const at = c.rep.get(w.id) ?? w.id;
      if (shown.has(at)) continue;
      const sid = `twin:${w.id}`;
      if (!stubs.has(sid)) {
        stubs.add(sid);
        const pct = w.jaccard == null ? "same name" : `${Math.round(w.jaccard * 100)}% fields`;
        view.info.set(sid, { role: "leaf", kind: "stub", title: X.byId.get(w.id)?.name ?? w.id, sub: `twin · ${pct}`, cls: ["stub", "twin-stub"] });
        view.children.get("root")?.push(sid);
      }
      view.edges.push({ id: `twinlink:${id}>${sid}`, from: id, to: sid, count: 1, labels: [], vias: [], cross: true, stub: false, cls: ["twin"], twin: false });
    }
  }
}

/** The type tree cut to a crate or a file: budget-filled as before, but starting from the altitude's open set. */
async function drawTypes(s, at) {
  const t = tree;
  const key = `${at.kind}:${at.id}`;
  if (openedFor !== key) {
    openedFor = key;
    if (!t.get(key)) { say(`no ${at.kind === "c" ? "crate" : "file"} ${at.id} in this workspace`); return goAt(WORKSPACE); }
    // A crate or a file starts closed at file level: its folders and the file's chain, not a budget's worth of others.
    filled = true;
    return store.set({ open: openFor(at, t) });
  }
  if (s.open == null || !filled) {
    filled = true;
    store.set({ open: refit(t, s.open ?? new Set(), budgetOf(s), opts(s)) });
    return; // the store calls update again with the filled set
  }
  // Relayout only when the boxes on screen change, not on every selection.
  // A crate or a file shows its whole open set: the budget decides only when the layout is too small to read.
  const c = cut(t, s.open, at.kind === "w" || at.kind === "t" ? opts(s) : { ...opts(s), cap: Infinity });
  const key2 = JSON.stringify([treeKey, c.leaves, c.containers]);
  if (key2 === lastKey) {
    current = { ...current, cut: c };
    if (after.center) renderer.center(after.center);
    after.center = null;
    highlight(s.selected);
    return;
  }
  lastKey = key2;

  const my = ++seq;
  const L = lift(built.edges, c.rep, { canHub: (id) => !!t.get(id)?.leaf });
  const view = viewOf(typesTab, X, t, c, L);
  // A file shows the links of its own types only; the rest of the workspace is one click away.
  if (at.kind === "f") view.edges = touching(view.edges, (id) => id === `f:${at.id}` || t.ancestors(id).includes(`f:${at.id}`));
  if (at.kind === "c") addStubs(view, at.id);
  addTwinStubs(view, c, X);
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

  const sameTab = lastTab === "types";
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
  lastTab = "types";
  $("#stage").classList.remove("no-minimap");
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
  } else if (tree.isGroup(id)) {
    panel.showGroup(tree, id, { open: s.open?.has(id) });
  }
}

/** Moves to an altitude. Types open their ego; crates and files open the type tree cut to them. */
function goAt(at) {
  const s = store.get();
  if (at.kind !== "w") touch(at.id);
  after.fit = true;
  store.set({
    at: at.kind === "w" ? null : at,
    focus: at.kind === "t" ? at.id : null,
    selected: at.kind === "t" ? at.id : null,
    open: at.kind === "t" ? s.open : null,
    pinned: new Set(), more: new Set(),
  });
  if (at.kind === "t") setTimeout(() => showDetail(at.id));
}

/** Where a clicked id leads: a crate, a file, a folder (its crate), or a type. */
function goTo(id) {
  if (!id) return;
  if (id.startsWith("c:")) return goAt({ kind: "c", id: id.slice(2) });
  if (id.startsWith("f:")) return goAt({ kind: "f", id: id.slice(2) });
  if (id.startsWith("d:")) return goAt({ kind: "c", id: id.slice(2).split("/")[0] });
  if (X.byId.has(id)) return goAt({ kind: "t", id });
}

/** One altitude out: type → its file, file → its crate, crate → the workspace. */
function up() {
  const at = atOf(store.get());
  if (at.kind === "t") {
    const parent = tree.get(at.id)?.parent;
    return parent?.startsWith("f:") ? goAt({ kind: "f", id: parent.slice(2) }) : goAt({ kind: "c", id: X.byId.get(at.id).crate });
  }
  if (at.kind === "f") return goAt({ kind: "c", id: at.id.split("/")[0] });
  if (at.kind === "c") goAt(WORKSPACE);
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
  if (b.kind === "crate" || b.kind === "stub") return goAt({ kind: "c", id: b.crate });
  if (b.kind === "chip") { if (b.group) store.set({ more: new Set([...s.more, b.group]) }); return; }
  if (b.group && b.role === "leaf") return b.group.startsWith("d:") ? openGroup_(b.group) : goTo(b.group);
  if (b.prim) return panel.showPrim(D.prims.find((p) => p.prim === b.prim));
  const id = b.target ?? b.group;
  if (!id) return;
  if (X.byId.has(id)) return goAt({ kind: "t", id });
  goTo(id);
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
  filled = false;
  openedFor = null;
  store.set({ at: null, open: null, more: new Set(), focus: null, selected: null, pinned: new Set(), hidden: new Set(), depth: s.depth });
  panel.showHint(hintScope());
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
}

// ---- wiring ---------------------------------------------------------------------------------------------
const search = createSearch($("#search"), $("#matches"), {
  entries: () => [
    ...types.map((t) => ({ id: t.id, name: nameOf(t.id), hint: `${X.multi ? `${t.crate} · ` : ""}${t.kind} · ${t.vis}` })),
    ...[...tree.nodes.values()].filter((n) => tree.isGroup(n.id)).map((n) => ({ id: n.id, name: n.label, hint: `${n.kind} · ${tree.pathOf(n.id)}` })),
  ],
  pick: (id) => goTo(id),
});

document.addEventListener("click", (ev) => {
  const go = ev.target.closest("[data-go]");
  if (go) { ev.preventDefault(); return goTo(go.dataset.go); }
  const crumb = ev.target.closest("[data-at]");
  if (crumb) { ev.preventDefault(); return goAt(parseAt(crumb.dataset.at, find) ?? WORKSPACE); }
  const copy = ev.target.closest("[data-copy]");
  if (copy) { navigator.clipboard?.writeText(copy.dataset.copy); copy.textContent = "copied"; setTimeout(() => (copy.textContent = "copy"), 900); return; }
  const act = ev.target.closest("button[data-act]")?.dataset.act;
  const s = store.get();
  if (act === "auto") return setBudget(null);
  if (!act || !s.selected) return;
  const id = s.selected;
  if (act === "expand") expandNeighbours(id);
  if (act === "focus") return s.focus === id ? goAt({ kind: "c", id: X.byId.get(id)?.crate }) : goAt({ kind: "t", id });
  if (act === "hide") { store.set({ hidden: new Set([...s.hidden, id]), selected: null, focus: s.focus === id ? null : s.focus }); panel.showHint(hintScope()); }
  if (act === "toggle") (s.open?.has(id) ? closeGroup : openGroup_)(id);
  if (act === "only" && atOf(s).kind !== "t") {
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
    store.set({ depth: Number(el.value) });
  }
  if (el.dataset.act === "vetoed") { store.set({ showVetoed: el.checked }); panel.findings(el.checked); }
  if (el.dataset.f) store.set({ f: { ...s.f, [el.dataset.f]: el.checked } });
  if (el.dataset.crate) {
    const crates = new Set(s.crates);
    crates[el.checked ? "add" : "delete"](el.dataset.crate);
    store.set({ crates, at: s.at?.kind === "c" && !crates.has(s.at.id) ? null : s.at });
  }
  if (el.id === "budget") setBudget(el.value);
});

document.addEventListener("keydown", (ev) => {
  if (ev.target.matches("input")) return;
  const s = store.get();
  const id = s.selected;
  const at = atOf(s);
  if (ev.key === "/") { ev.preventDefault(); search.focus(); }
  else if (ev.key === "Escape") { if (id && at.kind !== "t") { store.set({ selected: null }); panel.showHint(hintScope()); } else up(); }
  else if (ev.key === "f") renderer.fit();
  else if ((ev.key === "+" || ev.key === "=") && id && at.kind !== "t") (tree.isGroup(id) ? openGroup_ : expandNeighbours)(id);
  else if (ev.key === "-") up();
});

let resizeTimer;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    proven.cap = null;
    const k = atOf(store.get()).kind;
    if (store.get().budget == null && (k === "c" || k === "f")) setBudget(null);
  }, 250);
});
$("#fit").onclick = () => renderer.fit();
$("#reset").onclick = reset;

if (X.multi) $("#crates").innerHTML = X.crates.map((c) => `<label><input type="checkbox" data-crate="${c}" checked> ${c}</label>`).join("");

panel.findings(false);
panel.showHint(hintScope());
treeFor(store.get());
if (store.get().selected) { after.center = store.get().selected; setTimeout(() => showDetail(store.get().selected)); }
store.set({}); // first update

window.explorer = {
  state: () => store.get(),
  select: (id) => goTo(find(id) ?? id),
  reveal: (id) => goTo(find(id) ?? id),
  open: (id) => openGroup_(id),
  close: (id) => closeGroup(id),
  go: (text) => goAt(parseAt(text, find) ?? WORKSPACE),
  setBudget, reset,
  view: () => ({ boxes: renderer.scene().boxes.length, size: current?.cut?.size, budget: budgetOf(store.get()), seq, at: atOf(store.get()) }),
  chipId, isChip,
};
