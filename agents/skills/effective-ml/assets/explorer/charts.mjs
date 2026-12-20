// charts.mjs: two small charts beside the workspace and crate views, plain D3 SVG. Both are read from the metrics
// (metrics.prims, metrics.types) and carry no prose: a title of one or two words, numbers, shades and ticks.
//
//   primitives  rows: bare primitives, most fields first; columns: crates. A cell's shade is how many meanings the
//               primitive has in that crate, its number the fields; hover lists the meaning keys with unit suffixes.
//   enums       one row per enum, most wildcard matches first: a tick per variant, a red dot per wildcard match,
//               an open bracket when the enum is non-exhaustive, a letter per hand-written trait list
//               (D Display, F FromStr, s as_str, S Serialize, A ALL).
//
// `primMatrix` and `enumRows` are pure; `drawPrimMatrix` and `drawEnumStrip` take the DOM and the global d3.

export const LIST_CHIPS = { Display: "D", FromStr: "F", as_str: "s", Serialize: "S", ALL: "A" };
export const MAX_PRIMS = 14;
export const MAX_ENUMS = 12;

/** The primitive matrix's rows for the crates `cols` (only `only` when given). Rows with no field in them are left out. */
export function primMatrix(prims, cols, only = null) {
  const crates = only ? cols.filter((c) => c === only) : cols;
  return (prims?.rows ?? [])
    .map((r) => ({ prim: r.prim, total: r.total, cells: crates.map((c) => {
      const v = r.byCrate?.[c];
      return { crate: c, fields: v?.fields ?? 0, meanings: v?.meanings ?? 0, keys: v?.keys ?? [] };
    }) }))
    .filter((r) => r.cells.some((c) => c.fields))
    .slice(0, MAX_PRIMS);
}

/** The enum strip's rows (most wildcard matches, then most variants), and how many enums were left out. */
export function enumRows(types, nameOf, only = null) {
  const all = [];
  for (const [id, m] of Object.entries(types ?? {})) {
    if (!m.exhaust || (only && m.crate !== only)) continue;
    all.push({ id, name: nameOf(id), crate: m.crate, variants: m.exhaust.variants, sites: m.exhaust.wildcardSites.length,
      nonExhaustive: m.exhaust.nonExhaustive, lists: (m.lists ?? []).filter((l) => LIST_CHIPS[l]) });
  }
  all.sort((a, b) => b.sites - a.sites || b.variants - a.variants || a.name.localeCompare(b.name));
  return { rows: all.slice(0, MAX_ENUMS), more: Math.max(0, all.length - MAX_ENUMS) };
}

/** Draws the primitive matrix into `el`. `cols` are the crate names in order. */
export function drawPrimMatrix(el, rows, cols) {
  el.replaceChildren();
  if (!rows.length || !cols.length) return;
  const W = Math.max(el.clientWidth || 300, 240), RH = 18;
  const LABEL = Math.max(44, Math.max(...rows.map((r) => r.prim.length)) * 7 + 6);
  const HEAD = Math.ceil(Math.max(...cols.map((c) => c.length)) * 6.4 * 0.77) + 16; // a rotated name, in full
  const cw = Math.max(26, Math.min(34, (W - LABEL) / cols.length)), CH = RH;
  const maxM = Math.max(1, ...rows.flatMap((r) => r.cells.map((c) => c.meanings)));
  const svg = d3.select(el).append("svg").attr("width", LABEL + cw * cols.length).attr("height", HEAD + CH * rows.length).attr("class", "chart prims");
  svg.append("g").selectAll("text").data(cols).join("text").attr("class", "colname")
    .attr("transform", (_, j) => `translate(${LABEL + j * cw + cw / 2},${HEAD - 6}) rotate(-40)`)
    .attr("text-anchor", "start").text((c) => c);
  const row = svg.selectAll("g.prow").data(rows).join("g").attr("class", "prow").attr("transform", (_, i) => `translate(0,${HEAD + i * CH})`);
  row.append("text").attr("class", "rowname").attr("x", 0).attr("y", CH - 4).text((r) => r.prim);
  row.selectAll("g.cell").data((r) => r.cells).join("g").attr("class", "cell")
    .attr("transform", (_, j) => `translate(${LABEL + j * cw},0)`)
    .each(function (c) {
      const g = d3.select(this);
      g.append("rect").attr("width", cw - 2).attr("height", CH - 2).attr("rx", 2)
        .attr("class", c.fields ? "shade" : "empty").attr("fill-opacity", c.fields ? 0.18 + 0.8 * (c.meanings / maxM) : 0.5);
      if (c.fields) g.append("text").attr("x", (cw - 2) / 2).attr("y", CH - 5).attr("text-anchor", "middle").text(c.fields);
      g.append("title").text(c.fields ? `${c.crate}: ${c.keys.join(", ")}` : `${c.crate}: none`);
    });
}

/** Draws the enum strip into `el`; a click on an enum's name calls `onPick(id)`. */
export function drawEnumStrip(el, { rows, more }, { onPick = () => {} } = {}) {
  el.replaceChildren();
  if (!rows.length) return;
  const W = Math.max(el.clientWidth || 300, 240), RH = 18;
  const NAME = Math.min(160, Math.max(92, Math.max(...rows.map((r) => r.name.length)) * 6.6 + 6)), CHIP = 42;
  const x0 = NAME, x1 = W - CHIP - 12;
  const svg = d3.select(el).append("svg").attr("width", W).attr("height", RH * rows.length + (more ? 16 : 0)).attr("class", "chart enums");
  const row = svg.selectAll("g.erow").data(rows).join("g").attr("class", "erow").attr("transform", (_, i) => `translate(0,${i * RH})`);
  row.append("text").attr("class", "enumname").attr("x", 0).attr("y", RH - 6).text((r) => r.name)
    .style("cursor", "pointer").on("click", (_, r) => onPick(r.id))
    .append("title").text((r) => r.id);
  row.append("line").attr("class", "spine").attr("x1", x0).attr("x2", x1).attr("y1", RH / 2).attr("y2", RH / 2);
  row.each(function (r) {
    const g = d3.select(this);
    const n = Math.min(r.variants, 40);
    const step = n > 1 ? (x1 - x0) / (n - 1) : 0;
    for (let i = 0; i < n; i++) g.append("line").attr("class", "tick").attr("x1", x0 + i * step).attr("x2", x0 + i * step)
      .attr("y1", RH / 2 - 5).attr("y2", RH / 2 + 5);
    const sites = Math.min(r.sites, 10);
    for (let i = 0; i < sites; i++) g.append("circle").attr("class", "wild").attr("r", 2.5)
      .attr("cx", x0 + ((i + 1) * (x1 - x0)) / (sites + 1)).attr("cy", RH / 2 - 6);
    if (r.nonExhaustive) g.append("text").attr("class", "open").attr("x", x1 + 2).attr("y", RH - 5).text("[");
    g.append("text").attr("class", "lists").attr("x", x1 + 12).attr("y", RH - 5)
      .text(r.lists.map((l) => LIST_CHIPS[l]).join(" "));
  });
  if (more) svg.append("text").attr("class", "more").attr("x", 0).attr("y", RH * rows.length + 12).text(`+${more} more`);
}
