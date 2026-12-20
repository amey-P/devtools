// effective-ml explorer: the data model as a graph you can click, expand, focus and search.
// Data comes from graph.mjs as #data JSON: {crate, types, edges, prims, smells, findings, diff}.
(() => {
  const D = JSON.parse(document.getElementById("data").textContent);
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const cssVar = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const SEV = { blocking: 0, should: 1, consider: 2 };
  const SIGIL = { pub: "+", private: "−" };

  const byId = new Map(D.types.map((t) => [t.id, t]));
  const multi = (D.crates ?? []).length > 1;
  const group = (xs, key) => xs.reduce((m, x) => (key(x) != null && (m.get(key(x)) ?? m.set(key(x), []).get(key(x))).push(x), m), new Map());
  const findingsOf = group(D.findings, (f) => f.owner);
  const smellsOf = group(D.smells, (s) => s.owner);
  const live = (f) => f.verdict !== "veto";
  const worst = (id) => (findingsOf.get(id) ?? []).filter(live).sort((a, b) => SEV[a.severity] - SEV[b.severity])[0]?.severity;
  const flagged = (id) => (findingsOf.get(id) ?? []).some(live) || smellsOf.has(id);

  const out = new Map(), into = new Map(), adj = new Map();
  for (const e of D.edges) {
    (out.get(e.from) ?? out.set(e.from, []).get(e.from)).push(e);
    (into.get(e.to) ?? into.set(e.to, []).get(e.to)).push(e);
    for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) (adj.get(a) ?? adj.set(a, new Set()).get(a)).add(b);
  }
  const neighbours = (id) => [...(adj.get(id) ?? [])];

  // ---- state --------------------------------------------------------------------------------------------
  const S = { tab: "types", pinned: new Set(), hidden: new Set(), focus: null, depth: 1, selected: null, showVetoed: false,
    f: { private: false, struct: true, enum: true, alias: true, flagged: false }, crates: new Set(D.crates ?? []) };
  const passes = (t) => (!multi || S.crates.has(t.crate)) && S.f[t.kind] !== false && (S.f.private || t.vis !== "private") && (!S.f.flagged || flagged(t.id));

  function shownSet() {
    let base;
    if (S.focus) {
      base = new Set([S.focus]);
      let frontier = [S.focus];
      for (let d = 0; d < S.depth; d++) {
        frontier = frontier.flatMap(neighbours).filter((n) => !base.has(n) && passes(byId.get(n)));
        frontier.forEach((n) => base.add(n));
      }
    } else {
      base = new Set(D.types.filter(passes).map((t) => t.id));
    }
    for (const p of S.pinned) base.add(p);
    for (const h of S.hidden) if (h !== S.focus) base.delete(h);
    return base;
  }

  // ---- graph --------------------------------------------------------------------------------------------
  const C = Object.fromEntries(["--ink", "--muted", "--line", "--accent", "--panel", "--struct", "--enum", "--alias", "--prim",
    "--blocking", "--should", "--consider", "--smell", "--added", "--removed", "--changed"].map((v) => [v.slice(2), cssVar(v)]));
  const cy = cytoscape({
    container: $("#cy"), wheelSensitivity: 0.25, minZoom: 0.1, maxZoom: 3,
    style: [
      { selector: "node", style: { label: "data(label)", "text-wrap": "wrap", "text-valign": "center", "font-size": 12,
        color: C.ink, "background-color": C.struct, shape: "round-rectangle", width: "label", height: "label",
        padding: "8px", "border-width": 1, "border-color": C.line } },
      { selector: "node.enum", style: { "background-color": C.enum, shape: "round-octagon" } },
      { selector: "node.alias", style: { "background-color": C.alias, shape: "round-tag" } },
      { selector: "node.prim", style: { "background-color": C.prim, shape: "round-rectangle", "font-weight": "bold", "font-size": 14,
        padding: "8px" } },
      { selector: "node.field", style: { "background-color": C.panel, "font-size": 10, "font-family": "ui-monospace, monospace" } },
      { selector: "node.variant", style: { "background-color": C.panel, "text-valign": "center", "text-halign": "center",
        "font-size": 11, "text-justification": "left" } },
      { selector: ":parent", style: { "background-color": C.enum, "background-opacity": 0.35, "text-valign": "top",
        "font-weight": "bold", padding: "12px", shape: "round-rectangle" } },
      { selector: "node.private", style: { "border-style": "dashed", "border-color": C.muted } },
      { selector: "node.smell", style: { "border-width": 2, "border-color": C.smell } },
      { selector: "node.consider", style: { "border-width": 3, "border-color": C.consider } },
      { selector: "node.should", style: { "border-width": 3, "border-color": C.should } },
      { selector: "node.blocking", style: { "border-width": 4, "border-color": C.blocking } },
      { selector: "node.added", style: { "underlay-color": C.added, "underlay-padding": 6, "underlay-opacity": 0.35 } },
      { selector: "node.changed", style: { "underlay-color": C.changed, "underlay-padding": 6, "underlay-opacity": 0.35 } },
      { selector: "node.removed", style: { "underlay-color": C.removed, "underlay-padding": 6, "underlay-opacity": 0.35, opacity: 0.6 } },
      { selector: "edge", style: { width: 1.2, "line-color": C.line, "curve-style": "bezier", "target-arrow-shape": "triangle",
        "target-arrow-color": C.line, "arrow-scale": 0.8, label: "data(label)", "font-size": 9, color: C.muted,
        "text-rotation": "autorotate", "text-background-color": C.panel, "text-background-opacity": 0.8, "text-background-padding": 1, "min-zoomed-font-size": 7 } },
      { selector: "edge.alias", style: { "line-style": "dashed" } },
      { selector: "edge.cross", style: { "line-color": C.should, "target-arrow-color": C.should, width: 1.6 } },
      { selector: "edge.shares", style: { "target-arrow-shape": "none" } },
      { selector: "edge.tree", style: { "curve-style": "taxi", "taxi-direction": "downward", "taxi-turn": "100%", "target-arrow-shape": "none", "source-endpoint": "0 50%", "target-endpoint": "-50% 0" } },
      { selector: ".faded", style: { opacity: 0.15 } },
      { selector: "node:selected", style: { "border-width": 4, "border-color": C.accent, "overlay-opacity": 0 } },
      { selector: "edge.hot", style: { "line-color": C.accent, "target-arrow-color": C.accent, width: 2, color: C.ink } },
    ],
  });

  function typeNode(t, shown) {
    const hidden = neighbours(t.id).filter((n) => !shown.has(n)).length;
    const nf = (findingsOf.get(t.id) ?? []).filter(live).length;
    const label = `${t.name}${multi ? `\n${t.crate}` : ""}${t.invariants?.length ? " ◆" : ""}${nf ? `  ⚑${nf}` : ""}${hidden ? `  +${hidden}` : ""}`;
    const cls = [t.kind, t.vis === "private" && "private", worst(t.id), !worst(t.id) && smellsOf.has(t.id) && "smell", D.diff?.[t.id]];
    return { group: "nodes", data: { id: t.id, type: t.id, label }, classes: cls.filter(Boolean).join(" ") };
  }

  function elements(shown) {
    const els = [];
    if (S.tab === "types") {
      for (const id of shown) els.push(typeNode(byId.get(id), shown));
      for (const e of D.edges) if (shown.has(e.from) && shown.has(e.to)) {
        els.push({ group: "edges", data: { id: `${e.from}>${e.to}>${e.via}`, source: e.from, target: e.to, label: e.label === "=" ? "" : e.label }, classes: `${e.via}${e.cross ? " cross" : ""}` });
      }
    } else if (S.tab === "enums") {
      const enums = [...shown].map((id) => byId.get(id)).filter((t) => t.kind === "enum");
      const inView = new Set(enums.map((t) => t.id));
      for (const t of enums) {
        els.push(typeNode(t, shown));
        for (const v of t.variants) {
          const payload = v.fields.map((f) => (/^\d+$/.test(f.name) ? f.ty : `${f.name}: ${f.ty}`)).join("\n");
          els.push({ group: "nodes", data: { id: `${t.id}::${v.name}`, parent: t.id, type: t.id, label: payload ? `${v.name}\n${payload}` : v.name }, classes: "variant" });
          for (const f of v.fields) for (const r of f.refs ?? []) if (inView.has(r) && r !== t.id) {
            els.push({ group: "edges", data: { id: `${t.id}::${v.name}>${r}>${f.name}`, source: `${t.id}::${v.name}`, target: r, label: "" } });
          }
        }
      }
      if (!enums.length) els.push({ group: "nodes", data: { id: "none", label: "no enums in view" }, classes: "field" });
    } else {
      for (const { prim, uses } of D.prims) {
        const mine = uses.filter((u) => shown.has(u.owner));
        if (!mine.length) continue;
        const pid = `prim:${prim}`;
        els.push({ group: "nodes", data: { id: pid, prim, label: `${prim} · ${mine.length}`}, classes: "prim" });
        mine.forEach((u, i) => {
          let from = pid;
          if (u.via) {
            const aid = `${pid}:${u.via}`;
            if (!els.some((e) => e.data.id === aid)) {
              els.push({ group: "nodes", data: { id: aid, type: u.via, label: `type ${byId.get(u.via).name}` }, classes: "alias" },
                { group: "edges", data: { id: `${pid}>${aid}`, source: pid, target: aid, label: "" }, classes: "tree" });
            }
            from = aid;
          }
          const fid = `${pid}:f${i}`;
          els.push({ group: "nodes", data: { id: fid, type: u.owner, label: u.at }, classes: "field" },
            { group: "edges", data: { id: `${from}>${fid}`, source: from, target: fid, label: "" }, classes: "tree" });
        });
      }
      if (!els.length) els.push({ group: "nodes", data: { id: "none", label: "no bare primitives in view" }, classes: "field" });
    }
    return els;
  }

  // Enum cards packed into columns, variants stacked inside each card. Positions are node centres.
  function enumGrid(maxH = 900, gap = 40) {
    const pos = new Map();
    let x = 0, y = 0, colW = 0;
    for (const p of cy.nodes(":parent").sort((a, b) => b.children().length - a.children().length)) {
      const kids = p.children();
      const w = Math.max(...kids.map((k) => k.outerWidth()), 80);
      const h = kids.reduce((s, k) => s + k.outerHeight() + 8, 0);
      if (y > 0 && y + h > maxH) { x += colW + gap; y = 0; colW = 0; }
      let yy = y + 28;
      kids.forEach((k) => { pos.set(k.id(), { x: x + w / 2, y: yy + k.outerHeight() / 2 }); yy += k.outerHeight() + 8; });
      y = yy + gap; colW = Math.max(colW, w + 24);
    }
    cy.nodes().not(":parent").forEach((n) => { if (!pos.has(n.id())) pos.set(n.id(), { x: 0, y: 0 }); });
    return pos;
  }

  // One column per primitive, as an indented tree: primitive → alias → fields. Positions are node centres.
  function primTrees(gap = 60, row = 8) {
    const pos = new Map();
    let x = 0;
    for (const p of cy.nodes(".prim")) {
      let y = 0, colR = x + p.outerWidth();
      const place = (n, left) => { pos.set(n.id(), { x: left + n.outerWidth() / 2, y: y + n.outerHeight() / 2 }); y += n.outerHeight() + row; colR = Math.max(colR, left + n.outerWidth()); };
      place(p, x);
      const kidsOf = (n) => n.outgoers("node");
      const walk = (n, left) => kidsOf(n).forEach((k) => { place(k, left); walk(k, left + 24); });
      walk(p, x + p.outerWidth() / 2 + 14);
      x = colR + gap;
    }
    cy.nodes().forEach((n) => { if (!pos.has(n.id())) pos.set(n.id(), { x: 0, y: 0 }); });
    return pos;
  }

  let lastShown = new Set();
  function render({ anchor } = {}) {
    const shown = shownSet();
    const old = new Map(cy.nodes().map((n) => [n.id(), { ...n.position() }]));
    const els = elements(shown);
    const fresh = els.filter((e) => e.group === "nodes" && !old.has(e.data.id) && !e.data.parent);
    cy.batch(() => {
      cy.elements().remove();
      cy.add(els);
      const at = anchor && old.get(anchor);
      cy.nodes().forEach((n) => { const p = old.get(n.id()) ?? at; if (p && !n.isParent()) n.position({ ...p }); });
    });
    if (S.tab === "types") {
      const keep = old.size && fresh.length < cy.nodes().length;
      if (fresh.length || !keep) {
        cy.layout({ name: "cose", randomize: !keep, animate: !!keep, animationDuration: 350, nodeDimensionsIncludeLabels: true,
          nodeRepulsion: () => 9000, idealEdgeLength: () => 90, padding: 30, componentSpacing: 60 }).run();
      }
    } else {
      const pos = S.tab === "enums" ? enumGrid() : primTrees();
      cy.layout({ name: "preset", positions: (n) => pos.get(n.id()), fit: true, padding: 30 }).run();
    }
    lastShown = shown;
    if (S.selected && cy.getElementById(S.selected).nonempty()) highlight(S.selected);
    writeHash();
  }

  // ---- selection and detail panel ------------------------------------------------------------------------
  function highlight(id) {
    cy.elements().removeClass("faded hot");
    const n = cy.getElementById(id);
    if (n.empty()) return;
    cy.$(":selected").unselect();
    n.select();
    const hood = n.closedNeighborhood().add(n.children()).add(n.parent());
    cy.elements().not(hood).addClass("faded");
    n.connectedEdges().addClass("hot");
  }

  function select(id, { center = false } = {}) {
    if (!byId.has(id)) return;
    S.selected = id;
    if (!lastShown.has(id)) { S.hidden.delete(id); S.pinned.add(id); render(); }
    highlight(id);
    if (center && cy.getElementById(id).nonempty()) cy.animate({ center: { eles: cy.getElementById(id) }, zoom: Math.max(cy.zoom(), 1) }, { duration: 300 });
    detail(byId.get(id));
    writeHash();
  }

  const link = (id) => `<span class="link" data-go="${esc(id)}">${esc(byId.get(id)?.name ?? id)}</span>`;
  const at = (loc) => (loc ? `<div class="at"><code class="path">${esc(loc)}</code><button data-copy="${esc(loc)}">copy</button></div>` : "");
  const sevTag = (s) => (s ? `<span class="tag ${s}">${s}</span>` : "");

  function detail(t) {
    const fields = t.fields.map((f) => `<li class="mono"><span class="vis">${SIGIL[f.vis] ?? "~"}</span>${esc(f.name)}: ${esc(f.ty)}</li>`).join("");
    const variants = t.variants.map((v) => `<li class="mono">${esc(v.name)}${v.fields.length ? `(${esc(v.fields.map((f) => (/^\d+$/.test(f.name) ? f.ty : `${f.name}: ${f.ty}`)).join(", "))})` : ""}</li>`).join("");
    const ctors = t.ctors.map((c) => `<li class="mono"><span class="vis">${SIGIL[c.vis] ?? "~"}</span>${esc(c.name)}(${esc(c.params.map((p) => p.ty).join(", "))}) → ${esc(c.ret)}</li>`).join("");
    const holds = (out.get(t.id) ?? []).map((e) => `<li>→ ${link(e.to)} <small class="hint">${esc(e.via)}${e.label && e.label !== "=" ? ` · ${esc(e.label)}` : ""}</small></li>`).join("");
    const heldBy = (into.get(t.id) ?? []).map((e) => `<li>← ${link(e.from)} <small class="hint">${esc(e.label === "=" ? "alias" : e.label)}</small></li>`).join("");
    const fs = (findingsOf.get(t.id) ?? []).map(findingHtml).join("");
    const ss = (smellsOf.get(t.id) ?? []).map((s) => `<li><code>${esc(s.id)}</code> ${esc(s.what)} <small class="hint">${esc(s.file)}:${s.line}</small></li>`).join("");
    const hidden = neighbours(t.id).filter((n) => !lastShown.has(n)).length;
    const sec = (title, body, tag = "ul class=rows") => (body ? `<h3>${title}</h3><${tag}>${body}</${tag.split(" ")[0]}>` : "");
    $("#detail").innerHTML = `
      <h2>${esc(t.name)} ${multi ? `<span class="tag">${esc(t.crate)}</span>` : ""}<span class="tag">${esc(t.kind)}</span><span class="tag">${esc(t.vis)}</span>${sevTag(worst(t.id))}${D.diff?.[t.id] && D.diff[t.id] !== "same" ? `<span class="tag ${D.diff[t.id]}">${D.diff[t.id]}</span>` : ""}</h2>
      <div class="mono path">${esc(t.path)}${t.kind === "alias" ? ` = ${esc(t.target)}` : ""}</div>
      ${t.doc ? `<p class="doc">${esc(t.doc)}</p>` : ""}${at(t.at)}
      <div class="actions">
        <button data-act="expand" ${hidden ? "" : "disabled"}>Expand ${hidden ? `(+${hidden})` : ""}</button>
        <button data-act="focus">Focus</button>
        <label class="hint">depth <input type="range" min="1" max="4" value="${S.depth}" data-act="depth"> <span>${S.depth}</span></label>
        <button data-act="hide">Hide</button>
      </div>
      ${sec("Invariants stated in docs", t.invariants.map((i) => `<div class="inv">${esc(i)}</div>`).join(""), "div")}
      ${sec("Laws", (t.laws ?? []).map((i) => `<div class="inv">${esc(i)}</div>`).join(""), "div")}
      ${sec("Fields", fields)}${sec("Variants", variants)}${sec("Constructors", ctors)}
      ${sec("Methods", t.methods?.length ? `<li class="mono">${esc(t.methods.join(", "))}</li>` : "")}
      ${sec("Derives · impls", t.derives.length + t.impls.length ? `<li class="mono">${esc([...t.derives.map((d) => `#${d}`), ...t.impls].join("  "))}</li>` : "")}
      ${sec("Holds", holds)}${sec("Held by", heldBy)}
      ${sec("Findings", fs, "div")}${sec("Smells (leads, unconfirmed)", ss)}`;
  }

  function findingHtml(f) {
    const verdict = f.verdict ? `<span class="tag">${esc(f.verdict)}</span>` : "";
    return `<details class="${f.verdict === "veto" ? "vetoed" : ""}">
      <summary>${f.rank ? `<b>#${f.rank}</b>` : ""} ${sevTag(f.severity)} <code>${esc(f.principle)}</code> ${verdict} ${f.owner ? link(f.owner) : ""} <span class="hint">${esc(f.id)}</span></summary>
      <p>${esc(f.why)}</p>
      <h3>Evidence</h3><pre class="mono">${esc(f.evidence)}</pre>
      <h3>Fix</h3><p>${esc(f.fix?.summary)}${f.fix?.callers != null ? ` <span class="hint">· ${f.fix.callers} callers</span>` : ""}${f.fix?.breaks_api ? ` <span class="tag should">breaks API</span>` : ""}</p>
      ${f.fix?.snippet ? `<pre class="mono">${esc(f.fix.snippet)}</pre>` : ""}
      ${f.verdict_reason ? `<p class="hint">${esc(f.verdict_reason)}</p>` : ""}
      ${at(`${f.where.file}:${f.where.line}`)}
    </details>`;
  }

  function findingsPanel() {
    const box = $("#findings");
    if (D.findings.length) {
      const list = D.findings.filter((f) => S.showVetoed || live(f))
        .sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || SEV[a.severity] - SEV[b.severity]);
      const counts = Object.keys(SEV).map((s) => [s, D.findings.filter((f) => live(f) && f.severity === s).length]).filter(([, n]) => n);
      box.innerHTML = `<div class="bar"><h3 style="margin:0">Findings</h3>${counts.map(([s, n]) => `<span class="tag ${s}">${n} ${s}</span>`).join("")}
        <span class="grow"></span><label><input type="checkbox" data-act="vetoed" ${S.showVetoed ? "checked" : ""}> vetoed</label></div>
        ${list.map(findingHtml).join("")}`;
    } else if (D.smells.length) {
      const byPrinciple = group(D.smells, (s) => s.id);
      box.innerHTML = `<div class="bar"><h3 style="margin:0">Smells</h3><span class="tag">${D.smells.length} leads, unconfirmed</span></div>
        ${[...byPrinciple].sort().map(([id, xs]) => `<details><summary><code>${esc(id)}</code> <span class="hint">${xs.length}</span></summary><ul class="rows">
          ${xs.map((s) => `<li>${s.owner ? link(s.owner) : ""} ${esc(s.what)} <small class="hint">${esc(s.file)}:${s.line}</small></li>`).join("")}</ul></details>`).join("")}`;
    }
  }

  function legend() {
    const sw = (bg, border, text, dashed) => `<span><i style="background:${bg};border-color:${border};${dashed ? "border-style:dashed" : ""}"></i>${text}</span>`;
    $("#legend").innerHTML = [
      sw(C.struct, C.line, "struct"), sw(C.enum, C.line, "enum"), sw(C.alias, C.line, "alias"), sw(C.prim, C.line, "primitive"),
      sw("transparent", C.muted, "private", true),
      ...(D.findings.length ? [sw("transparent", C.blocking, "blocking"), sw("transparent", C.should, "should"), sw("transparent", C.consider, "consider")] : []),
      ...(D.smells.length ? [sw("transparent", C.smell, "smell only")] : []),
      ...(D.diff ? [sw(C.added, C.added, "added"), sw(C.changed, C.changed, "changed"), sw(C.removed, C.removed, "removed")] : []),
      ...(multi ? [`<span><i style="background:${C.should};height:3px"></i>link across crates</span>`] : []),
      "<span>◆ invariant in docs · ⚑ findings · +n hidden neighbours · A → B: A holds B · double-click: expand</span>",
    ].join("");
  }

  // ---- search ---------------------------------------------------------------------------------------------
  let matches = [], cursor = 0;
  function score(name, q) {
    const n = name.toLowerCase();
    if (n === q) return 0;
    if (n.startsWith(q)) return 1;
    if (n.includes(q)) return 2;
    let i = 0;
    for (const c of n) if (c === q[i]) i++;
    return i === q.length ? 3 : null;
  }
  function search() {
    const q = $("#search").value.trim().toLowerCase();
    matches = !q ? [] : D.types.map((t) => [t, score(t.name, q)]).filter(([, s]) => s != null)
      .sort((a, b) => a[1] - b[1] || a[0].name.length - b[0].name.length).slice(0, 12).map(([t]) => t);
    cursor = 0;
    paintMatches();
  }
  function paintMatches() {
    $("#matches").innerHTML = matches.map((t, i) => `<li class="${i === cursor ? "sel" : ""}" data-go="${esc(t.id)}">${esc(t.name)} <small>${multi ? `${esc(t.crate)} · ` : ""}${esc(t.kind)} · ${esc(t.vis)}</small></li>`).join("");
  }
  function pick(id) {
    $("#search").value = ""; matches = []; paintMatches(); $("#search").blur();
    select(id, { center: true });
  }

  // ---- hash: #focus=Order&depth=2&tab=enums ---------------------------------------------------------------
  function writeHash() {
    const p = new URLSearchParams();
    if (S.tab !== "types") p.set("tab", S.tab);
    if (S.focus) { p.set("focus", byId.get(S.focus).name); p.set("depth", S.depth); }
    if (S.selected && S.selected !== S.focus) p.set("select", byId.get(S.selected).name);
    history.replaceState(null, "", p.toString() ? `#${p}` : location.pathname + location.search);
  }
  function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const find = (name) => D.types.find((t) => t.name === name)?.id;
    if (["types", "enums", "prims"].includes(p.get("tab"))) S.tab = p.get("tab");
    if (p.get("focus") && find(p.get("focus"))) { S.focus = find(p.get("focus")); S.depth = Number(p.get("depth") ?? 1) || 1; S.selected = S.focus; }
    if (p.get("select") && find(p.get("select"))) S.selected = find(p.get("select"));
  }

  // ---- wiring ---------------------------------------------------------------------------------------------
  function reset() {
    Object.assign(S, { pinned: new Set(), hidden: new Set(), focus: null, selected: null });
    cy.elements().removeClass("faded hot");
    $("#detail").innerHTML = `<p class="hint">Click a type to see it. Double-click to expand its neighbours.</p>`;
    render();
  }
  function setTab(tab) {
    S.tab = tab;
    document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === tab));
    cy.elements().remove();
    render();
  }

  cy.on("tap", "node", (ev) => {
    const d = ev.target.data();
    if (d.type) select(d.type);
    else if (d.prim) {
      const p = D.prims.find((x) => x.prim === d.prim);
      $("#detail").innerHTML = `<h2>${esc(p.prim)} <span class="tag">primitive</span><span class="tag">${p.uses.length} uses</span></h2>
        <p class="doc">Every field that holds a bare <code>${esc(p.prim)}</code>. More than one meaning here is an S4/S5 lead.</p>
        <ul class="rows">${p.uses.map((u) => `<li class="mono">${link(u.owner)} ${esc(u.at)}${u.via ? ` <small class="hint">via ${esc(byId.get(u.via)?.name)}</small>` : ""}</li>`).join("")}</ul>`;
    }
  });
  cy.on("dbltap", "node", (ev) => {
    const id = ev.target.data("type");
    if (!id) return;
    neighbours(id).forEach((n) => { S.pinned.add(n); S.hidden.delete(n); });
    S.selected = id;
    render({ anchor: ev.target.id() });
    detail(byId.get(id));
  });
  cy.on("tap", (ev) => { if (ev.target === cy) { cy.elements().removeClass("faded hot"); cy.$(":selected").unselect(); } });

  document.addEventListener("click", (ev) => {
    const go = ev.target.closest("[data-go]");
    if (go) { ev.preventDefault(); return pick(go.dataset.go); }
    const copy = ev.target.closest("[data-copy]");
    if (copy) { navigator.clipboard?.writeText(copy.dataset.copy); copy.textContent = "copied"; setTimeout(() => (copy.textContent = "copy"), 900); return; }
    const tab = ev.target.closest("#tabs button");
    if (tab) return setTab(tab.dataset.tab);
    const act = ev.target.closest("button[data-act]")?.dataset.act;
    if (!act || !S.selected) return;
    if (act === "expand") { neighbours(S.selected).forEach((n) => { S.pinned.add(n); S.hidden.delete(n); }); render({ anchor: S.selected }); }
    if (act === "focus") { S.focus = S.selected; S.pinned = new Set(); render(); }
    if (act === "hide") { S.pinned.delete(S.selected); S.hidden.add(S.selected); if (S.focus === S.selected) S.focus = null; cy.getElementById(S.selected).remove(); S.selected = null; cy.elements().removeClass("faded hot"); }
    if (act === "hide") $("#detail").innerHTML = `<p class="hint">Hidden. Reset (Esc) brings everything back.</p>`;
    else detail(byId.get(S.selected));
  });
  document.addEventListener("input", (ev) => {
    if (ev.target.dataset.act === "depth") {
      S.depth = Number(ev.target.value);
      ev.target.nextElementSibling.textContent = S.depth;
      if (S.focus) render();
    }
    if (ev.target.dataset.act === "vetoed") { S.showVetoed = ev.target.checked; findingsPanel(); }
    if (ev.target.dataset.f) { S.f[ev.target.dataset.f] = ev.target.checked; render(); }
    if (ev.target.dataset.crate) { S.crates[ev.target.checked ? "add" : "delete"](ev.target.dataset.crate); render(); }
    if (ev.target.id === "search") search();
  });
  $("#search").addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown") { cursor = Math.min(cursor + 1, matches.length - 1); paintMatches(); ev.preventDefault(); }
    if (ev.key === "ArrowUp") { cursor = Math.max(cursor - 1, 0); paintMatches(); ev.preventDefault(); }
    if (ev.key === "Enter" && matches[cursor]) pick(matches[cursor].id);
  });
  document.addEventListener("keydown", (ev) => {
    const typing = ev.target.matches("input");
    if (ev.key === "/" && !typing) { ev.preventDefault(); $("#search").focus(); }
    if (ev.key === "Escape") {
      if (typing) { $("#search").value = ""; matches = []; paintMatches(); ev.target.blur(); } else reset();
    }
  });
  $("#fit").onclick = () => cy.fit(undefined, 30);
  $("#reset").onclick = reset;

  $("#crate").textContent = multi ? `${D.crates.length} crates · ${D.types.length} types` : `${D.crate} · ${D.types.length} types`;
  if (multi) {
    $("#crates").innerHTML = D.crates.map((c) => `<label><input type="checkbox" data-crate="${esc(c)}" checked> ${esc(c)}</label>`).join("");
  }
  readHash();
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === S.tab));
  legend();
  findingsPanel();
  render();
  if (S.selected) select(S.selected, { center: true });
  window.explorer = { state: S, cy, select, reset, setTab }; // handle for agents driving the page
})();
