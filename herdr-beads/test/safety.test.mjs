// No write reaches a bead the person did not mean. The letters are the review's.
import test from "node:test";
import assert from "node:assert/strict";
import { mount, row } from "./host.mjs";
import { fake, no, ok, open, start } from "./fake.mjs";

const { draftOf, locked, write, writing } = await import("../actions.js");
const { boardKey } = await import("../keys.js");
/** Changes what bd has between the press and the write. */
const during = (m, io, change) => { const { bd } = io; io.bd = async (argv, ...a) => { if (argv[1] === "where" && writing()) change(); return bd(argv, ...a); }; };

test("A: a button writes the bead it was drawn for, or nothing", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" });
  const stale = m.get("claim").handlers, pri = m.get("pri-3").handlers;
  assert.ok(m.get("claim").fields.id.includes("demo-b"));
  m.view.select("demo-d", m.cx);
  m.in(() => { stale.on_click({}, m.cx); pri.on_click({}, m.cx); });
  await m.draw(); await m.draw();
  assert.deepEqual(io.writes, []);
  assert.match(m.view.result.text, /not the bead shown/);
});

test("A: another database behind the same folder gets nothing", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" });
  during(m, io, () => { io.paths["/repo"] = "/elsewhere/.beads"; });
  await m.press("c"); await m.draw();
  assert.deepEqual(io.writes, []);
  assert.match(m.view.result.text, /another beads database now.*Nothing was written/);
  assert.equal(m.view.place.where.path, "/elsewhere/.beads");
});

test("A: an ID that is only the start of another one is not that bead", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" }), { bd } = io;
  io.bd = async (argv, beads, cwd) => {
    // As bd would if the exact bead went away.
    if (writing() && argv.includes("--id")) return ok([row("demo-bcd")]);
    return bd(argv, beads, cwd);
  };
  await m.press("c"); await m.draw();
  assert.deepEqual(io.writes, []);
});

test("A: the write is checked against the bead as it is now, not as it was read", async () => {
  const claim = fake(), a = await open(claim, { sel: "demo-b" });
  during(a, claim, () => { claim.folders["/repo"][1].status = "in_progress"; });
  await a.press("c"); await a.draw();
  assert.deepEqual(claim.writes, []);
  assert.match(a.view.result.text, /already in progress/);

  const close = fake(), b = await open(close, { sel: "demo-b" });
  await b.press("x"); await b.type("why");
  during(b, close, () => { close.folders["/repo"][1].status = "closed"; });
  await b.press("enter"); await b.draw();
  assert.deepEqual(close.writes, []);
  assert.match(b.view.result.text, /is closed/);
  assert.equal(b.in(() => draftOf(b.view, "demo-b")), "why");
});

test("A: a claim needs bd to list the bead as ready now", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" });
  during(m, io, () => { io.folders["/repo"][1].dependencies = [{ type: "blocks", depends_on_id: "demo-a" }]; });
  await m.press("c"); await m.draw();
  assert.deepEqual(io.writes, []);
  assert.match(m.view.result.text, /not ready to claim/);
});

test("A: every command of a write goes to the machine the bead was on", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b", machine: "vps" });
  io.on.length = 0;
  await m.press("c"); await m.draw();
  assert.equal(io.writes.length, 1);
  assert.deepEqual([...new Set(io.on)], ["vps"]);
});

test("B: beads from memory are shown, but take no write until bd has been read", async () => {
  const io = fake(), side = await open(io, { sel: "demo-b" });
  let release;
  const held = new Promise((r) => { release = r; }), { bd } = io;
  io.bd = async (...a) => { if (a[0][1] === "list") await held; return bd(...a); };
  const m = await mount({ exec: io.exec, props: { sel: "demo-b", overlay: "o2" }, fresh: false });
  m.view.size = { width: 1400, height: 900 };
  await m.draw();
  assert.equal(m.view.shown, "demo-b");
  assert.match(m.in(() => locked(m.view)), /Read-only until/);
  assert.ok(!m.get("claim-demo-b").handlers.on_click);
  m.in(() => write(m.view, m.cx, "claim", "demo-b"));
  await m.draw();
  assert.ok(!writing());
  release();
  await m.draw(); await m.draw();
  assert.equal(m.in(() => locked(m.view)), null);
  assert.equal(io.writes.length, 0);
  side.close();
});

test("B: moving inside the repo is read-only until bd says it is the same database", async () => {
  const io = fake({ "/repo": start(), "/repo/sub": [row("demo-b", { title: "Another" })] }), m = await open(io, { sel: "demo-b" });
  io.paths["/repo/sub"] = "/repo/sub/.beads";
  const { bd } = io;
  let release;
  const held = new Promise((r) => { release = r; });
  io.bd = async (...a) => { if (a[2] === "/repo/sub") await held; return bd(...a); };
  m.folder = "/repo/sub";
  m.view.detail = { id: "demo-b", description: "old" };
  m.view.links = new Map([["demo-b", []]]);
  await m.draw();
  assert.ok(m.in(() => locked(m.view)));
  release();
  await m.draw(); await m.draw();
  assert.equal(m.view.model.byId.get("demo-b").title, "Another");
  assert.notEqual(m.view.detail?.description, "old");
  assert.equal(m.view.links.size, 0);
});

test("B: a database known from another folder is read-only too until it is read", async () => {
  const io = fake({ "/repo": start(), "/x": [row("demo-b")] }), other = await open(io, { folder: "/x", sel: "demo-b" }), { bd } = io;
  const m = await mount({ exec: io.exec, props: { overlay: "o2" }, fresh: false });
  await m.draw();
  let release;
  const held = new Promise((r) => { release = r; });
  io.paths["/repo"] = "/x/.beads";
  io.bd = async (...a) => { if (a[0][1] === "list") await held; return bd(...a); };
  m.view.refresh(m.cx); await m.draw();
  assert.equal(m.view.model.byId.size, 1, "shown from memory");
  assert.match(m.in(() => locked(m.view)), /Read-only until/);
  release();
  await m.draw(); await m.draw();
  assert.equal(m.in(() => locked(m.view)), null);
  other.close();
});

test("B: a changed database clears what was open, even for the same ID", async () => {
  const io = fake(), m = await open(io);
  await m.press("x"); await m.type("for the old one");
  io.paths["/repo"] = "/new/.beads";
  m.view.refresh(m.cx);
  await m.draw(); await m.draw();
  assert.deepEqual([m.view.closing, m.view.reasoning, m.view.trouble], [null, false, null]);
  assert.equal(m.in(() => draftOf(m.view, "demo-a")), "", "the draft is the other database's");
  assert.notEqual(m.owner, m.handle, "the rest of the sentence must not become keys");
});

test("C: a read never takes the reason field away", async () => {
  const changes = {
    "hidden by the filter": (io) => { io.folders["/repo"][1].status = "closed"; },
    "became a parent": (io) => { io.folders["/repo"].push(row("demo-b.1", { parent: "demo-b" })); },
    "gone": (io) => { io.folders["/repo"].splice(1, 1); },
  };
  for (const [name, change] of Object.entries(changes)) {
    const io = fake(), m = await open(io, { sel: "demo-b" });
    m.view.setFilter({ readyOnly: true }, m.cx); await m.draw();
    await m.press("x"); await m.type("half a rea");
    change(io);
    m.view.refresh(m.cx);
    await m.draw(); await m.draw();
    assert.deepEqual([m.view.closing, m.view.shown, m.view.reasoning], ["demo-b", "demo-b", true], name);
    assert.equal(m.view.reason.is_kept ?? m.view.reason.text, "half a rea", name);
    assert.ok(m.texts().includes("Cancel") || m.get("close-cancel-demo-b"), name);
    if (name === "gone") assert.ok(m.texts().includes("demo-b is no longer in bd"));
    m.key("c", { is_held: true }); m.key("x");
    assert.equal(io.writes.length, 0, name);
    await m.press("escape");
    assert.equal(m.view.closing, null, name);
  }
});

test("C: the field stays even when no bead is left, or none matches", async () => {
  for (const left of [[], [row("demo-c", { status: "blocked" })]]) {
    const io = fake({ "/repo": [row("demo-b")] }), m = await open(io, { sel: "demo-b" });
    m.view.setFilter({ readyOnly: true }, m.cx); await m.draw();
    await m.press("x"); await m.type("half");
    io.folders["/repo"] = left;
    m.view.refresh(m.cx); await m.draw(); await m.draw();
    assert.ok(m.get("reason") && m.texts().includes("demo-b is no longer in bd"));
    await m.press("escape");
    assert.equal(m.view.closing, null);
  }
});

test("D: a held key changes nothing, and does not confirm a close", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" });
  for (const k of ["c", "x", "p", "i", "3"]) m.key(k, { is_held: true });
  await m.draw();
  assert.deepEqual([io.writes.length, m.view.closing, m.view.prefix, m.ran.length], [0, null, null, 0]);
  await m.press("p");
  m.key("p", { is_held: true }); m.key("3", { is_held: true });
  await m.draw(); await m.draw();
  assert.equal(io.writes.length, 0);
  assert.ok(m.view.prefix, "holding p leaves it waiting");
  await m.press("escape", "x"); await m.type("why");
  m.key("enter", { is_held: true });
  await m.draw(); await m.draw();
  assert.equal(io.writes.length, 0);
  m.key("j", { is_held: true });
  assert.equal(m.view.closing, "demo-b", "a held letter is text");
});

test("D: after a read moved the selection, the first key only names the bead", async () => {
  for (const act of [(m) => m.press("c"), (m) => m.click("claim"), (m) => m.press("x"), (m) => m.press("p"), (m) => m.press("i"), (m) => m.click("pri-4")]) {
    const io = fake(), m = await open(io, { sel: "demo-b" });
    m.view.setFilter({ readyOnly: true }, m.cx);
    io.folders["/repo"][1].status = "closed";
    m.view.refresh(m.cx);
    await m.draw(); await m.draw();
    assert.equal(m.view.shown, "demo-d");
    await act(m); await m.draw();
    assert.deepEqual([io.writes.length, m.view.closing, m.view.prefix, m.ran.length], [0, null, null, 0]);
    assert.match(m.view.result.text, /^d is the selected bead now/);
    await m.press("c"); await m.draw();
    assert.deepEqual(io.writes, [["bd", "update", "demo-d", "--claim"]]);
  }
});

test("D: a selection the person made is not announced", async () => {
  const io = fake(), m = await open(io, { sel: "demo-b" });
  await m.click("card-demo-d");
  await m.press("c"); await m.draw();
  assert.equal(io.writes.length, 1);
});
