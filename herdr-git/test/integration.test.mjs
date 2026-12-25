import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { discover } from "../discover.js";
import { READ } from "../load.js";
import { scan } from "../scan.js";

const fixture = process.env.HERDR_GIT_SCAN_FIXTURES;
const run = (args, cwd) => new Promise(resolve => {
  execFile("git", [...READ, ...args], { cwd }, (error, stdout, stderr) =>
    resolve({ code: error?.code ?? 0, stdout, stderr }));
});
const read = path => readFile(path, "utf8").catch(error => {
  if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
  throw error;
});

async function open(path, drill = false) {
  const repo = await discover(path, run, read);
  const io = { git: args => run(args, path), gitAt: (cwd, args) => run(args, cwd), read };
  const result = await scan(io, repo, { surface: "window", drill, choice: "plan/serve", mode: "auto" });
  assert.equal(result.kind, "ok", result.error);
  return result.value;
}

for (const n of [1, 2, 12, 17]) {
  test(`scan ${n} real checkouts and follow the picked base into history`, { skip: !fixture && "set HERDR_GIT_SCAN_FIXTURES" }, async () => {
    const root = fixture + "/scan-" + n;
    const page = await open(root + "/base");
    assert.equal(page.base.name, "plan/serve");
    if (n === 1) {
      assert.equal(page.kind, "detail");
      assert.equal(page.mode, "current");
      assert.equal(page.status.changes.size, 1);
      return;
    }
    assert.equal(page.rows.length, n);
    for (const row of page.rows) assert.equal(row.error, null, row.path + " " + row.error);
    const row = name => page.rows.find(w => w.path.endsWith("/" + name));
    assert.equal(row("base").status.changes.size, 1);
    assert.equal(row("task1").status.changes.size, 2);
    if (n >= 12) {
      assert.deepEqual(row("task2").status.conflicts.map(f => f.path), ["conflict.txt"]);
      assert.equal(row("probe").detached, true);
    }
    const task = await open(root + "/task1", true);
    assert.equal(task.mode, "ahead");
    assert.equal(task.delta.ref, "plan/serve");
    assert.equal(task.delta.ahead, row("task1").base.ahead);
    assert.equal(task.commits.filter(c => !c.wip).length, task.delta.ahead);
  });
}
