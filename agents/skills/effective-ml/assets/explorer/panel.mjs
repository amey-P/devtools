// panel.mjs: the side panel (the selected type, group or primitive; the findings list) and the legend.
// Writes HTML only. Clicks come back to main.mjs through data-go (select a type or group), data-act (an
// action on the selection) and data-copy attributes.

import { SEV } from "./data.mjs";
import { FIELD, GUARD_ORDER, twinsOf } from "./channels.mjs";
import { crateNodes } from "./views/crates.mjs";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const SIGIL = { pub: "+", private: "−" };
const payload = (v) => v.fields.map((f) => (/^\d+$/.test(f.name) ? f.ty : `${f.name}: ${f.ty}`)).join(", ");
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Leads (raw smells) behind a collapsed disclosure: the lens agents' input, not the picture. */
const leads = (n, body) => `<details class="leads"><summary>Leads (${n})</summary><ul class="rows">${body}</ul></details>`;

export function createPanel(X, els) {
  const name = (id) => X.nameOf(id);
  const link = (id, label = name(id)) => `<span class="link" data-go="${esc(id)}">${esc(label)}</span>`;
  const at = (loc) => (loc ? `<div class="at"><code class="path">${esc(loc)}</code><button data-copy="${esc(loc)}">copy</button></div>` : "");
  const sevTag = (s) => (s ? `<span class="tag ${s}">${s}</span>` : "");
  const sec = (title, body, tag = "ul class=rows") => (body ? `<h3>${title}</h3><${tag}>${body}</${tag.split(" ")[0]}>` : "");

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

  /** `where`: the group path; `hidden`: neighbours not on screen; `depth`: the focus depth. */
  function showType(t, { where, hidden, depth, focused }) {
    view.leads = false; // this type's own leads are in its detail below
    findings(view.vetoed);
    const kinds = X.D.metrics?.types?.[t.id]?.fieldKinds ?? [];
    const smells = X.smellsOf.get(t.id) ?? [];
    // A field named by an S1 or S4 lead gets bold: the lead is about that field.
    const named = (f) => smells.some((s) => (s.id === "S1" || s.id === "S4") && new RegExp(`\\b${escRe(f.name)}\\b`).test(s.what));
    const fields = t.fields.map((f, i) => {
      const k = kinds[i]?.kind ?? "other";
      return `<li class="mono fld fk-${FIELD[k] ? k : "other"}${named(f) ? " named" : ""}"><span class="vis">${SIGIL[f.vis] ?? "~"}</span>${esc(f.name)}: ${esc(f.ty)}</li>`;
    }).join("");
    const variants = t.variants.map((v) => `<li class="mono">${esc(v.name)}${v.fields.length ? `(${esc(payload(v))})` : ""}</li>`).join("");
    const ctors = t.ctors.map((c) => `<li class="mono"><span class="vis">${SIGIL[c.vis] ?? "~"}</span>${esc(c.name)}(${esc(c.params.map((p) => p.ty).join(", "))}) → ${esc(c.ret)}</li>`).join("");
    const holds = (X.out.get(t.id) ?? []).map((e) => `<li>→ ${link(e.to)} <small class="hint">${esc(e.via)}${e.label && e.label !== "=" ? ` · ${esc(e.label)}` : ""}</small></li>`).join("");
    const heldBy = (X.into.get(t.id) ?? []).map((e) => `<li>← ${link(e.from)} <small class="hint">${esc(e.label === "=" ? "alias" : e.label)}</small></li>`).join("");
    const fs = (X.findingsOf.get(t.id) ?? []).map(findingHtml).join("");
    const ss = smells.map((s) => `<li><code>${esc(s.id)}</code> ${esc(s.what)} <small class="hint">${esc(s.file)}:${s.line}</small></li>`).join("");
    const diff = X.D.diff?.[t.id];
    const twins = twinsOf(X.D.metrics, t.id).map((w) => `<li>⧉ ${link(w.id)} <small class="hint">${w.jaccard == null ? "same name" : `${Math.round(w.jaccard * 100)}% fields`}</small></li>`).join("");
    els.detail.innerHTML = `
      <h2>${esc(t.name)} <span class="tag">${esc(t.kind)}</span><span class="tag">${esc(t.vis)}</span>${sevTag(X.worst(t.id))}${diff && diff !== "same" ? `<span class="tag ${diff}">${diff}</span>` : ""}</h2>
      ${where ? `<div class="crumbs">${where}</div>` : ""}
      <div class="mono path">${esc(t.path)}${t.kind === "alias" ? ` = ${esc(t.target)}` : ""}</div>
      ${t.doc ? `<p class="doc">${esc(t.doc)}</p>` : ""}${at(t.at)}
      <div class="actions">
        <button data-act="expand" ${hidden ? "" : "disabled"}>Neighbours ${hidden ? `(+${hidden})` : ""}</button>
        <button data-act="focus" class="${focused ? "on" : ""}">${focused ? "Unfocus" : "Focus"}</button>
        <label class="hint">depth <input type="range" min="1" max="4" value="${depth}" data-act="depth"> <span>${depth}</span></label>
        <button data-act="hide">Hide</button>
      </div>
      ${sec("Invariants stated in docs", t.invariants.map((i) => `<div class="inv">${esc(i)}</div>`).join(""), "div")}
      ${sec("Laws", (t.laws ?? []).map((i) => `<div class="inv">${esc(i)}</div>`).join(""), "div")}
      ${sec("Fields", fields)}${sec("Variants", variants)}${sec("Constructors", ctors)}
      ${sec("Methods", t.methods?.length ? `<li class="mono">${esc(t.methods.join(", "))}</li>` : "")}
      ${sec("Derives · impls", t.derives.length + t.impls.length ? `<li class="mono">${esc([...t.derives.map((d) => `#${d}`), ...t.impls].join("  "))}</li>` : "")}
      ${sec("Twins", twins)}${sec("Holds", holds)}${sec("Held by", heldBy)}
      ${sec("Findings", fs, "div")}${smells.length ? leads(smells.length, ss) : ""}`;
  }

  /** A crate, folder or file: what's in it, its worst types first. */
  function showGroup(tree, id, { open }) {
    const n = tree.get(id);
    const types = tree.leavesUnder(id).sort(X.rank);
    const list = types.slice(0, 60).map((t) => `<li>${link(t)} <small class="hint">${esc(X.byId.get(t).kind)}${X.liveFindings(t).length ? ` · ⚑${X.liveFindings(t).length}` : ""}</small></li>`).join("");
    const kids = n.children.filter(tree.isGroup).map((c) => `<li>${link(c, tree.get(c).label)} <small class="hint">${tree.get(c).size} types</small></li>`).join("");
    const fs = types.flatMap((t) => X.liveFindings(t)).sort((a, b) => SEV[a.severity] - SEV[b.severity]).map(findingHtml).join("");
    els.detail.innerHTML = `
      <h2>${esc(n.label)} <span class="tag">${esc(n.kind)}</span><span class="tag">${n.size} types</span>${sevTag(n.worst)}</h2>
      <div class="crumbs">${crumbs(tree, id)}</div>
      <div class="actions"><button data-act="toggle">${open ? "Close" : "Open"}</button><button data-act="only">Open only this</button></div>
      ${sec("Inside", kids)}${sec(`Types${types.length > 60 ? " (first 60)" : ""}`, list)}${sec("Findings", fs, "div")}`;
  }

  function showPrim(p) {
    els.detail.innerHTML = `<h2>${esc(p.prim)} <span class="tag">primitive</span><span class="tag">${p.uses.length} uses</span></h2>
      <p class="doc">Every field that holds a bare <code>${esc(p.prim)}</code>. More than one meaning here is an S4/S5 lead.</p>
      <ul class="rows">${p.uses.map((u) => `<li class="mono">${link(u.owner)} ${esc(u.at)}${u.via ? ` <small class="hint">via ${esc(name(u.via))}</small>` : ""}</li>`).join("")}</ul>`;
  }

  /** With nothing selected: the crate scorecard (small bars, no sentences), for every crate or for `only`. */
  function showHint(only = null) {
    view.leads = true;
    view.scope = only;
    findings(view.vetoed);
    const cr = X.D.metrics?.crates ?? {};
    const kinds = new Map(crateNodes(X.D, Infinity).nodes.map((n) => [n.crate, n.kinds]));
    const bar = (parts) => {
      const tot = parts.reduce((a, [, w]) => a + w, 0) || 1;
      return `<span class="sbar">${parts.map(([cls, w]) => `<i class="${cls}" style="width:${((100 * w) / tot).toFixed(1)}%"></i>`).join("")}</span>`;
    };
    const pct = (x) => (x == null ? "–" : `${Math.round(100 * x)}%`);
    const rows = Object.keys(cr).sort().filter((c) => !only || c === only).map((c) => {
      const v = cr[c], g = v.guardMix ?? {};
      const k = kinds.get(c) ?? [];
      return `<tr data-at="c:${esc(c)}"><td><a href="#" data-at="c:${esc(c)}">${esc(c)}</a></td>
        <td>${bar(["open", "mixed", "private", "sealed"].map((x) => [`g-${x}`, g[x] ?? 0]))}</td>
        <td>${bar(k.map((x) => [`fk-${FIELD[x.k] ? x.k : "other"}`, x.n]))}</td>
        <td class="num">${pct(v.unbranded)}</td><td class="num">${pct(v.aliased)}</td><td class="num">${v.wildcards}</td></tr>`;
    }).join("");
    // The types with the most state bits in scope: a bar each, and a hatch when an invariant is at risk.
    const m = X.D.metrics?.types ?? {};
    const inScope = (t) => !only || t.crate === only;
    const top = (X.D.types ?? []).filter((t) => inScope(t) && (m[t.id]?.tagBits ?? 0) > 0)
      .sort((a, b) => m[b.id].tagBits - m[a.id].tagBits || a.id.localeCompare(b.id)).slice(0, 5);
    const max = top.length ? m[top[0].id].tagBits : 1;
    const offenders = top.map((t) => `<tr><td>${link(t.id, t.name)}</td>
      <td><span class="sbar"><i class="g-mixed" style="width:${((100 * m[t.id].tagBits) / max).toFixed(1)}%"></i></span></td>
      <td class="num">${m[t.id].tagBits.toFixed(1)}${m[t.id].openInv ? ` <span class="hatch-mark" title="invariant at risk">▨</span>` : ""}</td></tr>`).join("");
    els.detail.innerHTML = (rows
      ? `<table class="score"><thead><tr><th>crate</th><th>guard</th><th>fields</th><th>unbr.</th><th>alias</th><th>wild</th></tr></thead><tbody>${rows}</tbody></table>`
      : "")
      + (offenders ? `<h3 class="hint">most state bits</h3><table class="score off"><tbody>${offenders}</tbody></table>` : "");
  }

  /** Breadcrumbs for a box: each group a link. */
  function crumbs(tree, id) {
    const path = [...tree.ancestors(id).reverse(), ...(tree.isGroup(id) ? [id] : [])];
    return path.map((g) => link(g, tree.get(g).label)).join(" <span class=hint>/</span> ");
  }

  // What the findings panel shows: the vetoed toggle, whether the global leads list is on (off while a type is
  // shown: its own leads are in its detail), and the crate the leads are scoped to (null: all).
  const view = { vetoed: false, leads: true, scope: null };

  /** The findings (final.json) with their counts; the raw smell leads follow, collapsed, when they are on. */
  function findings(showVetoed) {
    view.vetoed = showVetoed;
    const all = X.D.findings ?? [];
    const list = all.filter((f) => showVetoed || X.live(f)).sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || SEV[a.severity] - SEV[b.severity]);
    const counts = Object.keys(SEV).map((s) => [s, all.filter((f) => X.live(f) && f.severity === s).length]).filter(([, n]) => n);
    const head = all.length
      ? `<div class="bar"><h3 style="margin:0">Findings</h3>${counts.map(([s, n]) => `<span class="tag ${s}">${n} ${s}</span>`).join("")}
        <span class="grow"></span><label><input type="checkbox" data-act="vetoed" ${showVetoed ? "checked" : ""}> vetoed</label></div>
        ${list.map(findingHtml).join("")}`
      : "";
    els.findings.innerHTML = head + (view.leads && X.D.smells?.length ? leadsByPrinciple() : "");
  }

  /** All smell leads, grouped by principle, each row linking to its type. */
  function leadsByPrinciple() {
    const smells = X.D.smells.filter((s) => !view.scope || (s.owner && X.byId.get(s.owner)?.crate === view.scope));
    if (!smells.length) return "";
    const by = new Map();
    for (const s of smells) (by.get(s.id) ?? by.set(s.id, []).get(s.id)).push(s);
    const groups = [...by].sort().map(([id, xs]) => `<details><summary><code>${esc(id)}</code> <span class="hint">${xs.length}</span></summary><ul class="rows">
      ${xs.map((s) => `<li>${s.owner ? link(s.owner) : ""} ${esc(s.what)} <small class="hint">${esc(s.file)}:${s.line}</small></li>`).join("")}</ul></details>`);
    return `<details class="leads"><summary>Leads (${smells.length})</summary>${groups.join("")}</details>`;
  }

  /** One legend, for the composition tab: swatches and one-word labels, nothing else. */
  function legend(tab = "types") {
    if (tab === "w") {
      const sw = (cls, text) => `<span><i class="lg-sw ${cls}"></i>${text}</span>`;
      els.legend.innerHTML = `<span class="lg"><b>guard</b>${["open", "mixed", "private", "sealed"].map((g) => sw(`guard-${g}`, g)).join("")}</span>
        <span class="lg"><b>fields</b>${["branded", "prim", "alias", "bool", "option", "other"].map((k) => sw(`fk-${k}`, k)).join("")}</span>
        <span class="lg"><b>link</b>${sw("dup", "same concept")}${sw("leak", "vendor leak")}</span>
        <span class="lg"><b>link</b>${sw("twin", "twins")}</span>`;
      return;
    }
    if (tab !== "types") { els.legend.innerHTML = ""; return; }
    const row = (label, items) => `<span class="lg"><b>${label}</b>${items.join("")}</span>`;
    const sw = (cls, text) => `<span><i class="lg-sw ${cls}"></i>${text}</span>`;
    els.legend.innerHTML = [
      row("guard", GUARD_ORDER.filter((g) => g !== "neutral").map((g) => sw(`guard-${g}`, g))),
      row("fields", ["branded", "prim", "alias", "bool", "option", "other"].map((k) => sw(`fk-${k}`, k))),
      row("risk", [sw("hatch", "invariant")]),
      row("border", [sw("sev-blocking", "blocking"), sw("sev-should", "should"), sw("sev-consider", "consider")]),
      row("link", [sw("dup", "twin")]),
      row("mark", [`<span>⧉ has a twin</span>`, `<span>◆ invariant</span>`]),
      row("kind", [`<span>S struct</span>`, `<span>E enum</span>`, `<span>= alias</span>`]),
    ].join("");
  }

  return { showType, showGroup, showPrim, showHint, findings, legend, crumbs, findingHtml };
}
