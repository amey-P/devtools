// search.mjs: fuzzy find over types and groups (crates, folders, files). `/` focuses it; arrows move;
// Enter picks; picking reveals the box and centres it.

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** 0 exact, 1 prefix, 2 substring, 3 subsequence, null no match. */
export function score(name, q) {
  const n = name.toLowerCase();
  if (n === q) return 0;
  if (n.startsWith(q)) return 1;
  if (n.includes(q)) return 2;
  let i = 0;
  for (const c of n) if (c === q[i]) i++;
  return i === q.length ? 3 : null;
}

/** `entries()` → [{id, name, hint}] for the current tree; `pick(id)` acts on a choice. */
export function createSearch(input, list, { entries, pick }) {
  let matches = [], cursor = 0;
  const paint = () => {
    list.innerHTML = matches.map((m, i) => `<li class="${i === cursor ? "sel" : ""}" data-pick="${esc(m.id)}">${esc(m.name)} <small>${esc(m.hint)}</small></li>`).join("");
  };
  const clear = () => { input.value = ""; matches = []; paint(); input.blur(); };
  const choose = (id) => { clear(); pick(id); };
  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();
    matches = !q ? [] : entries().map((e) => [e, score(e.name, q)]).filter(([, s]) => s != null)
      .sort((a, b) => a[1] - b[1] || a[0].name.length - b[0].name.length).slice(0, 14).map(([e]) => e);
    cursor = 0;
    paint();
  });
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "ArrowDown") { cursor = Math.min(cursor + 1, matches.length - 1); paint(); ev.preventDefault(); }
    if (ev.key === "ArrowUp") { cursor = Math.max(cursor - 1, 0); paint(); ev.preventDefault(); }
    if (ev.key === "Enter" && matches[cursor]) choose(matches[cursor].id);
    if (ev.key === "Escape") { clear(); ev.stopPropagation(); }
  });
  list.addEventListener("mousedown", (ev) => {
    const li = ev.target.closest("[data-pick]");
    if (li) { ev.preventDefault(); choose(li.dataset.pick); }
  });
  return { focus: () => input.focus(), clear };
}
