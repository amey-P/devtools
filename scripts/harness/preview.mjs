#!/usr/bin/env node
// Live browser preview of a real Herdr mod, rendered from scripts/harness/host.mjs.
//
//   node scripts/harness/preview.mjs --fixture <module.mjs> [--scene <name>] [--theme dark|light] [--port 0]
//
// The fixture module default-exports { scenes: { name: { title?, group?, size, mount(ctx) } } }. Each scene
// mounts the real mod through host.mjs and returns { host, copy }. The page renders the current element
// tree to HTML/CSS and sends clicks, keys, typing and focus back to the real handlers.
import { createServer } from "node:http";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { renderTree, PREVIEW_CSS } from "./preview-html.mjs";
import { load } from "./host.mjs";

const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
  fixture: { type: "string" }, scene: { type: "string" }, theme: { type: "string", default: "dark" },
  port: { type: "string", default: "0" }, host: { type: "string", default: "127.0.0.1" }, open: { type: "boolean", default: false },
} });

const fixturePath = o.fixture ?? positionals[0];
if (!fixturePath) {
  console.error("usage: preview.mjs --fixture <module.mjs> [--scene <name>] [--theme dark|light] [--port 0]");
  process.exit(2);
}
const fixture = await import(pathToFileURL(resolve(fixturePath)).href);
const spec = fixture.default ?? fixture;
const scenes = spec.scenes;
if (!scenes || typeof scenes !== "object" || !Object.keys(scenes).length) {
  console.error("fixture module must export scenes");
  process.exit(2);
}

/** @type {any} */
let current = null;

function closeCurrent() {
  if (current?.host) current.host.close();
  current = null;
}

/** @param {string} name @param {string} themeName */
async function mountScene(name, themeName) {
  const scene = scenes[name];
  if (!scene) throw new Error(`unknown scene ${name}`);
  closeCurrent();
  const size = scene.size ?? { width: 1200, height: 800 };
  const { host, copy } = await scene.mount({ theme: themeName, size, load });
  host.state.viewport = size;
  await copy.sendRoot("on_size_change", size);
  await host.settle();
  current = { name, themeName, scene, host, copy, size };
  return current;
}

function renderCurrent() {
  const { name, themeName, scene, host, copy, size } = current;
  const meta = { scene: name, theme: themeName, size, title: `${spec.title ?? "Herdr preview"} · ${scene.title ?? name}` };
  if (copy.gone) {
    return { ...meta, html: `<div class="closed">${escText("This view closed itself (closeOverlay). Pick the scene again or Reload.")}</div>`, css: "", closed: true };
  }
  return { ...meta, ...renderTree(copy.tree, { root: host.home, modDir: scene.modDir ?? host.dir }), closed: false };
}
/** @param {any} s */
const escText = (s) => String(s).replace(/[&<>]/g, (/** @type {string} */ c) => /** @type {any} */ ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

function pageHtml() {
  const names = Object.keys(scenes);
  const scene = scenes[current.name];
  const options = names.map((/** @type {string} */ n) => `<option value="${escText(n)}"${n === current.name ? " selected" : ""}>${escText(scenes[n].title ?? n)}</option>`).join("");
  const themes = ["dark", "light"].map((/** @type {string} */ t) => `<option value="${t}"${t === current.themeName ? " selected" : ""}>${t}</option>`).join("");
  const rendered = renderCurrent();
  const { html, css } = rendered;
  return `<!doctype html><html lang="en" data-theme="${current.themeName}"><head><meta charset="utf-8">
<title>${escText(rendered.title)}</title>
<style>${PREVIEW_CSS}
body{display:flex;flex-direction:column;height:100%;overflow:hidden}
.bar{display:flex;align-items:center;gap:10px;padding:8px 12px;background:#16161a;border-bottom:1px solid #2a2a30;color:#cfcfd4;flex:none;flex-wrap:wrap;font-size:12px}
.bar strong{color:#f0f0f2;font-size:13px}
.bar select{background:#232329;color:#e8e8ea;border:1px solid #3a3a42;border-radius:5px;padding:4px 6px;font:inherit}
.bar button{background:#232329;color:#e8e8ea;border:1px solid #3a3a42;border-radius:5px;padding:4px 8px;font:inherit;cursor:pointer}
.bar .meta{color:#8f8f98;margin-left:auto}
.wrap{flex:1;min-height:0;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:16px}
.stage{${current.size.width <= 500 ? "" : "box-shadow:0 8px 32px rgba(0,0,0,.35);"}flex:none;position:relative;overflow:hidden;background:#111}
.closed{padding:24px;color:#ddd}
</style>
<style id="tree-css">${css}</style></head><body>
<div class="bar"><strong>${escText(spec.title ?? "Herdr preview")}</strong>
<label>View <select id="scene">${options}</select></label>
<label>Theme <select id="theme">${themes}</select></label>
<button id="reload" type="button">Reload scene</button>
<span class="meta"><span id="size">${current.size.width}×${current.size.height}</span> · click, type and use keys in the view</span></div>
<div class="wrap"><div id="stage" class="stage" style="width:${current.size.width}px;height:${current.size.height}px" tabindex="-1">${html}</div></div>
<script>
const stage = document.getElementById("stage");
const treeCss = document.getElementById("tree-css");
const sceneSel = document.getElementById("scene"), themeSel = document.getElementById("theme");
sceneSel.onchange = () => { location.search = "?scene=" + encodeURIComponent(sceneSel.value) + "&theme=" + encodeURIComponent(themeSel.value); };
themeSel.onchange = () => { location.search = "?scene=" + encodeURIComponent(sceneSel.value) + "&theme=" + encodeURIComponent(themeSel.value); };
document.getElementById("reload").onclick = () => { location.reload(); };
let queue = Promise.resolve();
let swapping = false;
let busy = 0;
let idleWaiters = [];
function settleIdle() { if (busy === 0) { const w = idleWaiters; idleWaiters = []; w.forEach((f) => f()); } }
window.__previewIdle = () => (busy === 0 ? Promise.resolve() : new Promise((r) => idleWaiters.push(r)));
function send(body) {
  busy++;
  queue = queue.then(async () => {
    const active = document.activeElement;
    const activePath = active && active.dataset ? active.dataset.p : null;
    const sel = active && typeof active.selectionStart === "number" ? [active.selectionStart, active.selectionEnd] : null;
    let res;
    try {
      const r = await fetch("/event", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      res = await r.json();
    } catch (e) { return; }
    if (res.error) { console.error(res.error); return; }
    if (res.html !== undefined) {
      swapping = true;
      stage.innerHTML = res.html;
      if (res.css !== undefined) treeCss.textContent = res.css;
      if (res.scene && res.scene !== sceneSel.value) sceneSel.value = res.scene;
      if (res.theme && res.theme !== themeSel.value) themeSel.value = res.theme;
      if (res.size) { stage.style.width = res.size.width + "px"; stage.style.height = res.size.height + "px"; const sz = document.getElementById("size"); if (sz) sz.textContent = res.size.width + "×" + res.size.height; }
      if (res.title) document.title = res.title;
      if (res.scene) { const q = new URLSearchParams(location.search); q.set("scene", res.scene); q.set("theme", res.theme || themeSel.value); history.replaceState(null, "", "?" + q.toString()); }
      if (res.closed) stage.innerHTML = res.html;
      else if (activePath) {
        const again = stage.querySelector('[data-p="' + activePath + '"]');
        if (again && again.tagName === "INPUT") { again.focus(); if (sel) { try { again.setSelectionRange(sel[0], sel[1]); } catch {} } }
      }
      swapping = false;
    }
  }).catch((e) => { console.error(e); }).finally(() => { busy--; settleIdle(); });
  return queue;
}
function pathOf(el) { return (el.dataset.p || "").split(".").filter((s) => s !== "").map(Number); }
stage.addEventListener("click", (e) => {
  const el = e.target.closest("[data-p]");
  if (!el) return;
  if (el.tagName === "INPUT") return;
  const r = el.getBoundingClientRect();
  send({ type: "click", p: pathOf(el), button: "left", x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) });
});
stage.addEventListener("contextmenu", (e) => {
  const el = e.target.closest("[data-p]");
  if (!el) return;
  e.preventDefault();
  const r = el.getBoundingClientRect();
  send({ type: "click", p: pathOf(el), button: "right", x: Math.round(e.clientX - r.left), y: Math.round(e.clientY - r.top) });
});
stage.addEventListener("input", (e) => {
  const el = e.target.closest("input");
  if (!el) return;
  send({ type: "input", p: pathOf(el), value: el.value });
});
stage.addEventListener("focusin", (e) => {
  if (swapping) return;
  const el = e.target.closest("input");
  if (el) send({ type: "focus", p: pathOf(el) });
});
function keyName(e) {
  const k = e.key;
  if (k === " " || k === "Spacebar") return "space";
  if (k === "Escape") return "escape";
  if (k === "Enter") return "enter";
  if (k === "Tab") return "tab";
  if (k === "Backspace") return "backspace";
  if (k === "ArrowDown") return "down";
  if (k === "ArrowUp") return "up";
  if (k === "ArrowLeft") return "left";
  if (k === "ArrowRight") return "right";
  return k.length === 1 ? (e.shiftKey && /[a-z]/.test(k) ? k : k) : k.toLowerCase();
}
window.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target;
  const inInput = target && target.tagName === "INPUT";
  if (inInput) {
    if (e.key === "Enter") { e.preventDefault(); send({ type: "submit", p: pathOf(target) }); }
    else if (e.key === "Escape") { e.preventDefault(); send({ type: "key", key: "escape", shift: false, control: false, alt: false, platform: false }); }
    return;
  }
  const key = keyName(e);
  if (key === "Tab") e.preventDefault();
  const key_char = e.key.length === 1 ? e.key : undefined;
  send({ type: "key", key, key_char, shift: e.shiftKey, control: false, alt: false, platform: false });
});
</script></body></html>`;
}

/** The mod's focused text field, and its element path, if one has focus. */
/** @param {any} tree */
function focusedInput(tree) {
  /** @param {any} node @param {number[]} path @returns {any} */
  const walk = (node, path) => {
    if (!node || typeof node === "string") return null;
    if (node.tag === "Input.new") {
      const state = node.styles.new?.[0];
      if (state?.is_focused?.()) return { node, path, state };
    }
    const kids = (node.kids ?? []).filter((/** @type {any} */ k) => typeof k !== "string");
    for (let i = 0; i < kids.length; i++) {
      /** @type {any} */
      const hit = walk(kids[i], [...path, i]);
      if (hit) return hit;
    }
    return null;
  };
  return walk(tree, []);
}

/** @param {any} ev */
async function applyEvent(ev) {
  const c = current;
  if (!c) throw new Error("no mounted scene");
  const beforeRuns = c.host.did.run.length, beforeOpened = c.host.did.opened.length;
  if (ev.type === "click") {
    await c.copy.clickPath(ev.p, { button: ev.button === "right" ? "right" : "left", count: ev.count ?? 1, quiet: true, at: { x: ev.x ?? 0, y: ev.y ?? 0 } });
  } else if (ev.type === "key") {
    const mods = { shift: Boolean(ev.shift), control: Boolean(ev.control), alt: Boolean(ev.alt), platform: Boolean(ev.platform) };
    /** @type {any} */
    const opts = { ...mods };
    if (ev.key_char !== undefined) opts.key_char = ev.key_char;
    const field = !c.copy.gone && focusedInput(c.copy.tree);
    const textKey = field && ev.key !== "escape" && ev.key !== "enter" && ev.key !== "tab" && ev.key !== "down" && ev.key !== "up" && ev.key !== "left" && ev.key !== "right";
    if (textKey) {
      let text = String(field.state.value());
      const char = ev.key === "backspace" ? null : (ev.key_char ?? ev.key);
      if (ev.key === "backspace") text = text.slice(0, -1);
      else if (char && char.length === 1) text += char;
      await c.copy.typePath(field.path, text);
    } else {
      await c.copy.key(ev.key, opts);
    }
  } else if (ev.type === "input") {
    await c.copy.typePath(ev.p, String(ev.value ?? ""));
  } else if (ev.type === "submit") {
    await c.copy.submitPath(ev.p);
  } else if (ev.type === "focus") {
    await c.copy.focusPath(ev.p);
  } else if (ev.type === "blur") {
    await c.copy.blurPath(ev.p);
  } else if (ev.type === "reload") {
    await mountScene(c.name, c.themeName);
  } else if (ev.type === "scene") {
    await mountScene(ev.scene, ev.theme ?? c.themeName);
  } else {
    throw new Error(`unknown event ${ev.type}`);
  }
  await c.host.settle();
  if (!c.copy.gone && c.copy.dirty) c.copy.draw();
  await c.host.settle();
  // A sidebar or a link asking Herdr to open another mod window moves the preview to that scene when the
  // fixture names one. This is the preview's stand-in for mod.open / openOverlay.
  const targets = spec.openTargets ?? {};
  const wanted = [...c.host.did.run.slice(beforeRuns).filter((/** @type {any[]} */ entry) => entry[0] === "mod.open").map((/** @type {any[]} */ entry) => entry[1]?.name),
    ...c.host.did.opened.slice(beforeOpened).map((/** @type {any} */ spec2) => spec2.mod ?? spec2.name)];
  for (const name of wanted) if (name && targets[name]) { await mountScene(targets[name], c.themeName); break; }
}

/** @param {any} req @returns {Promise<string>} */
function readBody(req) {
  return new Promise((resolveBody, reject) => {
    let data = "";
    req.on("data", (/** @type {any} */ chunk) => { data += chunk; if (data.length > 1e6) req.destroy(); });
    req.on("end", () => resolveBody(data));
    req.on("error", reject);
  });
}

/** @param {URL} url */
function normalizeQuery(url) {
  const scene = url.searchParams.get("scene");
  const theme = url.searchParams.get("theme");
  return { scene: scene && scenes[scene] ? scene : (o.scene && scenes[o.scene] ? o.scene : Object.keys(scenes)[0]),
    theme: theme === "light" || theme === "dark" ? theme : (o.theme === "light" ? "light" : "dark") };
}

const server = createServer(async (/** @type {any} */ req, /** @type {any} */ res) => {
  try {
    const url = new URL(req.url, "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/") {
      const q = normalizeQuery(url);
      // A page load (Reload scene, browser open, a direct URL) starts that scene fresh. In-place actions use POST.
      await mountScene(q.scene, q.theme);
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(pageHtml());
      return;
    }
    if (req.method === "GET" && url.pathname === "/scenes") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ title: spec.title ?? "Herdr preview", scenes: Object.entries(scenes).map(([name, sc]) => ({ name, title: sc.title ?? name, group: sc.group ?? "", size: sc.size })) }));
      return;
    }
    if (req.method === "GET" && url.pathname === "/state") {
      if (!current) { res.writeHead(404); res.end("{}"); return; }
      const text = current.copy.gone ? "" : current.copy.text(current.copy.tree).replace(/\s+/g, " ").trim();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ scene: current.name, theme: current.themeName, size: current.size, closed: current.copy.gone, text }));
      return;
    }
    if (req.method === "POST" && url.pathname === "/event") {
      const ev = JSON.parse(await readBody(req));
      try {
        await applyEvent(ev);
        const rendered = renderCurrent();
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ html: rendered.html, css: rendered.css, closed: Boolean(rendered.closed), scene: rendered.scene, theme: rendered.theme, size: rendered.size, title: rendered.title }));
      } catch (e) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: String(e?.message ?? e) }));
      }
      return;
    }
    res.writeHead(404); res.end("not found");
  } catch (e) {
    res.writeHead(500, { "content-type": "text/plain" }); res.end(String(e?.stack ?? e));
  }
});

await mountScene(normalizeQuery(new URL("http://127.0.0.1/")).scene, normalizeQuery(new URL("http://127.0.0.1/")).theme);
await new Promise((resolveListen) => server.listen(Number(o.port), String(o.host), () => resolveListen(undefined)));
const addr = /** @type {import("node:net").AddressInfo} */ (server.address());
const base = `http://${o.host}:${addr.port}/`;
console.log(`preview: ${base}`);
console.log(`scenes: ${Object.keys(scenes).join(", ")}`);
const cleanup = () => { closeCurrent(); server.close(); };
process.on("SIGINT", () => { cleanup(); process.exit(130); });
process.on("SIGTERM", () => { cleanup(); process.exit(143); });
process.on("exit", cleanup);
