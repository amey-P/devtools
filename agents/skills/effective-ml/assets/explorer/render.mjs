// render.mjs: draws a scene into the SVG with D3, and owns pan and zoom.
//
// Boxes are keyed by id, so a box that stays moves to its new place and a new one grows out of where its
// ancestor stood (scene `from`). Layers: containers, then edges, then leaves, so lines never hide a type.
// Zoom sets a level of detail on the SVG: `lod-far` hides subtitles and edge counts, `lod-vfar` hides the
// titles of types inside open containers (their container headers still read).
// Channels (channels.mjs decides them): fill and hatch on the card, glyph top right, field strip and guard bar
// along the foot, dashed links for the same concept.

import { STRIP_STEP, STRIP_PAD, fieldClass, GUARD_ORDER } from "./channels.mjs";

const d3 = window.d3;
const MS = 380;

export function createRenderer(svgEl, on = {}) {
  const svg = d3.select(svgEl);
  const defs = svg.append("defs");
  // Diagonal hatch for invariants at risk; its lines take their colour from CSS (.hatch-line).
  const hatch = defs.append("pattern").attr("id", "hatch").attr("width", 5).attr("height", 5)
    .attr("patternUnits", "userSpaceOnUse").attr("patternTransform", "rotate(45)");
  hatch.append("rect").attr("width", 2).attr("height", 5).attr("class", "hatch-line");
  for (const k of ["plain", "cross", "hot"]) {
    defs.append("marker").attr("id", `arrow-${k}`).attr("viewBox", "0 0 10 10").attr("refX", 9).attr("refY", 5)
      .attr("markerWidth", 7).attr("markerHeight", 7).attr("markerUnits", "userSpaceOnUse").attr("orient", "auto-start-reverse")
      .append("path").attr("d", "M0,0L10,5L0,10z").attr("class", `arrowhead ${k}`);
  }
  const root = svg.append("g").attr("class", "root");
  const gC = root.append("g").attr("class", "containers");
  const gE = root.append("g").attr("class", "edges");
  const gL = root.append("g").attr("class", "leaves");
  const line = d3.line().curve(d3.curveBundle.beta(0.85));
  let scene = { boxes: [], edges: [] };

  const zoom = d3.zoom().scaleExtent([0.04, 4]).on("zoom", (ev) => {
    root.attr("transform", ev.transform);
    const k = ev.transform.k;
    svg.classed("lod-far", k < 0.55).classed("lod-vfar", k < 0.28);
    on.zoom?.(ev.transform);
  });
  svg.call(zoom).on("dblclick.zoom", null);
  svg.on("click", (ev) => { if (ev.target === svgEl) on.background?.(); });

  const at = (b) => `translate(${b.x},${b.y})`;
  const cls = (b) => ["box", b.role, ...b.cls].join(" ");

  function draw(next, { animate = true } = {}) {
    scene = next;
    // Hubs: boxes that four or more links point into. Their links are not labelled one by one.
    const hubs = new Set();
    const into = new Map();
    for (const e of next.edges) into.set(e.to, (into.get(e.to) ?? 0) + 1);
    for (const [id, n] of into) if (n >= 4) hubs.add(id);
    const t = svg.transition().duration(animate ? MS : 0);
    const containers = next.boxes.filter((b) => b.role === "container");
    const leaves = next.boxes.filter((b) => b.role === "leaf");

    gC.selectAll("g.box").data(containers, (b) => b.id).join(
      (enter) => {
        const g = enter.append("g").attr("transform", (b) => at(b.from ?? b)).style("opacity", 0);
        g.append("rect").attr("class", "frame").attr("rx", 8);
        g.append("rect").attr("class", "head").attr("rx", 8).attr("height", 26);
        g.append("text").attr("class", "head-title").attr("x", 10).attr("y", 17);
        g.append("text").attr("class", "head-sub").attr("y", 17);
        g.append("rect").attr("class", "sev").attr("x", 0).attr("y", 6).attr("width", 3).attr("height", 14);
        g.on("click", (ev, b) => { ev.stopPropagation(); (ev.target.closest(".head-hit, .head, .head-title") ? on.toggle : on.click)?.(b, ev); });
        return g;
      },
      (update) => update,
      (exit) => exit.transition(t).style("opacity", 0).remove(),
    )
      .attr("class", cls).order()
      .call((g) => {
        g.select(".head-title").text((b) => b.title);
        g.select(".head-sub").text((b) => b.sub ?? "");
        g.transition(t).style("opacity", 1).attr("transform", at);
        g.select(".frame").transition(t).attr("width", (b) => b.w).attr("height", (b) => b.h);
        g.select(".head").transition(t).attr("width", (b) => b.w);
        g.select(".head-sub").transition(t).attr("x", (b) => b.w - 10);
      });

    gL.selectAll("g.box").data(leaves, (b) => b.id).join(
      (enter) => {
        const g = enter.append("g").attr("transform", (b) => at(b.from ?? b)).style("opacity", 0);
        g.append("rect").attr("class", "card").attr("rx", 6);
        g.append("rect").attr("class", "hatch").attr("rx", 6).attr("pointer-events", "none");
        g.append("text").attr("class", "title").attr("x", 12).attr("y", 16);
        g.append("text").attr("class", "sub").attr("x", 12).attr("y", 30);
        g.append("text").attr("class", "glyph").attr("y", 16);
        g.append("title");
        g.on("click", (ev, b) => { ev.stopPropagation(); on.click?.(b, ev); })
          .on("dblclick", (ev, b) => { ev.stopPropagation(); on.dblclick?.(b, ev); })
          .on("mouseenter", (ev, b) => on.hover?.(b))
          .on("mouseleave", () => on.hover?.(null));
        return g;
      },
      (update) => update,
      (exit) => exit.transition(t).style("opacity", 0).remove(),
    )
      .attr("class", cls)
      .call((g) => {
        g.select(".title").text((b) => b.title);
        g.select(".sub").text((b) => b.sub ?? "");
        g.select("title").text((b) => [b.title, b.sub, b.tip].filter(Boolean).join("\n"));
        g.select(".card").attr("height", (b) => b.h).transition(t).attr("width", (b) => b.w);
        g.select(".hatch").attr("width", 6).attr("height", (b) => b.h);
        g.select(".glyph").attr("x", (b) => b.w - 10).text((b) => b.glyph ?? "");
        g.each(function (b) { footer(d3.select(this), b); });
        g.transition(t).style("opacity", 1).attr("transform", at);
      });

    gE.selectAll("g.edge").data(next.edges, (e) => e.id).join(
      (enter) => {
        const g = enter.append("g").style("opacity", 0);
        g.append("path").attr("class", "hit");
        g.append("path").attr("class", "line");
        g.append("text").attr("class", "count");
        g.append("title");
        return g;
      },
      (update) => update,
      (exit) => exit.remove(),
    )
      .attr("class", (e) => ["edge", ...e.cls].join(" "))
      .call((g) => {
        // select (not selectAll) passes the new datum down to the child.
        g.select(".hit").attr("d", (e) => line(e.points));
        g.select(".line").attr("d", (e) => line(e.points));
        g.select(".line").attr("stroke-width", (e) => e.width).attr("marker-end", (e) => (e.cls.includes("dup") || e.cls.includes("twin") ? null : `url(#arrow-${e.cross ? "cross" : "plain"})`));
        const mid = (e) => e.points[Math.floor(e.points.length / 2)];
        // A hub (four or more links in) shows its total on the box ("← n"), not a label on every link.
        g.select(".count").attr("x", (e) => mid(e)[0]).attr("y", (e) => mid(e)[1] - 3 + (e.twin ? 12 : 0))
          .text((e) => (e.twin ? `⧉${e.count}` : e.count > 1 && !hubs.has(e.to) ? `×${e.count}` : ""));
        g.select("title").text((e) => `${e.count} link${e.count > 1 ? "s" : ""}${e.labels.length ? `: ${e.labels.join(", ")}` : ""}`);
        g.style("opacity", 0).transition().delay(animate ? MS * 0.7 : 0).duration(animate ? 200 : 0).style("opacity", 1);
      });
  }

  /** The strip under a type (one cell per field, notch = pub, ↗ = read across crates) and a closed group's guard
   *  bar (its mix of classes, hatched where invariants are at risk). Rebuilt on every draw: a few dozen boxes. */
  function footer(g, b) {
    g.selectAll(".footer").remove();
    if (b.strip) {
      const y = b.h - 9;
      const row = g.append("g").attr("class", "footer strip");
      b.strip.cells.forEach((c, i) => {
        const x = STRIP_PAD + i * STRIP_STEP;
        row.append("rect").attr("class", `cell ${fieldClass(c.kind)}`).attr("x", x).attr("y", y).attr("width", 6).attr("height", 6).attr("rx", 1);
        if (c.pub) row.append("rect").attr("class", "notch").attr("x", x + 1.5).attr("y", y - 2).attr("width", 3).attr("height", 2);
        if (c.cross) row.append("text").attr("class", "cross").attr("x", x + 3).attr("y", y - 4).attr("text-anchor", "middle").text("↗");
      });
      if (b.strip.more) row.append("text").attr("class", "more").attr("x", STRIP_PAD + b.strip.cells.length * STRIP_STEP + 4).attr("y", y + 6).text(`+${b.strip.more}`);
    }
    if (b.kinds) {
      // A crate's field kinds: one band, shares of its fields, in the kind colours.
      const row = g.append("g").attr("class", "footer kinds");
      const W = b.w - 24, y = b.h - 5 - (b.mix?.total ? 7 : 0);
      const total = b.kinds.reduce((a, k) => a + k.n, 0) || 1;
      let x = 12;
      for (const k of b.kinds) {
        const w = (W * k.n) / total;
        row.append("rect").attr("class", `bar-seg ${fieldClass(k.k)}`).attr("x", x).attr("y", y).attr("width", w).attr("height", 4);
        x += w;
      }
    }
    if (b.mix && b.mix.total) {
      const row = g.append("g").attr("class", "footer bar");
      const W = b.w - 24, y = b.h - 7, total = b.mix.total;
      let x = 12;
      for (const k of GUARD_ORDER) {
        const n = b.mix[k];
        if (!n) continue;
        const w = (W * n) / total;
        row.append("rect").attr("class", `bar-seg guard-${k}`).attr("x", x).attr("y", y).attr("width", w).attr("height", 4);
        x += w;
      }
      if (b.mix.inv) row.append("rect").attr("class", "bar-hatch").attr("x", 12 + W - (W * b.mix.inv) / total).attr("y", y)
        .attr("width", (W * b.mix.inv) / total).attr("height", 4).attr("fill", "url(#hatch)");
    }
  }

  /** Fades all but `ids` (boxes) and the edges between them; `hotEdges` light up. null clears. */
  function highlight(ids, hotEdges = new Set()) {
    gL.selectAll("g.box").classed("faded", (b) => ids != null && !ids.has(b.id));
    gE.selectAll("g.edge").classed("faded", (e) => ids != null && !hotEdges.has(e.id)).classed("hot", (e) => hotEdges.has(e.id))
      .select(".line").attr("marker-end", (e) => `url(#arrow-${hotEdges.has(e.id) ? "hot" : e.cross ? "cross" : "plain"})`);
    const sel = on.selected?.();
    gC.selectAll("g.box").classed("selected", (b) => b.id === sel);
    gL.selectAll("g.box").classed("selected", (b) => b.id === sel);
  }

  const bounds = (ids) => {
    const boxes = ids ? scene.boxes.filter((b) => ids.has(b.id)) : scene.boxes;
    if (!boxes.length) return null;
    const xs = boxes.flatMap((b) => [b.x, b.x + b.w]);
    const ys = boxes.flatMap((b) => [b.y, b.y + b.h]);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  };
  const viewport = () => ({ w: svgEl.clientWidth, h: svgEl.clientHeight });

  /** Zooms to every box, or to the boxes in `ids` (a Set). */
  function fit({ animate = true, maxK = 1.2, ids = null } = {}) {
    const k = fitScale({ maxK, ids });
    if (k == null) return null;
    const b = bounds(ids) ?? bounds();
    const { w, h } = viewport();
    const tr = d3.zoomIdentity.translate(w / 2 - k * (b.x + b.w / 2), h / 2 - k * (b.y + b.h / 2)).scale(k);
    svg.transition().duration(animate ? MS : 0).call(zoom.transform, tr);
    return k;
  }

  /** The scale fit would use for `ids` (or every box): the layout's size against the canvas. */
  function fitScale({ maxK = 1.2, ids = null } = {}) {
    const b = bounds(ids) ?? bounds();
    if (!b) return null;
    const { w, h } = viewport();
    return Math.min(maxK, (w - 40) / b.w, (h - 40) / b.h);
  }

  function center(id, { minK = 0.9 } = {}) {
    const b = scene.boxes.find((x) => x.id === id);
    if (!b) return;
    const { w, h } = viewport();
    const k = Math.max(d3.zoomTransform(svgEl).k, minK);
    svg.transition().duration(MS).call(zoom.transform, d3.zoomIdentity.translate(w / 2 - k * (b.x + b.w / 2), h / 2 - k * (b.y + b.h / 2)).scale(k));
  }

  /** Pans so the layout point (x, y) is at the centre of the view. */
  function panTo(x, y) {
    const { w, h } = viewport();
    const k = d3.zoomTransform(svgEl).k;
    svg.transition().duration(200).call(zoom.transform, d3.zoomIdentity.translate(w / 2 - k * x, h / 2 - k * y).scale(k));
  }

  return { draw, highlight, fit, fitScale, center, panTo, bounds, viewport, scene: () => scene, transform: () => d3.zoomTransform(svgEl) };
}
