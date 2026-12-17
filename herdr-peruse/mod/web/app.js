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
const RAIL = { pending: "needs", draft: "needs", open: "needs", approved: "ok", answered: "ok", sent: "ok", read: "ok", changes: "changes" };
const STATE = {
  pending: "Needs a decision", draft: "Unsent notes", open: "To read", approved: "Approved", changes: "Changes requested",
  answered: "Answered", sent: "Notes sent", read: "Read", dismissed: "Dismissed", replaced: "Replaced by a newer version",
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
const who = (p) => [p?.name || p?.app || "agent", p?.space_name, p?.tab_name && (/^tab\b/i.test(p.tab_name) ? p.tab_name : `tab ${p.tab_name}`)].filter(Boolean).join(" · ");

// ---- untrusted content --------------------------------------------------------------------------------------
// Agent text becomes HTML through marked, then only known-safe elements and attributes are kept. (The page's CSP
// already forbids inline and outside scripts; this keeps out styles, forms, frames and javascript: links too.)

const TAGS = new Set(("a abbr b blockquote br caption code col colgroup dd del details div dl dt em figcaption figure h1 h2 h3 h4 h5 h6 "
  + "hr i img input ins kbd li mark ol p pre q s samp small span strong sub summary sup table tbody td tfoot th thead tr u ul").split(" "));
const DROP = new Set("script style iframe frame frameset object embed form textarea select button link meta base svg math template noscript".split(" "));
const ATTRS = new Set(["href", "src", "alt", "title", "colspan", "rowspan", "align", "start", "type", "checked", "disabled", "open", "class"]);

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
    if (tag === "a") { el.setAttribute("target", "_blank"); el.setAttribute("rel", "noopener noreferrer"); }
    clean(el);
  }
  return node;
}

function fragment(html) {
  const t = document.createElement("template");
  t.innerHTML = html;
  return clean(t.content);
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
    catch (e) { $app.replaceChildren(h("div", { class: "banner error" }, `Can't reach Peruse: ${e.message}`)); return; }
    if (view !== "inbox") return;
    const row = (r) => h("a", { class: `row st-${RAIL[r.state] ?? "closed"}`, href: `/r/${r.id}`, "data-nav": true },
      h("div", { class: "what" },
        h("div", { class: "kind" }, KIND[r.kind] ?? r.kind, r.version > 1 ? ` · v${r.version}` : ""),
        h("div", { class: "title" }, r.title || "Untitled"),
        h("div", { class: "meta" }, who(r.parent), " · ", ago(r.at))),
      h("span", { class: "tag" }, STATE[r.state] ?? r.state));
    const needs = list.filter((r) => r.needsYou);
    const rest = list.filter((r) => !r.needsYou).slice(0, 50);
    $app.replaceChildren(...[
      h("div", { class: "group" }, "Needs you"),
      needs.length ? needs.map(row) : h("p", { class: "empty" }, "Nothing waiting on you."),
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
  let data;
  try { data = await api("GET", `/api/reviews/${id}`); }
  catch (e) { $app.replaceChildren(h("div", { class: "banner error" }, e.status === 404 ? "No such review: it may have been cleaned up." : e.message)); return; }
  const key = `peruse:${id}`;
  const saved = store.get(key);
  S = {
    id, key, data, editing: null, open: null, busy: false, error: null, msg: null, mine: false,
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

const save = () => store.set(S.key, { anns: S.anns, choice: S.choice && { picks: S.choice.picks.map((p) => [...p]), other: S.choice.other, otherOn: S.choice.otherOn, notes: S.choice.notes } });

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
  $app.className = open ? "" : "readonly";
  const head = [
    h("div", { class: "kind" }, KIND[r.kind] ?? r.kind, r.version > 1 ? ` · v${r.version}` : ""),
    h("h1", { class: "doc-title" }, r.title),
    h("div", { class: "sub" }, who(r.parent), r.file ? ` · ${r.file}` : "", " · ", ago(r.created), " · ", STATE[S.data.review.state] ?? S.data.review.state),
  ];
  const banners = [
    S.error && h("div", { class: "banner error" }, S.error),
    S.msg && h("div", { class: "banner" }, S.msg),
    !open && resultCard(),
  ];
  $app.replaceChildren(...[...head, ...banners, ...(r.kind === "choice" ? renderChoice(open) : renderDoc(open))].filter(Boolean));
  renderActions(open);
}

function resultCard() {
  const d = S.data.decision;
  const sent = S.data.sent;
  const notes = d?.notes && typeof d.notes === "object" ? d.notes : {};
  const text = d?.decision === "answer"
    ? Object.entries(d.answers ?? {}).map(([q, a]) => `${q}\n→ ${a}${notes[q] ? `\nNote: ${notes[q]}` : ""}`).join("\n\n")
    : d?.feedback || d?.notes || (!d && sent?.md) || "";
  const st = RAIL[S.data.review.state];
  return h("div", { class: st === "ok" ? "banner done" : "banner" }, STATE[S.data.review.state] ?? "Closed", text ? h("div", { class: "result" }, text) : null);
}

// ---- documents and plans --------------------------------------------------------------------------------------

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
    const el = h("div", {
      class: ["block", S.open === i && "open", notes.length && "noted", k, k === "k-delete" && "deleted",
        b.level ? `indent-${Math.min(b.level, 4)}` : ""].filter(Boolean).join(" "),
      onclick: (e) => {
        if (!open || e.target.closest("button, a, textarea, input, .editor, .note")) return;
        S.open = S.open === i ? null : i;
        render();
      },
    },
    b.kind === "choice" ? choiceBlock(b, i, open) : h("div", { class: "content" }, blockContent(b)),
    open && b.kind !== "choice" ? h("div", { class: "tools" },
      h("button", { class: "t-comment", onclick: () => edit(i, "comment") }, "Comment"),
      h("button", { class: "t-delete", onclick: () => edit(i, "delete") }, "Delete"),
      h("button", { class: "t-replace", onclick: () => edit(i, "replace") }, "Replace")) : null,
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

function choiceBlock(b, i, open) {
  const ann = S.anns.find((a) => a.type === "choice" && a.block === i);
  const picked = new Set(ann?.picked ?? []);
  return h("div", { class: picked.size ? "choice answered" : "choice" },
    h("div", { class: "q" }, b.question, h("span", { class: "kind" }, b.multi ? "  · pick any" : "  · pick one")),
    h("div", { class: "chips" }, b.options.map((o) => h("button", {
      class: picked.has(o.label) ? "chip on" : "chip", disabled: !open,
      onclick: () => pick(i, o.label),
    }, o.label, o.description ? h("span", { class: "d" }, o.description) : null))));
}

function pick(i, label) {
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

function edit(block, type, ann = null) {
  const b = block === null ? null : S.data.blocks[block];
  S.editing = { block, type, ann: ann?.id ?? null, quote: ann?.quote ?? b?.src ?? "", text: ann?.text ?? (type === "replace" && b ? b.src : ""), fresh: true };
  S.open = block;
  render();
  document.querySelector(".editor textarea")?.focus();
}

function editor() {
  const e = S.editing;
  const ph = e.type === "delete" ? "Why delete it? (optional)" : e.type === "replace" ? "What it should say instead"
    : e.type === "general" ? (req().kind === "plan" ? "Feedback on the plan as a whole" : "Your note") : "Your comment";
  const ta = h("textarea", { placeholder: `${ph}…`, value: e.text, oninput: (ev) => { e.text = ev.target.value; },
    onkeydown: (ev) => { if (ev.key === "Enter" && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); saveEdit(); } if (ev.key === "Escape") cancelEdit(); } });
  const cls = `editor k-${e.type}${e.fresh ? " enter" : ""}`;
  e.fresh = false; // the entrance plays once, not on every redraw
  return h("div", { class: cls }, h("div", { class: "kind" }, e.ann ? `${TYPE[e.type]} · editing` : TYPE[e.type]), ta,
    h("div", { class: "bar" }, h("button", { onclick: cancelEdit }, "Cancel"), h("button", { class: "primary", onclick: saveEdit }, e.ann ? "Save" : "Add note")));
}

function saveEdit() {
  const e = S.editing;
  if (!e) return;
  if (e.type !== "delete" && !e.text.trim()) { cancelEdit(); return; }
  if (e.type === "replace" && e.text.trim() === e.quote.trim()) { cancelEdit(); return; }
  if (e.ann) S.anns = S.anns.map((a) => (a.id === e.ann ? { ...a, text: e.text, quote: e.quote } : a));
  else S.anns.push({ id: `w${++S.seq}`, block: e.block, type: e.type, quote: e.quote, text: e.text, created: Date.now() });
  S.editing = null;
  save();
  render();
}
function cancelEdit() { S.editing = null; render(); }
function remove(id) { S.anns = S.anns.filter((a) => a.id !== id); save(); render(); }

// ---- quick decisions (AskUserQuestion) --------------------------------------------------------------------------

function initChoice(qs, saved, draft) {
  const c = { qs, picks: qs.map(() => new Set()), other: qs.map(() => ""), otherOn: qs.map(() => false), notes: qs.map(() => ""), noteOpen: qs.map(() => false) };
  if (saved?.picks) {
    saved.picks.forEach((p, i) => { if (c.picks[i]) c.picks[i] = new Set(p); });
    ["other", "otherOn", "notes"].forEach((k) => saved[k]?.forEach((v, i) => { if (i < qs.length) c[k][i] = v; }));
  } else if (draft?.picks) {
    // The pane's draft holds option indices.
    draft.picks.forEach((p, i) => { if (qs[i]) c.picks[i] = new Set(p.map((oi) => qs[i].options[oi]?.label).filter(Boolean)); });
    ["other", "otherOn", "notes"].forEach((k) => draft[k]?.forEach((v, i) => { if (i < qs.length) c[k][i] = v; }));
  }
  return c;
}

const answerOf = (c, i) => [...c.qs[i].options.map((o) => o.label).filter((l) => c.picks[i].has(l)), ...(c.otherOn[i] && c.other[i].trim() ? [c.other[i].trim()] : [])];
const answered = (c) => c.qs.filter((_, i) => answerOf(c, i).length).length;

function renderChoice(open) {
  const c = S.choice;
  return c.qs.map((q, i) => {
    const multi = !!q.multiSelect;
    const toggle = (label) => {
      if (!open) return;
      if (multi) { if (c.picks[i].has(label)) c.picks[i].delete(label); else c.picks[i].add(label); }
      else { const again = c.picks[i].has(label); c.picks[i].clear(); if (!again) c.picks[i].add(label); c.otherOn[i] = false; }
      save(); render();
    };
    const toggleOther = () => {
      if (!open) return;
      c.otherOn[i] = !c.otherOn[i];
      if (!multi && c.otherOn[i]) c.picks[i].clear();
      save(); render();
      if (c.otherOn[i]) document.querySelector(`#other-${i}`)?.focus();
    };
    return h("div", { class: answerOf(c, i).length ? "choice answered" : "choice" },
      h("div", { class: "kind" }, `Question ${i + 1} of ${c.qs.length}`, q.header ? ` · ${q.header}` : "", multi ? " · pick any" : " · pick one"),
      h("div", { class: "q" }, q.question),
      q.options.map((o) => h("div", { class: c.picks[i].has(o.label) ? "opt on" : "opt", onclick: () => toggle(o.label) },
        h("input", { type: multi ? "checkbox" : "radio", checked: c.picks[i].has(o.label), disabled: !open, tabindex: "-1" }),
        h("div", null, h("div", null, o.label), o.description ? h("div", { class: "d" }, o.description) : null, o.preview ? h("pre", null, o.preview) : null))),
      h("div", { class: c.otherOn[i] ? "opt on" : "opt", onclick: (e) => { if (e.target.tagName !== "INPUT" || e.target.type !== "text") toggleOther(); } },
        h("input", { type: multi ? "checkbox" : "radio", checked: c.otherOn[i], disabled: !open, tabindex: "-1" }),
        h("div", { class: "grow" }, h("div", null, "Other"),
          c.otherOn[i] ? h("input", { type: "text", id: `other-${i}`, value: c.other[i], disabled: !open, placeholder: "Your answer…",
            oninput: (e) => { c.other[i] = e.target.value; save(); renderActions(open); } }) : null)),
      c.noteOpen[i] || c.notes[i] ? h("textarea", { placeholder: "A note for the agent (optional)…", value: c.notes[i], disabled: !open,
        oninput: (e) => { c.notes[i] = e.target.value; save(); } })
        : open ? h("button", { class: "small", onclick: () => { c.noteOpen[i] = true; render(); } }, "+ Add a note") : null);
  });
}

// ---- actions ------------------------------------------------------------------------------------------------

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
    await reload();
    S.msg = action === "read" ? "Marked as read." : res.decision.decision === "approve" ? "Approved: the agent carries on."
      : res.decision.decision === "deny" ? "Sent back with your notes." : res.decision.decision === "dismissed" ? "Dismissed." : "Done.";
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
    await reload();
    S.msg = "Answers sent.";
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

route();
