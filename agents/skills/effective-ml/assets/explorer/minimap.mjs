// minimap.mjs: the whole layout in miniature, with the part on screen outlined. Click or drag it to pan.

const d3 = window.d3;
const W = 180, H = 120;

export function createMinimap(el, renderer) {
  const svg = d3.select(el).attr("width", W).attr("height", H);
  const g = svg.append("g");
  const view = svg.append("rect").attr("class", "mm-view");
  let fit = null; // layout → minimap: {k, x, y}

  function draw() {
    const b = renderer.bounds();
    el.hidden = !b;
    if (!b) return;
    const k = Math.min((W - 8) / b.w, (H - 8) / b.h);
    fit = { k, x: 4 - b.x * k + (W - 8 - b.w * k) / 2, y: 4 - b.y * k + (H - 8 - b.h * k) / 2 };
    g.attr("transform", `translate(${fit.x},${fit.y}) scale(${k})`);
    g.selectAll("rect").data(renderer.scene().boxes, (x) => x.id).join("rect")
      .attr("class", (x) => `mm ${x.role} ${x.cls.join(" ")}`)
      .attr("x", (x) => x.x).attr("y", (x) => x.y).attr("width", (x) => x.w).attr("height", (x) => x.h);
    viewport(renderer.transform());
  }

  /** Outlines what the main view shows under zoom transform `t`. */
  function viewport(t) {
    if (!fit) return;
    const { w, h } = renderer.viewport();
    const x0 = -t.x / t.k, y0 = -t.y / t.k;
    view.attr("x", fit.x + x0 * fit.k).attr("y", fit.y + y0 * fit.k).attr("width", (w / t.k) * fit.k).attr("height", (h / t.k) * fit.k);
  }

  const pan = (ev) => {
    if (!fit) return;
    const [mx, my] = d3.pointer(ev, el);
    renderer.panTo((mx - fit.x) / fit.k, (my - fit.y) / fit.k);
  };
  svg.on("click", pan).call(d3.drag().on("drag", (ev) => pan(ev.sourceEvent)));

  return { draw, viewport };
}
