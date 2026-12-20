import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveBase, compare, loadLog } from "../load.js";

const a = "a".repeat(40), b = "b".repeat(40);
const ok = stdout => ({ code: 0, stdout, stderr: "" });
const missing = { code: 1, stdout: "", stderr: "" };
async function resolve(names, config, pick, remote = "refs/remotes/origin/dev") {
  const git = async args => {
    if (args[0] === "config") return config == null ? missing : ok(config);
    if (args[0] === "symbolic-ref") return remote ? ok(remote) : missing;
    assert.deepEqual(args.slice(0, 3), ["rev-parse", "--verify", "--end-of-options"]);
    return args[3].includes("invalid") ? missing : ok(a);
  };
  return resolveBase(git, names.map(name => ({ name })), pick);
}

test("view choice overrides config, then local remote counterpart, defaults and remote fallback", async () => {
  const branches = ["main", "dev", "plan/serve"];
  assert.equal((await resolve(branches, "dev", "plan/serve")).name, "plan/serve");
  assert.equal((await resolve(branches, "main")).source, "config");
  assert.equal((await resolve(branches)).ref, "refs/heads/dev");
  assert.equal((await resolve(["master", "trunk", "main"])).name, "main");
  assert.equal((await resolve(["master", "trunk"])).name, "master");
  assert.equal((await resolve(["trunk"])).name, "trunk");
  assert.deepEqual(await resolve([]), { kind: "resolved", name: "origin/dev", ref: "refs/remotes/origin/dev", oid: a, source: "remote-fallback" });
  assert.equal((await resolve(branches, "invalid")).kind, "none");
  assert.equal((await resolve(branches, null, "gone")).kind, "none");
  assert.equal((await resolve([], null, null, null)).kind, "none");
});

test("only exact local ref identity suppresses comparison, even with identical tips", async () => {
  const git = async args => {
    assert.equal(args.at(-1), a + "..." + a);
    return ok("0 0");
  };
  const local = await resolve(["dev"]);
  assert.equal(await compare(git, local, { branch: "dev", oid: a }), null);
  for (const base of [await resolve([]), await resolve(["plan/dev"], "plan/dev")]) {
    assert.equal((await compare(git, base, { branch: "dev", oid: a })).ahead, 0);
  }
  assert.equal(await compare(git, local, { branch: "new", oid: null }), null);
});

test("range history uses both verified tips and keeps the named comparison separate from upstream", async () => {
  const base = await resolve(["plan/serve"], "plan/serve");
  const delta = await compare(async args => {
    assert.equal(args.at(-1), a + "..." + b);
    return ok("3 8");
  }, base, { branch: "topic", oid: b, ahead: 99 });
  assert.equal(delta.ahead, 8);
  assert.equal(delta.behind, 3);
  await loadLog(async args => {
    assert.ok(args.includes(a + ".." + b));
    assert.equal(args.at(-1), "--");
    return ok("");
  }, { mode: "ahead", range: delta.range, oid: b, remotes: [], dirty: 0 });
});
