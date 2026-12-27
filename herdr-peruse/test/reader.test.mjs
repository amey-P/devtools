// What the review does: notes, sending, deciding, following links, closing; and the launcher (launcher.js).
//   node --test herdr-peruse/test/reader.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { load } from "../../scripts/harness/host.mjs";
import { AGENT, MOD, PLAN, QS, notes, openReader } from "./reader.scenario.js";

/** A test with a review open. */
const review = (name, o, body) => test(name, async () => {
  const r = await openReader(o);
  try { await body(r, r.copy, r.host); } finally { r.host.close(); }
});
const FLOAT = { float: true, overlay: "o" };
const draft = (host) => ({ "draft.json": notes(host) });
const doc = (more = {}) => (h) => ({ kind: "doc", mode: "send", target: "term1", file: h.at("docs/plan.md"), ...more });
/** Opens the note editor on a block, types, and saves. */
async function write(r, block, kind, text) {
  await r.copy.send(`blk-${block}`, "on_hover", true);
  await r.copy.click(`tb-${kind}-${block}`);
  await r.host.advance(100);
  r.copy.view.reader.editing.state.set_value(text);
  await r.copy.click("pr-e-save");
}
const short = (list) => list.map(({ id, block, type, quote, text }) => [id, block, type, quote, text]);

review("notes: written, edited, left empty, and removed; each lands in the draft", {}, async (r, copy, host) => {
  await write(r, 0, "comment", "Why?");
  await write(r, 3, "delete", "");
  await write(r, 5, "replace", "2. Later");
  await write(r, 5, "comment", "  ");
  await copy.send("blk-7", "on_hover", true);
  await copy.click("tb-replace-7");
  await copy.click("pr-e-save");
  await host.advance(20);
  assert.deepEqual(short(r.read("draft.json")), [["n1", 0, "comment", "# Move search", "Why?"], ["n2", 3, "delete", "1. Build the index", ""], ["n3", 5, "replace", "2. Switch the readers", "2. Later"]]);
  await copy.click("note-n1");
  copy.view.reader.editing.state.set_value("Because");
  await copy.key("cmd-enter");
  await copy.click("rm-n2");
  await host.advance(20);
  assert.deepEqual(short(r.read("draft.json")).map((n) => [n[0], n[4]]), [["n1", "Because"], ["n3", "2. Later"]]);
  await write(r, 0, "comment", "Next");
  assert.equal(copy.view.reader.anns.at(-1).id, "n4", "an id is never used again");
});

let out = "";
review("Use copied text narrows the quote, and only to text in the block", { herdr: { exec: async () => { throw new Error("no such program"); } } }, async (r, copy, host) => {
  copy.cx.read_from_clipboard = () => out || undefined;
  await copy.send("blk-1", "on_hover", true);
  await copy.click("tb-comment-1");
  for (const [text, says] of [["", /clipboard is empty/], ["elsewhere", /isn't in this block/]]) {
    out = text;
    await copy.click("pr-e-copied");
    assert.match(host.did.notes.at(-1).body, says);
  }
  out = "is checked";
  await copy.click("pr-e-copied");
  assert.equal(copy.view.reader.editing.quote, "is checked", "the text as it reads, without its markdown");
});

review("a choice block: one pick, or several, and off again", {}, async (r, copy, host) => {
  await copy.click("cb-9-0");
  await copy.click("cb-9-1");
  await copy.click("cb-10-1");
  await copy.click("cb-10-0");
  await host.advance(20);
  assert.deepEqual(r.read("draft.json").map((a) => [a.block, a.question, a.picked, a.text]), [[9, "When do we switch?", ["Later"], "Later"], [10, "Which checks?", ["Errors", "Speed"], "Errors, Speed"]]);
  await copy.click("cb-9-1");
  await copy.click("cb-10-0");
  await host.advance(20);
  assert.deepEqual(r.read("draft.json").map((a) => a.text), ["Speed"]);
});

review("Approve asks what to do with notes; the menu's keys and rows", { props: FLOAT, files: draft }, async (r, copy, host) => {
  await copy.key("cmd-shift-enter");
  assert.equal(copy.view.reader.approveMenu, true);
  assert.equal(r.read("decision.json"), null);
  await host.advance(300);
  await copy.click("pr-am-notes");
  await host.advance(20);
  const d = r.read("decision.json");
  assert.equal(d.decision, "approve");
  assert.match(d.notes, /^# Implementation notes\n\nNotes on the approved plan:/);
  assert.match(d.notes, /## From .*notes\.md/);
  assert.deepEqual(host.did.closed, []);
  await host.advance(1500);
  assert.deepEqual(host.did.closed, ["o"]);
});

review("Approve, discarding the notes", { files: draft }, async (r, copy, host) => {
  await copy.key("cmd-shift-enter");
  await copy.click("pr-am-discard");
  await host.advance(20);
  assert.deepEqual(Object.keys(r.read("decision.json")), ["decision", "at"]);
});

review("Request changes: with nothing to say it opens a global note, whose text is then sent", {}, async (r, copy, host) => {
  await copy.key("cmd-enter");
  assert.equal(copy.view.reader.editing.type, "general");
  copy.view.reader.editing.state.set_value("Slower");
  await host.advance(300);
  await copy.key("cmd-enter");
  await host.advance(300);
  assert.equal(copy.view.reader.editing, null);
  assert.equal(await copy.key("cmd-enter"), true);
  await host.advance(20);
  const d = r.read("decision.json");
  assert.equal(d.decision, "deny");
  assert.match(d.feedback, /^# Plan Feedback[^]*Slower/);
});

review("⌘↵ that arrives twice counts once: it saves the note, and doesn't send it as well", { files: draft }, async (r, copy, host) => {
  await copy.click("note-n1");
  await copy.key("cmd-enter");
  await copy.key("ctrl-enter");
  await host.advance(20);
  assert.deepEqual([copy.view.reader.editing, r.read("decision.json")], [null, null]);
  await host.advance(300);
  await copy.key("cmd-enter");
  await host.advance(20);
  assert.equal(r.read("decision.json").decision, "deny");
});

review("a decision made elsewhere is shown, and never overwritten", {}, async (r, copy, host) => {
  host.state.deaf = true;
  host.write("data/peruse/rv-a/decision.json", { decision: "deny", at: 1 });
  await copy.click("pr-approve");
  await host.advance(20);
  assert.deepEqual(r.read("decision.json"), { decision: "deny", at: 1 });
  assert.match(copy.text(), /Changes requested/);
});

review("Dismiss lets the agent go on, and closes", { props: FLOAT }, async (r, copy, host) => {
  await copy.click("pr-am-dismiss");
  await host.advance(400);
  assert.equal(r.read("decision.json").decision, "dismissed");
  assert.deepEqual(host.did.closed, ["o"]);
});

review("Esc: the note, the menu, the selection, then later, which is told once", { props: FLOAT, files: draft }, async (r, copy, host) => {
  const v = copy.view.reader;
  await copy.click("note-n1");
  await copy.key("escape");
  assert.deepEqual([v.editing, v.selected], [null, "n1"]);
  v.approveMenu = true;
  await copy.key("escape");
  assert.deepEqual([v.approveMenu, v.selected], [false, "n1"]);
  await copy.key("escape");
  assert.equal(v.selected, null);
  await copy.key("escape");
  await host.advance(400);
  assert.deepEqual(host.did.closed, ["o"]);
  assert.match(host.did.notes[0].body, /Pi keeps waiting\. Find it in the review inbox/);
  assert.ok(r.read("seen.json").opened_at);
});

review("Send types the notes into the agent, then starts again", { req: doc(), files: draft }, async (r, copy, host) => {
  assert.match(copy.text(), /Send to Pi/);
  await copy.click("pr-send");
  await host.advance(20);
  const [cmd, [verb, to, md]] = host.did.exec[0];
  assert.deepEqual([cmd, verb, to], ["hc", "send", "term1"]);
  assert.match(md, /^# Notes on plan\.md/);
  assert.deepEqual([r.read("draft.json"), r.read("sent.json").count, r.read("sent.json").md], [[], 9, md]);
  await host.settle();
  let clip = "";
  copy.cx.write_to_clipboard = (/** @type {string} */ s) => { clip = s; };
  await copy.click("pr-sent-copy");
  assert.equal(clip, md);
  assert.equal(host.did.notes.at(-1).body, "Copied what was sent.");
  assert.equal(host.did.exec.length, 1, "no program does it");
});

const LIVE = [{ ...AGENT }];
review("Send that fails keeps the notes; an agent on a prompt isn't typed at", { req: doc(), files: draft, herdr: { exec: async () => ({ code: 1, stdout: "", stderr: "no such terminal" }) }, agents: LIVE }, async (r, copy, host) => {
  await copy.click("pr-send");
  assert.match(host.did.notes.at(-1).body, /Could not send: no such terminal/);
  assert.equal(copy.view.reader.anns.length, 9);
  LIVE[0].status = "blocked";
  copy.draw();
  await copy.click("pr-send");
  assert.match(host.did.notes.at(-1).body, /waiting on a prompt/);
});

review("no agent: the notes go beside the file, one entry after another", { req: doc({ target: null }), agents: [], files: draft }, async (r, copy, host) => {
  await copy.click("pr-send");
  await host.advance(20);
  await write(r, 0, "comment", "Again");
  await copy.click("pr-send");
  await host.advance(20);
  const text = host.read("docs/plan.md.notes.md");
  assert.match(text, /^# Notes on plan\.md\n\n## /);
  assert.equal(text.match(/^# Notes on plan\.md$/gm).length, 3, "the file's own title and one per entry");
  assert.ok(r.read("sent.json").savedTo.endsWith("docs/plan.md.notes.md"));
});

review("Copy puts the feedback on the clipboard", { files: draft }, async (_r, copy, host) => {
  let clip = "";
  copy.cx.write_to_clipboard = (/** @type {string} */ s) => { clip = s; };
  await copy.click("pr-copy");
  assert.match(clip, /^# Plan Feedback/);
  assert.equal(host.did.notes.at(-1).body, "Feedback copied.");
});

/** What the mod still waits for a bound command with. */
const told = [];
const commands = { nextCommand: () => new Promise((r) => told.push(r)) };
review("Done reading marks it read; with notes it says no", { req: doc(), props: FLOAT, herdr: commands }, async (r, copy, host) => {
  await write(r, 0, "comment", "Hm");
  told.pop()("done");
  await host.settle();
  assert.match(host.did.notes.at(-1).body, /Send or delete your notes first/);
  await copy.click("rm-n1");
  await copy.click("pr-done");
  await host.advance(20);
  assert.equal(r.read("decision.json").decision, "read");
  await host.advance(1400);
  assert.deepEqual(host.did.closed, ["o"]);
});

review("a changed file: notes follow their text, or go stale and come back", { req: doc(), files: draft }, async (r, copy, host) => {
  host.write("docs/plan.md", "New first.\n\n" + PLAN.replace("> It must not go down.", ""));
  await host.advance(50);
  const by = () => Object.fromEntries(copy.view.reader.anns.map((a) => [a.id, [a.block, !!a.stale]]));
  assert.deepEqual([by().n1, by().n5, by().n9], [[2, false], [null, true], [1, false]]);
  assert.deepEqual(r.read("draft.json").find((a) => a.id === "n5").stale, true);
  host.write("docs/plan.md", PLAN);
  await host.advance(50);
  assert.deepEqual([by().n1, by().n5], [[1, false], [7, false]]);
});

review("links: a page in place with notes of its own, Back, and a note that leads to its page", { files: draft }, async (r, copy, host) => {
  await r.link("b-0-1", "notes.md");
  assert.match(copy.text(), /Back.*From there\./);
  await write(r, 0, "comment", "Here");
  assert.equal(copy.view.reader.anns.at(-1).file, host.at("docs/notes.md"));
  await copy.click("pr-back");
  assert.equal(copy.get("pr-back"), undefined);
  await copy.click("side-n9");
  await host.advance(100);
  assert.deepEqual([copy.view.reader.hopFile, copy.view.reader.editing.ann], [host.at("docs/notes.md"), "n9"], "a click's own context is over by the time the page is read");
  await copy.key("escape");
  await copy.click("side-n1");
  assert.deepEqual([copy.view.reader.hopFile, copy.view.reader.editing.ann], [null, "n1"]);
  await r.link("b-0-1", "none.md");
  assert.match(host.did.notes.at(-1)?.body ?? "", /Can't open .*none\.md/);
  await r.link("b-0-1", "https://example.com");
  assert.deepEqual(host.did.exec.at(-1), ["open", ["https://example.com"]]);
});

review("a reply: a newer one waits while there are notes, until it is asked for", { req: null, props: { kind: "reply", pane: "p1", tab: "t1" },
  before: (h) => h.write("data/peruse/replies/term1.json", { text: "First.", at: 1 }) }, async (r, copy, host) => {
  host.write("data/peruse/replies/term1.json", { text: "Second.", at: 2 });
  await host.advance(20);
  assert.equal(copy.view.reader.blocks[0].src, "Second.");
  await write(r, 0, "comment", "Hm");
  host.write("data/peruse/replies/term1.json", { text: "Third.", at: 3 });
  await host.advance(20);
  assert.equal(copy.view.reader.blocks[0].src, "Second.");
  await copy.click("pr-newer");
  await host.advance(20);
  assert.deepEqual([copy.view.reader.blocks[0].src, copy.view.reader.anns[0].stale], ["Third.", true]);
});

review("two agents in the tab: the ▾ changes which one gets the notes", { req: null, agents: [AGENT, { ...AGENT, address: "term2", focused: false }],
  props: (h) => ({ kind: "file", file: h.at("docs/plan.md"), pane: "p1", tab: "t1" }) }, async (_r, copy) => {
  assert.equal(copy.view.reader.target, "term1");
  await copy.click("pr-target");
  assert.equal(copy.view.reader.target, "term2");
});

review("on a reply, the ▾ loads the other agent's", { req: null, agents: [AGENT, { ...AGENT, address: "term2", focused: false }], props: { kind: "reply", pane: "p1", tab: "t1" },
  before: (h) => { h.write("data/peruse/replies/term1.json", { text: "First agent.", at: 1 }); h.write("data/peruse/replies/term2.json", { text: "Second agent.", at: 1 }); } }, async (_r, copy, host) => {
  await copy.click("pr-target");
  await host.advance(20);
  assert.equal(copy.view.reader.blocks[0].src, "Second agent.");
});

review("a decision form: Submit needs every answer; a draft saved elsewhere comes in", { req: { kind: "choice", questions: QS } }, async (r, copy, host) => {
  await copy.key("1");
  await host.advance(20);
  await copy.key("cmd-enter");
  assert.match(host.did.notes.at(-1).body, /1 of 2 answered/);
  host.write("data/peruse/rv-a/draft.json", { choice: { picks: [[0], [1]], other: ["", ""], otherOn: [false, false], notes: ["", ""], unclear: ["", ""] } });
  await host.advance(20);
  assert.equal(copy.view.reader.choice.answered, 2);
  await copy.click("pr-submit");
  await host.advance(20);
  const { at: _at, ...d } = r.read("decision.json");
  assert.deepEqual(d, { decision: "answer", answers: { "Which database?": "Postgres", "Which checks?": "Speed" } });
});

review("Explain first sends the questions back", { req: { kind: "choice", questions: QS } }, async (r, copy, host) => {
  await copy.key("?");
  await host.advance(20);
  assert.equal(r.read("decision.json").decision, "clarify");
});

review("the settings and the sidebar open and close, and saved settings apply at once", {}, async (_r, copy, host) => {
  await copy.click("pr-side-toggle");
  assert.equal(copy.view.reader.showSide, false);
  await copy.click("pr-settings");
  assert.ok(copy.view.reader.settings && !copy.get("pr-doc"));
  await copy.click("pr-settings");
  assert.ok(!copy.view.reader.settings && copy.get("pr-doc"));
  host.write("data/peruse/config.json", { ui: { contentWidth: 900 } });
  await host.advance(20);
  assert.equal(copy.view.reader.cfg.ui.contentWidth, 900);
});

review("bound commands do what the buttons do", { files: draft, herdr: commands }, async (r, copy, host) => {
  const say = async (/** @type {string} */ c) => { told.pop()(c); await host.advance(20); };
  await say("sidebar");
  assert.equal(copy.view.reader.showSide, false);
  await say("general");
  assert.equal(copy.view.reader.editing.type, "general");
  await copy.key("escape");
  await say("settings");
  assert.ok(copy.view.reader.settings);
  await say("settings");
  await say("deny");
  assert.equal(r.read("decision.json").decision, "deny");
});

review("a split the pill opened records its own pane", { files: { "meta.json": { pane: null, opening: 1 } }, herdr: { panes: () => [{ pane: "p7", tab: "t1", mod: "peruse", focused: true }] } }, async (r) => {
  assert.deepEqual(r.read("meta.json"), { pane: "p7", tab: "t1" });
});

/** Runs the launcher with one queued review (none: `req` null). */
async function launch({ req = {}, config = {}, herdr = {} } = {}) {
  const host = await load(MOD, { name: "peruse", herdr: { agents: () => [AGENT], ...herdr } });
  host.write("data/peruse/config.json", config);
  if (req) {
    host.write("data/peruse/.float/rv-a", "");
    host.write("data/peruse/rv-a/request.json", { id: "rv-a", kind: "plan", mode: "decision", agent: "pi", terminal: "term1", title: "T", created: 1, space: "s9", tab: "t9", ...req });
  }
  await host.open({ overlay: "launcher" });
  await host.advance(1000);
  return { did: host.did, meta: JSON.parse(host.read("data/peruse/rv-a/meta.json") ?? "null"), queued: host.read("data/peruse/.float/rv-a"), end: () => host.close() };
}
test("the launcher: each way a review arrives", async () => {
  for (const [o, meta, opened] of /** @type {[Parameters<typeof launch>[0], any, any[]][]} */ ([
    [{}, { pill: true, pane: null }, [{ pill: true, w: 1200 }]],
    [{ config: { window: { arrive: "inbox" } } }, { inbox: true, pane: null }, []],
    [{ config: { window: { arrive: "open" } } }, { overlay: "o2", pane: null }, [{ id: "rv-a", float: true }]],
    [{ config: { window: { arrive: "open", place: "right" } } }, { direct: true, pane: null }, []],
    [{ req: { opener: "person" } }, { overlay: "o2", pane: null }, [{ id: "rv-a", float: true }]],
    [{ req: { opener: "person" }, config: { window: { place: "tab" } } }, { direct: true, pane: null }, []],
    [{ req: { space: "s1" } }, { overlay: "o2", pane: null }, [{ id: "rv-a", float: true, gentle: true }]],
    [{ req: null }, null, [{ kind: "reply", pane: "p1", tab: "t1", float: true }]],
  ])) {
    const r = await launch(o), what = JSON.stringify(o);
    try {
      assert.deepEqual(r.meta && { ...r.meta, ...(r.meta.overlay ? { overlay: "o2" } : {}) }, meta, what);
      assert.deepEqual(r.did.opened.map((x) => x.props), opened, what);
      assert.deepEqual([r.queued, r.did.closed], [null, ["launcher"]], what);
      if (meta?.inbox) assert.match(r.did.notes[0].title, /^Plan from pi/);
    } finally { r.end(); }
  }
  for (const [place, call] of [["tab", "tab.new"], ["down", "pane.split"]]) {
    const r = await launch({ req: null, config: { window: { place } } });
    try { assert.equal(r.did.run[0][0], call); assert.deepEqual(r.did.run[0][1].props, { kind: "reply", pane: "p1", tab: "t1" }); } finally { r.end(); }
  }
});
