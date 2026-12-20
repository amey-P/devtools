// panel.mjs: the side panel (the selected type, group or primitive; the findings list) and the legend.
// Writes HTML only. Clicks come back to main.mjs through data-go (select a type or group), data-act (an
// action on the selection) and data-copy attributes.

import { SEV } from "./data.mjs";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const SIGIL = { pub: "+", private: "−" };
const payload = (v) => v.fields.map((f) => (/^\d+$/.test(f.name) ? f.ty : `${f.name}: ${f.ty}`)).join(", ");
const HINT = `<p class="hint">Click a box to see it: a closed group opens, a type shows its fields. Double-click a type to bring in its neighbours.</p>`;

export function createPanel(X, els) {
  const name = (id) => X.byId.get(id)?.name ?? id;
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
    const fields = t.fields.map((f) => `<li class="mono"><span class="vis">${SIGIL[f.vis] ?? "~"}</span>${esc(f.name)}: ${esc(f.ty)}</li>`).join("");
    const variants = t.variants.map((v) => `<li class="mono">${esc(v.name)}${v.fields.length ? `(${esc(payload(v))})` : ""}</li>`).join("");
    const ctors = t.ctors.map((c) => `<li class="mono"><span class="vis">${SIGIL[c.vis] ?? "~"}</span>${esc(c.name)}(${esc(c.params.map((p) => p.ty).join(", "))}) → ${esc(c.ret)}</li>`).join("");
    const holds = (X.out.get(t.id) ?? []).map((e) => `<li>→ ${link(e.to)} <small class="hint">${esc(e.via)}${e.label && e.label !== "=" ? ` · ${esc(e.label)}` : ""}</small></li>`).join("");
    const heldBy = (X.into.get(t.id) ?? []).map((e) => `<li>← ${link(e.from)} <small class="hint">${esc(e.label === "=" ? "alias" : e.label)}</small></li>`).join("");
    const fs = (X.findingsOf.get(t.id) ?? []).map(findingHtml).join("");
    const ss = (X.smellsOf.get(t.id) ?? []).map((s) => `<li><code>${esc(s.id)}</code> ${esc(s.what)} <small class="hint">${esc(s.file)}:${s.line}</small></li>`).join("");
    const diff = X.D.diff?.[t.id];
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
      ${sec("Holds", holds)}${sec("Held by", heldBy)}
      ${sec("Findings", fs, "div")}${sec("Smells (leads, unconfirmed)", ss)}`;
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

  const showHint = (text) => { els.detail.innerHTML = text ? `<p class="hint">${esc(text)}</p>` : HINT; };

  /** Breadcrumbs for a box: each group a link. */
  function crumbs(tree, id) {
    const path = [...tree.ancestors(id).reverse(), ...(tree.isGroup(id) ? [id] : [])];
    return path.map((g) => link(g, tree.get(g).label)).join(" <span class=hint>/</span> ");
  }

  function findings(showVetoed) {
    const all = X.D.findings ?? [];
    if (all.length) {
      const list = all.filter((f) => showVetoed || X.live(f)).sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || SEV[a.severity] - SEV[b.severity]);
      const counts = Object.keys(SEV).map((s) => [s, all.filter((f) => X.live(f) && f.severity === s).length]).filter(([, n]) => n);
      els.findings.innerHTML = `<div class="bar"><h3 style="margin:0">Findings</h3>${counts.map(([s, n]) => `<span class="tag ${s}">${n} ${s}</span>`).join("")}
        <span class="grow"></span><label><input type="checkbox" data-act="vetoed" ${showVetoed ? "checked" : ""}> vetoed</label></div>
        ${list.map(findingHtml).join("")}`;
    } else if (X.D.smells?.length) {
      const by = new Map();
      for (const s of X.D.smells) (by.get(s.id) ?? by.set(s.id, []).get(s.id)).push(s);
      els.findings.innerHTML = `<div class="bar"><h3 style="margin:0">Smells</h3><span class="tag">${X.D.smells.length} leads, unconfirmed</span></div>
        ${[...by].sort().map(([id, xs]) => `<details><summary><code>${esc(id)}</code> <span class="hint">${xs.length}</span></summary><ul class="rows">
          ${xs.map((s) => `<li>${s.owner ? link(s.owner) : ""} ${esc(s.what)} <small class="hint">${esc(s.file)}:${s.line}</small></li>`).join("")}</ul></details>`).join("")}`;
    }
  }

  function legend() {
    const sw = (cls, text) => `<span><i class="sw ${cls}"></i>${text}</span>`;
    els.legend.innerHTML = [
      sw("crate", "crate"), sw("folder", "folder"), sw("file", "file"),
      sw("struct", "struct"), sw("enum", "enum"), sw("alias", "alias"), sw("private", "private"),
      ...(X.D.findings?.length ? [sw("sev-blocking", "blocking"), sw("sev-should", "should"), sw("sev-consider", "consider")] : []),
      ...(X.D.smells?.length ? [sw("smell", "smell only")] : []),
      ...(X.D.diff ? [sw("added", "added"), sw("changed", "changed"), sw("removed", "removed")] : []),
      ...(X.multi ? [sw("cross", "link across crates")] : []),
      "<span class=hint>▸ closed · ◆ invariant in docs · ⚑ findings · ← n: hub, links show on hover · ×n merged links · A → B: A holds B</span>",
    ].join("");
  }

  return { showType, showGroup, showPrim, showHint, findings, legend, crumbs, findingHtml };
}
