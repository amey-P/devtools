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

export function createSearch(input, list, { entries, pick }) {
  let matches = [], cursor = 0;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-expanded", "false");
  input.setAttribute("aria-controls", list.id);
  list.setAttribute("role", "listbox");
  const paint = () => {
    list.innerHTML = matches.map((m, i) => `<li role="option" id="match-${i}" aria-selected="${i === cursor}" class="${i === cursor ? "sel" : ""}" data-pick="${esc(m.id)}">${esc(m.name)} <small>${esc(m.hint)}</small></li>`).join("");
    input.setAttribute("aria-expanded", String(matches.length > 0));
    if (matches.length) input.setAttribute("aria-activedescendant", `match-${cursor}`);
    else input.removeAttribute("aria-activedescendant");
  };
  const clear = () => { input.value = ""; matches = []; paint(); input.blur(); };
  const choose = (id) => { clear(); pick(id); };
  input.addEventListener("input", () => {
    const q = input.value.trim().toLowerCase();
    matches = !q ? [] : entries.map((e) => [e, Math.min(score(e.name, q) ?? Infinity, score(e.hint, q) ?? Infinity)]).filter(([, s]) => Number.isFinite(s))
      .sort((a, b) => a[1] - b[1] || a[0].name.length - b[0].name.length).slice(0, 14).map(([e]) => e);
    cursor = 0;
    paint();
  });
  input.addEventListener("keydown", (ev) => {
    if (matches.length && (ev.key === "ArrowDown" || ev.key === "ArrowUp")) {
      cursor = Math.max(0, Math.min(matches.length - 1, cursor + (ev.key === "ArrowDown" ? 1 : -1)));
      paint();
      list.children[cursor]?.scrollIntoView({ block: "nearest" });
      ev.preventDefault();
    }
    if (ev.key === "Enter" && matches[cursor]) choose(matches[cursor].id);
    if (ev.key === "Escape") { clear(); ev.stopPropagation(); }
  });
  list.addEventListener("mousedown", (ev) => ev.preventDefault());
  list.addEventListener("click", (ev) => {
    const li = ev.target.closest("[data-pick]");
    if (li) choose(li.dataset.pick);
  });
  input.addEventListener("blur", () => { matches = []; paint(); });
  return { focus: () => { input.focus(); input.select(); } };
}
