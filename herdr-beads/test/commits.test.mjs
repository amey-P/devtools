import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { READ } from "../../herdr-git/load.js";
import { loadCommitLinks, refsKey, findIds, findHashes, LOG_LIMIT } from "../commits.js";

const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@example.com", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@example.com" };

function repo(t) {
  const cwd = mkdtempSync(join(tmpdir(), "beads-commits-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  let clock = 1700000000;
  const sh = (args, input) => execFileSync("git", args, { cwd, input, env: { ...env, GIT_COMMITTER_DATE: `${++clock} +0000` }, encoding: "utf8" }).trim();
  sh(["init", "-q", "-b", "main"]);
  const commit = (...message) => {
    sh(["commit", "-q", "--allow-empty", ...message.flatMap((m) => ["-m", m])]);
    return sh(["rev-parse", "HEAD"]);
  };
  const calls = [];
  const git = (args) => {
    calls.push(args);
    return new Promise((done) => execFile("git", [...READ, ...args], { cwd, env }, (error, stdout, stderr) =>
      done({ code: error ? Number(error.code) || 1 : 0, stdout, stderr })));
  };
  return { sh, commit, git, calls };
}

const bead = (id, closeReason = null) => ({ id, closeReason });
const hashes = (links, id) => (links.get(id) ?? []).map((c) => c.hash);

test("only whole IDs match", () => {
  const ids = new Set(["demo-3ol", "demo-3ol.3"]);
  const found = (text) => findIds(text, ids, "demo");
  for (const text of ["demo-3ol", "fixes demo-3ol.", "(demo-3ol)", "demo-3ol, then", "demo-3ol: x", "beads/demo-3ol"])
    assert.deepEqual(found(text), ["demo-3ol"], text);
  for (const text of ["demo-3ola", "xdemo-3ol", "x-demo-3ol", "demo-3ol-fix", "demo-3ol_2", "demo-3ol.4", "demo-3ol.3-fix"])
    assert.deepEqual(found(text), [], text);
  assert.deepEqual(found("demo-3ol.3."), ["demo-3ol.3"]);
});

test("hash words are 7 to 40 hex digits standing alone", () => {
  const full = "a1".repeat(20);
  assert.deepEqual(findHashes(`fixed in ABCDEF1, ${full}. 1111111..2222222`), ["abcdef1", full, "1111111", "2222222"]);
  assert.deepEqual(findHashes(`abc123 ${full}a demo-abc1234 xabcdef12`), []);
});

test("links come from subjects and bodies on every branch, newest first, once each", async (t) => {
  const r = repo(t);
  const first = r.commit("demo-3ol: start");
  const second = r.commit("tidy", "line one\n\nCloses demo-3ol.\x1f\x1e\nalso (demo-b2)");
  r.commit("child only: demo-3ol.3");
  r.sh(["checkout", "-q", "-b", "side"]);
  const side = r.commit("demo-3ol again, demo-3ol");
  r.sh(["config", "log.showSignature", "true"]);
  r.sh(["checkout", "-q", "main"]);

  const links = await loadCommitLinks(r.git, [bead("demo-3ol", `done in ${first.slice(0, 9)}`), bead("demo-b2"), bead("demo-none")], "demo");
  assert.deepEqual(hashes(links, "demo-3ol"), [side, second, first]);
  assert.deepEqual(hashes(links, "demo-b2"), [second]);
  assert.equal(links.has("demo-none"), false);
  assert.deepEqual(links.get("demo-b2")[0], { hash: second, at: Number(r.sh(["log", "-1", "--no-show-signature", "--format=%ct", second])), subject: "tidy" });
});

test("close reasons link confirmed commits, past the log limit and off the branches", async (t) => {
  const r = repo(t);
  const old = r.commit("old work");
  const tree = r.sh(["rev-parse", "HEAD^{tree}"]);
  const loose = r.sh(["commit-tree", tree, "-p", old, "-m", "never on a branch"]);
  let tip = old;
  const stream = Array.from({ length: LOG_LIMIT }, (_, i) =>
    `commit refs/heads/main\ncommitter a <a@example.com> ${1700001000 + i} +0000\ndata 2\nx\n${i ? "" : `from ${tip}\n`}`).join("");
  r.sh(["fast-import", "--quiet"], stream);
  const blob = r.sh(["hash-object", "-w", "--stdin"], "hi");
  r.sh(["branch", "cafe123", "main"]);

  const reason = `${old.slice(0, 7)} ${loose} ${old} deadbee ${blob.slice(0, 10)} ${tree.slice(0, 10)} cafe123`;
  const links = await loadCommitLinks(r.git, [bead("demo-a", reason), bead("demo-b", "deadbee only")], "demo");
  assert.deepEqual(hashes(links, "demo-a"), [loose, old]);
  assert.equal(links.has("demo-b"), false);
  assert.equal(r.calls.length, 2);
});

test("an ambiguous hash is skipped and the rest still link", async (t) => {
  const r = repo(t);
  const good = r.commit("base");
  const tree = r.sh(["rev-parse", "HEAD^{tree}"]);
  const seen = new Map();
  let prefix;
  for (let i = 0; !prefix; i++) {
    const body = `tree ${tree}\nauthor a <a@example.com> 1700000000 +0000\ncommitter a <a@example.com> 1700000000 +0000\n\nc${i}\n`;
    const key = createHash("sha1").update(`commit ${body.length}\0${body}`).digest("hex").slice(0, 7);
    if (seen.has(key)) {
      prefix = key;
      for (const twin of [seen.get(key), body]) r.sh(["hash-object", "-t", "commit", "-w", "--stdin"], twin);
    } else seen.set(key, body);
  }
  const links = await loadCommitLinks(r.git, [bead("demo-a", `${prefix} and ${good}`)], "demo");
  assert.deepEqual(hashes(links, "demo-a"), [good]);
});

test("an empty repo gives no links and a failing git rejects", async (t) => {
  const r = repo(t);
  assert.equal((await loadCommitLinks(r.git, [bead("demo-a", "abcdef1")], "demo")).size, 0);
  assert.equal(await refsKey(r.git), "");
  const broken = async () => ({ code: 128, stdout: "", stderr: "fatal: not a git repository\n" });
  await assert.rejects(loadCommitLinks(broken, [], "demo"), /Commit links: fatal: not a git repository/);
  await assert.rejects(refsKey(broken), /not a git repository/);
});

test("refsKey changes with branch tips and nothing else", async (t) => {
  const r = repo(t);
  r.commit("one");
  const key = await refsKey(r.git);
  r.sh(["tag", "v1"]);
  assert.equal(await refsKey(r.git), key);
  r.sh(["branch", "side"]);
  const two = await refsKey(r.git);
  assert.notEqual(two, key);
  r.commit("two");
  assert.notEqual(await refsKey(r.git), two);
});
