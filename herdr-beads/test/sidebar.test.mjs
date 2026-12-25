import test from "node:test";
import assert from "node:assert/strict";
import { sideLayout } from "../sizes.js";
import { bd, flatten, mount, row, texts } from "./host.mjs";

const { takePlace } = await import("../open.js");

const lists = (run, ready, blocked) => ({ run: { length: run }, ready: { length: ready }, blocked: { length: blocked }, closed: { length: 0 } });
const now = { height: 900, folded: false, stale: false };

test("open when everything fits, else Blocked gets at most half, else three links", () => {
  assert.deepEqual(sideLayout(lists(3, 5, 5), now), { form: "open", blocked: 230 });
  assert.deepEqual(sideLayout(lists(3, 5, 5), { ...now, folded: true }), { form: "open", blocked: 0 });
  assert.deepEqual(sideLayout(lists(3, 5, 5), { ...now, height: 401 }), { form: "tight", blocked: 168 });
  assert.deepEqual(sideLayout(lists(3, 5, 1), { ...now, height: 301 }), { form: "tight", blocked: 46 });
  assert.equal(sideLayout(lists(3, 5, 5), { ...now, height: 200 }).form, "short");
});

const beads = [row("demo-1", { status: "in_progress", started_at: new Date(Date.now() - 12.5 * 60000).toISOString(), priority: 0 }),
  row("demo-2"), row("demo-3", { dependencies: [{ type: "blocks", depends_on_id: "demo-1" }] }), row("demo-4", { status: "closed" })];
async function sidebar(repo, size, exec) {
  const io = bd({ "/repo": repo });
  const ui = await mount({ exec: exec ?? io.exec, props: { sidebar: true, block: "board" } });
  await ui.draw();
  if (size) ui.view.size = size;
  await ui.draw();
  return ui;
}
const ready = ["demo-2"];

test("the section lists each group, and a row opens its bead on the board", async () => {
  const ui = await sidebar({ beads, ready }, { width: 248, height: 700 });
  const said = ui.texts();
  for (const s of ["1/4", "Title of demo-1", "for 12m", "Title of demo-2", "Waits on 1, in progress"]) assert.ok(said.includes(s), s + " in " + said);
  assert.ok(!said.includes("Title of demo-4"));
  ui.get("side-ready-demo-2").handlers.on_click({}, ui.cx);
  assert.deepEqual(ui.ran.at(-1), ["mod.open", { name: "beads" }]);
  assert.deepEqual(takePlace("o1"), { sel: "demo-2", db: '[null,"/repo/.beads"]', pinned: null });
  assert.equal(ui.get("fold-first").fields.h, 46);
  ui.get("fold").handlers.on_click({}, ui.cx);
  await ui.draw();
  assert.equal(ui.get("fold-first").fields.h, 0);
});

test("short form links to the columns", async () => {
  const ui = await sidebar({ beads, ready }, { width: 248, height: 150 });
  assert.ok(!ui.texts().includes("Title of demo-2"));
  ui.get("link-blocked").handlers.on_click({}, ui.cx);
  assert.deepEqual(takePlace("o1"), { column: "blocked", db: '[null,"/repo/.beads"]', pinned: null });
  assert.equal(takePlace("o1"), null);
});

test("rail cells count, mark a P0, and list their beads on hover", async () => {
  const ui = await sidebar({ beads, ready }, { width: 44, height: 300 });
  assert.deepEqual(texts(ui.get("rail-run")), ["1", "P0"]);
  assert.deepEqual(texts(ui.get("rail-ready")), ["1"]);
  assert.ok(ui.get("hover-ready-demo-2"));
  assert.ok(ui.texts().includes("repo"));
});

test("every state without beads is one line, with bd's own words for a failure", async () => {
  assert.deepEqual((await sidebar(null)).texts(), ["No beads here"]);
  assert.deepEqual((await sidebar({ beads: [] })).texts(), ["No beads yet"]);
  const io = bd({ "/repo": { beads } });
  const failing = await sidebar(null, null, (argv, o) => argv[1] === "list" ? { code: 1, stdout: "", stderr: "Error: database is locked" } : io.exec(argv, o));
  assert.deepEqual(failing.texts(), ["Can't read beads", "Retry", "database is locked"]);
  assert.deepEqual(failing.ran.at(-1), ["layout.resize", { id: "board", px: 84 }]);
});

test("stale shows its age and Retry in both forms", async () => {
  const io = bd({ "/repo": { beads, ready } });
  let broken = false;
  const ui = await sidebar(null, null, (argv, o) => broken && argv[1] === "list" ? { code: 1, stdout: "", stderr: "Error: locked" } : io.exec(argv, o));
  broken = true;
  ui.view.refresh(ui.cx);
  await ui.draw();
  for (const height of [700, 260]) {
    ui.view.size = { width: 248, height };
    await ui.draw();
    assert.ok(ui.texts().includes("Stale · read just now"));
    assert.ok(ui.get("retry"));
    assert.ok(ui.texts().includes("Title of demo-1"));
  }
});

test("a very long group draws 50 rows and says how many are left", async () => {
  const many = Array.from({ length: 300 }, (_, i) => row("demo-" + i));
  const ui = await sidebar({ beads: many, ready: many.map((b) => b.id) }, { width: 248, height: 700 });
  assert.equal(flatten(ui.root).filter((n) => String(n?.fields?.id).startsWith("side-ready-")).length, 50);
  assert.ok(ui.texts().includes("250 more on the board"));
  const start = performance.now();
  ui.view.render(ui.cx);
  assert.ok(performance.now() - start < 50);
});
