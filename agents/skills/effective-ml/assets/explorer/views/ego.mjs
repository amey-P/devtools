// views/ego.mjs: the type at the centre (#at=t:<id>). Holders (types that hold it) stand on the left and types it
// holds on the right, in columns by depth: column 1 next to the centre, column 2 beyond it, and so on up to `depth`.
// A column holds at most `cap` boxes; the rest are "+n in <crate>" chips. Functions that take or return a type are
// one count chip per column. Positions are plain columns, not ELK: the view is small and must not move on refit. Pure.

import { guardClass, kindGlyph, twinsOf } from "../channels.mjs";

export const EGO = { colW: 250, boxW: 200, boxH: 40, chipH: 22, gap: 12, cap: 12 };

/** Breadth-first levels from `start` along `next` (a Map id → ids), up to `depth` levels, types only. */
function levels(X, start, next, depth) {
  const out = [];
  const seen = new Set([start]);
  let frontier = [start];
  for (let d = 0; d < depth; d++) {
    const nxt = [];
    for (const n of frontier) for (const m of next.get(n) ?? []) if (!seen.has(m) && X.byId.has(m)) { seen.add(m); nxt.push(m); }
    if (!nxt.length) break;
    out.push(nxt);
    frontier = nxt;
  }
  return out;
}

const byCrateName = (X) => (a, b) => (X.byId.get(a).crate ?? "").localeCompare(X.byId.get(b).crate ?? "") || X.byId.get(a).name.localeCompare(X.byId.get(b).name);

/** Scene for the type `id`: {boxes, edges, hidden}. `D` is the payload (edges, uses); `X` the index of it. */
export function egoScene(D, X, id, depth = 2, { cap = EGO.cap } = {}) {
  const holders = new Map(), held = new Map();
  for (const e of D.edges ?? []) {
    if (!holders.has(e.to)) holders.set(e.to, new Set());
    holders.get(e.to).add(e.from);
    if (!held.has(e.from)) held.set(e.from, new Set());
    held.get(e.from).add(e.to);
  }
  // Functions that take or return a type: their distinct fns per column, from the uses edges (fn → type).
  const fnsInto = new Map();
  for (const u of D.uses ?? []) {
    if (X.byId.has(u.from)) continue;
    if (!fnsInto.has(u.to)) fnsInto.set(u.to, new Set());
    fnsInto.get(u.to).add(u.from);
  }
  const fnCount = (ids) => { const s = new Set(); for (const t of ids) for (const f of fnsInto.get(t) ?? []) s.add(f); return s.size; };

  const boxes = [], pos = new Map(), chips = [];
  const centre = { id, role: "leaf", kind: "type", ...typeBox(X, id), x: 0, y: 0, w: EGO.boxW, h: EGO.boxH, depth: 0, cls: [...typeCls(X, id), "centre"] };
  boxes.push(centre);
  pos.set(id, centre);
  const column = (ids, side, i) => {
    const sorted = [...ids].sort(byCrateName(X));
    const shown = sorted.slice(0, cap), rest = sorted.slice(cap);
    const chipRows = [...new Set(rest.map((t) => X.byId.get(t).crate))].map((c) => ({
      crate: c, n: rest.filter((t) => X.byId.get(t).crate === c).length,
    }));
    const fns = fnCount(ids);
    const rows = shown.length + chipRows.length + (fns ? 1 : 0);
    const H = rows * EGO.boxH + (rows - 1) * EGO.gap;
    const x = side * (i + 1) * EGO.colW;
    let y = -H / 2;
    for (const t of shown) {
      const b = { id: t, role: "leaf", kind: "type", ...typeBox(X, t), x, y, w: EGO.boxW, h: EGO.boxH, depth: side * (i + 1), cls: typeCls(X, t) };
      boxes.push(b); pos.set(t, b); y += EGO.boxH + EGO.gap;
    }
    for (const r of chipRows) {
      const c = { id: `chip:${side}:${i}:${r.crate}`, role: "leaf", kind: "chip", title: `+${r.n} in ${r.crate}`, sub: "", x, y, w: EGO.boxW, h: EGO.boxH,
        depth: side * (i + 1), cls: ["chip"], group: null };
      boxes.push(c); chips.push(c); y += EGO.boxH + EGO.gap;
    }
    if (fns) {
      const c = { id: `fns:${side}:${i}`, role: "leaf", kind: "chip", title: `${fns} fn${fns === 1 ? "" : "s"}`, sub: "takes or returns", x, y, w: EGO.boxW, h: EGO.boxH,
        depth: side * (i + 1), cls: ["chip", "fns"] };
      boxes.push(c); chips.push(c);
    }
  };
  const L = levels(X, id, holders, depth), R = levels(X, id, held, depth);
  L.forEach((ids, i) => column(ids, -1, i));
  R.forEach((ids, i) => column(ids, 1, i));
  const fnsCentre = fnCount([id]);
  if (fnsCentre) {
    const c = { id: `fns:0`, role: "leaf", kind: "chip", title: `${fnsCentre} fn${fnsCentre === 1 ? "" : "s"}`, sub: "takes or returns", x: 0, y: EGO.boxH + EGO.gap, w: EGO.boxW, h: EGO.boxH,
      depth: 0, cls: ["chip", "fns"] };
    boxes.push(c); chips.push(c);
  }
  const edges = [];
  for (const e of D.edges ?? []) {
    const A = pos.get(e.from), B = pos.get(e.to);
    if (!A || !B || A === B) continue;
    edges.push({ id: `${e.from}>${e.to}`, from: e.from, to: e.to, count: 1, labels: e.label ? [e.label] : [], vias: [e.via].filter(Boolean),
      cross: false, stub: false, width: 1, points: ends(A, B), cls: [e.via].filter(Boolean) });
  }
  addTwinStubs(X, boxes, pos, edges);
  return { boxes, edges, hidden: 0, depth };
}

/** Twins of the boxes on screen that are not on screen: one dashed stub each, in a column past the rightmost box. */
const TWIN_STUBS = 8;
function addTwinStubs(X, boxes, pos, edges) {
  const stubs = new Map();
  const right = Math.max(...boxes.map((b) => b.x + b.w));
  const top = Math.min(...boxes.map((b) => b.y));
  for (const A of boxes.filter((b) => b.kind === "type")) {
    for (const w of twinsOf(X.D?.metrics, A.id)) {
      if (pos.has(w.id)) continue;
      if (!stubs.has(w.id)) {
        if (stubs.size >= TWIN_STUBS) continue;
        const x = right + EGO.gap * 5, y = top + stubs.size * (EGO.boxH + EGO.gap);
        const pct = w.jaccard == null ? "same name" : `${Math.round(w.jaccard * 100)}% fields`;
        const s = { id: `twin:${w.id}`, role: "leaf", kind: "stub", title: X.byId.get(w.id)?.name ?? w.id, sub: `${X.byId.get(w.id)?.crate ?? ""} · twin · ${pct}`,
          x, y, w: EGO.boxW, h: EGO.boxH, depth: 0, cls: ["stub", "twin-stub"], target: w.id, glyph: "" };
        stubs.set(w.id, s);
        boxes.push(s);
      }
      const B = stubs.get(w.id);
      if (!B) continue;
      edges.push({ id: `twinlink:${A.id}>${B.id}`, from: A.id, to: B.id, count: 1, labels: [], vias: [], cross: false, stub: false,
        width: 1, points: ends(A, B), cls: ["twin"], twin: false });
    }
  }
}

/** Where an edge from A to B leaves A and enters B: side to side when the columns differ, else centre to centre. */
export function ends(A, B) {
  const mid = (b) => [b.x + b.w / 2, b.y + b.h / 2];
  if (A.x + A.w <= B.x) return [[A.x + A.w, A.y + A.h / 2], [B.x, B.y + B.h / 2]];
  if (B.x + B.w <= A.x) return [[A.x, A.y + A.h / 2], [B.x + B.w, B.y + B.h / 2]];
  return [mid(A), mid(B)];
}

const typeBox = (X, id) => {
  const t = X.byId.get(id);
  const twins = twinsOf(X.D?.metrics, id);
  return { target: id, title: `${t.name}${t.invariants?.length ? " ◆" : ""}${twins.length ? " ⧉" : ""}`, sub: `${t.crate ?? ""} · ${t.kind}`,
    tip: twins.length ? `same concept in ${twins.map((w) => `${X.byId.get(w.id)?.name ?? w.id} (${w.jaccard == null ? "same name" : `${Math.round(w.jaccard * 100)}% fields`})`).join(", ")}` : "",
    glyph: kindGlyph(t.kind) };
};
const typeCls = (X, id) => [guardClass(X.D?.metrics?.types?.[id]?.guard), X.worst?.(id) ? `sev-${X.worst(id)}` : null].filter(Boolean);
