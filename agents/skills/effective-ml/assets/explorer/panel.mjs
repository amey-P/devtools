const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const code = (source) => `<pre><code>${esc(source)}</code></pre>`;
const at = (loc) => loc ? `<p class="location"><code>${esc(loc)}</code></p>` : "";
const link = (id, text) => `<button class="type-link" data-go="${esc(id)}">${esc(text)}</button>`;
const sourceUnavailable = `<p class="hint">Source unavailable in this snapshot.</p>`;

export function createPanel(el, data, tree) {
  const types = new Map(data.types.map((t) => [t.id, t]));
  const outgoing = new Map(), incoming = new Map(), implementations = new Map();
  const append = (map, key, value) => {
    if (key == null) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  };
  for (const e of data.edges) { append(outgoing, e.from, e); append(incoming, e.to, e); }
  for (const i of data.impls) {
    append(implementations, i.owner, i);
    if (i.trait !== i.owner && !i.derived) append(implementations, i.trait, i);
  }
  const nameOf = (id) => types.get(id)?.path ?? tree.pathOf(id);
  const render = (html) => { el.innerHTML = html; el.scrollTop = 0; };

  function showType(t) {
    const impls = (implementations.get(t.id) ?? []).slice().sort((a, b) => Number(!!a.traitName) - Number(!!b.traitName)
      || a.label.localeCompare(b.label) || (a.at ?? "").localeCompare(b.at ?? ""));
    const derived = [...new Set(impls.filter((i) => i.derived).map((i) => i.traitName).filter(Boolean))].sort();
    const blocks = impls.filter((i) => !i.derived).map((i) => `<details>
      <summary><code>${esc(i.label)}</code></summary>
      ${at(i.at)}${i.source ? code(i.source) : sourceUnavailable}
    </details>`).join("");
    const relations = (edges, other) => edges.map((e) => `<li>${link(e[other], nameOf(e[other]))}<small>${esc(e.label)}</small></li>`).join("");
    const out = relations(outgoing.get(t.id) ?? [], "to"), into = relations(incoming.get(t.id) ?? [], "from");
    render(`<h1>${esc(t.name)}</h1><p class="hint type-path"><code>${esc(t.path)}</code></p>
      <h2>Definition</h2>${at(t.at)}${t.source ? "" : sourceUnavailable}${code(t.source ?? t.signature)}
      <h2>Implementations</h2>${blocks || `<p class="hint">No explicit impl blocks in this map.</p>`}
      ${derived.length ? `<p class="derived"><strong>Derived</strong> <code>${esc(derived.join(", "))}</code></p>` : ""}
      ${out ? `<h2>Outgoing relationships</h2><ul>${out}</ul>` : ""}
      ${into ? `<h2>Incoming relationships</h2><ul>${into}</ul>` : ""}`);
  }

  function showGroup(id) {
    const group = tree.get(id);
    const items = tree.leavesUnder(id).map((t) => `<li>${link(t, nameOf(t))}</li>`).join("");
    render(`<h1>${esc(group.label)}</h1><p class="hint">${group.size} ${group.size === 1 ? "type" : "types"}</p><ul>${items}</ul>`);
  }

  return {
    show(id) { if (types.has(id)) showType(types.get(id)); else if (tree.isGroup(id)) showGroup(id); else this.hint(); },
    hint() { render(`<p class="hint">Select a type to see its definition and impl blocks. Open a group to see the types inside.</p>`); },
  };
}