// What a review saves, and when: its draft (mod/draft.js, notes.js mergeNotes) through slow, failing and competing writes,
// and through its window really going (the test host cancels whatever a closed copy still waits for).
//   node --test herdr-peruse/test/draft.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { readdirSync, writeFileSync } from "node:fs";
import { mergeNotes, unsent } from "../mod/notes.js";
import { AGENT, QS, notes, openReader } from "./reader.scenario.js";

const DIR = "data/peruse/rv-a", DRAFT = `${DIR}/draft.json`, KEY = "peruse-term1", FLOAT = { float: true, overlay: "o" };
const review = (name, o, body) => test(name, async () => {
  const r = await openReader(o), v = r.copy.view.reader;
  if (o.herdr?.readTextFile) { await until(r.host, () => v.status !== "loading"); r.copy.draw(); }
  try { await body(r, r.copy, r.host); } finally { r.host.close(); }
});
const draft = (host) => ({ "draft.json": notes(host) });
const doc = (more = {}) => (h) => ({ kind: "doc", mode: "send", target: "term1", file: h.at("docs/plan.md"), ...more });
const texts = (r) => r.read("draft.json")?.map((a) => a.text);
const note = (id, text, created, more = {}) => ({ id, block: null, type: "general", text, created, ...more });

/** Starts a global note. */
async function begin(copy, text) {
  await copy.click("pr-general");
  copy.view.reader.editing.state.set_value(text);
}
const write = async (copy, text) => { await begin(copy, text); await copy.click("pr-e-save"); };
/** Holds up the first call of this kind on a path that ends so; returns what lets it go. */
function hold(host, call, end) {
  let go = () => {}, first = true;
  host.state.onFile = (k, path) => { if (first && k === call && path.endsWith(end)) { first = false; return new Promise((r) => { go = () => r(undefined); }); } };
  return () => go();
}
const failing = (host, end) => { host.state.onFile = (k, path) => { if (k === "writeFile" && path.endsWith(end)) return Promise.reject(new Error("disk full")); }; };

test("two windows' notes: each side's changes stay, the newer edit wins, a deletion stays", () => {
  const [a, b, c] = [note("n1", "a", 1), note("n2", "b", 2), note("n3", "c", 3)];
  const at = (n, text, edited) => ({ ...n, text, edited });
  const got = (...x) => mergeNotes(...x).map((n) => [n.id, n.text]);
  assert.deepEqual(got([a], [a, b], [a, c]), [["n1", "a"], ["n3", "c"], ["n2", "b"]]);
  assert.deepEqual(got([a], [at(a, "mine", 10)], [at(a, "theirs", 11)]), [["n1", "theirs"]]);
  assert.deepEqual(got([a], [at(a, "mine", 12)], [at(a, "theirs", 11)]), [["n1", "mine"]]);
  assert.deepEqual(got([a, b], [b], [at(a, "theirs", 11), b]), [["n2", "b"]], "deleted here");
  assert.deepEqual(got([a, b], [a, b], [b]), [["n2", "b"]], "deleted there");
  assert.deepEqual(got([a, b], [at(a, "mine", 12), b], [b]), [["n2", "b"], ["n1", "mine"]], "changed here since");
  assert.deepEqual(got([a], [a, note("n2", "mine", 5)], [a, note("n2", "theirs", 6)]), [["n1", "a"], ["n2", "theirs"], ["n3", "mine"]], "one id given out twice");
  assert.deepEqual(unsent([at(a, "new", 9), { ...b, block: 4 }, c], [a, b]).map((n) => n.text), ["new", "c"], "a note that only moved has gone");
});

review("A2: going wide from an untouched window leaves what another one saved", { props: FLOAT, name: KEY, mounts: () => true }, async (r, copy, host) => {
  host.state.deaf = true;
  host.write(DRAFT, [note("n1", "From the other window", 5)]);
  await copy.click("pr-wide");
  await host.advance(50);
  assert.deepEqual(texts(r), ["From the other window"]);
  assert.deepEqual(host.copy.view.reader.anns.map((a) => a.text), ["From the other window"]);
});

review("A2: a change goes over what another window saved, and shows it; one saved later comes in by itself", {}, async (r, copy, host) => {
  host.state.deaf = true;
  host.write(DRAFT, [note("n1", "Theirs", 5)]);
  await write(copy, "Mine");
  await host.advance(20);
  assert.deepEqual(texts(r), ["Theirs", "Mine"]);
  assert.deepEqual(copy.view.reader.anns.map((a) => [a.id, a.text]), [["n1", "Theirs"], ["n2", "Mine"]]);
  host.state.deaf = false;
  host.write(DRAFT, [...r.read("draft.json"), note("n3", "Later", 6)]);
  await host.advance(20);
  assert.equal(copy.view.reader.anns.length, 3);
});

for (const [name, bad] of [["isn't JSON", "{ half"], ["isn't a list of notes", '{"choice":{}}'], ["has an entry that isn't a note (R2-4)", "[null]"]])
  review(`A2: a draft that ${name} is left alone, and kept in a copy once there is something to save`, { props: FLOAT, files: { "draft.json": bad } }, async (r, copy, host) => {
    assert.match(host.did.notes[0].body, /can't be read/);
    await copy.click("pr-wide");
    await host.advance(20);
    assert.equal(host.read(DRAFT), bad);
    copy.view.reader.replaced = copy.view.reader.moving = false; // this host opened nothing in its place
    copy.draw();
    await write(copy, "New");
    await host.advance(20);
    assert.deepEqual(texts(r), ["New"]);
    const kept = readdirSync(host.at(DIR)).filter((f) => /^draft-\d+\.json$/.test(f));
    assert.deepEqual([kept.length, host.read(`${DIR}/${kept[0]}`), host.did.notes.length], [1, bad, 1], "said once");
  });

let refuse = false;
const reading = { readTextFile: async (path) => { if (refuse && /draft\.json$|notes\.md$/.test(path)) throw new Error("EIO"); return readFile(path, "utf8").catch(() => null); } };
/** The host doesn't know of the reads these tests stand in for, so its clock can get ahead of them: waits for the outcome. */
async function until(host, done) { for (const end = performance.now() + 5000; !done() && performance.now() < end;) await host.settle(); }
const copies = (host) => readdirSync(host.at(DIR)).filter((f) => /^draft-\d+\.json$/.test(f)).map((f) => host.read(`${DIR}/${f}`));
review("R2-4: a draft that can't be read is copied before anything takes its place", { files: draft, herdr: reading }, async (r, copy, host) => {
  refuse = true;
  const was = host.read(DRAFT);
  try { await write(copy, "Mine"); await until(host, () => texts(r)?.length === 10); } finally { refuse = false; }
  assert.deepEqual([copies(host), texts(r).length, texts(r).at(-1)], [[was], 10, "Mine"]);
  assert.match(host.did.notes.at(-1).body, /keeps a copy/);
});
for (const [name, call, what] of /** @type {[string, string, () => any][]} */ ([
  ["can't be made", "writeFile", () => Promise.reject(new Error("disk full"))],
  ["comes out short", "writeFile", null],
])) review(`R2-4: when the copy ${name}, the draft stays as it is, and the message promises nothing`, { files: draft, herdr: reading }, async (r, copy, host) => {
  const was = host.read(DRAFT);
  let short = false;
  host.state.onFile = (k, path) => {
    if (!/draft-\d+\.json$/.test(path)) return;
    if (k === call && what) return what();
    // Cut the copy down just before its size is checked.
    if (k === "readFile" && !what) { short = true; writeFileSync(path, "x"); }
  };
  refuse = true;
  try { await write(copy, "Mine"); await until(host, () => host.did.notes.length); } finally { refuse = false; }
  assert.deepEqual([host.read(DRAFT), short], [was, !what]);
  assert.match(host.did.notes.at(-1).body, /Couldn't save your notes: what was saved before can't be read or copied \(EIO\)/);
  assert.ok(!host.did.notes.some((n) => /keeps a copy/.test(n.body)));
  host.state.onFile = null;
  await write(copy, "More");
  await until(host, () => texts(r).at(-1) === "More");
  assert.deepEqual(texts(r).slice(-2), ["Mine", "More"], "the next change brings it along");
});
test("R2-4: a draft that can't be read from the start says so without a promise, and new notes are saved", async () => {
  refuse = true;
  const r = await openReader({ props: FLOAT, files: draft, herdr: reading }), { copy, host } = r;
  try {
    const was = host.read(DRAFT);
    await until(host, () => copy.view.reader.status === "open");
    copy.draw();
    assert.deepEqual(host.did.notes.map((n) => n.body), ["What was saved for this review can't be read."]);
    await write(copy, "Mine");
    await until(host, () => host.read(DRAFT) !== was && texts(r));
    assert.deepEqual([texts(r), copies(host)], [["Mine"], [was]]);
  } finally { refuse = false; host.close(); }
});

review("A3: a slow save can't land after a newer one: going wide waits for both", { props: FLOAT, name: KEY, mounts: () => true }, async (r, copy, host) => {
  const go = hold(host, "writeFile", "draft.json");
  await write(copy, "A");
  await write(copy, "B");
  await copy.click("pr-wide");
  assert.equal(host.did.opened.length, 0);
  go();
  await host.advance(50);
  assert.deepEqual([texts(r), host.copy.view.reader.anns.map((a) => a.text)], [["A", "B"], ["A", "B"]]);
});

review("A3: when the notes can't be saved, it says so once and doesn't go wide", { props: FLOAT }, async (_r, copy, host) => {
  failing(host, "draft.json");
  await write(copy, "A");
  await write(copy, "B");
  assert.equal(host.did.notes.length, 1);
  await copy.click("pr-wide");
  await host.advance(20);
  assert.match(host.did.notes.at(-1).body, /couldn't be saved first \(disk full\)/);
  assert.deepEqual([host.did.opened, copy.view.reader.moving], [[], false]);
});

review("A5: what is written or changed while notes are being sent stays for the next round", { req: doc(), files: draft, herdr: { exec: () => new Promise((r) => { sent = () => r({ code: 0, stdout: "", stderr: "" }); }) } }, async (r, copy, host) => {
  await copy.click("pr-send");
  await write(copy, "Too late");
  await copy.click("note-n6");
  copy.view.reader.editing.state.set_value("Much too fast.");
  await copy.click("pr-e-save");
  sent();
  await host.advance(20);
  assert.equal(r.read("sent.json").count, 9);
  assert.deepEqual(texts(r), ["Much too fast.", "Too late"]);
});
let sent = () => {};

review("A5: the same for notes saved beside the file", { req: doc({ target: null }), agents: [], files: draft }, async (r, copy, host) => {
  const go = hold(host, "writeFile", ".notes.md");
  await copy.click("pr-send");
  await write(copy, "Too late");
  go();
  await host.advance(20);
  assert.deepEqual([r.read("sent.json").count, texts(r)], [9, ["Too late"]]);
});

const NOTES = "docs/plan.md.notes.md", BESIDE = { req: doc({ target: null }), agents: [], files: draft };
review("A6: a notes file that can't be read is not taken for an empty one", { ...BESIDE, herdr: reading }, async (r, copy, host) => {
  host.write(NOTES, "Earlier notes");
  refuse = true;
  try { await copy.click("pr-send"); await host.advance(20); } finally { refuse = false; }
  assert.deepEqual([host.read(NOTES), r.read("draft.json").length], ["Earlier notes", 9]);
  assert.match(host.did.notes.at(-1).body, /Could not save the notes: EIO/);
});
let adds = () => {};
const adding = { readTextFile: async (path) => { const text = await readFile(path, "utf8").catch(() => null); if (path.endsWith("notes.md")) adds(); return text; } };
review("A6: what is added to the notes file between reading and writing it stays", { ...BESIDE, herdr: adding }, async (_r, copy, host) => {
  host.write(NOTES, "Earlier notes");
  adds = () => { adds = () => {}; host.write(NOTES, "Earlier notes\n\nAdded just now"); };
  await copy.click("pr-send");
  await host.advance(20);
  assert.match(host.read(NOTES), /^Earlier notes\n\nAdded just now\n\n## /);
});

const CHOICE = { req: { kind: "choice", questions: QS }, props: FLOAT };
const picks = (r) => r.read("draft.json")?.choice.picks;
review("A7: ✕ on a form waits for a slow save, and only then says it is saved", CHOICE, async (r, copy, host) => {
  const go = hold(host, "writeFile", "draft.json");
  await copy.click("cho-0-0");
  await copy.click("cho-1-0");
  await copy.click("pr-close");
  await host.advance(1000);
  assert.deepEqual([host.did.closed, host.did.notes], [[], []]);
  go();
  await host.advance(1000);
  assert.deepEqual([host.did.closed, picks(r), host.did.notes.map((n) => n.title)], [["o"], [[0], [0]], ["Saved for later"]]);
});
review("A7: a form that can't be saved stays open, and closes when told again", CHOICE, async (_r, copy, host) => {
  failing(host, "draft.json");
  await copy.click("cho-0-0");
  await copy.click("pr-close");
  await host.advance(1000);
  assert.deepEqual([host.did.closed, copy.view.reader.choice.answered], [[], 1]);
  assert.match(host.did.notes.at(-1).body, /couldn't be saved: disk full/);
  await copy.click("pr-close");
  await host.advance(1000);
  assert.deepEqual([host.did.closed, host.did.notes.some((n) => n.title === "Saved for later")], [["o"], false]);
});

review("Opus 1: ✕ keeps the note being written, new or changed; Esc doesn't", { props: FLOAT, files: draft }, async (r, copy, host) => {
  await copy.click("note-n6");
  copy.view.reader.editing.state.set_value("Never mind");
  await copy.key("escape");
  assert.equal(copy.view.reader.anns.find((a) => a.id === "n6").text, "Too fast.");
  await copy.click("note-n6");
  copy.view.reader.editing.state.set_value("Slower");
  await copy.click("pr-close");
  await host.advance(1000);
  assert.deepEqual([host.did.closed, texts(r)[5]], [["o"], "Slower"]);
});
for (const how of ["at once", "while an earlier save is on its way"]) review(`Opus 1: a split that Herdr closes keeps the note being written (${how})`, {}, async (r, copy, host) => {
  // The window goes for good: nothing it waits for comes back.
  if (how !== "at once") { await write(copy, "First"); copy.view.reader.draft.look(); }
  await begin(copy, "Half a no");
  copy.close();
  await host.settle();
  assert.equal(texts(r).at(-1), "Half a no");
});
review("a window that closes with nothing changed writes nothing", { files: draft }, async (_r, copy, host) => {
  host.state.deaf = true;
  host.write(DRAFT, []);
  copy.close();
  await host.settle();
  assert.equal(host.read(DRAFT), "[]");
});

const TWO = [AGENT, { ...AGENT, address: "term2", focused: false, program: { ...AGENT.program, name: "Codex" } }];
let agents = TWO;
const reply = { req: null, agents: /** @type {any} */ (null), herdr: { agents: () => agents, hc: async (a) => ({ stdout: `screen of ${a[1]}` }) }, props: { kind: "reply", pane: "p1", tab: "t1", ...FLOAT }, name: "peruse-reply-t1", mounts: () => true };
review("A1: a widened reply still sends to the agent that wrote it, whatever was picked elsewhere", reply, async (_r, copy, host) => {
  agents = TWO;
  await write(copy, "Hm");
  localStorage.setItem("target", "term2");
  await copy.click("pr-wide");
  await host.advance(100);
  assert.match(host.copy.view.reader.text, /screen of term1/);
  await host.copy.click("pr-send");
  assert.equal(host.did.exec.at(-1)[1][1], "term1");
});
review("A1: when that agent has gone the notes go to nobody until another is picked", reply, async (_r, copy, host) => {
  agents = TWO;
  await write(copy, "Hm");
  await copy.click("pr-wide");
  agents = [{ ...TWO[1], focused: true }];
  await host.advance(100);
  const wide = host.copy;
  wide.draw();
  assert.equal(wide.view.reader.target, null);
  assert.match(wide.text(), /Its agent has gone/);
  await wide.click("pr-target");
  await host.advance(20);
  assert.equal(wide.view.reader.target, "term2");
  assert.match(wide.view.reader.text, /screen of term2/);
});

let page = () => {};
const slowPage = { herdr: { readTextFile: (path) => (path.endsWith("notes.md") ? new Promise((r) => { page = () => r("# Notes\n"); }) : readFile(path, "utf8").catch(() => null)) } };
for (const [name, ask] of /** @type {[string, (r: any) => Promise<any>][]} */ ([["a link", (r) => r.link("b-0-1", "notes.md")], ["a note of another page", (r) => r.copy.click("side-n9")]]))
  review(`A8: ${name} that is slow to load doesn't take away a note begun meanwhile`, { ...slowPage, files: draft }, async (r, copy, host) => {
    await ask(r);
    await begin(copy, "Being written");
    page();
    await host.advance(50);
    const v = copy.view.reader;
    assert.deepEqual([v.editing?.state.value(), v.editing?.type, v.hopFile], ["Being written", "general", null]);
  });

/** Goes wide where these calls to open a window fail. The first opens it, the second puts it in the middle. */
async function reopened(fails, body) {
  let n = 0;
  const r = await openReader({ props: FLOAT, name: KEY, files: (h) => ({ ...draft(h), "meta.json": { overlay: "o", pane: null } }),
    mounts: () => { if (fails.includes(++n)) throw new Error("no room"); return true; } });
  try { await r.copy.click("pr-wide"); await r.host.advance(100); await body(r, r.host, r.host.copies.filter((c) => !c.gone)); } finally { r.host.close(); }
}
test("A9: when the window can't be put in the middle, it opens where it was", () => reopened([2], async (r, host, up) => {
  assert.deepEqual([up.length, up[0]?.view.reader.wide, up[0]?.view.reader.anns.length, host.did.opened.length, host.did.notes], [1, true, 9, 3, []]);
  assert.equal(r.read("meta.json").overlay, up[0].props.overlay);
}));
test("A9: when it can't open at all, the person is told, and the review waits in the inbox with its notes", () => reopened([2, 3], async (r, host, up) => {
  assert.deepEqual([up.length, host.did.notes.length, texts(r).length, r.read("meta.json")], [0, 1, 9, { inbox: true, pane: null }]);
  assert.match(host.did.notes[0].body, /in the review inbox/);
}));

const told = [];
const commands = { nextCommand: () => new Promise((r) => told.push(r)) };
review("A11, Opus 2: over the settings nothing finishes the review or starts a note; closing and the settings' own command work", { props: FLOAT, herdr: commands }, async (r, copy, host) => {
  const say = async (/** @type {string} */ c) => { told.pop()(c); await host.advance(300); };
  assert.ok(copy.get("pr-general"));
  await copy.click("pr-settings");
  assert.equal(copy.get("pr-general"), undefined);
  for (const c of ["approve", "deny", "submit", "send", "done", "general"]) await say(c);
  copy.within(() => copy.view.reader.startEdit(null, "general", copy.cx));
  assert.deepEqual([r.read("decision.json"), copy.view.reader.editing], [null, null]);
  await say("settings");
  assert.equal(copy.view.reader.settings, null);
  await copy.click("pr-settings");
  await copy.click("pr-close");
  await host.advance(500);
  assert.deepEqual(host.did.closed, ["o"]);
});
review("A11: nor does Done reading", { req: doc(), props: FLOAT, herdr: commands }, async (r, copy, host) => {
  await copy.click("pr-settings");
  told.pop()("done");
  await host.advance(300);
  assert.equal(r.read("decision.json"), null);
});

// ---- round 2: the limits, and what the first round left -----------------------------------------------------------

/** Every write to a path that ends so stays under way until let go. */
function stuck(host, end) {
  const go = [];
  host.state.onFile = (k, path) => (k === "writeFile" && path.endsWith(end) ? new Promise((r) => { go.push(() => r(undefined)); }) : undefined);
  return () => { host.state.onFile = null; for (const g of go) g(); };
}
const body = (host) => host.did.notes.at(-1)?.body ?? "";

review("R2-1: ✕ gives up on a save that never ends, says why and stays; ✕ again closes at once", { props: FLOAT }, async (_r, copy, host) => {
  stuck(host, "draft.json");
  await write(copy, "A");
  await copy.click("pr-close");
  await host.advance(4900);
  assert.deepEqual([host.did.closed, host.did.notes], [[], []]);
  await host.advance(200);
  assert.deepEqual([host.did.closed, host.did.notes.length], [[], 1]);
  assert.match(body(host), /Your notes couldn't be saved: it is taking too long\. Close the window again/);
  await copy.click("pr-close");
  await host.advance(500);
  assert.deepEqual(host.did.closed, ["o"]);
});
review("R2-1: once the slow save has ended after all, ✕ waits and says it is saved", { props: FLOAT }, async (r, copy, host) => {
  const go = stuck(host, "draft.json");
  await write(copy, "A");
  await copy.click("pr-close");
  await host.advance(5100);
  go();
  await host.advance(50);
  const again = stuck(host, "draft.json");
  await write(copy, "B");
  await copy.click("pr-close");
  await host.advance(1000);
  assert.deepEqual(host.did.closed, []);
  again();
  await host.advance(1000);
  assert.deepEqual([host.did.closed, texts(r), host.did.notes.at(-1).title], [["o"], ["A", "B"], "Saved for later"]);
});
review("R2-1: a send goes ahead when the save before it never ends", { req: doc(), props: FLOAT }, async (_r, copy, host) => {
  stuck(host, "draft.json");
  await write(copy, "A");
  await copy.click("pr-send");
  await host.advance(4900);
  assert.equal(host.did.exec.length, 0);
  await host.advance(200);
  assert.deepEqual([host.did.exec.length, copy.view.reader.sending], [1, false]);
});
review("R2-1: going wide gives up too, and says why", { props: FLOAT, name: KEY, mounts: () => true }, async (_r, copy, host) => {
  stuck(host, "draft.json");
  await write(copy, "A");
  await copy.click("pr-wide");
  await host.advance(5100);
  assert.match(body(host), /your notes couldn't be saved first \(it is taking too long\)/);
  assert.deepEqual([host.did.opened, copy.view.reader.moving], [[], false]);
});

/** A setting whose write never ends, and back at the document. */
async function stuckSetting(copy, host) {
  await copy.click("pr-settings");
  await host.advance(500);
  const go = stuck(host, "config.json");
  copy.within(() => copy.view.reader.settings.change("window.focus", false));
  await host.advance(20);
  await copy.click("pr-settings");
  await host.advance(20);
  return go;
}
review("R2-1: a setting that never gets saved: ✕ says it is that, and closes when told again", { props: FLOAT }, async (_r, copy, host) => {
  await stuckSetting(copy, host);
  await copy.click("pr-close");
  await host.advance(5100);
  assert.match(body(host), /^Your settings couldn't be saved: it is taking too long/);
  assert.deepEqual(host.did.closed, []);
  await copy.click("pr-close");
  await host.advance(500);
  assert.deepEqual(host.did.closed, ["o"]);
});
review("R2-1: the same: a decided review still closes, and says so", { props: FLOAT }, async (r, copy, host) => {
  await stuckSetting(copy, host);
  await copy.click("pr-approve");
  await host.advance(7000);
  assert.deepEqual([r.read("decision.json").decision, host.did.closed], ["approve", ["o"]]);
  assert.match(body(host), /^Your settings couldn't be saved/);
});
review("R2-1: the same: the settings open again, and say what is missing", { props: FLOAT }, async (_r, copy, host) => {
  await stuckSetting(copy, host);
  await copy.click("pr-settings");
  await host.advance(4900);
  assert.equal(copy.view.reader.settings.loaded, false);
  await host.advance(200);
  assert.equal(copy.view.reader.settings.loaded, true);
  assert.match(body(host), /An earlier change isn't saved yet/);
});
test("R2-1: the settings' own window says why and stays; closing again goes", async () => {
  const { host, copy } = await openReader({ req: null, props: { settings: true, ...FLOAT } });
  try {
    stuck(host, "config.json");
    const win = copy.view.settingsWindow;
    copy.within(() => { win.change("window.focus", false); win.close(); });
    await host.advance(5100);
    assert.deepEqual([host.did.closed, win.leaving], [[], false]);
    assert.match(body(host), /Not saved: it is taking too long/);
    copy.within(() => win.close());
    await host.advance(500);
    assert.deepEqual(host.did.closed, ["o"]);
  } finally { host.close(); }
});

const SENDING = { req: doc(), props: FLOAT, files: draft, herdr: { exec: () => new Promise((r) => { sent = () => r({ code: 0, stdout: "", stderr: "" }); }) } };
review("R2-2: an unchanged note that was sent while its editor was open doesn't come back", SENDING, async (r, copy, host) => {
  await copy.click("pr-send");
  await copy.click("note-n6");
  sent();
  await host.advance(50);
  await copy.click("pr-e-save");
  await host.advance(20);
  assert.deepEqual(texts(r), []);
});
for (const [text, left] of /** @type {[string | null, string[]][]} */ ([[null, []], ["Slower", ["Slower"]]]))
  review(`R2-2: a note deleted in another window, ${text ? "changed" : "only opened"} here, ${text ? "is kept" : "stays deleted"}`, { props: FLOAT, files: draft }, async (r, copy, host) => {
    await copy.click("note-n6");
    host.write(DRAFT, []);
    await host.advance(50);
    if (text) copy.view.reader.editing.state.set_value(text);
    await copy.click("pr-close");
    await host.advance(1000);
    assert.deepEqual([texts(r), host.did.closed], [left, ["o"]]);
  });

review("R2-3: ✕ wins over a wide window that still waits for a save", { props: FLOAT, name: KEY, mounts: () => true }, async (_r, copy, host) => {
  const go = stuck(host, "draft.json");
  await write(copy, "A");
  await copy.click("pr-wide");
  await copy.click("pr-close");
  go();
  await host.advance(1000);
  assert.deepEqual([host.did.opened, host.did.closed], [[], ["o"]]);
});

review("R2-5: ✕ during a send waits for it, and for its record", SENDING, async (r, copy, host) => {
  await copy.click("pr-send");
  await copy.click("pr-close");
  await host.advance(1000);
  assert.deepEqual(host.did.closed, []);
  const go = stuck(host, "sent.json");
  sent();
  await host.advance(1000);
  assert.deepEqual(host.did.closed, []);
  go();
  await host.advance(1000);
  assert.deepEqual([host.did.closed, texts(r), r.read("sent.json").count], [["o"], [], 9]);
});
review("R2-5: ✕ gives up on a send that takes too long, and closes when told again", SENDING, async (_r, copy, host) => {
  await copy.click("pr-send");
  await copy.click("pr-close");
  await host.advance(5100);
  assert.deepEqual([host.did.closed, host.did.notes.at(-1).title], [[], "Still sending"]);
  await copy.click("pr-close");
  await host.advance(500);
  assert.deepEqual(host.did.closed, ["o"]);
});
review("R2-5: ✕ waits for notes saved beside the file too", { req: doc({ target: null }), agents: [], files: draft, props: FLOAT }, async (r, copy, host) => {
  const go = stuck(host, ".notes.md");
  await copy.click("pr-send");
  await copy.click("pr-close");
  await host.advance(1000);
  assert.deepEqual(host.did.closed, []);
  go();
  await host.advance(1000);
  assert.deepEqual([host.did.closed, texts(r), r.read("sent.json").count], [["o"], [], 9]);
});

review("R2-6: after a save that failed, a split that Herdr closes still saves the notes", {}, async (r, copy, host) => {
  failing(host, "draft.json");
  await write(copy, "A");
  host.state.onFile = null;
  copy.close();
  await host.settle();
  assert.deepEqual(texts(r), ["A"]);
});
review("R2-7: over a draft that isn't one, a split that Herdr closes keeps the note being written, and the old draft", { files: { "draft.json": "{ half" } }, async (r, copy, host) => {
  await begin(copy, "Half a no");
  await copy.within(() => copy.view.close()); // Herdr waits a moment for what close() awaits
  assert.deepEqual([texts(r), copies(host)], [["Half a no"], ["{ half"]]);
});

let looks = 0;
const counting = { readTextFile: (path) => { if (path.endsWith("draft.json")) looks++; return readFile(path, "utf8").catch(() => null); } };
review("R2-8: typing in a form that another window changed doesn't pile up looks at the draft", { ...CHOICE, herdr: counting }, async (r, copy, host) => {
  const f = copy.view.reader.choice;
  f.typing = true;
  host.write(DRAFT, { choice: { picks: [[1], []], other: ["", ""], otherOn: [false, false], notes: ["", ""], unclear: ["", ""] } });
  for (let i = 1; i <= 20; i++) { copy.within(() => { f.notes[1] = "x".repeat(i); f.onChange(); }); await host.advance(20); }
  looks = 0;
  await host.advance(2000);
  assert.ok(looks <= 5, `${looks} looks in 2 s`);
  f.typing = false;
  for (let i = 0; i < 10 && copy.view.reader.choice === f; i++) { await host.advance(500); await until(host, () => copy.view.reader.choice !== f); }
  assert.deepEqual([copy.view.reader.choice.picks.map((p) => [...p]), picks(r)], [[[1], []], [[1], []]]);
});
