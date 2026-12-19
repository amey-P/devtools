// Peruse in the browser: the review inbox and one review, talking to bin/serve.mjs.
// Notes live in this browser (localStorage, per review) until they're sent or the review is decided; the server
// turns them into the same markdown the Herdr pane sends (feedback.js), so the agent can't tell the two apart.
/* global marked */
"use strict";

const $app = document.getElementById("app");
const $actions = document.getElementById("actions");
const $crumb = document.getElementById("crumb");

const KIND = { plan: "Implementation plan", doc: "For you to read", file: "File", reply: "Agent reply", ask: "Review request", choice: "Decision" };
/** A state's rail: it waits on you, it's settled, changes went back, or it's closed (the pane's inbox does the same). */
const RAIL = { pending: "needs", draft: "needs", open: "needs", approved: "ok", answered: "ok", sent: "ok", read: "ok", changes: "changes", clarify: "changes" };
const STATE = {
  pending: "Needs a decision", draft: "Unsent notes", open: "To read", approved: "Approved", changes: "Changes requested",
  answered: "Answered", clarify: "Sent back to explain", sent: "Notes sent", read: "Read", dismissed: "Dismissed", replaced: "Replaced by a newer version",
  interrupted: "The agent stopped waiting",
};
const TYPE = { comment: "Comment", delete: "Delete", replace: "Replace", general: "General", choice: "Decision" };

// ---- helpers ------------------------------------------------------------------------------------------------

/** Builds an element: h("div", {class: "x", onclick: f}, child, "text", [more]). */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v == null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat(Infinity)) if (k != null && k !== false) el.append(k instanceof Node ? k : String(k));
  return el;
}

async function api(method, path, body) {
  const r = await fetch(path, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  let j = null;
  try { j = await r.json(); } catch {}
  if (!r.ok) { const e = new Error(j?.error ?? `HTTP ${r.status}`); e.status = r.status; throw e; }
  return j;
}

function ago(ms) {
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const whoParts = (p) => [p?.name || p?.app || "agent", p?.space_name, p?.tab_name && (/^tab\b/i.test(p.tab_name) ? p.tab_name : `tab ${p.tab_name}`)].filter(Boolean);
const who = (p) => whoParts(p).join(" · ");
/** Metadata units stay whole when wrapping; the separator leads the next unit so it never dangles at line end. */
const metaUnits = (parts) => parts.filter(Boolean).map((part, i) => {
  const wrap = typeof part === "object";
  const text = wrap ? part.text : String(part);
  if (wrap) return h("span", { class: "meta-item meta-path" },
    i ? h("span", { class: "meta-sep" }, " · ") : null,
    h("span", { class: "meta-path-text" }, text));
  return h("span", { class: "meta-item" }, i ? ` · ${text}` : text);
});

// --- choice hydration helpers (pure; exercised by web-ui.test.mjs) ---
/** Same clip as feedback.js: one line, ellipsis past n. */
function clipText(s, n = 70) {
  const one = String(s ?? "").replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
}

/** Picked labels by choice question from stored feedback/sent markdown (`## N. Decision: "…"` + `**Picked:** …`). */
function parseChoicePicks(md) {
  const out = new Map();
  if (typeof md !== "string" || !md) return out;
  let question = null;
  for (const line of md.split(/\r?\n/)) {
    const h = /^##\s+\d+\.\s+Decision:\s+"(.*)"\s*$/.exec(line);
    if (h) { question = h[1]; continue; }
    if (question === null) continue;
    const p = /^\*\*Picked:\*\*\s*(.+?)\s*$/.exec(line);
    if (p) {
      out.set(question, p[1].split(/\s*,\s*/).map((x) => x.trim()).filter(Boolean));
      question = null;
    }
  }
  return out;
}

/** The recorded picks for `question` from stored markdown sources, in source order. */
function choicePickFromMarkdown(question, sources) {
  const norm = clipText(question, 100000);
  const key = clipText(question, 90);
  for (const source of sources ?? []) {
    const map = parseChoicePicks(source);
    if (!map.size) continue;
    if (map.has(norm)) return [...map.get(norm)];
    if (map.has(key)) return [...map.get(key)];
    for (const [k, v] of map) if (k.endsWith("…") && key.startsWith(k.slice(0, -1))) return [...v];
  }
  return [];
}
// --- end choice hydration helpers ---

// ---- untrusted content --------------------------------------------------------------------------------------
// Agent text becomes HTML through marked, then only known-safe elements and attributes are kept. (The page's CSP
// already forbids inline and outside scripts; this keeps out styles, forms, frames and javascript: links too.)

const TAGS = new Set(("a abbr b blockquote br caption code col colgroup dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 "
  + "hr i img input ins kbd li mark ol p pre q s samp small span strong sub summary sup table tbody td tfoot th thead tr u ul").split(" "));
const DROP = new Set("script style iframe frame frameset object embed form textarea select button link meta base svg math template noscript".split(" "));
const ATTRS = new Set(["href", "src", "alt", "title", "colspan", "rowspan", "align", "start", "type", "checked", "disabled", "open", "class"]);
const EXTERNAL_LINK = /^(https?:|mailto:|#)/i;

function safeUrl(v, img) {
  const s = v.trim();
  if (/^(https?:|mailto:|#)/i.test(s)) return true;
  if (img && /^data:image\/(png|gif|jpe?g|webp);/i.test(s)) return true;
  return !/^[a-z][\w+.-]*:/i.test(s) && !s.startsWith("//");
}

function clean(node) {
  for (const el of [...node.childNodes]) {
    if (el.nodeType === Node.COMMENT_NODE) { el.remove(); continue; }
    if (el.nodeType !== Node.ELEMENT_NODE) continue;
    const tag = el.tagName.toLowerCase();
    if (DROP.has(tag)) { el.remove(); continue; }
    if (!TAGS.has(tag)) { clean(el); el.replaceWith(...el.childNodes); continue; }
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      const ok = ATTRS.has(n) && (n !== "href" && n !== "src" ? true : safeUrl(a.value, tag === "img"))
        && (tag !== "input" || n !== "type" || a.value === "checkbox") && (n !== "class" || /^[\w\s-]*$/.test(a.value));
      if (!ok) el.removeAttribute(a.name);
    }
    if (tag === "input") { if (el.getAttribute("type") !== "checkbox") { el.remove(); continue; } el.setAttribute("disabled", ""); }
    if (tag === "a") {
      const href = el.getAttribute("href");
      if (href == null || !EXTERNAL_LINK.test(href.trim())) {
        // Local/relative links have no browser route; keep the words as identified inert text instead of a JSON 404 tab.
        const span = document.createElement("span");
        span.setAttribute("title", "Local link (not followed in the browser; open in Herdr)");
        const cls = el.getAttribute("class");
        span.setAttribute("class", cls ? `${cls} local-link` : "local-link");
        span.append(...el.childNodes);
        el.replaceWith(span);
        clean(span);
        continue;
      }
      el.setAttribute("target", "_blank");
      el.setAttribute("rel", "noopener noreferrer");
    }
    clean(el);
  }
  return node;
}

function wrapTables(root) {
  for (const table of [...root.querySelectorAll("table")]) {
    const wrap = document.createElement("div");
    wrap.className = "table-wrap";
    table.replaceWith(wrap);
    wrap.append(table);
  }
  return root;
}

function fragment(html) {
  const t = document.createElement("template");
  t.innerHTML = html;
  return wrapTables(clean(t.content));
}
const md = (src) => fragment(marked.parse(src, { gfm: true, breaks: false }));

// ---- routing ------------------------------------------------------------------------------------------------

let timer = null;
let view = null;

function go(path) { history.pushState(null, "", path); route(); }
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-nav]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  go(a.getAttribute("href"));
});
addEventListener("popstate", () => route());

function route() {
  clearInterval(timer);
  timer = null;
  $actions.hidden = true;
  $actions.replaceChildren();
  syncActionsHeight();
  const m = /^\/r\/([\w-]+)$/.exec(location.pathname);
  if (m) openReview(m[1]); else openInbox();
}

// ---- inbox --------------------------------------------------------------------------------------------------

async function openInbox() {
  view = "inbox";
  document.title = "Peruse";
  $crumb.textContent = "Reviews";
  const draw = async () => {
    let list;
    try { list = (await api("GET", "/api/reviews")).reviews; }
    catch (e) { $app.replaceChildren(h("div", { class: "banner error", role: "alert" }, `Can't reach Peruse: ${e.message}`)); return; }
    if (view !== "inbox") return;
    const row = (r) => h("a", { class: `row st-${RAIL[r.state] ?? "closed"}`, href: `/r/${r.id}`, "data-nav": true },
      h("div", { class: "what" },
        h("div", { class: "kind" }, KIND[r.kind] ?? r.kind, r.version > 1 ? ` · v${r.version}` : ""),
        h("div", { class: "title" }, r.title || "Untitled"),
        h("div", { class: "meta" }, metaUnits([...whoParts(r.parent), ago(r.at)]))),
      h("span", { class: "tag" }, STATE[r.state] ?? r.state));
    const now = Date.now();
    const WEEK = 7 * 86400e3;
    const needs = list.filter((r) => r.needsYou)
      .sort((a, b) => (a.state === "pending") === (b.state === "pending") ? (a.created ?? a.at) - (b.created ?? b.at) : a.state === "pending" ? -1 : 1);
    const rest = list.filter((r) => !r.needsYou && now - r.at < WEEK).sort((a, b) => b.at - a.at).slice(0, 50);
    $app.replaceChildren(...[
      h("div", { class: "group" }, "Needs you"),
      needs.length ? needs.map(row) : h("p", { class: "empty" },
        h("span", { class: "empty-title" }, "Nothing waiting on you."),
        h("span", { class: "empty-hint" }, "Plans, documents, and questions from your agents wait here.")),
      rest.length ? [h("div", { class: "group" }, "Resolved · last 7 days"), rest.map(row)] : null].flat(2).filter(Boolean));
  };
  await draw();
  timer = setInterval(() => { if (!document.hidden) draw(); }, 4000);
}

// ---- one review ---------------------------------------------------------------------------------------------

/** Everything about the open review. */
let S = null;

const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

async function openReview(id) {
  view = `review:${id}`;
  S = null;
  let data;
  try { data = await api("GET", `/api/reviews/${id}`); }
  catch (e) {
    const msg = e.status === 404 ? "No such review: it may have been cleaned up." : e.message;
    document.title = "Peruse";
    $crumb.textContent = "Reviews";
    $app.className = "";
    $app.replaceChildren(h("div", { class: "banner error", role: "alert" },
      h("div", { class: "confirm" }, msg),
      h("div", { class: "hint" }, h("a", { href: "/", "data-nav": true }, "All reviews"))));
    return;
  }
  const key = `peruse:${id}`;
  const saved = store.get(key);
  S = {
    id, key, data, editing: null, open: null, busy: false, error: null, msg: null, mine: false, revealResult: false,
    anns: Array.isArray(saved?.anns) ? saved.anns : Array.isArray(data.draft) ? data.draft : [],
    choice: null,
    seen: new Set(), // notes already drawn: only new ones play their entrance
  };
  if (data.request.kind === "choice") S.choice = initChoice(data.request.questions ?? [], saved?.choice, data.draft?.choice);
  S.anns.forEach((a) => S.seen.add(a.id));
  S.seq = S.anns.reduce((m, a) => Math.max(m, Number(String(a.id).replace(/^\D+/, "")) || 0), S.anns.length);
  document.title = `${data.request.title} · Peruse`;
  $crumb.textContent = data.request.title;
  render();
  timer = setInterval(poll, 2000);
}

const save = () => store.set(S.key, { anns: S.anns, choice: S.choice && { picks: S.choice.picks.map((p) => [...p]), other: S.choice.other, otherOn: S.choice.otherOn, notes: S.choice.notes, unclear: S.choice.unclear } });

async function poll() {
  if (!S || document.hidden || S.busy) return;
  let st;
  try { st = await api("GET", `/api/reviews/${S.id}/state`); } catch { return; }
  if (st.state === S.data.review.state) return;
  await reload();
  if (!S.mine && !isOpen()) S.msg = S.data.review.state === "replaced" ? "A newer version of this review replaced it." : "Decided in Herdr.";
  render();
}

async function reload() {
  try { S.data = await api("GET", `/api/reviews/${S.id}`); } catch {}
}

const req = () => S.data.request;
/** Can the person still act on it? Send-mode reviews stay open for more rounds until marked read. */
const isOpen = () => {
  const st = S.data.review.state;
  return req().mode === "send" ? !S.data.decision && st !== "replaced" && st !== "interrupted" : st === "pending";
};

function render() {
  const r = req();
  const open = isOpen();
  const unsent = open && r.mode === "send" && S.anns.length > 0;
  const stateText = unsent ? STATE.draft : STATE[S.data.review.state] ?? S.data.review.state;
  $app.className = open ? "" : "readonly";
  const head = [
    h("div", { class: "kind" }, KIND[r.kind] ?? r.kind, r.version > 1 ? ` · v${r.version}` : ""),
    h("h1", { class: "doc-title" }, r.title),
    h("div", { class: "sub" }, metaUnits([...whoParts(r.parent), r.file && { text: r.file }, ago(r.created), stateText])),
  ];
  const banners = [
    S.error && h("div", { class: "banner error", role: "alert" }, S.error),
    // The result card is the confirmation on a closed review; keep the transient message for open send-mode rounds.
    open && S.msg && h("div", { class: "banner" }, S.msg),
    !open && resultCard(),
  ];
  $app.replaceChildren(...[...head, ...banners, ...(r.kind === "choice" ? renderChoice(open) : renderDoc(open))].filter(Boolean));
  renderActions(open);
  if (S.revealResult) {
    S.revealResult = false;
    $app.querySelector('.banner[role="status"]')?.scrollIntoView({ block: "center" });
  }
}

function confirmationText() {
  const st = S.data.review.state;
  return ({
    approved: "Approved: the agent carries on.",
    changes: "Sent back with your notes.",
    answered: "Answers sent.",
    clarify: "Sent back: the agent explains the options in a document, and you pick there.",
    read: "Marked as read.",
    dismissed: "Dismissed.",
    replaced: "A newer version of this review replaced it.",
    interrupted: "The agent stopped waiting.",
  })[st] ?? STATE[st] ?? "Closed";
}

function resultCard() {
  const d = S.data.decision;
  const sent = S.data.sent;
  const notes = d?.notes && typeof d.notes === "object" ? d.notes : {};
  const asks = d?.decision === "clarify" && d.asks && typeof d.asks === "object" ? d.asks : null;
  const text = d?.decision === "answer"
    ? Object.entries(d.answers ?? {}).map(([q, a]) => `${q}\n→ ${a}${notes[q] ? `\nNote: ${notes[q]}` : ""}`).join("\n\n")
    : asks ? Object.entries(asks).map(([q, a]) => `${q}\n? ${a}`).join("\n\n")
    : d?.feedback || d?.notes || (!d && sent?.md) || "";
  const st = RAIL[S.data.review.state];
  return h("div", { class: st === "ok" ? "banner done" : "banner", role: "status" },
    h("div", { class: "confirm" }, confirmationText()),
    text ? h("div", { class: "result" }, text) : null);
}

// ---- documents and plans --------------------------------------------------------------------------------------

/** A short, plain quote of a block for accessible names (the block index stays the stable data handle). */
function blkSnippet(src, max = 60) {
  const t = String(src ?? "").replace(/\s+/g, " ").replace(/^[#>*\-\s]+/, "").trim();
  if (!t) return "this block";
  return t.length > max ? `${t.slice(0, max).trim()}…` : t;
}

function blockContent(b) {
  if (b.kind === "choice") return null;
  if (S.data.html) return b.markdown ? md(b.markdown) : fragment(b.html ?? b.src);
  return md(b.src);
}

function renderDoc(open) {
  const out = S.data.blocks.map((b, i) => {
    const notes = S.anns.filter((a) => a.block === i && a.type !== "choice");
    // One colour per block, by what will happen to it: removed, rewritten, or talked about.
    const k = notes.some((a) => a.type === "delete") ? "k-delete" : notes.some((a) => a.type === "replace") ? "k-replace" : notes.length ? "k-comment" : "";
    const snip = blkSnippet(b.src);
    const actionable = open && b.kind !== "choice";
    const el = h("div", Object.assign({
      class: ["block", S.open === i && "open", notes.length && "noted", k, k === "k-delete" && "deleted",
        b.level ? `indent-${Math.min(b.level, 4)}` : ""].filter(Boolean).join(" "),
      onclick: (e) => {
        if (!open || e.target.closest("button, a, textarea, input, .editor, .note")) return;
        S.open = S.open === i ? null : i;
        render();
      },
    }, actionable ? {
      tabindex: "0",
      role: "group",
      "aria-label": `Block ${i + 1}: ${snip}`,
      onkeydown: (e) => {
        if (!open || e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          S.open = S.open === i ? null : i;
          render();
          $app.querySelectorAll(".block")[i]?.focus();
        }
      },
    } : {}),
    b.kind === "choice" ? choiceBlock(b, i, open) : h("div", { class: "content" }, blockContent(b)),
    open && b.kind !== "choice" ? h("div", { class: "tools", role: "toolbar", "aria-label": `Actions for: ${snip}` },
      h("button", { class: "t-comment", "aria-label": `Comment on: ${snip}`, onclick: () => edit(i, "comment") }, "Comment"),
      h("button", { class: "t-delete", "aria-label": `Delete: ${snip}`, onclick: () => edit(i, "delete") }, "Delete"),
      h("button", { class: "t-replace", "aria-label": `Replace: ${snip}`, onclick: () => edit(i, "replace") }, "Replace")) : null,
    notes.map((a) => noteCard(a, open)),
    S.editing && S.editing.block === i ? editor() : null);
    return el;
  });
  const general = S.anns.filter((a) => a.block === null || a.block === undefined);
  out.push(h("div", { class: "general" },
    general.length || open ? h("div", { class: "group" }, req().kind === "plan" ? "On the whole plan" : "On the whole document") : null,
    general.map((a) => noteCard(a, open)),
    S.editing && S.editing.block === null ? editor()
      : open ? h("button", { class: "outline", onclick: () => edit(null, "general") }, req().kind === "plan" ? "Add a note on the whole plan" : "Add a general note") : null));
  return out;
}

function choiceTick() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("class", "tick");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M3.5 8.5l3 3 6-7");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("stroke-width", "1.8");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}

function choiceBlock(b, i, open) {
  const ann = S.anns.find((a) => a.type === "choice" && a.block === i);
  const picked = new Set(ann ? ann.picked ?? [] : choicePickFromMarkdown(b.question, [S.data.decision?.feedback, S.data.decision?.notes, S.data.sent?.md]));
  return h("div", { class: picked.size ? "choice answered" : "choice" },
    h("div", { class: "q" }, b.question, h("span", { class: "kind" }, b.multi ? "  · pick any" : "  · pick one")),
    h("div", { class: "chips" }, b.options.map((o) => {
      const on = picked.has(o.label);
      return h("button", {
        class: on ? "chip on" : "chip", disabled: !open, "aria-pressed": on ? "true" : "false",
        onclick: () => pick(i, o.label),
      }, choiceTick(), h("span", { class: "chip-body" }, o.label, o.description ? h("span", { class: "d" }, o.description) : null));
    })));
}

function pick(i, label) {
  S.msg = null;
  const b = S.data.blocks[i];
  const prev = S.anns.find((a) => a.type === "choice" && a.block === i);
  const had = new Set(prev?.picked ?? []);
  if (b.multi) { if (had.has(label)) had.delete(label); else had.add(label); }
  else { const again = had.has(label); had.clear(); if (!again) had.add(label); }
  const picked = b.options.map((o) => o.label).filter((l) => had.has(l));
  if (!picked.length) S.anns = S.anns.filter((a) => a !== prev);
  else if (prev) S.anns = S.anns.map((a) => (a === prev ? { ...a, picked, text: picked.join(", "), quote: b.src } : a));
  else S.anns.push({ id: `w${++S.seq}`, block: i, type: "choice", quote: b.src, question: b.question, picked, text: picked.join(", "), created: Date.now() });
  save();
  render();
}

function noteCard(a, open) {
  const fresh = !S.seen.has(a.id);
  S.seen.add(a.id);
  return h("div", { class: `note k-${a.type}${fresh ? " enter" : ""}` },
    h("div", { class: "head" }, h("span", { class: "grow" }, TYPE[a.type] ?? a.type),
      open ? [h("button", { class: "small", onclick: () => edit(a.block ?? null, a.type, a) }, "Edit"),
        h("button", { class: "small", onclick: () => remove(a.id) }, "Remove")] : null),
    a.text?.trim() ? h("div", { class: "body" }, a.text) : null);
}

function editorDirty(e) {
  if (!e) return false;
  const text = String(e.text ?? "");
  const original = String(e.original ?? "");
  if (text === original) return false;
  if (!text.trim() && !original.trim()) return false;
  return true;
}

/** Opens the editor focused without scrolling it behind the fixed action bar. */
function focusEditor() {
  const ta = document.querySelector(".editor textarea");
  ta?.focus({ preventScroll: true });
  revealEditor(document.querySelector(".editor"));
}

function revealEditor(el) {
  if (!el) return;
  const actions = $actions.hidden ? null : $actions.getBoundingClientRect();
  const limit = actions && actions.height > 0 ? actions.top - 8 : window.innerHeight - 8;
  const rect = el.getBoundingClientRect();
  const overlap = rect.bottom - limit;
  if (overlap <= 0.5) return;
  const step = Math.min(overlap, Math.max(0, rect.top));
  if (step > 0) window.scrollBy(0, step);
}

function edit(block, type, ann = null) {
  if (S.editing && editorDirty(S.editing)) {
    S.editing.warn = "Save or cancel this note first.";
    S.open = S.editing.block;
    render();
    focusEditor();
    return;
  }
  const b = block === null ? null : S.data.blocks[block];
  const text = ann?.text ?? (type === "replace" && b ? b.src : "");
  S.editing = { block, type, ann: ann?.id ?? null, quote: ann?.quote ?? b?.src ?? "", text, original: text, fresh: true, warn: null };
  S.open = block;
  render();
  focusEditor();
}

function editor() {
  const e = S.editing;
  const ph = e.type === "delete" ? "Why delete it? (optional)" : e.type === "replace" ? "What it should say instead"
    : e.type === "general" ? (req().kind === "plan" ? "Feedback on the plan as a whole" : "Your note") : "Your comment";
  const problem = () => {
    if (e.type === "delete") return "";
    if (!e.text.trim()) return e.type === "replace" ? "Write what the block should say instead." : e.type === "general" ? "Write a note to add it." : "Write a comment to add it.";
    if (e.type === "replace" && e.text.trim() === e.quote.trim()) return "Change the text to replace the block.";
    return "";
  };
  const hint = h("div", { class: "hint", role: "status", "aria-live": "polite" }, e.warn || problem());
  const addBtn = h("button", { class: "primary", disabled: !!problem(), onclick: () => attempt() }, e.ann ? "Save" : "Add note");
  function attempt() {
    const p = problem();
    if (p) { hint.textContent = p; hint.classList.add("error"); return; }
    saveEdit();
  }
  const ta = h("textarea", { placeholder: `${ph}…`, value: e.text,
    oninput: (ev) => { e.text = ev.target.value; e.warn = null; const p = problem(); addBtn.disabled = !!p; hint.textContent = p; hint.classList.remove("error"); },
    onkeydown: (ev) => { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); attempt(); } if (ev.key === "Escape") cancelEdit(); } });
  const cls = `editor k-${e.type}${e.fresh ? " enter" : ""}`;
  e.fresh = false; // the entrance plays once, not on every redraw
  return h("div", { class: cls }, h("div", { class: "kind" }, e.ann ? `${TYPE[e.type]} · editing` : TYPE[e.type]), ta, hint,
    h("div", { class: "bar" }, h("button", { onclick: cancelEdit }, "Cancel"), addBtn));
}

// Track whether the last action came from a pointer so a mouse save/cancel does not leave a hover toolbar
// behind on the reflowed block until the pointer moves again.
let pointerModality = false;
const clearPointerAction = () => document.documentElement.classList.remove("pointer-action");
addEventListener("pointerdown", () => { pointerModality = true; clearPointerAction(); }, true);
addEventListener("mousedown", () => { pointerModality = true; clearPointerAction(); }, true);
addEventListener("pointermove", clearPointerAction, true);
addEventListener("mousemove", clearPointerAction, true);
addEventListener("keydown", () => { pointerModality = false; clearPointerAction(); }, true);

function focusAfterRender(block) {
  if (pointerModality) document.documentElement.classList.add("pointer-action");
  const target = block === null || block === undefined
    ? (document.querySelector(".general .outline") ?? document.querySelector(".general .note .head button"))
    : $app.querySelectorAll(".block")[block];
  target?.focus();
}

function saveEdit() {
  const e = S.editing;
  if (!e) return;
  if (e.type !== "delete" && !e.text.trim()) return;
  if (e.type === "replace" && e.text.trim() === e.quote.trim()) return;
  const block = e.block;
  if (e.ann) S.anns = S.anns.map((a) => (a.id === e.ann ? { ...a, text: e.text, quote: e.quote } : a));
  else S.anns.push({ id: `w${++S.seq}`, block: e.block, type: e.type, quote: e.quote, text: e.text, created: Date.now() });
  S.editing = null;
  S.open = null;
  S.msg = null;
  save();
  render();
  focusAfterRender(block);
}
function cancelEdit() {
  if (!S.editing) return;
  const block = S.editing.block;
  S.editing = null;
  S.open = null;
  render();
  focusAfterRender(block);
}
function remove(id) {
  const ann = S.anns.find((a) => a.id === id);
  S.anns = S.anns.filter((a) => a.id !== id);
  S.msg = null;
  save();
  render();
  focusAfterRender(ann?.block ?? null);
}

// ---- quick decisions (AskUserQuestion) --------------------------------------------------------------------------

function initChoice(qs, saved, draft) {
  const c = { qs, picks: qs.map(() => new Set()), other: qs.map(() => ""), otherOn: qs.map(() => false), notes: qs.map(() => ""), noteOpen: qs.map(() => false),
    unclear: qs.map(() => ""), unclearOpen: qs.map(() => false) };
  if (saved?.picks) {
    saved.picks.forEach((p, i) => { if (c.picks[i]) c.picks[i] = new Set(p); });
    ["other", "otherOn", "notes", "unclear"].forEach((k) => saved[k]?.forEach((v, i) => { if (i < qs.length) c[k][i] = v; }));
  } else if (draft?.picks) {
    // The pane's draft holds option indices.
    draft.picks.forEach((p, i) => { if (qs[i]) c.picks[i] = new Set(p.map((oi) => qs[i].options[oi]?.label).filter(Boolean)); });
    ["other", "otherOn", "notes", "unclear"].forEach((k) => draft[k]?.forEach((v, i) => { if (i < qs.length) c[k][i] = v; }));
  }
  return c;
}

const answerOf = (c, i) => [...c.qs[i].options.map((o) => o.label).filter((l) => c.picks[i].has(l)), ...(c.otherOn[i] && c.other[i].trim() ? [c.other[i].trim()] : [])];
const answered = (c) => c.qs.filter((_, i) => answerOf(c, i).length).length;
// The asking agent's pick: `recommended`, or Claude's "(Recommended)" label suffix (shown as a badge; the answer keeps the label).
const RECOMMENDED = /\s*\((?:recommended|recommend)\)\s*$/i;
const isRecommended = (o) => o.recommended === true || RECOMMENDED.test(o.label);
const shownLabel = (o) => o.label.replace(RECOMMENDED, "") || o.label;

/** Closed quick decisions show only what was recorded in decision.json, never an editable-looking form. */
function renderChoiceSummary() {
  const qs = req().questions ?? [];
  const d = S.data.decision;
  const answers = d?.decision === "answer" && d.answers && typeof d.answers === "object" ? d.answers : {};
  const notes = d?.decision === "answer" && d.notes && typeof d.notes === "object" ? d.notes : {};
  const asks = d?.decision === "clarify" && d.asks && typeof d.asks === "object" ? d.asks : {};
  return qs.map((q, i) => {
    const ans = answers[q.question];
    if (d?.decision === "clarify") {
      return h("div", { class: "choice", role: "group", "aria-labelledby": `q-sum-${i}` },
        h("div", { class: "kind" }, `Question ${i + 1} of ${qs.length}`, q.header ? ` · ${q.header}` : ""),
        h("div", { class: "q", id: `q-sum-${i}` }, q.question),
        h("div", { class: "choice-answer muted" }, asks[q.question] ? `Asked: ${asks[q.question]}` : "Sent back to explain."));
    }
    const note = notes[q.question];
    const dismissed = S.data.review.state === "dismissed";
    return h("div", { class: ans ? "choice answered" : "choice", role: "group", "aria-labelledby": `q-sum-${i}` },
      h("div", { class: "kind" }, `Question ${i + 1} of ${qs.length}`, q.header ? ` · ${q.header}` : "", q.multiSelect ? " · pick any" : " · pick one"),
      h("div", { class: "q", id: `q-sum-${i}` }, q.question),
      ans ? h("div", { class: "choice-answer" }, `→ ${ans}`) : h("div", { class: "choice-answer muted" }, dismissed ? "Dismissed without an answer." : "No answer recorded."),
      note ? h("div", { class: "note-line" }, `Note: ${note}`) : null);
  });
}

function renderChoice(open) {
  const c = S.choice;
  if (!open) return renderChoiceSummary();
  return c.qs.map((q, i) => {
    const multi = !!q.multiSelect;
    const qTitleId = `q-title-${i}`;
    const focusAfter = (id) => requestAnimationFrame(() => document.getElementById(id)?.focus());
    const toggle = (label, focusId) => {
      if (!open) return;
      if (multi) { if (c.picks[i].has(label)) c.picks[i].delete(label); else c.picks[i].add(label); }
      else { const again = c.picks[i].has(label); c.picks[i].clear(); if (!again) c.picks[i].add(label); c.otherOn[i] = false; }
      save(); render();
      if (focusId) focusAfter(focusId);
    };
    const toggleOther = (focusId) => {
      if (!open) return;
      c.otherOn[i] = !c.otherOn[i];
      if (!multi && c.otherOn[i]) c.picks[i].clear();
      save(); render();
      if (c.otherOn[i]) document.querySelector(`#other-${i}`)?.focus();
      else if (focusId) focusAfter(focusId);
    };
    const options = [
      ...q.options.map((o, oi) => {
        const on = c.picks[i].has(o.label);
        const inputId = `q${i}-opt-${oi}`;
        return h("label", { class: on ? "opt on" : "opt", for: inputId },
          h("input", { id: inputId, type: multi ? "checkbox" : "radio", name: `q-${i}`, checked: on,
            onclick: (ev) => { if (!multi && on) { ev.preventDefault(); toggle(o.label, inputId); } },
            onchange: () => toggle(o.label, inputId) }),
          h("div", null, h("div", null, shownLabel(o), isRecommended(o) ? h("span", { class: "badge" }, "Recommended") : null), o.description ? h("div", { class: "d" }, o.description) : null, o.preview ? h("pre", null, o.preview) : null));
      }),
      (() => {
        const otherId = `q${i}-other`;
        return h("div", { class: c.otherOn[i] ? "opt on" : "opt", onclick: (e) => { if (!e.target.closest("input, textarea, button, a, label")) toggleOther(otherId); } },
          h("label", { class: "opt-check", for: otherId },
            h("input", { id: otherId, type: multi ? "checkbox" : "radio", name: `q-${i}`, checked: c.otherOn[i],
              onclick: (ev) => { if (!multi && c.otherOn[i]) { ev.preventDefault(); toggleOther(otherId); } },
              onchange: () => toggleOther(otherId) }),
            h("span", null, "Other")),
          h("div", { class: "grow" },
            c.otherOn[i] ? h("input", { type: "text", id: `other-${i}`, value: c.other[i], placeholder: "Your answer…",
              "aria-label": `Other answer for: ${q.question}`,
              oninput: (e) => { c.other[i] = e.target.value; save(); renderActions(open); } })
              : c.other[i] ? h("span", { class: "d" }, c.other[i]) : null));
      })(),
    ];
    const noteId = `note-${i}`;
    return h("div", { class: answerOf(c, i).length ? "choice answered" : "choice", role: "group", "aria-labelledby": qTitleId },
      h("div", { class: "kind" }, `Question ${i + 1} of ${c.qs.length}`, q.header ? ` · ${q.header}` : "", multi ? " · pick any" : " · pick one"),
      h("div", { class: "q", id: qTitleId }, q.question),
      q.context ? h("div", { class: "context" }, q.context) : null,
      h("div", { role: multi ? "group" : "radiogroup", "aria-labelledby": qTitleId }, options),
      c.noteOpen[i] || c.notes[i] ? h("textarea", { id: noteId, placeholder: "A note for the agent (optional)…", value: c.notes[i],
        "aria-label": `Note for: ${q.question}`, oninput: (e) => { c.notes[i] = e.target.value; save(); } })
        : h("button", { class: "small", "aria-label": `Add a note for: ${q.question}`, onclick: () => { c.noteOpen[i] = true; render(); document.getElementById(noteId)?.focus(); } }, "+ Add a note"),
      c.unclearOpen[i] || c.unclear[i] ? h("textarea", { id: `unclear-${i}`, class: "unclear", placeholder: "What's unclear? e.g. what breaks if we change this later (sent with Explain first)…",
        value: c.unclear[i], "aria-label": `What's unclear about: ${q.question}`, oninput: (e) => { c.unclear[i] = e.target.value; save(); } })
        : h("button", { class: "small", "aria-label": `What's unclear about: ${q.question}`,
          onclick: () => { c.unclearOpen[i] = true; render(); document.getElementById(`unclear-${i}`)?.focus(); } }, "? What's unclear"));
  });
}

// ---- actions ------------------------------------------------------------------------------------------------

function syncActionsHeight() {
  const h = $actions.hidden ? 0 : $actions.getBoundingClientRect().height;
  document.documentElement.style.setProperty("--actions-h", `${Math.round(h)}px`);
}

function renderActions(open) {
  $actions.hidden = false;
  const r = req();
  const n = S.anns.length;
  const btn = (label, cls, fn, disabled = false) => h("button", { class: cls, disabled: disabled || S.busy, onclick: fn }, label);
  let row;
  if (!open) row = [h("span", { class: "count" }, STATE[S.data.review.state] ?? ""), h("a", { href: "/", "data-nav": true }, "All reviews")];
  else if (r.kind === "choice") {
    const done = answered(S.choice);
    const total = S.choice.qs.length;
    row = [h("span", { class: "count" }, `${done} of ${total} answered`),
      btn("Dismiss", "", dismiss),
      btn("Explain first", "", clarifyChoice),
      btn("Submit answers", "primary", submitChoice, done < total)];
  } else if (r.mode === "decision") {
    row = [h("span", { class: "count" }, n ? plural(n, "note") : "No notes"),
      btn("Dismiss", "", dismiss),
      btn("Request changes", "warn", () => decide("deny"), !n),
      n ? btn("Approve with notes", "ok", () => decide("approve-notes")) : null,
      btn(n ? "Approve, drop notes" : "Approve", n ? "" : "ok", () => {
        if (n && !confirm(`Approve and drop your ${plural(n, "note")}?`)) return;
        decide("approve");
      })];
  } else {
    row = [h("span", { class: "count" }, S.data.sent && !n ? `Sent ${ago(S.data.sent.at)}` : n ? plural(n, "note") : "No notes"),
      btn("Done reading", "", () => decide("read"), !!n),
      btn("Send notes", "primary", send, !n)];
  }
  $actions.replaceChildren(...row.filter(Boolean));
  syncActionsHeight();
}

async function act(fn) {
  S.busy = true; S.error = null; S.msg = null;
  render();
  try { await fn(); }
  catch (e) {
    S.error = e.message;
    if (e.status === 409) await reload();
  } finally { S.busy = false; render(); }
}

function decide(action) {
  return act(async () => {
    S.mine = true;
    const res = await api("POST", `/api/reviews/${S.id}/decide`, { action, annotations: S.anns });
    store.del(S.key);
    S.anns = [];
    S.choice = null;
    await reload();
    S.msg = action === "read" ? "Marked as read." : res.decision.decision === "approve" ? "Approved: the agent carries on."
      : res.decision.decision === "deny" ? "Sent back with your notes." : res.decision.decision === "dismissed" ? "Dismissed." : "Done.";
    S.revealResult = true;
  });
}

function dismiss() {
  if (!confirm("Dismiss it? The agent falls back to asking in its own terminal.")) return;
  decide("dismiss");
}

function submitChoice() {
  const c = S.choice;
  const answers = {};
  const notes = {};
  c.qs.forEach((q, i) => {
    answers[q.question] = { picked: [...c.picks[i]], other: c.otherOn[i] ? c.other[i] : "" };
    if (c.notes[i].trim()) notes[q.question] = c.notes[i];
  });
  return act(async () => {
    S.mine = true;
    await api("POST", `/api/reviews/${S.id}/decide`, { action: "answer", answers, notes });
    store.del(S.key);
    S.anns = [];
    S.choice = null;
    await reload();
    S.msg = "Answers sent.";
    S.revealResult = true;
  });
}

/** Explain first: no answer; the agent explains the options in a document (bridge.mjs clarifyText). */
function clarifyChoice() {
  const c = S.choice;
  const answers = {};
  const asks = {};
  c.qs.forEach((q, i) => {
    answers[q.question] = { picked: [...c.picks[i]], other: c.otherOn[i] ? c.other[i] : "" };
    if (c.unclear[i].trim()) asks[q.question] = c.unclear[i];
  });
  return act(async () => {
    S.mine = true;
    await api("POST", `/api/reviews/${S.id}/decide`, { action: "clarify", answers, asks });
    store.del(S.key);
    S.choice = null;
    await reload();
    S.msg = "Sent back to explain.";
    S.revealResult = true;
  });
}

function send() {
  return act(async () => {
    const res = await api("POST", `/api/reviews/${S.id}/send`, { annotations: S.anns });
    S.anns = [];
    save();
    await reload();
    S.msg = res.sent.savedTo ? `Notes saved to ${res.sent.savedTo}.` : `Sent ${plural(res.sent.count, "note")} to the agent.`;
  });
}

addEventListener("resize", syncActionsHeight);
if (typeof ResizeObserver !== "undefined") new ResizeObserver(syncActionsHeight).observe($actions);
route();
