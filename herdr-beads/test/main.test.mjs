import test from "node:test";
import assert from "node:assert/strict";
import { bd, mount, row } from "./host.mjs";

const beads = [row("demo-1", { status: "in_progress" }), row("demo-2"), row("demo-3", { priority: 0 }),
  row("demo-e", { issue_type: "epic" }), row("demo-e.1", { parent: "demo-e" })];
const ready = ["demo-2", "demo-3", "demo-e.1"];

test("reads once, then again after last-touched, never for Dolt's own files", async () => {
  const io = bd({ "/repo": { beads, ready } });
  const ui = await mount({ exec: io.exec });
  await ui.draw();
  assert.equal(ui.view.state.kind, "ready");
  assert.equal(ui.view.model.counts.total, 4);
  assert.equal(io.count("--all") - io.count("--id"), 1);
  const watch = () => ui.watches.at(-1);
  assert.equal(watch().dir, "/repo/.beads");
  for (const batch of [[], ["/repo/.beads"], ["/repo/.beads/dolt/x.db"]]) { watch().fire(batch); await ui.draw(); }
  assert.ok(!ui.timers.some((t) => t.ms === 300));
  watch().fire(["/repo/.beads/last-touched"]);
  await ui.draw();
  watch().fire(["/repo/.beads/last-touched"]);
  await ui.draw();
  assert.equal(ui.timers.filter((t) => t.ms === 300).length, 1);
  ui.fire(300);
  await ui.draw();
  assert.equal(io.count("ready"), 2);
  assert.equal(io.count("where"), 2, "the folder may lead to another database by now");
});

test("asks during a read become one more read, never two at once", async () => {
  const io = bd({ "/repo": { beads, ready } });
  let running = 0, most = 0;
  const ui = await mount({ exec: async (argv, o) => {
    if (argv[1] !== "ready") return io.exec(argv, o);
    most = Math.max(most, ++running);
    if (!io.count("ready")) for (let i = 0; i < 5; i++) ui.view.refresh(ui.cx);
    await new Promise((r) => setImmediate(r));
    running--;
    return io.exec(argv, o);
  } });
  await ui.draw(); await ui.draw();
  assert.equal(most, 1);
  assert.equal(io.count("ready"), 2);
});

test("a failed read keeps the beads as stale; another repo starts clean", async () => {
  const io = bd({ "/repo": { beads, ready }, "/other": null });
  let broken = false;
  const ui = await mount({ exec: (argv, o) => broken && argv[1] === "list" ? { code: 1, stdout: "", stderr: "Error: locked" } : io.exec(argv, o) });
  await ui.draw();
  broken = true;
  ui.view.refresh(ui.cx);
  await ui.draw();
  assert.equal(ui.view.state.kind, "stale");
  assert.equal(ui.view.state.error, "locked");
  assert.equal(ui.view.model.counts.total, 4);
  ui.folder = "/other";
  await ui.draw(); await ui.draw();
  assert.equal(ui.view.state.kind, "no-beads");
  assert.equal(ui.view.model, null);
  broken = false;
  ui.folder = "/repo";
  await ui.draw();
  assert.equal(ui.view.model.counts.total, 4, "what the folder last showed is back at once");
  await ui.draw();
  assert.equal(ui.view.state.kind, "ready");
});

test("a late read of the folder left behind is dropped", async () => {
  const io = bd({ "/repo": { beads, ready }, "/other": { beads: [row("demo-9")], ready: [] } });
  let release;
  const held = new Promise((r) => { release = r; });
  const ui = await mount({ exec: async (argv, o) => { if (argv[1] === "list" && o.cwd === "/repo") await held; return io.exec(argv, o); } });
  await ui.draw();
  ui.folder = "/other";
  await ui.draw();
  release();
  await ui.draw(); await ui.draw();
  assert.deepEqual([...ui.view.model.byId.keys()], ["demo-9"]);
});

test("cd inside the repo keeps the beads on screen", async () => {
  const io = bd({ "/repo": { beads, ready } });
  const ui = await mount({ exec: io.exec });
  await ui.draw();
  const { model } = ui.view;
  ui.folder = "/repo/src";
  ui.view.render(ui.cx);
  assert.equal(ui.view.model, model);
  await ui.draw();
  assert.equal(ui.view.state.kind, "ready");
  assert.equal(ui.view.place.cwd, "/repo/src");
});

test("states without beads", async () => {
  const io = bd({ "/repo": null });
  const kind = async (exec, folder) => { const ui = await mount({ exec, folder }); await ui.draw(); return ui.view.state; };
  assert.equal((await kind(io.exec, "/repo")).kind, "no-beads");
  assert.equal((await kind(io.exec, "/nowhere")).kind, "no-repo");
  const missing = await kind((argv, o) => { if (argv[0] !== "git") throw new Error("not found"); return io.exec(argv, o); }, "/repo");
  assert.deepEqual(missing, { kind: "error", why: "no-bd", error: "bd not found" });
});

test("the board opens at what was asked and loads that bead's detail", async () => {
  const io = bd({ "/repo": { beads: beads.map((b) => ({ ...b, description: "About " + b.id })), ready } });
  const ui = await mount({ exec: io.exec, props: { sel: "demo-2" } });
  await ui.draw();
  assert.equal(ui.view.sel, "demo-2");
  assert.equal(ui.view.detail.description, "About demo-2");
  ui.view.setFilter({ query: "demo-3" }, ui.cx);
  assert.equal(ui.view.sel, "demo-3");
  assert.equal(ui.view.detail, null);
  ui.view.open("demo-2", ui.cx);
  assert.equal(ui.view.sel, "demo-2");
  assert.equal(ui.view.view.filtered, false);
  ui.view.open("demo-e", ui.cx);
  assert.equal(ui.view.filter.epic, "demo-e");
  assert.equal(ui.view.sel, "demo-e.1");
  await ui.draw();
  assert.equal(ui.view.detail.description, "About demo-e.1");
  assert.equal((await (async () => { const u = await mount({ exec: io.exec, props: { column: "ready" } }); await u.draw(); return u; })()).view.sel, "demo-3");
});

test("the sidebar scans no worktrees, and resizes its block only when the need changes", async () => {
  const repos = { "/repo": { beads, ready }, "/other": null };
  const io = bd(repos);
  const ui = await mount({ exec: io.exec, props: { sidebar: true, block: "board" } });
  await ui.draw(); await ui.draw();
  ui.view.refresh(ui.cx);
  await ui.draw();
  assert.equal(io.count("worktree"), 0);
  assert.equal(io.count("--id"), 0);
  ui.folder = "/other";
  await ui.draw(); await ui.draw();
  assert.deepEqual(ui.ran, [["layout.resize", { id: "board", weight: 1 }], ["layout.resize", { id: "board", px: 28 }]]);
});

test("the board opens with what the sidebar last read, and reads again behind it", async () => {
  const io = bd({ "/repo": { beads, ready } });
  const side = await mount({ props: { sidebar: true, block: "board" }, exec: io.exec });
  await side.draw();
  const reads = io.count("ready");
  const ui = await mount({ exec: io.exec, fresh: false });
  assert.equal(ui.view.model.counts.total, 4);
  await ui.draw();
  assert.equal(io.count("ready"), reads + 1);
});
