// The inbox's window and its queue, the real view in Node (scripts/harness/host.mjs). Its rules: inbox-core.test.mjs.
//   node --test herdr-peruse/test/inbox.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { load, walk } from "../../scripts/harness/host.mjs";
import { QUESTIONS } from "./notch.scenario.js";

const MOD = fileURLToPath(new URL("../mod", import.meta.url));
const OPENER = fileURLToPath(new URL("../mod-inbox", import.meta.url));
const NOW = 1_800_000_000_000, MIN = 60_000;
const SPOOL = "data/peruse";
const WIDE = { width: 1040, height: 700 }, NARROW = { width: 560, height: 700 };
const AGENTS = [["t-api", "api", "search"], ["t-web", "web", "checkout"]].map(([address, space_name, tab_name]) => ({
  address, space: `s-${space_name}`, space_name, tab: `tb-${tab_name}`, tab_name, pane: `p-${address}`, program: { name: "Claude Code", icon: null } }));

/** A review asked `ago` minutes ago. Each is its own group unless `session` says otherwise. */
function review(host, id, { ago = 10, files = {}, ...req } = {}) {
  for (const [name, v] of Object.entries(files)) host.write(`${SPOOL}/${id}/${name}`, v);
  host.write(`${SPOOL}/${id}/request.json`, { id, kind: "plan", mode: "decision", agent: "claude", terminal: "t-api", target: null, cwd: "/", title: id,
    content: "# Text", file: null, session: id, version: 1, created: NOW - ago * MIN, space: "s-api", tab: "tb-search", place: "float",
    parent: { app: "claude", space_name: "api", tab_name: "search", name: null }, ...req });
}
const done = (decision, ago) => ({ "decision.json": { decision, at: NOW - ago * MIN } });
const resolved = (host) => {
  review(host, "rv-yes", { ago: 300, files: done("approve", 200) });
  review(host, "rv-no", { ago: 400, files: done("deny", 250) });
};
/** One of each, in the order they are listed. */
const ALL = ["rv-ask", "rv-plan", "rv-notes", "rv-doc", "rv-yes", "rv-no"];
const seed = (host) => {
  review(host, "rv-ask", { ago: 40, kind: "choice", questions: QUESTIONS });
  review(host, "rv-plan", { ago: 20, terminal: "t-web" });
  review(host, "rv-notes", { ago: 90, kind: "doc", mode: "send", files: { "draft.json": [{ id: "n", block: null, type: "general", text: "x" }] } });
  review(host, "rv-doc", { ago: 30, kind: "doc", mode: "send" });
  resolved(host);
};

/** The inbox, open and settled. `log`: what the right side was told. */
async function inbox(t, { fill = seed, size = WIDE, zoom = 1, before } = {}) {
  const host = await load(MOD, { name: "peruse", herdr: { agents: () => AGENTS, settings: () => ({ zoom }) } });
  t.after(() => host.close());
  fill(host);
  before?.(host);
  const copy = await host.open({ inbox: true, float: true });
  const view = copy.view.inbox, log = [], keys = [];
  for (const name of ["show", "update"]) {
    const real = view.detail[name].bind(view.detail);
    view.detail[name] = (item, cx) => { log.push([name, item?.id ?? null]); real(item, cx); };
  }
  view.detail.onKey = (k) => { keys.push(k); return /^[0-9]$|^cmd-enter$/.test(k); };
  const scrolled = [];
  Object.defineProperty(view.scroll, "scroll_to_item", { value: (i) => scrolled.push(i) });
  if (size) await copy.send("inbox", "on_size_change", { width: size.width * zoom, height: size.height * zoom });
  await host.advance(600);
  const key = (id) => view.items.find((x) => x.id === id).key;
  return { host, copy, view, log, keys, scrolled, key,
    sel: () => view.selected?.id ?? null,
    press: async (...ks) => { for (const k of ks) await copy.key(k); },
    rows: () => walk(copy.tree).filter((n) => n.node.id?.startsWith("inbox-r-")).map((n) => n.node.id.slice(8)),
    opened: () => host.did.opened.filter((o) => o.props?.id).map((o) => o.props.id) };
}
const spool = (host, dir = join(host.home, SPOOL)) => Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile()).map((e) => { const p = join(e.parentPath, e.name); return [p, readFileSync(p, "base64")]; }));

test("it opens on what has waited longest, with two sides and the counts", async (t) => {
  const n = await inbox(t);
  assert.deepEqual(n.rows(), ALL);
  assert.equal(n.sel(), "rv-ask");
  assert.ok(n.copy.get("inbox-right"));
  assert.equal(n.copy.text(n.copy.get("inbox-counts")), "2 decisions · 1 draft · 1 to read");
  assert.deepEqual(n.copy.get("inbox-left").styles.w, [Math.round(1040 * 0.44)]);
  const row = n.copy.text(n.copy.get("inbox-r-rv-plan"));
  assert.match(row, /rv-plan.*Needs a decision.*Claude Code · web › checkout.*20m/);
});

test("selecting every item, with the keys and with clicks, leaves the spool byte for byte as it was", async (t) => {
  for (const size of [WIDE, NARROW]) {
    const n = await inbox(t, { size });
    const before = spool(n.host), focus = n.host.did.run.length;
    assert.ok(Object.keys(before).length > ALL.length);
    const seen = [n.sel()];
    for (let i = 1; i < ALL.length; i++) { await n.press("down"); seen.push(n.sel()); }
    assert.deepEqual(seen, ALL);
    for (const id of ALL) { await n.copy.click(`inbox-r-${id}`); await n.host.advance(500); assert.equal(n.sel(), id); }
    await n.press("right", "left", "tab", "shift-tab", "/", "escape");
    await n.host.advance(5000);
    assert.deepEqual(spool(n.host), before);
    assert.equal(n.host.did.run.length, focus, "no agent was focused");
    assert.deepEqual(n.opened(), []);
  }
});

test("a click selects; a double-click and Enter open the full review", async (t) => {
  const n = await inbox(t);
  await n.copy.click("inbox-r-rv-doc");
  assert.deepEqual([n.sel(), n.opened()], ["rv-doc", []]);
  await n.copy.click("inbox-r-rv-doc", { count: 2 });
  assert.deepEqual(n.opened(), ["rv-doc"]);
  await n.press("up", "enter");
  assert.deepEqual(n.opened(), ["rv-doc", "rv-notes"]);
});

test("one column: a double-click opens the row it began on, though the rows moved in between", async (t) => {
  for (const landed of ["inbox-r-rv-yes", "inbox-guard"]) {
    const n = await inbox(t, { size: NARROW });
    await n.host.advance(500);
    await n.copy.click("inbox-r-rv-doc");
    await n.copy.click(landed, { count: 2 });
    assert.deepEqual(n.opened(), ["rv-doc"]);
    assert.equal(n.sel(), "rv-doc");
    await n.host.advance(500);
    assert.equal(n.copy.get("inbox-guard"), undefined, "the detail takes presses again");
  }
});

test("keys: moving stops at the ends, and scrolls to the row, or the top for the first", async (t) => {
  const n = await inbox(t);
  const at = async (k) => { await n.press(k); return n.sel(); };
  assert.equal(await at("up"), "rv-ask");
  assert.equal(await at("j"), "rv-plan");
  assert.equal(await at("end"), "rv-no");
  assert.equal(await at("down"), "rv-no");
  assert.equal(await at("k"), "rv-yes");
  assert.equal(n.scrolled.at(-1), 6, "two headings and four rows come before it");
  assert.equal(await at("home"), "rv-ask");
  assert.equal(n.scrolled.at(-1), 0);
  const kids = n.copy.get("inbox-list").kids;
  assert.equal(kids.length, ALL.length + 2);
  assert.equal(kids[6].id, "inbox-r-rv-yes", "rows are direct children");
});

test("keys: Tab and Shift-Tab go round the filters, keeping the selection where it can", async (t) => {
  const n = await inbox(t);
  await n.press("tab");
  assert.deepEqual([n.view.filter, n.rows(), n.sel()], ["docs", ["rv-notes", "rv-doc"], "rv-notes"]);
  await n.press("shift-tab");
  assert.deepEqual([n.view.filter, n.sel()], ["all", "rv-notes"]);
  await n.press("shift-tab");
  assert.deepEqual([n.view.filter, n.rows()], ["choice", ["rv-ask"]]);
});

test("keys: → goes to the right side, which hears them first; ← and Esc come back", async (t) => {
  const n = await inbox(t);
  for (const back of ["left", "escape"]) {
    await n.press("right");
    assert.equal(n.view.side, "detail");
    n.keys.length = 0;
    await n.press("down", back);
    assert.deepEqual(n.keys, ["down", back]);
    assert.deepEqual([n.view.side, n.sel()], ["list", "rv-ask"]);
  }
  assert.equal(n.view.closing, false);
});

test("keys: digits and cmd-enter reach a selected decision from the list, and nothing else", async (t) => {
  const n = await inbox(t);
  await n.press("1", "0", "ctrl-enter");
  assert.deepEqual(n.keys, ["1", "0", "cmd-enter"]);
  await n.press("down", "1", "cmd-enter");
  assert.equal(n.keys.length, 3);
});

test("search: only Esc, ↑↓ and Enter are the list's while it has the keyboard", async (t) => {
  const n = await inbox(t);
  await n.press("/");
  await n.press("j", "n", "1", "tab", "end", "right");
  assert.deepEqual([n.sel(), n.view.filter, n.view.side, n.keys], ["rv-ask", "all", "list", []]);
  await n.press("down", "enter");
  assert.deepEqual([n.sel(), n.opened()], ["rv-plan", ["rv-plan"]]);
});

test("Esc: the search field, then the search, then the window", async (t) => {
  const n = await inbox(t);
  await n.press("/");
  n.copy.within(() => n.view.setQuery("CHECKOUT", n.copy.cx));
  await n.host.settle();
  assert.deepEqual([n.rows(), n.sel()], [["rv-plan"], "rv-plan"]);
  await n.press("escape");
  assert.deepEqual([n.view.searching, n.view.query], [false, "CHECKOUT"]);
  await n.press("escape");
  assert.deepEqual([n.view.query, n.rows(), n.view.closing], ["", ALL, false]);
  await n.press("escape");
  await n.host.advance(500);
  assert.equal(n.host.did.closed.length, 1);
});

test("no matches says so, and Clear filters brings the list back", async (t) => {
  const n = await inbox(t);
  await n.press("tab");
  n.copy.within(() => n.view.setQuery("zzz", n.copy.cx));
  await n.host.settle();
  assert.match(n.copy.text(), /No matches/);
  assert.equal(n.copy.get("inbox-right"), undefined);
  assert.deepEqual(n.log.at(-1), ["show", null]);
  await n.copy.click("inbox-clear");
  assert.deepEqual([n.rows(), n.view.filter, n.view.query], [ALL, "all", ""]);
});

test("nothing waiting, nothing at all and a missing folder each say so, with no right side", async (t) => {
  const quiet = await inbox(t, { fill: resolved });
  assert.match(quiet.copy.text(), /Nothing waiting on you/);
  assert.deepEqual(quiet.rows(), ["rv-yes", "rv-no"]);
  assert.equal(quiet.copy.get("inbox-right"), undefined);
  await quiet.press("down", "right", "enter");
  assert.deepEqual([quiet.view.side, quiet.opened()], ["list", ["rv-no"]]);
  const none = await inbox(t, { fill: () => {} });
  assert.match(none.copy.text(), /No reviews yet/);
  assert.equal(none.copy.get("inbox-retry"), undefined);
});

test("a folder that can't be read says so, and Retry reads it again; a list already up stays", async (t) => {
  let host;
  const deny = (h) => { host = h; chmodSync(join(h.home, SPOOL), 0o000); };
  const allow = () => chmodSync(join(host.home, SPOOL), 0o755);
  t.after(() => { try { allow(); } catch {} });
  const n = await inbox(t, { before: deny });
  assert.match(n.copy.text(), /Can't read the reviews folder/);
  assert.doesNotMatch(n.copy.text(), /No reviews yet/);
  allow();
  await n.copy.click("inbox-retry");
  assert.deepEqual(n.rows(), ALL);
  deny(host);
  await n.copy.within(() => n.view.load(n.copy.cx));
  await host.settle();
  assert.deepEqual(n.rows(), ALL);
  assert.ok(n.copy.get("inbox-stale"));
  allow();
});

test("a load that finishes after a later one is dropped", async (t) => {
  const n = await inbox(t);
  let go = () => {};
  const held = new Promise((r) => { go = r; });
  let first = true;
  n.host.state.deaf = true;
  n.host.state.onFile = (call, path) => { if (call === "readdir" && path.endsWith(SPOOL) && first) { first = false; return held; } };
  const list = n.view.reads;
  // The one held up is asked for first, and answers with the folder as it finds it when it is let go.
  const late = n.copy.within(() => n.view.load(n.copy.cx));
  n.host.write(`${SPOOL}/rv-plan/decision.json`, { decision: "approve", at: NOW });
  await n.copy.within(() => n.view.load(n.copy.cx));
  assert.equal(n.view.items.find((x) => x.id === "rv-plan").state, "approved");
  n.host.remove(`${SPOOL}/rv-plan/decision.json`);
  go();
  await late;
  assert.equal(n.view.reads, list + 2);
  assert.equal(n.view.items.find((x) => x.id === "rv-plan").state, "approved");
});

test("new requests wait behind \"N new\" until it is clicked, or n; the selection stays", async (t) => {
  for (const show of [(n) => n.copy.click("inbox-new"), (n) => n.press("n")]) {
    const n = await inbox(t);
    assert.equal(n.copy.get("inbox-new"), undefined);
    await n.press("down");
    review(n.host, "rv-late", { ago: 100 });
    await n.host.advance(100);
    assert.deepEqual(n.rows(), ALL);
    assert.match(n.copy.text(n.copy.get("inbox-new")), /1 new/);
    await show(n);
    assert.deepEqual(n.rows(), ["rv-late", ...ALL]);
    assert.deepEqual([n.sel(), n.copy.get("inbox-new")], ["rv-plan", undefined]);
  }
});

test("the right side is shown a selection once, then told how the same item stands", async (t) => {
  const n = await inbox(t);
  n.log.length = 0;
  await n.press("down");
  assert.deepEqual(n.log, [["show", "rv-plan"]]);
  n.host.write(`${SPOOL}/rv-plan/decision.json`, { decision: "approve", at: NOW });
  await n.host.advance(100);
  assert.deepEqual(n.log.at(-1), ["update", "rv-plan"]);
  assert.equal(n.view.selected.fate, "answered");
  assert.equal(n.rows()[1], "rv-plan", "it stays put");
  await n.press("up");
  assert.deepEqual(n.rows(), ["rv-ask", "rv-notes", "rv-doc", "rv-plan", "rv-yes", "rv-no"], "and settles once you move on");
});

test("a selected item that is deleted stays, says so and won't open", async (t) => {
  const n = await inbox(t);
  n.host.remove(`${SPOOL}/rv-ask`);
  await n.host.advance(100);
  assert.match(n.copy.text(n.copy.get("inbox-r-rv-ask")), /No longer available/);
  await n.press("enter", "1");
  assert.deepEqual([n.opened(), n.keys], [[], []]);
});

test("the layout waits for the window's size, follows it, and reads it before zoom", async (t) => {
  const n = await inbox(t, { size: null });
  assert.equal(n.copy.get("inbox-list"), undefined);
  await n.copy.send("inbox", "on_size_change", { width: 820, height: 700 });
  assert.ok(n.copy.get("inbox-right"));
  await n.copy.send("inbox", "on_size_change", { width: 818, height: 700 });
  assert.equal(n.copy.get("inbox-right"), undefined);
  assert.ok(n.copy.get("inbox-under"));
  assert.equal(n.copy.get("inbox-list").kids[1].id, "inbox-open", "the row and its detail are one child of the list");
  const zoomed = await inbox(t, { zoom: 2, size: NARROW });
  assert.ok(zoomed.copy.get("inbox-under"), "1120 window px at zoom 2 is 560");
});

test("closing mid-load draws and writes nothing more, and releases once", async (t) => {
  const n = await inbox(t);
  let released = 0;
  n.view.detail.release = () => { released++; };
  let go = () => {};
  n.host.state.onFile = (call) => (call === "readdir" ? new Promise((r) => { go = r; }) : undefined);
  n.copy.within(() => { n.view.load(n.copy.cx); });
  n.copy.close();
  go();
  await n.host.advance(500);
  n.view.close();
  assert.equal(released, 1);
});

test("the opener asks for min(1040, 92%) of Herdr's width, before zoom", async (t) => {
  for (const [width, zoom, want] of [[1400, 1, 1040], [1000, 1, 920], [1400, 2, 644]]) {
    const host = await load(OPENER, { herdr: { settings: () => ({ zoom }) } });
    t.after(() => host.close());
    host.state.viewport = { width, height: 900 };
    await host.open();
    assert.deepEqual((({ key, width, height }) => ({ key, width, height }))(host.did.opened[0]), { key: "peruse-inbox", width: want, height: 0.8 });
    assert.equal(host.did.closed.length, 1);
  }
});
