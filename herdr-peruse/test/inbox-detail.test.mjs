// The inbox's right side (mod/inbox-detail.js), the real class in Node inside a small view of its own.
//   node --test herdr-peruse/test/inbox-detail.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { load, walk } from "../../scripts/harness/host.mjs";
import { buildQueue } from "../mod/inbox-core.js";

const MOD = fileURLToPath(new URL("../mod", import.meta.url));
const MIN = 60_000, HOUR = 60 * MIN;
const SPOOL = "data/peruse";

/** What the inbox will do with a Detail. `InputState`: the test counts the fields made through it. */
const VIEW = `
import { View, div } from "gpui-kit";
import { InputState } from "gpui-base";
import { theme } from "herdr";
import { Detail } from "./inbox-detail.js";
import { readReview } from "./ui.js";
export default class extends View {
  init(_p, cx) {
    this.calls = []; this.readReview = readReview; this.InputState = InputState; this.o = { narrow: false, focused: false };
    const say = (name) => (x) => { this.calls.push([name, x?.id]); };
    this.detail = new Detail({ sz: (n) => n, cfg: null, refocusList: say("refocus"), onOutcome: say("outcome"), openFull: say("open"), goToAgent: say("go") }, cx);
  }
  render() { return div().id("around").child(this.detail.render(theme(), this.o)); }
  close() { this.detail.release(); }
}`;

const QS = [
  { question: "Which database?", options: [{ label: "Postgres", description: "Run already.", preview: "**One** thing to run" }, { label: "SQLite" }] },
  { question: "Which checks?", multiSelect: true, options: [{ label: "Errors" }, { label: "Errors, late" }, { label: "Speed" }] },
];

/** The view, and a way to put reviews in the spool and get their queue items. */
async function open(t) {
  const mod = mkdtempSync(join(tmpdir(), "detail-mod-"));
  t.after(() => rmSync(mod, { recursive: true, force: true }));
  cpSync(MOD, mod, { recursive: true });
  writeFileSync(join(mod, "main.js"), VIEW);
  const host = await load(mod, { name: "peruse" });
  t.after(() => host.close());
  const copy = await host.open();
  const { view } = copy, { detail } = view;
  // Every text field made, and whether it was released.
  const fields = [];
  view.InputState.new = (o) => {
    const on = {};
    let text = o.value ?? "";
    const f = { on: (e, fn) => { on[e] = fn; }, value: () => text, set_value: (v) => { text = v; }, focus() {}, released: 0, release() { f.released++; },
      hear: (e, v) => { if (v !== undefined) text = v; return copy.within(on[e], {}, copy.cx); } };
    fields.push(f);
    return f;
  };
  const at = (id) => join(host.home, SPOOL, id);
  const put = (id, req = {}, files = {}) => {
    for (const [name, v] of Object.entries(files)) host.write(`${SPOOL}/${id}/${name}`, v);
    host.write(`${SPOOL}/${id}/request.json`, { id, kind: "plan", mode: "decision", agent: "pi", terminal: `t-${id}`, title: `Title of ${id}`, content: "", file: null,
      session: id, version: 1, created: Date.now() - 32 * MIN, parent: { app: "pi", space_name: "studio", tab_name: "export", name: null }, ...req });
  };
  const item = async (id, { live = true } = {}) => {
    const rec = await copy.within(() => view.readReview(id));
    await host.settle();
    return buildQueue([{ ...rec, live }], Date.now())[0];
  };
  const act = async (fn) => { copy.within(fn); await host.settle(); };
  const show = (it) => act(() => detail.show(it, copy.cx));
  /** Shown, loaded and at rest. */
  const see = async (it) => { await show(it); await host.advance(1000); return copy.text(); };
  return { host, copy, view, detail, fields, put, item, act, show, see, at,
    update: (it) => act(() => detail.update(it, copy.cx)), body: () => copy.text(copy.get("dt-body")),
    textViews: () => walk(copy.tree).filter(({ node }) => node.tag.startsWith("TextView")).map(({ node }) => node) };
}
const srcOf = (n) => n.styles.new[1];
/** Every file in a folder with its bytes and time. */
const disk = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => join(e.parentPath, e.name)).sort().map((p) => [p, readFileSync(p, "utf8"), statSync(p).mtimeMs]);
const faded = (n) => n.styles.opacity[0] < 1;

test("nothing selected draws nothing", async (t) => {
  const d = await open(t);
  assert.equal(d.copy.text(), "");
  d.put("rv-a", { content: "Text" });
  await d.see(await d.item("rv-a"));
  assert.match(d.copy.text(), /Title of rv-a/);
  await d.show(null);
  assert.equal(d.copy.text(), "");
});

test("a pending plan: its header, all of its text as selectable blocks, and one way on", async (t) => {
  const d = await open(t);
  d.put("rv-a", { version: 2, content: "# Title of rv-a\n\nFirst.\n\n## Steps\n\n1. One\n\n```choice\nWhen?\n- Now: at once\n- Later\n```\n" });
  const text = await d.see(await d.item("rv-a"));
  for (const s of ["Implementation plan", "v2", "pi · studio › export · waiting 32m", "When?", "Pick one", "Now", "Later"]) assert.ok(text.includes(s), s);
  assert.deepEqual(d.textViews().map(srcOf), ["First.", "## Steps", "1. One"], "the title isn't said twice");
  assert.ok(d.textViews().every((n) => n.styles.selectable?.[0] === true));
  const chip = walk(d.copy.tree).find(({ node }) => /^dt-chip-\d+-0$/.test(node.id)).node;
  assert.equal(chip.handlers.length, 0, "a choice block is read here, not answered");
  assert.ok(d.copy.get("dt-dismiss"));
  assert.ok(!d.copy.get("dt-discard") && !d.copy.get("dt-done"));
  assert.ok(d.copy.get("dt-open").styles.bg, "the primary action is filled");
  await d.copy.click("dt-open");
  await d.copy.click("dt-go");
  assert.deepEqual(d.view.calls.filter(([c]) => c !== "refocus"), [["open", "rv-a"], ["go", "rv-a"]]);
});

test("a decision: the real form from its draft; Submit waits until it is complete", async (t) => {
  const d = await open(t);
  d.put("rv-q", { kind: "choice", questions: QS }, { "draft.json": { choice: { picks: [[1], []], notes: ["a note", ""] } } });
  await d.see(await d.item("rv-q"));
  assert.match(d.copy.text(), /1 of 2 answered/);
  assert.match(d.body(), /a note/);
  assert.ok(faded(d.copy.get("dt-submit")));
  assert.equal(d.copy.get("dt-submit").handlers.length, 0);
  await d.copy.click("cho-1-2");
  assert.doesNotMatch(d.copy.text(), /of 2 answered/);
  assert.ok(!faded(d.copy.get("dt-submit")));
  for (const id of ["dt-submit", "dt-explain", "dt-dismiss"]) await d.copy.click(id);
});

test("previews go beside the options only where there is room", async (t) => {
  const d = await open(t);
  d.put("rv-q", { kind: "choice", questions: QS });
  await d.see(await d.item("rv-q"));
  const beside = () => { const at = walk(d.copy.tree).find(({ node }) => node.id === "cho-0-0").around.at(-2); return at.tag === "h_flex"; };
  assert.ok(!beside(), "before its size is known");
  await d.copy.send("detail", "on_size_change", { width: 580, height: 600 });
  assert.ok(!beside());
  await d.copy.send("detail", "on_size_change", { width: 760, height: 600 });
  assert.ok(beside());
});

test("its keys: the form's own, submit, explain; a field keeps its letters", async (t) => {
  const d = await open(t);
  d.put("rv-q", { kind: "choice", questions: QS });
  const called = [];
  for (const m of ["submit", "explain"]) d.detail[m] = () => called.push(m);
  const key = (k) => { const used = d.copy.within(() => d.detail.onKey(k, d.copy.cx)); return used; };
  assert.equal(key("1"), false, "nothing selected");
  await d.see(await d.item("rv-q"));
  assert.equal(key("1"), true);
  assert.equal(d.detail.page.form.answerOf(0), "Postgres");
  d.detail.page.form.fq = 0;
  assert.equal(key("cmd-enter"), true);
  assert.deepEqual([called, d.detail.page.form.fq], [[], 1], "it goes to the question still open");
  key("3");
  key("cmd-enter");
  key("?");
  assert.deepEqual(called, ["submit", "explain"]);
  assert.equal(key("escape"), false, "Esc is the inbox's");
  await d.copy.click("cho-1-other");
  d.fields[0].hear("focus");
  assert.equal(d.detail.typing, true);
  assert.equal(key("?"), false);
  d.fields[0].hear("change", "Memory");
  await d.host.settle();
  assert.equal(d.detail.page.form.answerOf(1), "Speed, Memory");
  assert.equal(key("escape"), true, "Esc leaves the field first");
  assert.equal(d.detail.typing, false);
});

test("a document: Done reading; with notes, they come first and are carried on with", async (t) => {
  const d = await open(t);
  d.put("rv-d", { kind: "doc", mode: "send", content: "Body text" });
  await d.see(await d.item("rv-d"));
  assert.ok(d.copy.get("dt-done") && d.copy.get("dt-open") && !d.copy.get("dt-dismiss"));
  d.put("rv-n", { kind: "doc", mode: "send", content: "Body text" }, { "draft.json": [
    { id: "n1", block: null, type: "general", text: "Too long." }, { id: "n2", block: 0, type: "comment", quote: "Body", text: "Whose?" },
    { id: "n3", block: 0, type: "delete", quote: "text", text: "" }] });
  const text = await d.see(await d.item("rv-n"));
  assert.match(text, /3 unsent notes.*Body.*Whose\?.*On the whole document.*Too long\./);
  const rails = ["n1", "n2", "n3"].map((n) => d.copy.get(`dt-note-${n}`).kids[0].styles.bg[0]);
  assert.equal(new Set(rails).size, 3, "each kind has its colour");
  const order = walk(d.copy.tree).map(({ node }) => node);
  assert.ok(order.indexOf(d.copy.get("dt-note-n1")) < order.indexOf(d.textViews()[0]));
  assert.ok(!d.copy.get("dt-done"));
  assert.match(d.copy.text(d.copy.get("dt-open")), /Continue notes/);
});

test("files: live text, HTML as HTML, and one that can't be read says so", async (t) => {
  const d = await open(t);
  d.put("rv-h", { kind: "doc", mode: "send", file: join(d.at("rv-h"), "a.html") }, { "a.html": "<h1>Report</h1><p>Fell <b>fast</b></p>" });
  await d.see(await d.item("rv-h"));
  assert.deepEqual(d.textViews().map((n) => n.tag), ["TextView.html", "TextView.html"]);
  const file = join(d.at("rv-m"), "m.md");
  d.put("rv-m", { kind: "doc", mode: "send", file, content: "as it was sent" }, { "m.md": "as it is now" });
  const it = await d.item("rv-m");
  await d.see(it);
  assert.deepEqual(d.textViews().map(srcOf), ["as it is now"]);
  writeFileSync(file, "changed");
  await d.update(it);
  assert.deepEqual(d.textViews().map(srcOf), ["changed"]);
  rmSync(file);
  await d.update(it);
  assert.match(d.copy.text(d.copy.get("dt-error")), /Can't read/);
  assert.deepEqual(d.textViews().map(srcOf), ["changed"], "the text it had stays");
  await d.show(null);
  await d.see(it);
  assert.match(d.copy.text(d.copy.get("dt-error")), /Can't read/);
  assert.equal(d.textViews().length, 0);
});

test("what is over says how it ended, then what was asked", async (t) => {
  const d = await open(t);
  const ago = Date.now() - 3 * HOUR, plan = { content: "The text" };
  for (const [name, req, files, says, live] of [
    ["approved", plan, { "decision.json": { decision: "approve", at: ago } }, /Plan approved.*3h ago.*can start/],
    ["noted", plan, { "decision.json": { decision: "approve", notes: "Mind the lag", at: ago } }, /approved with notes/],
    ["changes", plan, { "decision.json": { decision: "deny", feedback: "Two steps", at: ago } }, /Changes requested/],
    ["dismissed", plan, { "decision.json": { decision: "dismissed", at: ago } }, /Dismissed.*3h ago/],
    ["replaced", plan, { cancelled: "replaced" }, /Replaced.*Asked 32m ago/],
    ["stopped", plan, { cancelled: "interrupted" }, /No longer waiting/],
    ["gone", plan, {}, /Agent gone/, false],
    ["sent", { ...plan, kind: "doc", mode: "send" }, { "sent.json": { at: ago, md: "Two steps", to: "x", count: 2 } }, /Sent 2 notes/],
    ["read", { ...plan, kind: "doc", mode: "send" }, { "decision.json": { decision: "read", at: ago } }, /Read.*3h ago/],
  ]) {
    d.put(`rv-${name}`, req, files);
    await d.see(await d.item(`rv-${name}`, { live: live ?? true }));
    assert.match(d.copy.text(d.copy.get("dt-outcome")), says, name);
    const texts = d.textViews().map(srcOf);
    assert.equal(texts.at(-1), "The text", name);
    if (["noted", "changes", "sent"].includes(name)) assert.match(texts[0], /Mind the lag|Two steps/, name);
    assert.ok(d.copy.get("dt-open") && d.copy.get("dt-discard") && !d.copy.get("dt-dismiss") && !d.copy.get("dt-done"), name);
    assert.equal(!!d.copy.get("dt-go"), live ?? true, name);
  }
});

test("an answered question shows each answer, and its picks in the form", async (t) => {
  const d = await open(t);
  d.put("rv-q", { kind: "choice", questions: QS }, {
    "draft.json": { choice: { picks: [[0], []] } }, // an old draft: what was sent counts
    "decision.json": { decision: "answer", at: Date.now(), answers: { "Which database?": "Use Redis", "Which checks?": "Errors, late, Speed, Memory" }, notes: { "Which checks?": "all week" } } });
  await d.see(await d.item("rv-q"));
  assert.match(d.copy.text(d.copy.get("dt-outcome")), /Which database\?.*Use Redis.*Which checks\?.*Errors, late, Speed, Memory.*all week/);
  const f = d.detail.page.form;
  assert.deepEqual([...f.picks[1]], [1, 2], "a label with a comma in it is still one label");
  assert.deepEqual([f.other, f.otherOn], [["Use Redis", "Memory"], [true, true]]);
  assert.equal(d.copy.get("cho-0-0").handlers.length, 0, "it takes no more picks");
  assert.equal(d.copy.within(() => d.detail.onKey("1", d.copy.cx)), false);
});

test("a late load for an earlier item is dropped", async (t) => {
  const d = await open(t);
  const slow = join(d.at("rv-a"), "draft.json");
  for (const id of ["rv-a", "rv-b"]) d.put(id, { content: `Text of ${id}` });
  const [a, b] = [await d.item("rv-a"), await d.item("rv-b")];
  let free;
  const held = new Promise((r) => { free = r; });
  d.host.state.onFile = (_call, path) => (path === slow ? held : undefined);
  await d.show(a);
  await d.host.advance(100); // it is reading a
  await d.see(b);
  assert.match(d.body(), /Title of rv-b/);
  free();
  await d.host.advance(1000);
  assert.match(d.body(), /Title of rv-b/);
  assert.deepEqual(d.textViews().map(srcOf), ["Text of rv-b"]);
});

test("passing over items reads none of them, and the last page stays up whole meanwhile", async (t) => {
  const d = await open(t);
  for (const id of ["rv-a", "rv-b", "rv-c"]) d.put(id, { content: `Text of ${id}` });
  const [a, b, c] = [await d.item("rv-a"), await d.item("rv-b"), await d.item("rv-c")];
  await d.see(a);
  const reads = [];
  d.host.state.onFile = (_call, path) => { reads.push(path); };
  await d.show(b);
  await d.host.advance(50);
  await d.show(c);
  await d.host.advance(50);
  assert.match(d.copy.text(), /Title of rv-a/);
  assert.deepEqual(d.textViews().map(srcOf), ["Text of rv-a"]);
  await d.copy.click("dt-open");
  assert.deepEqual(d.view.calls.filter(([n]) => n === "open"), [["open", "rv-a"]], "a button does what the page it is on says");
  await d.host.advance(50);
  assert.deepEqual(d.textViews().map(srcOf), ["Text of rv-c"]);
  assert.ok(reads.length && reads.every((p) => p.includes("rv-c")));
});

test("a load that hangs says it is loading, about the new item", async (t) => {
  const d = await open(t);
  for (const id of ["rv-a", "rv-b"]) d.put(id, { content: `Text of ${id}` });
  await d.see(await d.item("rv-a"));
  const b = await d.item("rv-b");
  d.host.state.onFile = () => new Promise(() => {});
  await d.see(b);
  assert.match(d.body(), /Title of rv-b.*Loading…/);
  assert.equal(d.textViews().length, 0);
});

test("a long document comes in two steps, and the tail is dropped when moving on", async (t) => {
  const d = await open(t);
  d.put("rv-long", { content: Array.from({ length: 500 }, (_, i) => `Paragraph ${i}`).join("\n\n") });
  d.put("rv-b", { content: "Short" });
  const long = await d.item("rv-long"), b = await d.item("rv-b");
  await d.show(long);
  await d.host.advance(100);
  assert.equal(d.textViews().length, 60);
  await d.host.advance(300);
  assert.equal(d.textViews().length, 500);
  await d.show(b);
  assert.equal(d.textViews().length, 60);
});

test("the same item again, or updated, keeps the form and what was picked", async (t) => {
  const d = await open(t);
  d.put("rv-q", { kind: "choice", questions: QS });
  const it = await d.item("rv-q");
  await d.see(it);
  await d.copy.click("cho-0-1");
  await d.copy.click("chn-0");
  const { form } = d.detail.page;
  await d.see({ ...it });
  await d.update({ ...it, notes: 1 });
  assert.equal(d.detail.page.form, form);
  assert.equal(form.answerOf(0), "SQLite");
  assert.deepEqual(d.fields.map((f) => f.released), [0]);
});

test("answered elsewhere, a newer version, removed: said above it, with the content kept", async (t) => {
  const d = await open(t);
  d.put("rv-q", { kind: "choice", questions: QS });
  const it = await d.item("rv-q");
  const done = { ...it, state: "answered", needsYou: false, fate: "answered", decision: { decision: "answer", at: Date.now(), answers: { "Which database?": "Postgres", "Which checks?": "Speed" } } };
  await d.see(it);
  await d.update(done);
  assert.match(d.copy.text(d.copy.get("dt-banner")), /Answered elsewhere/);
  assert.equal(d.detail.page.form.answerOf(1), "Speed", "untouched, it shows what was answered");
  await d.show(null);
  await d.see(it);
  await d.copy.click("cho-0-1");
  await d.update(done);
  assert.match(d.body(), /Answered.*Postgres.*What you had here, not sent/);
  assert.equal(d.detail.page.form.answerOf(0), "SQLite");

  d.put("rv-1", { content: "Old text", session: "s" });
  d.put("rv-2", { content: "New text", session: "s", version: 2 });
  const old = await d.item("rv-1"), newer = { ...(await d.item("rv-2")), key: old.key };
  await d.see(old);
  await d.update({ ...old, needsYou: false, state: "replaced", newer, fate: "replaced" });
  assert.match(d.copy.text(d.copy.get("dt-banner")), /A newer version is waiting/);
  assert.deepEqual(d.textViews().map(srcOf), ["Old text"]);
  assert.ok(!d.copy.get("dt-discard"), "discarding would take the waiting version too");
  await d.copy.click("dt-newer");
  await d.host.advance(500);
  assert.deepEqual(d.textViews().map(srcOf), ["New text"]);
  await d.update({ ...old, newer }); // the list still names the old one
  await d.host.advance(500);
  assert.deepEqual(d.textViews().map(srcOf), ["New text"]);

  await d.update({ ...newer, needsYou: false, removed: true, fate: "removed" });
  assert.match(d.copy.text(d.copy.get("dt-banner")), /No longer available/);
  assert.deepEqual(d.textViews().map(srcOf), ["New text"]);
  assert.ok(!d.copy.get("dt-footer") && !d.copy.get("dt-go"));
});

test("under its row it doesn't repeat the row", async (t) => {
  const d = await open(t);
  d.put("rv-a", { content: "Text" });
  d.view.o.narrow = true;
  const text = await d.see(await d.item("rv-a"));
  assert.doesNotMatch(text, /Title of rv-a|studio/);
  assert.ok(d.copy.get("dt-go") && d.copy.get("dt-open"));
});

test("every text field is released, once, however the panel goes", async (t) => {
  const d = await open(t);
  d.put("rv-q", { kind: "choice", questions: QS });
  d.put("rv-a", { content: "Text" });
  const q = await d.item("rv-q"), a = await d.item("rv-a");
  const type = async () => { await d.see(q); for (const id of ["cho-0-other", "chn-0", "chu-1"]) await d.copy.click(id); };
  await type();
  d.fields[0].hear("focus");
  await d.see(a);
  assert.deepEqual(d.fields.map((f) => f.released), [1, 1, 1]);
  assert.ok(d.view.calls.some(([n]) => n === "refocus"), "the keyboard goes back with its field");
  await type();
  await d.show(null);
  await type();
  d.copy.within(() => { d.detail.release(); d.detail.release(); });
  assert.equal(d.fields.length, 9);
  assert.ok(d.fields.every((f) => f.released === 1));
  await d.show(q); // nothing comes back after that
  await d.host.advance(1000);
  assert.equal(d.detail.page, null);
});

test("nothing is ever written", async (t) => {
  const d = await open(t);
  d.put("rv-q", { kind: "choice", questions: QS }, { "draft.json": { choice: { picks: [[0], [2]] } } });
  d.put("rv-a", { content: "Text" });
  d.put("rv-d", { kind: "doc", mode: "send", content: "Text" });
  d.put("rv-n", { kind: "doc", mode: "send", content: "Text" }, { "draft.json": [{ id: "n1", block: 0, type: "comment", quote: "Text", text: "Hm" }] });
  d.put("rv-r", { content: "Text" }, { "decision.json": { decision: "approve", at: Date.now() } });
  const items = [];
  for (const id of ["rv-q", "rv-a", "rv-d", "rv-n", "rv-r"]) items.push(await d.item(id));
  const before = disk(d.host.home);
  const calls = [];
  d.host.state.onFile = (call) => { calls.push(call); };
  for (const it of items) {
    await d.see(it);
    await d.update({ ...it });
    for (const id of ["cho-0-1", "chn-0", "dt-submit", "dt-explain", "dt-done", "dt-dismiss", "dt-discard", "dt-open", "dt-go"]) if (d.copy.get(id)) await d.copy.click(id);
    for (const k of ["2", "space", "cmd-enter", "?", "tab", "enter"]) d.copy.within(() => d.detail.onKey(k, d.copy.cx));
    await d.host.advance(1000);
  }
  assert.deepEqual([...new Set(calls)], ["readFile"]);
  assert.deepEqual([d.host.did.exec, d.host.did.run], [[], []]);
  assert.deepEqual(disk(d.host.home), before);
});
