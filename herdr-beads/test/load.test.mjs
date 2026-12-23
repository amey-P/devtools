import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  claimArgv, closeArgv, findBd, loadDetail, loadSnapshot, parseList, priorityArgv, refusal, reopenArgv, settle, where,
} from "../load.js";

const result = (stdout = "", code = 0, stderr = "") => ({ code, stdout, stderr });

test("findBd tries PATH, then the known places", async () => {
  const tried = [];
  const exec = async ([bd]) => { tried.push(bd); if (bd !== "/h/.local/bin/bd") throw new Error("ENOENT"); return result("bd version 1"); };
  assert.equal(await findBd(exec, { home: "/h/" }), "/h/.local/bin/bd");
  assert.deepEqual(tried, ["bd", "/opt/homebrew/bin/bd", "/usr/local/bin/bd", "/h/.local/bin/bd"]);
  assert.equal(await findBd(async () => result("", 127)), null);
});

test("where tells no beads from a failure", async () => {
  assert.deepEqual(await where(async () => result('{"path":"/r/.beads","prefix":"demo"}'), "bd", "/r"), { path: "/r/.beads", prefix: "demo" });
  assert.equal(await where(async () => result('{"error":"no_beads_directory"}', 1), "bd", "/r"), null);
  await assert.rejects(where(async () => result("", 1, "Error: database locked"), "bd", "/r"), /^Error: database locked$/);
});

test("reads are readonly, unlimited and never show", async () => {
  const calls = [];
  const exec = async (argv) => { calls.push(argv); return result("[]"); };
  await loadSnapshot(exec, "bd", "/r", { path: "/r/.beads", prefix: "demo" }, () => 5);
  await loadDetail(exec, "bd", "/r", "demo-a.1");
  for (const argv of calls) assert.ok(argv.includes("--readonly") && argv.includes("--json") && !argv.includes("show"));
  for (const argv of calls.slice(0, 2)) assert.ok(argv.join(" ").includes("--limit 0") && argv.includes("--brief"));
  await assert.rejects(loadDetail(exec, "bd", "/r", "--all"), /Not a bead ID/);
});

test("parseList reads parent and blocking dependencies only", () => {
  const [b] = parseList(JSON.stringify([{
    id: "demo-a.1", title: "t", status: "open", priority: 0, created_at: "1970-01-01T00:00:10Z", owner: "nobody@example.com",
    dependencies: [["demo-a", "parent-child"], ["demo-b", "blocks"], ["demo-c", "related"], ["demo-d", "waits-for"]]
      .map(([depends_on_id, type]) => ({ depends_on_id, type })),
  }]));
  assert.equal(b.parent, "demo-a");
  assert.deepEqual(b.waitsOn, ["demo-b", "demo-d"]);
  assert.equal(b.created, 10);
  assert.equal(b.started, null);
  assert.ok(!JSON.stringify(b).includes("nobody"));
  assert.throws(() => parseList("nope"), /Unexpected output/);
});

test("refusal says each thing once", () => {
  const claimed = "Error updating tt-l7a: issue already claimed by Sam\nError: 1 of 1 issues failed to update\n  tt-l7a: updating issue: issue already claimed by Sam\n";
  assert.equal(refusal(result("", 1, claimed)), "issue already claimed by Sam");
  assert.equal(refusal(result("", 1, "cannot close blocked issue: tt-a is blocked by [tt-b] (use --force to override)\n")),
    "cannot close blocked issue: tt-a is blocked by [tt-b] (use --force to override)");
  assert.equal(refusal(result('{"error":"x","failed":[{"id":"tt-a","error":"updating issue: taken"}]}', 1)), "taken");
  assert.equal(refusal(result("", 3)), "bd failed (exit 3)");
});

test("write argv builders validate", () => {
  assert.deepEqual(claimArgv("bd", "demo-a"), ["bd", "update", "demo-a", "--claim"]);
  assert.deepEqual(priorityArgv("bd", "demo-a", 0), ["bd", "update", "demo-a", "--priority", "0"]);
  assert.deepEqual(closeArgv("bd", "demo-a", " -done "), ["bd", "close", "demo-a", "--reason=-done"]);
  assert.deepEqual(reopenArgv("bd", "demo-a.2"), ["bd", "reopen", "demo-a.2"]);
  for (const p of [-1, 5, 1.5, NaN]) assert.throws(() => priorityArgv("bd", "demo-a", p));
  assert.throws(() => closeArgv("bd", "demo-a", "  "), /reason/);
  for (const id of ["-x", "--force", "a b", "a,b", ""]) assert.throws(() => claimArgv("bd", id));
});

test("settle keeps the last good read", () => {
  const snap = { where: { path: "", prefix: "" }, beads: [], ready: new Set(), at: 0 };
  const fail = { kind: "error", why: "failed", error: "x" };
  const good = settle({ kind: "loading" }, { kind: "ok", snap });
  assert.equal(good.kind, "ready");
  const stale = settle(good, fail);
  assert.deepEqual([stale.kind, stale.snap], ["stale", snap]);
  assert.equal(settle(stale, fail).kind, "stale");
  assert.equal(settle({ kind: "loading" }, fail).kind, "error");
  assert.deepEqual(settle(good, { kind: "no-beads" }), { kind: "no-beads" });
});

const env = { ...process.env, BD_ACTOR: "tester" };
delete env.BEADS_DIR;
delete env.BEADS_DB;
// bd looks for a database even for its version: not in the repo the tests run from.
const installed = (() => {
  const cwd = mkdtempSync(join(tmpdir(), "beads-probe-"));
  try { execFileSync("bd", ["--version"], { cwd, env }); return true; } catch { return false; } finally { rmSync(cwd, { recursive: true, force: true }); }
})();

test("against a real throwaway repo", { skip: !installed && "bd not installed" }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "beads-load-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const exec = ([cmd, ...args], cwd) => new Promise((resolve, reject) => execFile(cmd, args, { cwd, env }, (e, stdout, stderr) =>
    e && typeof e.code !== "number" ? reject(e) : resolve({ code: e ? e.code : 0, stdout, stderr })));
  const run = async (...argv) => {
    const r = await exec(argv, dir);
    assert.equal(r.code, 0, r.stderr);
    return r.stdout.trim();
  };
  assert.equal(await where(exec, "bd", dir), null);
  await run("git", "init", "-q");
  await run("bd", "init", "--prefix", "demo", "--skip-hooks", "--skip-agents");
  const at = await where(exec, "bd", dir);
  assert.equal(at.prefix, "demo");
  const make = (title, ...more) => run("bd", "create", title, "--silent", ...more);
  const blocker = await make("blocker");
  const held = await make("held", "-t", "epic");
  const child = await make("child", "--parent", held, "-d", "words");
  await run("bd", "dep", "add", held, blocker);
  await run(...priorityArgv("bd", blocker, 0));
  const snap = await loadSnapshot(exec, "bd", dir, at);
  assert.deepEqual([...snap.ready], [blocker]);
  const found = snap.beads.find((b) => b.id === child);
  assert.equal(found.parent, held);
  assert.equal(snap.beads.find((b) => b.id === blocker).priority, 0);
  assert.equal((await loadDetail(exec, "bd", dir, child)).description, "words");
  const refused = await exec(closeArgv("bd", held, "done"), dir);
  assert.notEqual(refused.code, 0);
  assert.match(refusal(refused), /cannot close/);
  await run(...claimArgv("bd", blocker));
  await run(...closeArgv("bd", blocker, "done"));
  await run(...reopenArgv("bd", blocker));
});
