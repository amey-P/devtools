// The inbox's invented reviews (herdr-peruse/test/inbox.scenario.js) read back as the states they stand for.
//   node --test scripts/harness/test/inbox-scenario.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "../host.mjs";
import { reviewGroupKey } from "../../../herdr-peruse/mod/review-key.js";
import { KEYS, empty, narrow, wide } from "../../../herdr-peruse/test/inbox.scenario.js";

const MOD = fileURLToPath(new URL("../../../herdr-peruse/mod", import.meta.url));
// The real mod's readReview, without its views: they are rebuilt, the spool's format stays.
const READER = mkdtempSync(join(tmpdir(), "inbox-reader-"));
after(() => rmSync(READER, { recursive: true, force: true }));
cpSync(MOD, READER, { recursive: true });
writeFileSync(join(READER, "main.js"), `import { View, div } from "gpui-kit";
import { readReview } from "./spool.js";
export default class Reader extends View { init() { this.read = readReview; } render() { return div(); } }
`);

/** Seeds a scenario and reads every review back. */
async function records(t, scenario) {
  const host = await load(READER, { name: "peruse" });
  t.after(() => host.close());
  scenario.seed(host);
  const view = (await host.open()).view;
  const ids = readdirSync(host.at("data/peruse"));
  return { host, all: await Promise.all(ids.map(view.read)) };
}

test("one of everything, in the state it stands for", async (t) => {
  const { host, all } = await records(t, wide);
  const states = Object.fromEntries(all.map((r) => [r.id, r.state]));
  assert.deepEqual(states, {
    "rv-db": "pending", "rv-rollout": "pending", "rv-migrate-1": "replaced", "rv-migrate-2": "pending", "rv-exporter": "pending",
    "rv-retries": "open", "rv-notes": "draft", "rv-latency": "open", "rv-push": "pending", "rv-orphan": "pending",
    "rv-approved": "approved", "rv-changes": "changes", "rv-answered": "answered", "rv-dismissed": "dismissed", "rv-read": "read",
  });
  const by = Object.fromEntries(all.map((r) => [r.id, r]));
  assert.equal(by["rv-notes"].notes, 2);
  assert.equal(reviewGroupKey(by["rv-migrate-1"].req), reviewGroupKey(by["rv-migrate-2"].req));
  assert.equal(new Set(all.map((r) => reviewGroupKey(r.req))).size, all.length - 1);
  // Only the orphan's agent is gone among those waiting.
  const live = new Set(wide.agents().map((a) => a.address));
  assert.deepEqual(all.filter((r) => r.state === "pending" && !live.has(r.req.terminal)).map((r) => r.id), ["rv-orphan"]);
  for (const r of all) {
    assert.ok(Date.now() - r.req.created >= 0 && Date.now() - r.at < 7 * 86400e3, r.id);
    if (r.req.file) assert.ok(r.req.file.startsWith(host.at(`data/peruse/${r.id}/`)) && existsSync(r.req.file), r.id);
  }
});

test("empty has nothing waiting", async (t) => {
  const { all } = await records(t, empty);
  assert.equal(all.length, 5);
  assert.deepEqual(all.filter((r) => r.needsYou), []);
});

test("the steps select reviews that exist", async (t) => {
  for (const scenario of [wide, narrow, empty]) {
    const { all } = await records(t, scenario);
    const picked = [];
    for (const [, , act] of scenario.steps) act({ inbox: { items: all.map((r) => ({ id: r.id, key: `key of ${r.id}` })), select: (key) => picked.push(key), openRight() {} } }, {}, null);
    assert.ok(picked.length);
    for (const key of picked) assert.ok(all.some((r) => `key of ${r.id}` === key), key);
  }
  assert.ok(Object.values(KEYS).every((k) => k.startsWith("rv-")));
});

test("the inbox opens on it and takes its size", async (t) => {
  const host = await load(MOD, { name: "peruse", herdr: { agents: wide.agents } });
  t.after(() => host.close());
  wide.seed(host);
  const copy = await host.open(wide.props);
  await copy.send("inbox", "on_size_change", wide.size);
  assert.match(copy.text(), /Move search to the new index/);
});
