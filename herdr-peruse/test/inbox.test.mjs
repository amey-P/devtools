// The inbox's window and its queue, the real view in Node (scripts/harness/host.mjs). Its rules: inbox-core.test.mjs.
//   node --test herdr-peruse/test/inbox.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { load, walk } from "../../scripts/harness/host.mjs";
import { QUESTIONS } from "./notch.scenario.js";
import { acts } from "./inbox.scenario.js";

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
/** Its right side really acts. */
const acting = (t, o = {}) => inbox(t, { real: true, ...o });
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
async function inbox(t, { fill = seed, size = WIDE, zoom = 1, before, real = false, agents = () => AGENTS, terminals = () => [], panes = () => [] } = {}) {
  const host = await load(MOD, { name: "peruse", herdr: { agents, terminals, panes, settings: () => ({ zoom }) } });
  t.after(() => host.close());
  fill(host);
  before?.(host);
  const copy = await host.open({ inbox: true, float: true });
  const view = copy.view.inbox, log = [], keys = [];
  for (const name of ["show", "update"]) {
    const real = view.detail[name].bind(view.detail);
    view.detail[name] = (item, cx, o) => { log.push([name, item?.id ?? null]); real(item, cx, o); };
  }
  if (!real) view.detail.onKey = (k) => { keys.push(k); return /^[0-9]$|^cmd-enter$/.test(k); };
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
  await quiet.press("down", "enter");
  assert.deepEqual([quiet.view.side, quiet.opened(), quiet.copy.get("inbox-right")], ["list", ["rv-no"], undefined]);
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

// ---- acting: the real right side ---------------------------------------------

const TWO = [{ question: "First?", options: [{ label: "A" }, { label: "B" }] }, { question: "Second?", options: [{ label: "C" }, { label: "D" }] }];
const ONE = [{ question: "Only?", options: [{ label: "Yes" }, { label: "No" }] }];
const ask = (host, id, ago, more = {}) => review(host, id, { ago, kind: "choice", questions: ONE, ...more });
const three = (host) => { ask(host, "rv-1", 50); ask(host, "rv-2", 40, { terminal: "t-web" }); ask(host, "rv-3", 30); resolved(host); };
const file = (n, id, name) => { const v = n.host.read(`${SPOOL}/${id}/${name}.json`); return v && JSON.parse(v); };
const decided = (n) => readdirSync(join(n.host.home, SPOOL)).filter((id) => file(n, id, "decision")).sort();
/** Holds up the next write of `name`; call the result to let it go. */
function hold(n, name) {
  let go = () => {}, first = true;
  const held = new Promise((r) => { go = r; });
  n.host.state.onFile = (call, path) => { if (first && call === "writeFile" && path.endsWith(name)) { first = false; return held; } };
  return go;
}

test("submit writes one answer, shows it for 1.5 s, then selects the next one waiting, whose digits work", async (t) => {
  const n = await acting(t, { fill: three });
  await n.press("1");
  assert.deepEqual(file(n, "rv-1", "draft").choice.picks, [[0]]);
  await n.press("cmd-enter", "cmd-enter");
  assert.deepEqual(file(n, "rv-1", "decision"), { decision: "answer", at: n.host.state.now, answers: { "Only?": "Yes" } });
  await n.host.advance(1400);
  assert.equal(n.sel(), "rv-1");
  assert.match(n.copy.text(n.copy.get("dt-footer")), /Answered/);
  assert.match(n.copy.text(n.copy.get("dt-body")), /has your answer/);
  assert.doesNotMatch(n.copy.text(), /elsewhere|not sent/);
  await n.host.advance(150);
  assert.deepEqual([n.sel(), n.view.side], ["rv-2", "list"]);
  assert.equal(n.rows().indexOf("rv-1") > 1, true, "it went to Resolved");
  await n.host.advance(400);
  await n.press("2", "cmd-enter");
  assert.equal(file(n, "rv-2", "decision").answers["Only?"], "No");
  assert.deepEqual(decided(n), ["rv-1", "rv-2", "rv-no", "rv-yes"]);
});

test("after it moves on by itself, keys and clicks do nothing for GUARD_MS", async (t) => {
  const n = await acting(t, { fill: three });
  await n.press("1", "cmd-enter");
  await n.host.advance(1520);
  assert.equal(n.sel(), "rv-2");
  await n.press("1", "cmd-enter");
  await n.copy.click("cho-0-0");
  await n.copy.click("dt-explain");
  await n.copy.click("dt-dismiss");
  await n.host.settle();
  assert.deepEqual([file(n, "rv-2", "draft"), file(n, "rv-2", "decision"), n.view.detail.asking], [null, null, false]);
  await n.host.advance(400);
  await n.press("1", "cmd-enter");
  assert.equal(file(n, "rv-2", "decision").answers["Only?"], "Yes");
});

test("a held key acts once, and still moves", async (t) => {
  const n = await acting(t, { fill: three });
  await n.press("1");
  await n.copy.key("1", { held: true });
  assert.equal(n.view.detail.page.form.answerOf(0), "Yes");
  await n.copy.key("cmd-enter", { held: true });
  assert.equal(file(n, "rv-1", "decision"), null);
  await n.press("cmd-enter");
  for (let i = 0; i < 30; i++) { await n.host.advance(100); await n.copy.key("1", { held: true }); await n.copy.key("cmd-enter", { held: true }); }
  assert.deepEqual(decided(n), ["rv-1", "rv-no", "rv-yes"]);
  await n.copy.key("down", { held: true });
  assert.equal(n.sel(), "rv-3");
});

test("moving, filtering, searching or changing side calls off moving on; so does closing", async (t) => {
  for (const act of [["down", "up"], ["tab", "shift-tab"], ["right"], ["right", "left"], ["/"]]) {
    const n = await acting(t, { fill: three });
    await n.press("1", "cmd-enter");
    await n.host.advance(500);
    await n.press(...act);
    const at = n.sel();
    await n.host.advance(3000);
    assert.equal(n.sel(), at, act.join());
  }
  const n = await acting(t, { fill: three });
  await n.press("1", "cmd-enter");
  n.copy.within(() => n.view.closeWindow());
  await n.host.advance(3000);
  assert.deepEqual([n.view.sel, n.host.did.closed.length], [n.key("rv-1"), 1]);
});

test("the last one answered: the quiet state, after the same 1.5 s", async (t) => {
  const n = await acting(t, { fill: (h) => { ask(h, "rv-1", 5); resolved(h); } });
  await n.press("right", "1", "cmd-enter");
  await n.host.advance(1400);
  assert.ok(n.copy.get("inbox-right"));
  assert.doesNotMatch(n.copy.text(), /Nothing waiting/);
  await n.host.advance(200);
  assert.match(n.copy.text(), /Nothing waiting on you/);
  assert.deepEqual([n.copy.get("inbox-right"), n.view.side], [undefined, "list"]);
});

test("nothing more behind this filter: the answer stays up rather than jump to an old one", async (t) => {
  const n = await acting(t);
  await n.press("shift-tab");
  await n.host.advance(500);
  n.copy.within(() => { const f = n.view.detail.page.form; f.qs.forEach((_, i) => { f.picks[i] = new Set([0]); }); n.view.detail.submit(n.copy.cx); });
  await n.host.advance(3000);
  assert.deepEqual([n.sel(), decided(n)], ["rv-ask", ["rv-ask", "rv-no", "rv-yes"]]);
});

test("an answer goes to the review it was drawn on, though the selection has moved while it is written", async (t) => {
  const n = await acting(t, { fill: three });
  await n.press("1");
  const go = hold(n, "decision.json");
  await n.press("cmd-enter", "down");
  await n.host.advance(500);
  await n.press("2");
  go();
  await n.host.advance(3000);
  assert.equal(file(n, "rv-1", "decision").answers["Only?"], "Yes");
  assert.deepEqual([file(n, "rv-2", "decision"), file(n, "rv-2", "draft").choice.picks, n.sel()], [null, [[1]], "rv-2"]);
});

test("while the next one loads, the page on its way out takes no key and no press", async (t) => {
  const n = await acting(t, { fill: three });
  await n.press("1");
  let go = () => {};
  n.host.state.onFile = (call, path) => (call === "readFile" && path.endsWith("rv-2/draft.json") ? new Promise((r) => { go = r; }) : undefined);
  await n.press("down");
  await n.press("2", "cmd-enter"); // keys are for the selection, which isn't here yet
  assert.deepEqual(decided(n), ["rv-no", "rv-yes"]);
  n.host.state.deaf = true; // the list's own reads would hang on the same file
  for (const id of ["cho-0-1", "cho-0-other", "chn-0", "dt-submit", "dt-explain", "dt-dismiss"]) await n.copy.click(id);
  assert.deepEqual(decided(n), ["rv-no", "rv-yes"]);
  assert.deepEqual([file(n, "rv-1", "draft").choice.picks, file(n, "rv-2", "draft"), n.view.detail.page.ask], [[[0]], null, null]);
  go();
});

test("a button drawn for one page does nothing on the next", async (t) => {
  const n = await acting(t, { fill: three });
  await n.press("1");
  const old = ["dt-submit", "dt-explain", "dt-dismiss"].map((id) => n.copy.get(id).handlers.find((h) => h.event === "on_click").fn);
  await n.press("down");
  await n.host.advance(500);
  await n.press("2");
  for (const fn of old) n.copy.within(fn, {}, n.copy.cx);
  await n.host.settle();
  assert.deepEqual([decided(n), n.view.detail.asking], [["rv-no", "rv-yes"], false]);
});

test("one column: the last page is never drawn under the next one's row", async (t) => {
  const n = await acting(t, { fill: three, size: NARROW });
  await n.press("1");
  n.host.state.onFile = (call, path) => (call === "readFile" && path.endsWith("rv-2/draft.json") ? new Promise(() => {}) : undefined);
  await n.press("down");
  assert.ok(n.copy.get("inbox-under"));
  assert.equal(n.copy.get("chq-0"), undefined);
  assert.equal(n.copy.get("dt-submit"), undefined);
});

test("a reload never moves the person off the item they are on; what does move by itself is guarded", async (t) => {
  let agents = AGENTS;
  const n = await acting(t, { agents: () => agents, fill: (h) => { ask(h, "rv-1", 50); ask(h, "rv-2", 40); ask(h, "rv-3", 30, { terminal: "t-web" }); } });
  n.copy.within(() => n.view.setQuery("search", n.copy.cx));
  await n.host.advance(1000);
  assert.deepEqual([n.sel(), n.rows()], ["rv-1", ["rv-1", "rv-2"]]);
  // Its tab is renamed: neither of them matches any more.
  agents = [{ ...AGENTS[0], tab_name: "renamed" }, { ...AGENTS[1], tab_name: "search" }];
  n.copy.within(() => { n.view.load(n.copy.cx); });
  await n.host.settle();
  assert.deepEqual([n.sel(), n.rows()], ["rv-1", ["rv-1", "rv-3"]]);
  // The person's own filter does move it, to something they haven't seen.
  n.copy.within(() => n.view.setQuery("sear", n.copy.cx));
  await n.host.settle();
  assert.equal(n.sel(), "rv-3");
  await n.press("1", "cmd-enter");
  assert.deepEqual([file(n, "rv-3", "draft"), decided(n)], [null, []]);
  await n.host.advance(400);
  await n.press("1", "cmd-enter");
  assert.deepEqual(decided(n), ["rv-3"]);
});

test("Show it lands on the newer version, though its new title doesn't match the search", async (t) => {
  const n = await acting(t, { fill: (h) => { ask(h, "rv-a", 50, { title: "Alpha", session: "s" }); ask(h, "rv-b", 40, { title: "Alpha too" }); } });
  n.copy.within(() => n.view.setQuery("alpha", n.copy.cx));
  await n.host.advance(1000);
  n.host.write(`${SPOOL}/rv-a/cancelled`, "replaced");
  ask(n.host, "rv-a2", 1, { title: "Beta", session: "s", version: 2 });
  await n.host.advance(500);
  await n.copy.click("dt-newer");
  await n.host.advance(500);
  assert.equal(n.sel(), "rv-a2");
});

test("the shown version is deleted with a newer one there: Show it and n both reach it", async (t) => {
  for (const go of [(n) => n.copy.click("dt-newer"), (n) => n.press("n")]) {
    const n = await acting(t, { fill: (h) => ask(h, "rv-a", 50, { session: "s" }) });
    n.host.state.deaf = true;
    n.host.remove(`${SPOOL}/rv-a`);
    n.host.state.deaf = false;
    ask(n.host, "rv-a2", 1, { session: "s", version: 2 });
    await n.host.advance(500);
    assert.equal(n.sel(), "rv-a");
    await go(n);
    await n.host.advance(500);
    assert.deepEqual([n.sel(), n.view.detail.page.item.id], ["rv-a2", "rv-a2"]);
  }
});

test("moving on after an answer is about that version only", async (t) => {
  for (const other of [true, false]) {
    const n = await acting(t, { fill: (h) => { ask(h, "rv-a", 50, { session: "s" }); if (other) ask(h, "rv-b", 40); } });
    await n.press("1", "cmd-enter");
    ask(n.host, "rv-a2", 1, { session: "s", version: 2 });
    await n.host.advance(300);
    if (other) await n.copy.click("dt-newer");
    await n.host.advance(3000);
    assert.equal(n.sel(), other ? "rv-a2" : "rv-a", other ? "the person has moved to it" : "it is offered, not swapped in");
  }
  // Another version is on show, by no move of the person's: that one wasn't answered.
  const o = await acting(t, { fill: three });
  o.copy.within(() => { o.view.onOutcome(o.key("rv-1"), "answered", "rv-0"); });
  await o.host.advance(3000);
  assert.equal(o.sel(), "rv-1");
  // A pick in it counts as moving too.
  const n = await acting(t, { fill: three });
  n.copy.within(() => { n.view.onOutcome(n.key("rv-1"), "answered", "rv-1"); });
  await n.press("1");
  await n.host.advance(3000);
  assert.equal(n.sel(), "rv-1");
});

test("nothing waits: a click on a row, or →, opens its right side; Esc goes back to the centred list", async (t) => {
  for (const go of [(n) => n.copy.click("inbox-r-rv-no"), (n) => n.press("down", "right")]) {
    const n = await acting(t, { fill: resolved });
    assert.equal(n.copy.get("inbox-right"), undefined);
    await go(n);
    await n.host.advance(500);
    assert.match(n.copy.text(n.copy.get("dt-outcome")), /Changes requested/);
    assert.doesNotMatch(n.copy.text(), /Nothing waiting on you/);
    assert.ok(n.copy.get("dt-discard"));
    await n.press("escape");
    assert.match(n.copy.text(), /Nothing waiting on you/);
    assert.deepEqual([n.copy.get("inbox-right"), n.view.closing, n.view.side, n.sel()], [undefined, false, "list", "rv-no"]);
    await n.press("escape");
    assert.equal(n.view.closing, true);
  }
  const n = await acting(t, { fill: resolved });
  await n.copy.click("inbox-r-rv-no");
  await n.copy.click("inbox-guard", { count: 2 });
  assert.deepEqual(n.opened(), ["rv-no"], "a double-click still opens it");
});

test("the first question to come in while nothing waits is selected, guarded, unless a row is open", async (t) => {
  const n = await acting(t, { fill: resolved });
  ask(n.host, "rv-new", 1);
  await n.host.settle();
  assert.equal(n.sel(), "rv-new");
  await n.press("1");
  assert.equal(file(n, "rv-new", "draft"), null);
  await n.host.advance(500);
  await n.press("1");
  assert.deepEqual(file(n, "rv-new", "draft").choice.picks, [[0]]);
  const reading = await acting(t, { fill: resolved });
  await reading.copy.click("inbox-r-rv-no");
  ask(reading.host, "rv-new", 1);
  await reading.host.advance(500);
  assert.equal(reading.sel(), "rv-no");
  assert.ok(reading.copy.get("inbox-right"));
});

test("Enter on the right side of a plan does what its button says; on an unread document it has none", async (t) => {
  const n = await acting(t);
  await n.press("down");
  await n.host.advance(500);
  await n.press("right", "enter");
  assert.deepEqual(n.opened(), ["rv-plan"]);
  await n.press("left", "down", "down");
  await n.host.advance(500);
  assert.equal(n.sel(), "rv-doc");
  assert.doesNotMatch(n.copy.text(n.copy.get("dt-footer")), /↵/);
  await n.press("right", "enter");
  assert.deepEqual(n.opened(), ["rv-plan"]);
});

test("once the footer's question closes, presses and Enter wait: its buttons were where others are now", async (t) => {
  for (const close of [(n) => n.copy.click("dt-cancel"), (n) => n.press("escape"), (n) => n.press("enter"), (n) => n.copy.click("dt-body")]) {
    const n = await acting(t, { fill: three });
    await n.press("1");
    await n.copy.click("dt-dismiss");
    await n.host.advance(400);
    await close(n);
    assert.equal(n.copy.get("dt-confirm"), undefined);
    await n.host.advance(150);
    await n.copy.click("dt-explain");
    await n.copy.click("dt-submit");
    await n.press("enter");
    assert.deepEqual([decided(n), n.opened()], [["rv-no", "rv-yes"], []]);
    await n.host.advance(400);
    await n.copy.click("dt-submit");
    assert.equal(file(n, "rv-1", "decision").decision, "answer");
  }
});

test("a press or a move away from the footer's question cancels it, from either side", async (t) => {
  for (const [side, away] of [["list", (n) => n.copy.click("cho-0-1")], ["detail", (n) => n.copy.click("cho-0-1")], ["list", (n) => n.copy.click("inbox-r-rv-1")],
    ["list", (n) => n.copy.click("inbox-search")], ["list", (n) => n.copy.click("inbox-settings")], ["detail", (n) => n.copy.click("dt-go")]]) {
    const n = await acting(t, { fill: three });
    if (side === "detail") await n.press("right");
    await n.copy.click("dt-dismiss");
    await n.host.advance(400);
    await n.press("right");
    await away(n);
    assert.equal(n.copy.get("dt-confirm"), undefined, String(away));
    await n.press("enter");
    await n.host.settle();
    assert.equal(file(n, "rv-1", "decision"), null);
  }
  for (const side of ["list", "detail"]) {
    const n = await acting(t, { fill: three });
    if (side === "detail") await n.press("right");
    await n.copy.click("dt-dismiss");
    await n.press("up"); // already the first
    assert.equal(n.view.detail.asking, false);
    await n.copy.key("x");
    await n.host.advance(400);
    await n.copy.click("dt-dismiss");
    await n.press("down");
    assert.deepEqual([n.sel(), n.view.detail.asking], ["rv-2", false], side);
  }
});

test("a field that was about to get the keyboard doesn't, once the keys went elsewhere", async (t) => {
  const n = await acting(t, { fill: three });
  const field = async (...keys) => {
    let focused = 0;
    await n.press("0");
    const s = n.view.detail.page.form.focusing;
    Object.defineProperty(s, "focus", { value: () => { focused++; } });
    await n.press(...keys);
    await n.host.advance(100);
    return focused;
  };
  assert.equal(await field(), 1);
  await n.press("0"); // off again
  assert.equal(await field("shift-tab"), 0); // Decisions: the same item stays selected
  assert.equal(n.sel(), "rv-1");
  await n.press("tab", "0");
  assert.equal(await field("down", "up"), 0);
  await n.host.advance(500);
  await n.press("/", "escape");
  let searched = 0;
  Object.defineProperty(n.view.search, "focus", { value: () => { searched++; } });
  await n.press("/", "escape");
  await n.host.advance(100);
  assert.equal(searched, 0);
  await n.press("/");
  await n.host.advance(100);
  assert.equal(searched, 1);
});

test("a failed write keeps the picks, stays, and Retry sends them", async (t) => {
  const n = await acting(t, { fill: three });
  await n.press("1");
  let tries = 0;
  n.host.state.onFile = (call, path) => { if (call === "writeFile" && path.endsWith("decision.json")) { tries++; throw new Error("disk full"); } };
  n.copy.within(() => { n.view.detail.submit(n.copy.cx); n.view.detail.submit(n.copy.cx); });
  await n.host.advance(3000);
  assert.equal(n.sel(), "rv-1");
  assert.equal(tries, 1, "a double press isn't a retry");
  assert.match(n.copy.text(n.copy.get("dt-footer")), /Your picks are kept.*Retry/);
  assert.equal(n.view.detail.page.form.answerOf(0), "Yes");
  n.host.state.onFile = null;
  await n.copy.click("dt-submit");
  assert.equal(file(n, "rv-1", "decision").answers["Only?"], "Yes");
  await n.host.advance(1600);
  assert.equal(n.sel(), "rv-2");
});

test("decided elsewhere first: the first answer stands, it says so, and the picks stay up", async (t) => {
  const n = await acting(t, { fill: three });
  await n.press("1");
  n.host.state.deaf = true;
  const theirs = { decision: "answer", at: NOW, answers: { "Only?": "No" } };
  n.host.write(`${SPOOL}/rv-1/decision.json`, theirs);
  await n.press("cmd-enter");
  await n.host.advance(3000);
  assert.deepEqual(file(n, "rv-1", "decision"), theirs);
  assert.equal(n.sel(), "rv-1");
  assert.match(n.copy.text(n.copy.get("dt-banner")), /Answered elsewhere/);
  assert.match(n.copy.text(n.copy.get("dt-body")), /No.*What you had here, not sent/);
});

test("Dismiss asks first; Esc, Cancel, a stray Enter and moving away write nothing", async (t) => {
  const n = await acting(t, { fill: three });
  const before = spool(n.host);
  for (const out of [() => n.press("escape"), () => n.press("enter"), () => n.copy.click("dt-cancel"), () => n.press("down", "up")]) {
    await n.copy.click("dt-dismiss");
    assert.match(n.copy.text(n.copy.get("dt-footer")), /Dismiss this question\? Claude Code falls back to its own prompt/);
    await n.host.advance(500);
    await out();
    await n.host.advance(500);
    assert.equal(n.copy.get("dt-confirm"), undefined);
    assert.deepEqual([n.sel(), n.view.closing, n.opened()], ["rv-1", false, []]);
  }
  await n.copy.click("dt-dismiss");
  await n.press("1", "cmd-enter", "space");
  await n.copy.click("dt-confirm"); // a double-click's second
  assert.deepEqual(spool(n.host), before);
  await n.host.advance(400);
  await n.press("tab", "enter");
  assert.deepEqual(file(n, "rv-1", "decision"), { decision: "dismissed", at: n.host.state.now });
  assert.doesNotMatch(n.copy.text(), /elsewhere/);
  await n.host.advance(1600);
  assert.equal(n.sel(), "rv-2");
});

const versions = (host) => {
  ask(host, "rv-1", 5);
  review(host, "rv-old", { ago: 300, session: "s", files: { cancelled: "replaced" } });
  review(host, "rv-new", { ago: 200, session: "s", version: 2, files: done("approve", 100) });
};
const exists = (n, id) => n.host.read(`${SPOOL}/${id}/request.json`) !== null;
/** The old plan selected, and Discard asked about. */
async function discarding(t) {
  const n = await acting(t, { fill: versions });
  await n.copy.click("inbox-r-rv-new");
  await n.host.advance(500);
  await n.copy.click("dt-discard");
  assert.match(n.copy.text(n.copy.get("dt-footer")), /Discard 2 versions\?/);
  await n.host.advance(400);
  return n;
}

test("Discard deletes the versions it named, says so, and moves on", async (t) => {
  const n = await discarding(t);
  await n.copy.click("dt-confirm");
  assert.deepEqual(readdirSync(join(n.host.home, SPOOL)), ["rv-1"]);
  assert.match(n.copy.text(n.copy.get("dt-banner")), /Discarded/);
  await n.host.advance(1600);
  assert.deepEqual([n.sel(), n.rows()], ["rv-1", ["rv-1"]]);
});

test("Discard never takes a version that came after it asked, and cancelling takes none", async (t) => {
  const n = await discarding(t);
  await n.copy.click("dt-cancel");
  assert.ok(exists(n, "rv-old") && exists(n, "rv-new"));
  await n.host.advance(400);
  await n.copy.click("dt-discard");
  await n.host.advance(400);
  review(n.host, "rv-newer", { ago: 1, session: "s", version: 3 });
  await n.host.advance(100);
  await n.copy.click("dt-confirm");
  assert.deepEqual(["rv-old", "rv-new", "rv-newer"].map((id) => exists(n, id)), [false, false, true]);
});

test("Discard refuses when one of them waits for an answer or has changed, and says why", async (t) => {
  for (const [change, why] of [
    [(n) => n.host.remove(`${SPOOL}/rv-old/cancelled`), /is waiting for an answer/],
    [(n) => n.host.write(`${SPOOL}/rv-old/decision.json`, { decision: "deny", at: NOW }), /changed since you asked/],
  ]) {
    const n = await discarding(t);
    n.host.state.deaf = true;
    change(n);
    await n.copy.click("dt-confirm");
    assert.ok(exists(n, "rv-old") && exists(n, "rv-new"));
    assert.match(n.copy.text(n.copy.get("dt-ask-says")), why);
    assert.equal(n.copy.get("dt-confirm"), undefined);
    await n.host.advance(3000);
    assert.equal(n.sel(), "rv-new");
  }
});

test("a delete that fails is reported, and the list is read again", async (t) => {
  const n = await discarding(t);
  n.host.state.onFile = (call, path) => { if (call === "unlink" && path.includes("rv-old")) throw new Error("not allowed"); };
  const reads = n.view.reads;
  await n.copy.click("dt-confirm");
  assert.match(n.host.did.notes[0].body, /Could not discard all.*not allowed/);
  assert.ok(n.view.reads > reads);
  assert.ok(exists(n, "rv-old"));
});

test("a newer version is offered; Show it moves the row too, and the rest still waits", async (t) => {
  const n = await acting(t, { fill: (h) => { review(h, "rv-a", { ago: 30, session: "s" }); ask(h, "rv-b", 20); } });
  n.host.write(`${SPOOL}/rv-a/cancelled`, "replaced");
  review(n.host, "rv-a2", { ago: 5, session: "s", version: 2, content: "Second" });
  ask(n.host, "rv-c", 1);
  await n.host.advance(500);
  assert.deepEqual([n.sel(), n.rows()], ["rv-a", ["rv-a", "rv-b"]]);
  assert.match(n.copy.text(n.copy.get("dt-banner")), /newer version is waiting/);
  await n.copy.click("dt-newer");
  await n.host.advance(500);
  assert.deepEqual([n.sel(), n.rows()], ["rv-a2", ["rv-b", "rv-a2"]], "in its own place: it was asked later");
  assert.ok(walk(n.copy.tree).some(({ node }) => node.tag === "TextView.markdown" && node.styles.new[1] === "Second"));
  assert.equal(n.copy.get("dt-banner"), undefined);
  assert.match(n.copy.text(n.copy.get("inbox-new")), /1 new/);
});

test("a press in the right side's body, on its text too, gives it the keys", async (t) => {
  for (const id of ["dt-body", /^dt-\d+-0$/]) {
    const n = await acting(t);
    await n.press("down");
    await n.host.advance(500);
    // A text block has no id of its own: press the element around it.
    const hit = walk(n.copy.tree).find(({ node }) => (typeof id === "string" ? node.id === id : id.test(String(node.styles.new?.[0]))));
    const path = [hit.node, ...[...hit.around].reverse()];
    n.copy.stopped = false;
    for (const node of path) { for (const h of node.handlers) if (h.event === "on_mouse_down") n.copy.within(h.fn, {}, n.copy.cx); if (n.copy.stopped) break; }
    assert.equal(n.view.side, "detail", String(id));
  }
});

test("closing right after an answer still writes it, whole", async (t) => {
  const n = await acting(t, { fill: three });
  await n.press("1");
  const go = hold(n, "decision.json");
  await n.press("cmd-enter", "escape");
  await n.host.advance(500);
  assert.equal(n.host.did.closed.length, 0, "it waits for the write");
  go();
  await n.host.settle();
  assert.equal(n.host.did.closed.length, 1);
  assert.equal(file(n, "rv-1", "decision").answers["Only?"], "Yes");
  const stuck = await acting(t, { fill: three });
  await stuck.press("1");
  hold(stuck, "decision.json");
  await stuck.press("cmd-enter", "escape");
  await stuck.host.advance(2500);
  assert.equal(stuck.host.did.closed.length, 1, "but not for ever");
  assert.equal(stuck.host.read(`${SPOOL}/rv-1/decision.json`), null);
});

test("an answer doesn't wait for the draft it came from, and closing can't lose it", async (t) => {
  const n = await acting(t, { fill: three });
  hold(n, "draft.json");
  await n.press("1", "cmd-enter", "escape");
  await n.host.advance(3000);
  assert.equal(file(n, "rv-1", "decision").answers["Only?"], "Yes");
  assert.equal(n.host.did.closed.length, 1);
  assert.deepEqual(n.host.did.notes, []);
});

test("a window that closes on an answer or picks not yet written says which review", async (t) => {
  for (const close of [async (n) => { await n.press("escape"); await n.host.advance(3000); }, async (n) => n.copy.close()]) {
    const n = await acting(t, { fill: three });
    await n.press("1");
    hold(n, "decision.json");
    await n.press("cmd-enter");
    await close(n);
    assert.deepEqual(n.host.did.notes.map((x) => x.body.match(/your \w+ on “.*”/)[0]), ["your decision on “rv-1”"]);
    const d = await acting(t, { fill: three });
    hold(d, "draft.json");
    await d.press("1", "2");
    await close(d);
    assert.deepEqual(d.host.did.notes.map((x) => x.body.match(/your \w+ on “.*”/)[0]), ["your picks on “rv-1”"]);
  }
});

test("picks that can't be saved say so, Retry saves them, and closing without warns", async (t) => {
  for (const retry of [true, false]) {
    const n = await acting(t, { fill: three });
    n.host.state.onFile = (call, path) => { if (call === "writeFile" && path.endsWith("draft.json")) throw new Error("disk full"); };
    await n.press("1");
    assert.match(n.copy.text(n.copy.get("dt-unsaved")), /could not be saved/);
    n.host.state.onFile = null;
    if (retry) {
      await n.copy.click("dt-save");
      assert.equal(n.copy.get("dt-unsaved"), undefined);
      assert.deepEqual(file(n, "rv-1", "draft").choice.picks, [[0]]);
    }
    await n.press("escape");
    await n.host.advance(3000);
    assert.equal(n.host.did.notes.length, retry ? 0 : 1);
  }
});

/** The full review of a decision, open beside the inbox. */
const beside = async (n, id) => { const c = await n.host.open({ id, float: true }); await n.host.advance(600); return c; };
const set = async (n, copy, form, field, i, v) => { copy.within(() => { form()[field][i] = v; if (field === "other") form().otherOn[i] = true; form().onChange(); }); await n.host.settle(); };

test("the inbox and the full review of one decision keep each other's changes", async (t) => {
  const n = await acting(t, { fill: (h) => { ask(h, "rv-1", 50, { questions: TWO }); } });
  const full = await beside(n, "rv-1"), here = () => n.view.detail.page.form, there = () => full.view.reader.choice;
  await set(n, full, there, "notes", 0, "a note");
  n.copy.within(() => here().pick(0, 0, n.copy.cx));
  await n.host.settle();
  await n.host.advance(1000);
  assert.deepEqual(there().toDraft().picks[0], [0], "shown in the full review before anything changes there");
  await set(n, full, there, "notes", 0, "a note, longer");
  await set(n, n.copy, here, "other", 1, "Redis");
  full.within(() => there().pick(0, 1, full.cx));
  await n.host.advance(1000);
  const want = { picks: [[1], []], other: ["", "Redis"], otherOn: [false, true], notes: ["a note, longer", ""], unclear: ["", ""] };
  assert.deepEqual(file(n, "rv-1", "draft").choice, want);
  assert.deepEqual([here().toDraft(), there().toDraft()], [want, want]);
});

test("a save over a draft it hasn't seen keeps what is there, in both views", async (t) => {
  for (const which of ["inbox", "full"]) {
    const n = await acting(t, { fill: (h) => { ask(h, "rv-1", 50); } });
    const full = await beside(n, "rv-1");
    n.host.state.deaf = true; // neither has heard
    n.host.write(`${SPOOL}/rv-1/draft.json`, { choice: { notes: ["theirs"] } });
    const copy = which === "inbox" ? n.copy : full, form = () => (which === "inbox" ? n.view.detail.page.form : full.view.reader.choice);
    copy.within(() => form().pick(0, 0, copy.cx));
    await n.host.advance(1000);
    const { picks, notes } = file(n, "rv-1", "draft").choice;
    assert.deepEqual([picks, notes, form().notes], [[[0]], ["theirs"], ["theirs"]], which);
  }
});

test("a link in the spool is no review: it is never listed, and Discard follows none", async (t) => {
  const outside = (h) => { h.write("other/keep.txt", "mine"); h.write("other/request.json", { ...JSON.parse(h.read(`${SPOOL}/rv-1/request.json`)), id: "rv-link", title: "Linked", terminal: "t-web" }); };
  const listed = await acting(t, { fill: (h) => { ask(h, "rv-1", 5); outside(h); symlinkSync(h.at("other"), h.at(`${SPOOL}/rv-link`)); } });
  assert.deepEqual(listed.rows(), ["rv-1"]);
  const n = await discarding(t);
  outside(n.host);
  symlinkSync(n.host.at("other"), n.host.at(`${SPOOL}/rv-new/linked`)); // inside one: the link goes, not what it points at
  await n.copy.click("dt-confirm");
  assert.equal(exists(n, "rv-new"), false);
  assert.equal(n.host.read("other/keep.txt"), "mine");
  // Swapped for a link after it was asked about.
  const m = await discarding(t);
  outside(m.host);
  m.host.state.deaf = true;
  m.host.remove(`${SPOOL}/rv-new`);
  symlinkSync(m.host.at("other"), m.host.at(`${SPOOL}/rv-new`));
  await m.copy.click("dt-confirm");
  assert.match(m.copy.text(m.copy.get("dt-banner")), /No longer available/);
  assert.deepEqual([m.host.read("other/keep.txt"), exists(m, "rv-old")], ["mine", true]);
});

test("an agent that reports nothing but whose terminal runs still waits: no Agent gone, no Discard", async (t) => {
  const fill = (h) => { ask(h, "rv-1", 5, { terminal: "t-quiet" }); review(h, "rv-d", { ago: 3, kind: "doc", mode: "send" }); };
  const n = await acting(t, { fill, terminals: () => [{ address: "t-quiet" }] });
  assert.match(n.copy.text(n.copy.get("inbox-r-rv-1")), /Needs a decision/);
  assert.deepEqual([n.copy.get("dt-discard"), n.copy.get("dt-go")], [undefined, undefined]);
  await n.press("1", "cmd-enter");
  assert.ok(file(n, "rv-1", "decision"));
  // Seen as gone, and back by the time Discard is confirmed.
  let terminals = [];
  const m = await acting(t, { fill, terminals: () => terminals });
  await m.copy.click("inbox-r-rv-1");
  await m.host.advance(500);
  await m.copy.click("dt-discard");
  await m.host.advance(400);
  terminals = [{ address: "t-quiet" }];
  await m.copy.click("dt-confirm");
  assert.match(m.copy.text(m.copy.get("dt-ask-says")), /is waiting/);
  assert.ok(exists(m, "rv-1"));
});

test("a decision is kept until its agent has had time to read it", async (t) => {
  const n = await acting(t, { fill: three });
  n.host.write(`${SPOOL}/rv-1/decision.json`, { decision: "dismissed", at: n.host.state.now });
  await n.host.advance(100);
  for (const [wait, there] of [[400, true], [6000, false]]) {
    await n.copy.click("dt-discard");
    await n.host.advance(wait);
    await n.copy.click("dt-confirm");
    assert.equal(exists(n, "rv-1"), there);
    if (there) { assert.match(n.copy.text(n.copy.get("dt-ask-says")), /may not have read/); await n.copy.click("dt-cancel"); await n.host.advance(400); }
  }
});

test("Discard takes the request it was asked about, not another one under the same name, nor what it can't read", async (t) => {
  const path = `${SPOOL}/rv-new/request.json`;
  for (const [change, why] of [[(n) => n.host.write(path, { ...JSON.parse(n.host.read(path)), created: 5 }), /changed/], [(n) => n.host.write(path, { ...JSON.parse(n.host.read(path)), terminal: "t-web" }), /No longer available/],
    [(n) => n.host.write(path, { ...JSON.parse(n.host.read(path)), session: "other" }), /No longer available/], [(n) => n.host.remove(path), /No longer available/]]) {
    const n = await discarding(t);
    n.host.state.deaf = true;
    change(n);
    await n.copy.click("dt-confirm");
    assert.match(n.copy.text(), why);
    assert.ok(file(n, "rv-new", "decision") && exists(n, "rv-old"));
  }
});

test("a delete that fails stops there, and leaves the review listed as it was, to try again", async (t) => {
  for (const stuck of ["rv-new/decision.json", "rv-new/request.json", "rv-new/draft.json"]) {
    const n = await discarding(t);
    n.host.write(`${SPOOL}/rv-new/draft.json`, []);
    n.host.state.onFile = (call, path) => { if (call === "unlink" && path.endsWith(stuck)) throw new Error("not allowed"); };
    await n.copy.click("dt-confirm");
    await n.host.advance(3000);
    assert.deepEqual([n.sel(), n.view.selected.state, n.view.selected.removed], ["rv-new", "approved", undefined], stuck);
    assert.match(n.copy.text(n.copy.get("dt-footer")), /not allowed.*Retry/);
    n.host.state.onFile = null;
    await n.copy.click("dt-confirm");
    assert.deepEqual(readdirSync(join(n.host.home, SPOOL)), ["rv-1"]);
  }
  const n = await discarding(t);
  n.host.state.onFile = (call, path) => { if (call === "unlink" && path.includes("rv-old")) throw new Error("not allowed"); };
  await n.copy.click("dt-confirm");
  assert.ok(exists(n, "rv-old") && exists(n, "rv-new"), "nothing after the one that failed");
});

const reading = (t, o = {}) => acting(t, { fill: (h) => { review(h, "rv-d", { ago: 50, kind: "doc", mode: "send", content: "Body" }); ask(h, "rv-2", 40); }, ...o });
const toDoc = async (n) => { await n.copy.click("inbox-r-rv-d"); await n.host.advance(500); };
const NOTE = [{ id: "n1", block: null, type: "general", text: "Hm" }];

test("Done reading is refused while the full review has it open, and why is said", async (t) => {
  for (const [files, open] of [
    [{ "meta.json": { pane: "p9", tab: "t" } }, true], [{ "meta.json": { pane: "closed", tab: "t" } }, false],
    [{ "meta.json": { overlay: "o1", pane: null }, "seen.json": { opened_at: 20, deferred_at: 10 } }, true],
    [{ "meta.json": { overlay: "o1", pane: null }, "seen.json": { opened_at: 20, deferred_at: 30 } }, false],
  ]) {
    const n = await reading(t, { panes: () => [{ pane: "p9", mod: "peruse" }], fill: (h) => { review(h, "rv-d", { kind: "doc", mode: "send", files }); ask(h, "rv-2", 40); } });
    await toDoc(n);
    await n.copy.click("dt-done");
    assert.equal(!file(n, "rv-d", "decision"), open, JSON.stringify(files));
    if (!open) continue;
    assert.match(n.copy.text(n.copy.get("dt-footer")), /open in the full review/);
    await n.host.advance(3000);
    assert.equal(n.sel(), "rv-d", "and it stays");
  }
  // A real one, in a window: refused until it is closed.
  const n = await reading(t);
  await toDoc(n);
  await n.host.open({ id: "rv-d", float: true });
  n.host.write(`${SPOOL}/rv-d/meta.json`, { overlay: "o9", pane: null });
  await n.host.advance(600);
  await n.copy.click("dt-done");
  assert.equal(file(n, "rv-d", "decision"), null);
});

test("notes that can't be read are not no notes, and a refusal never moves on", async (t) => {
  for (const early of [true, false]) {
    const n = await reading(t);
    const breaks = () => { n.host.write(`${SPOOL}/rv-d/draft.json`, NOTE); n.host.state.onFile = (call, path) => { if (call === "readFile" && path.endsWith("rv-d/draft.json")) throw new Error("EIO"); }; };
    if (early) breaks();
    await toDoc(n);
    n.host.state.deaf = true;
    if (!early) breaks();
    else assert.match(n.copy.text(n.copy.get("dt-error")), /Can't read the notes/);
    await n.copy.click("dt-done");
    await n.host.advance(3000);
    assert.deepEqual([file(n, "rv-d", "decision"), n.sel()], [null, "rv-d"]);
    assert.match(n.copy.text(n.copy.get("dt-footer")), /Can't read the notes/);
  }
  const n = await reading(t);
  await toDoc(n);
  n.host.state.deaf = true;
  n.host.write(`${SPOOL}/rv-d/draft.json`, NOTE);
  await n.copy.click("dt-done");
  await n.host.advance(3000);
  assert.deepEqual([file(n, "rv-d", "decision"), n.sel()], [null, "rv-d"]);
});

test("a note that slips in while Done reading is written is shown, not hidden", async (t) => {
  const n = await reading(t);
  await toDoc(n);
  const go = hold(n, "decision.json");
  await n.copy.click("dt-done");
  n.host.write(`${SPOOL}/rv-d/draft.json`, NOTE);
  go();
  await n.host.advance(3000);
  assert.equal(file(n, "rv-d", "decision").decision, "read");
  assert.equal(n.sel(), "rv-d");
  assert.match(n.copy.text(n.copy.get("dt-body")), /1 unsent note.*Hm/);
});

test("Done reading marks only a text that was shown", async (t) => {
  let path;
  const n = await reading(t, { fill: (h) => { path = h.at("docs/a.md"); h.write("docs/a.md", "First"); review(h, "rv-d", { kind: "doc", mode: "send", file: path }); ask(h, "rv-2", 40); } });
  await toDoc(n);
  const texts = () => walk(n.copy.tree).filter(({ node }) => node.tag === "TextView.markdown").map(({ node }) => node.styles.new[1]);
  n.host.state.deaf = true;
  n.host.write("docs/a.md", "Second");
  assert.deepEqual(texts(), ["First"]);
  await n.copy.click("dt-done");
  assert.deepEqual([file(n, "rv-d", "decision"), texts()], [null, ["Second"]]);
  assert.match(n.copy.text(n.copy.get("dt-footer")), /just changed/);
  await n.copy.click("dt-done");
  assert.equal(file(n, "rv-d", "decision").decision, "read");
});

test("an answer that lands after the agent stopped waiting says that, not that it was received", async (t) => {
  const n = await acting(t, { fill: three });
  await n.press("1");
  const go = hold(n, "decision.json");
  await n.press("cmd-enter");
  n.host.write(`${SPOOL}/rv-1/cancelled`, "interrupted");
  go();
  await n.host.advance(3000);
  assert.ok(file(n, "rv-1", "decision"));
  assert.equal(n.sel(), "rv-1");
  assert.doesNotMatch(n.copy.text(), /has your answer/);
  assert.match(n.copy.text(n.copy.get("dt-body")), /No longer waiting.*didn't reach it/);
  assert.match(n.copy.text(n.copy.get("inbox-r-rv-1")), /Agent stopped waiting/);
});

test("two questions with the same text go to the full review: the answer can't hold both", async (t) => {
  const n = await acting(t, { fill: (h) => ask(h, "rv-1", 5, { questions: [{ header: "Production", ...ONE[0] }, { header: "Staging", ...ONE[0] }] }) });
  await n.press("1", "2", "cmd-enter", "?");
  assert.equal(file(n, "rv-1", "decision"), null);
  assert.equal(n.copy.get("dt-submit"), undefined);
  assert.match(n.copy.text(n.copy.get("dt-footer")), /read the same/);
  await n.copy.click("dt-open");
  assert.deepEqual(n.opened(), ["rv-1"]);
});

test("nothing is written for an agent that is gone, and it says so", async (t) => {
  let agents = AGENTS;
  const n = await acting(t, { fill: three, agents: () => agents });
  await n.press("1");
  agents = [];
  await n.press("cmd-enter");
  await n.host.advance(3000);
  assert.deepEqual([decided(n), n.sel()], [["rv-no", "rv-yes"], "rv-1"]);
  assert.match(n.copy.text(n.copy.get("dt-footer")), /would reach nobody/);
  assert.match(n.copy.text(n.copy.get("dt-body")), /Agent gone.*not sent/);
});

test("an answer that lost the race is told outside once the person has moved on, or closed", async (t) => {
  for (const leave of ["down", "escape"]) {
    const n = await acting(t, { fill: three });
    await n.press("1");
    const go = hold(n, "decision.json");
    await n.press("cmd-enter", leave);
    n.host.write(`${SPOOL}/rv-1/decision.json`, { decision: "dismissed", at: NOW });
    await n.host.advance(500);
    go();
    await n.host.advance(500);
    assert.equal(file(n, "rv-1", "decision").decision, "dismissed");
    assert.match(n.host.did.notes.map((x) => x.body).join(), /didn't count on “rv-1”.*settled elsewhere/, leave);
  }
});

test("the acts scenario plays through", async (t) => {
  const host = await load(MOD, { name: "peruse", herdr: { agents: acts.agents } });
  t.after(() => host.close());
  acts.seed(host);
  const copy = await host.open(acts.props);
  await copy.send("inbox", "on_size_change", acts.size);
  const seen = {};
  await host.play(acts.steps, (name) => { seen[name] = copy.text(copy.get("inbox-right")); });
  assert.match(seen["submitted, settled"], /Answered/);
  assert.match(seen.next, /Move search to the new index/);
  assert.match(seen["asked, settled"], /Dismiss this plan/);
  assert.match(seen.dismissed, /Dismissed/);
});

test("A13: a filter that leaves nothing releases the editors of the document that was on show", async (t) => {
  const made = [];
  const n = await acting(t, { fill: (host) => review(host, "rv-code", { content: "```js\n1\n```" }), before: () => {
    const { values } = [.../** @type {any} */ (globalThis).__herdrHosts.values()].at(-1), make = values["gpui-base/EditorState"].new;
    values["gpui-base/EditorState"].new = (o) => { const e = { released: false }, s = make(o); made.push(e); return new Proxy(s, { get: (x, k) => (k === "release" ? () => { e.released = true; } : x[k]) }); };
  } });
  await n.host.advance(600);
  assert.deepEqual(made.map((e) => e.released), [false]);
  n.copy.within(() => n.view.setQuery("nothing like it", n.copy.cx));
  await n.host.advance(600);
  assert.ok(n.copy.text().includes("No matches"));
  assert.deepEqual(made.map((e) => e.released), [true]);
});
