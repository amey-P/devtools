import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flatten, mount, row } from "./host.mjs";

const { boardKey } = await import("../keys.js");
const { argvOf, draftOf, send, unfit, writing } = await import("../actions.js");

const ok = (value) => ({ code: 0, stdout: typeof value === "string" ? value : JSON.stringify(value), stderr: "" });
const no = (stderr) => ({ code: 1, stdout: "", stderr });

const start = () => [
  row("demo-a", { status: "in_progress" }),
  row("demo-b", { priority: 1 }),
  row("demo-c", { dependencies: [{ type: "blocks", depends_on_id: "demo-a" }] }),
  row("demo-d"),
  row("demo-e", { issue_type: "epic", title: "Finished epic" }),
  row("demo-e.1", { status: "closed", parent: "demo-e", closed_at: "2026-01-03T00:00:00Z" }),
];

/** A made-up bd that keeps beads, one folder each, and fails the test when two commands overlap. */
function fake(folders = { "/repo": start() }) {
  const io = { folders, writes: [], running: 0, overlap: false, /** Answers the next write instead. */ answer: null, /** Runs before a write. */ hold: null, readFails: false };
  io.exec = async (argv, { cwd }) => {
    if (argv[0] === "git") return no("fatal: not a git repository");
    if (++io.running > 1) io.overlap = true;
    try {
      await new Promise((r) => setImmediate(r));
      return await io.bd(argv, folders[cwd], cwd);
    } finally { io.running--; }
  };
  io.bd = async (argv, beads, cwd) => {
    const [, verb, id] = argv;
    if (verb === "--version") return ok("bd 1.3.4");
    if (verb === "where") return ok({ path: cwd + "/.beads", prefix: "demo" });
    if (verb === "list" || verb === "ready") {
      if (io.readFails) return no("Error: database is locked");
      if (verb === "list") return ok(argv.includes("--id") ? beads.filter((b) => b.id === argv[argv.indexOf("--id") + 1]) : beads);
      const shut = new Set(beads.filter((b) => b.status === "closed").map((b) => b.id));
      return ok(beads.filter((b) => b.status === "open" && (b.dependencies ?? []).every((d) => shut.has(d.depends_on_id))).map((b) => ({ id: b.id })));
    }
    io.writes.push(argv);
    if (io.hold) await io.hold;
    if (io.answer) return io.answer();
    const bead = beads.find((b) => b.id === id);
    if (verb === "close") Object.assign(bead, { status: "closed", close_reason: argv[3].slice(9) });
    else if (verb === "reopen") Object.assign(bead, { status: "open" });
    else if (argv.includes("--claim")) bead.status = "in_progress";
    else bead.priority = Number(argv.at(-1));
    return ok("");
  };
  return io;
}

async function open(io = fake(), { sel = "demo-a", folder = "/repo" } = {}) {
  const m = await mount({ exec: io.exec, folder, props: { sel, overlay: "o1" } });
  await m.draw();
  m.view.size = { width: 1400, height: 900 };
  await m.draw();
  /** Presses a key and draws nothing more than the board would at once. */
  m.key = (key, more = {}) => boardKey(m.view, { key, keystroke: key, key_char: key.length === 1 ? key : undefined, modifiers: {}, ...more }, m.cx);
  m.press = async (...keys) => { for (const k of keys) { m.key(k); await m.draw(); } };
  /** A click as Herdr delivers it: the press, then the click. */
  m.click = async (id) => {
    const el = m.get(id);
    assert.ok(el, "no " + id);
    el.handlers.on_mouse_down?.({}, m.cx);
    el.handlers.on_click?.({}, m.cx);
    await m.draw();
  };
  m.type = async (text) => { m.view.reason.text = text; m.view.reason.on_change({}, m.cx); await m.draw(); };
  m.has = (text) => m.texts().includes(text);
  m.off = (id) => !m.get(id).handlers.on_click;
  return m;
}
const status = (m, id) => m.view.model.byId.get(id).status;

test("what makes no sense is refused before bd", async () => {
  const { view: { model } } = await open();
  assert.equal(unfit(model, "claim", "demo-b"), null);
  assert.match(unfit(model, "claim", "demo-c"), /not ready/);
  assert.match(unfit(model, "claim", "demo-e"), /not ready/, "a parent is no work item");
  assert.match(unfit(model, "claim", "demo-zz"), /not among/);
  assert.match(unfit(model, "close", "demo-a", " \n"), /reason/);
  assert.match(unfit(model, "close", "demo-e.1", "x"), /is closed/);
  assert.match(unfit(model, "reopen", "demo-a"), /not closed/);
  assert.equal(unfit(model, "reopen", "demo-e.1"), null);
  for (const p of [-1, 5, 1.5, "1"]) assert.ok(unfit(model, "priority", "demo-a", p));
  assert.match(unfit(model, "priority", "demo-a", 2), /already P2/);
});

test("argv never has --force, and a run that ends without an answer is unknown", async () => {
  const all = [["claim"], ["priority", 3], ["close", "--force"], ["reopen"]].map(([verb, value]) => argvOf("bd", verb, "demo-a", value));
  assert.deepEqual(all, [["bd", "update", "demo-a", "--claim"], ["bd", "update", "demo-a", "--priority", "3"],
    ["bd", "close", "demo-a", "--reason=--force"], ["bd", "reopen", "demo-a"]]);
  const kind = async (exec) => (await send(exec, [], "/")).kind;
  assert.equal(await kind(async () => ok("")), "done");
  assert.equal(await kind(async () => no("Error: x")), "refused");
  assert.equal(await kind(async () => { throw new Error("timed out"); }), "unknown");
  for (const code of [null, -1, 137]) assert.equal(await kind(async () => ({ code, stdout: "", stderr: "" })), "unknown");
});

test("claim: nothing moves before bd confirms and the beads are read again", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" });
  let release;
  io.hold = new Promise((r) => { release = r; });
  await m.press("c");
  assert.ok(writing());
  assert.equal(status(m, "demo-b"), "open");
  assert.ok(m.has("Writing b…") && m.has("Writing…"));
  for (const id of ["claim", "close-bead", "pri-3", "close-epic-demo-e"]) assert.ok(m.off(id), id + " is off while writing");
  await m.press("x", "c", "p");
  assert.equal(m.view.closing, null);
  assert.equal(io.writes.length, 1);
  release();
  await m.draw(); await m.draw();
  assert.deepEqual(io.writes, [["bd", "update", "demo-b", "--claim"]]);
  assert.equal(status(m, "demo-b"), "in_progress");
  assert.equal(m.view.spot.column, "run");
  assert.ok(m.has("Claimed b"));
  assert.equal(writing(), null);
  assert.equal(io.overlap, false);
});

test("a write waits for a read of ours, and reads after it, never beside it", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" });
  m.view.refresh(m.cx);
  m.view.retryDetail(m.cx);
  m.key("c");
  m.view.refresh(m.cx);
  await m.draw(); await m.draw();
  assert.equal(status(m, "demo-b"), "in_progress");
  assert.equal(io.overlap, false);
});

test("close asks for a reason, says what it freed, and forgets the draft", async () => {
  const io = fake(), m = await open(io);
  await m.press("x");
  assert.equal(m.view.closing, "demo-a");
  assert.ok(m.off("close-confirm"));
  await m.press("enter");
  await m.type("   ");
  await m.press("enter");
  assert.ok(m.off("close-confirm"));
  assert.equal(io.writes.length, 0);
  await m.type("Done and tested");
  assert.ok(!m.off("close-confirm"));
  await m.press("enter"); await m.draw();
  assert.deepEqual(io.writes, [["bd", "close", "demo-a", "--reason=Done and tested"]]);
  assert.ok(m.has("Closed a · c ready"), m.view.result?.text);
  assert.equal(m.view.closing, null);
  assert.equal(m.view.reasoning, false);
  assert.equal(draftOf(m.view, "demo-a"), "");
  assert.equal(m.view.shown, "demo-a");
  await m.click("reopen"); await m.draw();
  assert.equal(status(m, "demo-a"), "open");
  assert.ok(m.has("Reopened a"));
});

test("Escape keeps the draft with its bead", async () => {
  const m = await open();
  await m.press("x");
  await m.type("half a reason");
  await m.press("escape");
  assert.equal(m.view.closing, null);
  await m.click("card-demo-b");
  await m.press("x");
  assert.equal(m.view.reason.text, "");
  await m.type("another");
  await m.click("card-demo-a");
  assert.equal(m.view.closing, null, "another bead puts the field away");
  assert.equal(m.view.reasoning, false);
  await m.press("x");
  assert.equal(m.view.reason.text, "half a reason");
  assert.equal(draftOf(m.view, "demo-b"), "another");
});

test("a refused close moves nothing, shows bd's text and keeps the draft", async () => {
  const io = fake(), m = await open(io, { sel: "demo-c" });
  const text = "cannot close blocked issue: demo-c is blocked by [demo-a] (use --force to override)";
  io.answer = () => no(text + "\n");
  await m.click("close-bead");
  await m.type("tried");
  await m.click("close-confirm"); await m.draw();
  assert.equal(status(m, "demo-c"), "open");
  assert.ok(m.has(text) && m.has("bd refused to close c"));
  assert.equal(m.view.closing, "demo-c");
  assert.equal(draftOf(m.view, "demo-c"), "tried");
  const forced = flatten(m.root).filter((n) => /force/i.test(n?.fields?.accessibility_label ?? "") || (n?.handlers?.on_click && /force/i.test(String(n.fields.tooltip ?? ""))));
  assert.deepEqual(forced, []);
  await m.click("view-blockers");
  assert.equal(m.view.focus, "detail");
  assert.equal(m.view.reasoning, false);
  await m.press("enter");
  assert.equal(m.view.shown, "demo-a", "Enter goes to the blocker");
  await m.click("card-demo-c");
  await m.click("dismiss");
  assert.equal(m.view.trouble, null);
});

test("a claim someone else holds: their claim shows after the read", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" });
  io.answer = () => {
    io.folders["/repo"][1].status = "in_progress";
    return no("Error updating demo-b: issue already claimed by Sam\nError: 1 of 1 issues failed to update\n  demo-b: updating issue: issue already claimed by Sam\n");
  };
  await m.click("claim"); await m.draw();
  assert.ok(m.has("issue already claimed by Sam") && m.has("bd refused to claim b"));
  assert.equal(status(m, "demo-b"), "in_progress");
});

test("no answer is unknown: read again, never sent again", async () => {
  const io = fake(), m = await open(io);
  io.answer = () => { throw new Error("timed out"); };
  await m.press("x"); await m.type("why"); await m.press("enter"); await m.draw();
  assert.equal(io.writes.length, 1);
  assert.ok(m.has("timed out"));
  assert.ok(m.has("No answer from bd about a · it now reads in progress, P2"), m.view.result?.text);
  assert.equal(draftOf(m.view, "demo-a"), "why");
  // This time bd did it before the answer was lost.
  io.answer = () => { io.folders["/repo"][0].status = "closed"; throw new Error("timed out"); };
  await m.press("enter"); await m.draw();
  assert.equal(io.writes.length, 2);
  assert.ok(m.has("No answer from bd about a · it now reads closed, P2"), m.view.result?.text);
  assert.equal(m.view.trouble, null);
  assert.equal(draftOf(m.view, "demo-a"), "");
});

test("stale beads are read-only; a write that finds bd gone after it says so", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" });
  io.answer = () => { io.readFails = true; return ok(""); };
  await m.press("c"); await m.draw();
  assert.equal(m.view.state.kind, "stale");
  assert.match(m.view.result.text, /reading b again failed/);
  assert.equal(status(m, "demo-b"), "open");
  for (const id of ["claim", "close-bead", "pri-3"]) assert.ok(m.off(id), id);
  await m.press("c", "x", "p", "3");
  assert.equal(io.writes.length, 1);
  assert.equal(m.view.closing, null);
});

test("nothing is written when the folder or the bead changed while it waited", async () => {
  const io = fake({ "/repo": start(), "/other": [row("demo-b")] }), m = await open(io, { sel: "demo-b" });
  m.view.refresh(m.cx);
  m.key("c");
  m.folder = "/other";
  await m.draw(); await m.draw();
  assert.equal(io.writes.length, 0);
  assert.equal(writing(), null);
  const gone = await open(io, { sel: "demo-b" });
  io.folders["/repo"].splice(1, 1);
  gone.view.refresh(gone.cx);
  gone.key("c");
  await gone.draw(); await gone.draw();
  assert.equal(io.writes.length, 0);
});

test("the lock covers all copies, and a copy that closes lets go", async () => {
  const io = fake(), a = await open(io, { sel: "demo-b" });
  io.hold = new Promise(() => {});
  await a.press("c");
  const b = await mount({ exec: io.exec, props: { sel: "demo-d" }, fresh: false });
  await b.draw();
  boardKey(b.view, { key: "c", keystroke: "c", modifiers: {} }, b.cx);
  await b.draw();
  assert.equal(io.writes.length, 1);
  a.view.close();
  assert.equal(writing(), null);
  await b.draw();
  assert.equal(b.view.state.kind, "ready");
});

test("a finished epic closes through the same field, shown in detail", async () => {
  const io = fake(), m = await open(io);
  await m.click("close-epic-demo-e");
  const v = m.view;
  assert.deepEqual([v.shown, v.parent, v.closing, v.filter.epic], ["demo-e", "demo-e", "demo-e", "demo-e"]);
  assert.notEqual(v.sel, "demo-e");
  assert.ok(m.has("Open, 1 of 1 beads closed"));
  io.answer = () => no("cannot close demo-e: 1 open child issue(s); close children first or use --force to override");
  io.folders["/repo"].push(row("demo-e.2", { parent: "demo-e" }));
  await m.type("All done"); await m.press("enter"); await m.draw();
  assert.equal(v.shown, "demo-e", "a new read keeps it");
  await m.click("view-open");
  assert.equal(v.shown, "demo-e.2");
  assert.equal(v.closing, null);
  io.answer = null;
  io.folders["/repo"].pop();
  v.refresh(m.cx); await m.draw();
  await m.click("close-epic-demo-e");
  assert.equal(v.reason.text, "All done");
  await m.press("enter"); await m.draw();
  assert.deepEqual(io.writes.at(-1), ["bd", "close", "demo-e", "--reason=All done"]);
  assert.ok(m.has("Closed e") && m.get("reopen") && !m.get("close-epic-demo-e"));
});

// ── review-2.md: no edit reaches a bead the person did not mean ───────────

test("p, then a digit, on its own bead", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" });
  await m.press("p");
  assert.ok(m.has("Priority of b: press 0 to 4, or Esc"));
  await m.press("3"); await m.draw();
  assert.deepEqual(io.writes, [["bd", "update", "demo-b", "--priority", "3"]]);
  assert.ok(m.has("b is now P3"));
  await m.press("p", "escape", "0");
  assert.equal(io.writes.length, 1);
  assert.equal(m.closed.length, 0, "Escape only cancelled the p");
});

test("p is cancelled by any click and any change; the digit is then an ordinary key", async () => {
  const cancels = {
    "a card": (m) => m.click("card-demo-d"),
    "the same card": (m) => m.click("card-demo-b"),
    "the search field": (m) => { m.get("search").handlers.on_mouse_down({}, m.cx); },
    "empty board": (m) => { m.get("board").handlers.on_mouse_down({}, m.cx); },
    "a selection by code": (m) => m.view.select("demo-d", m.cx),
    "a filter": (m) => m.view.setFilter({ readyOnly: true }, m.cx),
    "the detail panel": (m) => { m.view.focus = "detail"; },
    "a menu": (m) => { m.view.menu = "epics"; },
  };
  for (const [name, act] of Object.entries(cancels)) {
    const io = fake(), m = await open(io, { sel: "demo-b" });
    await m.press("p");
    await act(m); await m.draw();
    assert.ok(!m.texts().some((s) => s.startsWith("Priority of")), name);
    await m.press("3");
    assert.equal(io.writes.length, 0, name);
  }
  const m = await open(fake(), { sel: "demo-b" });
  await m.press("p");
  await m.click("card-demo-d");
  await m.press("3");
  assert.equal(m.view.sel, "demo-c", "3 went to Blocked");
});

test("no key acts behind a menu or a text field", async () => {
  const keys = ["c", "x", "p", "3", "i", "y", "r", "/", "1", "2", "h", "j", "k", "l", "tab"];
  for (const set of [(v) => { v.menu = "epics"; }, (v) => { v.menu = "agents"; }, (v) => { v.menu = "keys"; }, (v) => { v.typing = true; }, (v) => { v.reasoning = true; }]) {
    const io = fake(), m = await open(io, { sel: "demo-b" });
    set(m.view); await m.draw();
    const now = () => JSON.stringify([m.view.sel, m.view.focus, m.view.menu, m.view.typing, m.view.closing, m.view.prefix, m.view.result, m.clipboard]);
    const before = now();
    await m.press(...keys);
    assert.equal(now(), before);
    assert.equal(io.writes.length, 0);
  }
});

test("2, More epics, c claims nothing; Enter in the field behind a menu closes nothing", async () => {
  const io = fake(), m = await open(io);
  await m.press("2");
  m.view.menu = "epics"; await m.draw();
  await m.press("c");
  assert.equal(io.writes.length, 0);
  await m.press("escape", "x");
  await m.type("reason");
  m.view.menu = "epics";
  await m.press("enter");
  assert.equal(io.writes.length, 0);
  await m.press("escape");
  assert.ok(m.view.closing && !m.view.menu, "Escape closes the menu first");
});

test("keys with a modifier are not the board's", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" });
  for (const name of ["control", "alt", "platform"]) m.key("c", { modifiers: { [name]: true } });
  await m.draw();
  assert.equal(io.writes.length, 0);
});

const installed = (() => { try { execFileSync("bd", ["--version"]); return true; } catch { return false; } })();

test("the whole board against a real throwaway repo", { skip: !installed && "bd not installed", timeout: 120000 }, async (t) => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "beads-write-")));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, BD_ACTOR: "tester", BEADS_ACTOR: "tester" };
  delete env.BEADS_DIR;
  delete env.BEADS_DB;
  const exec = ([cmd, ...args], { cwd }) => {
    assert.ok(cwd === dir, "never outside the throwaway repo");
    return new Promise((resolve, reject) => execFile(cmd, args, { cwd, env }, (e, stdout, stderr) =>
      e && typeof e.code !== "number" ? reject(e) : resolve({ code: e ? e.code : 0, stdout, stderr })));
  };
  const run = async (...argv) => { const r = await exec(argv, { cwd: dir }); assert.equal(r.code, 0, r.stderr); return r.stdout.trim(); };
  await run("git", "init", "-q");
  await run("bd", "init", "--prefix", "demo", "--skip-hooks", "--skip-agents");
  const first = await run("bd", "create", "first", "--silent"), second = await run("bd", "create", "second", "--silent");
  await run("bd", "dep", "add", second, first);

  const m = await open({ exec }, { folder: dir, sel: first });
  const until = async (what, done) => {
    for (const end = Date.now() + 30000; !done();) { assert.ok(Date.now() < end, what + ": " + JSON.stringify([m.view.state.kind, m.view.result, m.view.trouble])); await new Promise((r) => setTimeout(r, 20)); }
    await m.draw();
  };
  const settled = (what) => until(what, () => !writing() && m.view.result);
  await until("first read", () => m.view.model);
  m.view.open(first, m.cx); await m.draw();
  await m.press("c"); await settled("claim");
  assert.equal(status(m, first), "in_progress");
  await m.press("p", "0"); await settled("priority");
  assert.equal(m.view.model.byId.get(first).priority, 0);
  m.view.open(second, m.cx); await m.draw();
  await m.press("x"); await m.type("too early"); await m.press("enter"); await settled("refused");
  assert.match(m.view.trouble.text, /^cannot close blocked issue: .* is blocked by/);
  assert.equal(m.view.trouble.kind, "blocked");
  assert.equal(status(m, second), "open");
  assert.equal(draftOf(m.view, second), "too early");
  await m.press("escape");
  m.view.open(first, m.cx); await m.draw();
  await m.press("x"); await m.type("Done; it's \"tested\" $HOME"); await m.press("enter"); await settled("close");
  assert.equal(m.view.model.byId.get(first).closeReason, "Done; it's \"tested\" $HOME");
  assert.equal(m.view.result.text, `Closed ${m.view.model.short(first)} · ${m.view.model.short(second)} ready`);
  await m.click("reopen"); await settled("reopen");
  assert.equal(status(m, first), "open");
  assert.equal(m.view.model.columnOf(second), "blocked");
});
