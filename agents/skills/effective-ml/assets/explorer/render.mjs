// render.mjs: draws a scene into the SVG with D3, and owns pan and zoom.
//
// Boxes are keyed by id, so a box that stays moves to its new place and a new one grows out of where its
// ancestor stood (scene `from`). Layers: containers, then edges, then leaves, so lines never hide a type.
// Zoom sets a level of detail on the SVG: `lod-far` hides subtitles and edge counts, `lod-vfar` hides the
// titles of types inside open containers (their container headers still read).

const d3 = window.d3;
const MS = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 300;

export function createRenderer(svgEl, on = {}) {
  const svg = d3.select(svgEl);
  const defs = svg.append("defs");
  for (const k of ["plain", "hot"]) {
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
  });
  svg.call(zoom).on("dblclick.zoom", null);
  svg.on("click", (ev) => { if (ev.target === svgEl) on.background?.(); });

  const at = (b) => `translate(${b.x},${b.y})`;
  const cls = (b) => ["box", b.role, ...b.cls].join(" ");
  const activate = (ev, box) => {
    if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return;
    ev.preventDefault();
    ev.stopPropagation();
    on.click?.(box, ev);
  };
  const interactive = (g, label) => g.attr("role", "button").attr("tabindex", 0)
    .attr("aria-label", label).on("click", activate).on("keydown", activate);

  function draw(next, { animate = true } = {}) {
    scene = next;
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
        g.append("title");
        return g;
      },
      (update) => update,
      (exit) => exit.transition(t).style("opacity", 0).remove(),
    )
      .attr("class", cls).order()
      .call((g) => {
        interactive(g, (b) => `Collapse ${b.title}`).attr("aria-expanded", true)
          .on("click", (ev, b) => { if (ev.target.closest(".head")) activate(ev, b); });
        g.select("title").text((b) => `Collapse ${b.title}`);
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
        g.append("text").attr("class", "title").attr("x", 12).attr("y", 16);
        g.append("text").attr("class", "sub").attr("x", 12).attr("y", 30);
        g.append("title");
        g.on("mouseenter", (ev, b) => on.hover?.(b))
          .on("mouseleave", () => on.hover?.(null));
        return g;
      },
      (update) => update,
      (exit) => exit.transition(t).style("opacity", 0).remove(),
    )
      .attr("class", cls)
      .call((g) => {
        interactive(g, (b) => b.target ? `${b.title}, ${b.sub}` : b.kind === "chip" ? `List types (${b.title})` : `Expand ${b.title}`)
          .attr("aria-expanded", (b) => b.group && b.kind !== "chip" ? false : null);
        g.select(".title").text((b) => b.title);
        g.select(".sub").text((b) => b.sub ?? "");
        g.select("title").text((b) => [b.title, b.sub].filter(Boolean).join("\n"));
        g.select(".card").attr("height", (b) => b.h).transition(t).attr("width", (b) => b.w);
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
        g.select(".line").attr("stroke-width", (e) => e.width).attr("marker-end", "url(#arrow-plain)");
        g.each(function () {
          const path = this.querySelector(".line");
          const mid = path.getPointAtLength(path.getTotalLength() / 2);
          d3.select(this).select(".count").attr("x", mid.x).attr("y", mid.y - 4);
        });
        g.select("title").text(edgeLabel);
        g.style("opacity", 0).transition().delay(animate ? MS * 0.7 : 0).duration(animate ? MS / 2 : 0).style("opacity", 1);
      });
  }

  const edgeLabel = (e) => e.labels.join(", ") || `${e.count} ${e.count === 1 ? "link" : "links"}`;

  /** Fades all but `ids` (boxes) and the edges between them; `hotEdges` light up. null clears. */
  function highlight(ids, hotEdges = new Set()) {
    gL.selectAll("g.box").classed("faded", (b) => ids != null && !ids.has(b.id));
    const edges = gE.selectAll("g.edge").classed("faded", (e) => ids != null && !hotEdges.has(e.id)).classed("hot", (e) => hotEdges.has(e.id));
    edges.select(".line").attr("marker-end", (e) => `url(#arrow-${hotEdges.has(e.id) ? "hot" : "plain"})`);
    edges.select(".count").text((e) => !hotEdges.has(e.id) ? "" : e.count === 1 ? edgeLabel(e) : `${e.count} links`);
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

  function fit({ animate = true, ids } = {}) {
    const b = bounds(ids);
    if (!b) return;
    const { w, h } = viewport();
    const k = Math.max(0.04, Math.min(1.2, (w - 40) / b.w, (h - 40) / b.h));
    const tr = d3.zoomIdentity.translate(w / 2 - k * (b.x + b.w / 2), h / 2 - k * (b.y + b.h / 2)).scale(k);
    svg.transition().duration(animate ? MS : 0).call(zoom.transform, tr);
  }

  function center(id, { minK = 0.9 } = {}) {
    const b = scene.boxes.find((x) => x.id === id);
    if (!b) return;
    const { w, h } = viewport();
    const k = Math.max(d3.zoomTransform(svgEl).k, minK);
    svg.transition().duration(MS).call(zoom.transform, d3.zoomIdentity.translate(w / 2 - k * (b.x + b.w / 2), h / 2 - k * (b.y + b.h / 2)).scale(k));
  }

  return { draw, highlight, fit, center, scene: () => scene };
}
