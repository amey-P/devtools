import { buildTree } from "./tree.mjs";
import { cut, fillBudget, openGroup, close, reveal, capFor } from "./disclose.mjs";
import { lift } from "./edges.mjs";
import { elkGraph, layout } from "./layout.mjs";
import { viewOf, toScene } from "./scene.mjs";
import { leafSize, headerWidth } from "./draw.mjs";
import { createRenderer } from "./render.mjs";
import { createPanel } from "./panel.mjs";
import { createSearch } from "./search.mjs";

const $ = (s) => document.querySelector(s);
const data = JSON.parse($("#data").textContent);
const types = new Map(data.types.map((t) => [t.id, t]));
const tree = buildTree(data.types);
const elk = new window.ELK();
const canvas = $("#canvas"), detail = $("#detail"), status = $("#status");
const panel = createPanel(detail, data, tree);
const budget = () => Math.max(20, Math.min(100, Math.round(canvas.clientWidth * canvas.clientHeight / 16000)));
let selected = null, open = new Set(), seq = 0, lastKey, lastPos = new Map();
const lru = new Map();
let tick = 0;
const touch = (id) => { for (const g of [id, ...tree.ancestors(id)]) lru.set(g, ++tick); };
const opts = () => ({ cap: capFor(budget()), lru, protect: selected ? [selected] : [] });

const renderer = createRenderer(canvas, {
  click(b, ev) {
    if (b.kind === "chip") {
      panel.show(b.group);
      detail.focus({ preventScroll: true });
    } else if (b.target) {
      select(b.target, { focus: ev.type === "keydown" });
    } else if (b.group) {
      touch(b.group);
      setSelected(b.group);
      open = open.has(b.group) ? close(tree, open, b.group) : openGroup(tree, open, b.group, budget(), opts());
      update({ center: b.id });
    }
  },
  hover: (b) => highlight(selected ?? b?.id),
  background: () => setSelected(null),
  selected: () => selected,
});

function highlight(id) {
  const sc = renderer.scene();
  if (!id || !sc.boxes.some((b) => b.id === id && b.role === "leaf")) return renderer.highlight(null);
  const hot = sc.edges.filter((e) => e.from === id || e.to === id);
  renderer.highlight(new Set([id, ...hot.flatMap((e) => [e.from, e.to])]), new Set(hot.map((e) => e.id)));
}

function focusView(id, animate = true) {
  if (!types.has(id)) return renderer.center(id);
  const ids = new Set([id]);
  for (const e of renderer.scene().edges) {
    if (e.from === id) ids.add(e.to);
    if (e.to === id) ids.add(e.from);
  }
  renderer.fit({ ids, animate });
}

function setSelected(id) {
  selected = id;
  panel.show(id);
  highlight(id);
}

function select(id, { center = false, focus = false } = {}) {
  touch(id);
  setSelected(id);
  open = reveal(tree, open, id, budget(), opts());
  if (focus) detail.focus({ preventScroll: true });
  update({ center: center ? id : null });
}

async function update({ fit = false, center = null } = {}) {
  const next = cut(tree, open, opts());
  const key = JSON.stringify([next.leaves, next.containers]);
  const version = ++seq;
  if (key === lastKey) {
    if (fit) renderer.fit();
    else if (center) focusView(center);
    return;
  }
  const L = lift(data.edges, next.rep, { canHub: (id) => types.has(id) });
  const view = viewOf(types, tree, next, L);
  if (!view.info.size) { status.textContent = "No types in this scope."; return; }
  try {
    const graph = elkGraph(view, view.edges, {
      size: (id) => leafSize(view.info.get(id)), header: (id) => headerWidth(view.info.get(id)),
      aspect: Math.max(0.6, canvas.clientWidth / Math.max(canvas.clientHeight, 1)),
    });
    const pos = await layout(elk, graph);
    if (version !== seq) return;
    const first = lastKey == null;
    lastKey = key;
    status.textContent = "";
    renderer.draw(toScene(view, pos, { from: lastPos }), { animate: !first });
    lastPos = pos;
    if (fit || first) renderer.fit({ animate: !first });
    else if (center) focusView(center);
    highlight(selected);
  } catch (err) {
    if (version === seq) status.textContent = `Could not lay out the graph: ${err.message}. You can still search for types.`;
  }
}

const entries = [
  ...data.types.map((t) => ({ id: t.id, name: t.name, hint: t.path })),
  ...[...tree.nodes.values()].filter((n) => tree.isGroup(n.id)).map((n) => ({ id: n.id, name: n.label, hint: tree.pathOf(n.id) })),
];
const search = createSearch($("#search"), $("#matches"), { entries, pick: (id) => select(id, { center: true, focus: true }) });
detail.addEventListener("click", (ev) => {
  const go = ev.target.closest("[data-go]");
  if (go) select(go.dataset.go, { center: true, focus: true });
});
$("#fit").onclick = () => renderer.fit();
document.addEventListener("keydown", (ev) => {
  if (ev.target.matches("input") || ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (ev.key === "/") { ev.preventDefault(); search.focus(); }
  if (ev.key === "Escape") setSelected(null);
});
$("#scope").textContent = `${data.crates.length === 1 ? data.crates[0] : `${data.crates.length} crates`} · ${data.types.length} types`;
if (data.skipped) { $("#skipped").textContent = `Not shown: ${data.skipped}`; $("#skipped").hidden = false; }
panel.hint();
open = fillBudget(tree, budget(), opts());
update({ fit: true });
new ResizeObserver(() => {
  if (selected) focusView(selected, false);
  else renderer.fit({ animate: false });
}).observe(canvas);
