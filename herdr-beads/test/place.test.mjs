import test from "node:test";
import assert from "node:assert/strict";
import { folders, locate, machineOf } from "../place.js";
import { bd } from "./host.mjs";

const pane = (terminal, tab, cwd, focused = false) => ({ pane: "p" + terminal, tab, terminal, cwd, focused });
const spaces = [{ id: "s", active: true, folder: "/space", machine: "vps", tabs: [{ id: "t" }] }];
const panes = [pane("a", "t", "/a"), pane("vps/b", "t", "/b/"), pane("c", "other", "/c")];
const at = (cwd, on = null, sure = true) => ({ cwd, on, sure });

test("the focused terminal comes first, then the tab's others, then the space's folder, each with its machine", () => {
  const found = folders({ props: null, panes, focused: { tab: "t", pane: "pvps/b", terminal: "vps/b", cwd: "/b" }, spaces }, null);
  assert.deepEqual(found, { candidates: [at("/b", "vps"), at("/a"), at("/space", "vps")], tab: "t" });
  assert.deepEqual(folders({ props: { folder: "/x", on: "m" }, panes, focused: null, spaces }, found), { candidates: [at("/x", "m")], tab: null });
  assert.deepEqual([machineOf("vps/t2"), machineOf("t2")], ["vps", null]);
});

test("a local block in a remote space is local, and a folder without a terminal is not sure", () => {
  const now = (focused) => folders({ props: null, panes: [], focused, spaces }, null).candidates[0];
  assert.deepEqual(now({ tab: "t", pane: null, terminal: "t9", cwd: "/x" }), at("/x"));
  assert.deepEqual(now({ tab: "t", pane: null, terminal: null, cwd: "/x" }), at("/x", "vps", false));
});

test("without the keyboard in a terminal the tab's focused pane comes before its first", () => {
  const two = [pane("a", "t", "/a"), pane("b", "t", "/b", true)];
  assert.equal(folders({ props: null, panes: two, focused: { tab: "t", pane: null, cwd: null }, spaces }, null).candidates[0].cwd, "/b");
});

test("the board taking the keyboard keeps the folder; another tab does not", () => {
  const was = folders({ props: null, panes, focused: { tab: "t", pane: "pa", terminal: "a", cwd: "/a" }, spaces }, null);
  assert.equal(folders({ props: null, panes, focused: { tab: "t", pane: null, cwd: null }, spaces }, was), was);
  assert.equal(folders({ props: null, panes, focused: { tab: "other", pane: null, cwd: null }, spaces }, was).candidates[0].cwd, "/c");
});

const io = (repos, bdPath = "bd") => {
  const { exec } = bd(repos);
  return { exec: (argv, cwd) => exec(argv, { cwd }), bd: async () => bdPath, git: (args, cwd) => exec(["git", ...args], { cwd }), read: async () => null };
};
const look = (cwds, use) => locate(cwds.map((c) => at(c)), () => use);

test("folders outside any project are skipped, a repo without beads is not", async () => {
  const both = { "/plain": null, "/beads": { beads: [] } };
  assert.equal((await look(["/tmp", "/beads"], io(both))).where.path, "/beads/.beads");
  const plain = await look(["/plain", "/beads"], io(both));
  assert.equal(plain.where, null);
  assert.equal(plain.repo.root, "/plain");
  assert.equal(await look(["/tmp"], io(both)), null);
  const none = await look(["/beads"], io(both, null));
  assert.deepEqual([none.where, none.noBd], [null, true]);
});

test("a failure never leads to the folder of another terminal", async () => {
  const good = io({ "/r": { beads: [] }, "/beads": { beads: [] } });
  const place = await look(["/r"], { ...good, exec: async () => ({ code: 1, stdout: "", stderr: "Error: database is locked" }) });
  assert.equal(place.error, "database is locked");
  assert.equal(place.repo.root, "/r");
  const locked = { ...good, exec: async (argv, cwd) => (cwd === "/x" ? { code: 1, stdout: "", stderr: "Error: database is locked" } : good.exec(argv, cwd)) };
  assert.deepEqual([(await look(["/x", "/beads"], locked)).cwd, (await look(["/x", "/beads"], good)).cwd], ["/x", "/beads"]);
  const noGit = { ...good, git: async (args, cwd) => { if (cwd === "/x") throw new Error("timed out"); return good.git(args, cwd); } };
  assert.equal((await look(["/x", "/beads"], noGit)).gitError, "timed out");
});

test("each folder is looked up on its own machine", async () => {
  const asked = [], use = io({ "/beads": { beads: [] } });
  const place = await locate([at("/x"), at("/beads", "vps")], (on) => { asked.push(on); return use; });
  assert.deepEqual([asked, place.on], [[null, "vps"], "vps"]);
});
