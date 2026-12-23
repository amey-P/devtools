import test from "node:test";
import assert from "node:assert/strict";
import { element, flatten, texts } from "./host.mjs";
import { buildModel } from "../model.js";

// No terminal had the focus.
Object.assign(globalThis.beadsHost, { panes: () => [], terminals: () => [] });
// Loaded already, by way of main.js and the board, against host.mjs's stand-in for Herdr.
const { detail, detailKey, linkRows, noImages, relations, stateLine } = await import("../detail.js");

const bead = (id, more = {}) => ({ id, title: "Title of " + id, status: "open", priority: 2, type: "task", assignee: null,
  labels: [], created: 1000, updated: 1000, started: null, closed: null, parent: null, waitsOn: [], comments: 0, closeReason: null, ...more });
const model = (beads, ready = []) => buildModel({ where: { path: "/r/.beads", prefix: "demo" }, beads, ready: new Set(ready), at: 0 });

const graph = () => model([
  bead("demo-e", { type: "epic" }),
  bead("demo-a", { parent: "demo-e", waitsOn: ["demo-old", "demo-gone"] }),
  bead("demo-old", { status: "closed", closed: 2000 }),
  bead("demo-b", { waitsOn: ["demo-a"] }),
  bead("demo-c", { waitsOn: ["demo-a", "demo-b"] }),
], []);

test("relations: waits, resolved, dependents with what closing frees, epic", () => {
  const m = graph(), r = relations(m, m.byId.get("demo-a"));
  assert.deepEqual(r.waits.map((x) => [x.id, x.bead, x.note]), [["demo-gone", null, "not listed"]]);
  assert.deepEqual(r.resolved.map((x) => x.id), ["demo-old"]);
  assert.deepEqual(r.dependents.map((x) => [x.id, x.note]), [["demo-b", "Ready after close"], ["demo-c", "1 other blocker"]]);
  assert.equal(r.unblocks, 1);
  assert.equal(r.epic.bead.id, "demo-e");
  assert.deepEqual(linkRows(r).map((l) => l.key), ["old:demo-old", "dep:demo-b", "dep:demo-c", "epic:demo-e"]);
});

test("relations: why a bead with no open blocker is held", () => {
  const m = model([bead("demo-d", { status: "deferred" }), bead("demo-p", { status: "deferred" }), bead("demo-p.1", { parent: "demo-p" })]);
  assert.deepEqual(relations(m, m.byId.get("demo-d")).held, { why: "Deferred" });
  assert.deepEqual(relations(m, m.byId.get("demo-p.1")).held, { parent: "demo-p" });
  assert.equal(stateLine(m, m.byId.get("demo-d")).text, "Deferred");
});

test("pictures in Markdown become links, code stays", () => {
  assert.equal(noImages("![a [b]](http://x/y.png) and vec![0; 3]"), "[a [b]](http://x/y.png) and vec![0; 3]");
  assert.equal(noImages("![pic]\n\n[pic]: http://x/y.png"), "[pic]\n\n[pic]: http://x/y.png");
});

/** A view with just what the panel reads. */
function view(more = {}) {
  const opened = [], scrolled = [];
  const m = more.model ?? graph();
  return { model: m, state: { kind: "ready", snap: m.snap }, git: { on: null, repo: null, here: null, rows: [] }, terminal: null, closing: null, trouble: null, sel: "demo-a", detail: null, detailError: null, links: new Map(), linksKey: "", focus: "detail",
    panel: true, scroll: { detail: { scroll_to_item: (i) => scrolled.push(i) } }, open: (id) => opened.push(id), opened, scrolled, ...more };
}
const cx = { notify() {}, stop_propagation() {} };
const key = (k) => ({ key: k, keystroke: k });
const ids = (root) => flatten(root).map((n) => n?.fields?.id).filter(Boolean);

test("j and k walk the links, Enter opens, the ends don't wrap", () => {
  const v = view();
  detail(v, cx, {}, 440);
  for (const k of ["j", "j", "j", "j", "j", "k"]) assert.equal(detailKey(v, key(k), cx), true);
  detailKey(v, key("enter"), cx);
  assert.deepEqual(v.opened, ["demo-c"]);
  assert.ok(v.scrolled.every((i) => i > 0), "each move reveals its row");
  assert.equal(detailKey(v, key("x"), cx), false);
  assert.equal(detailKey(v, { key: "j", keystroke: "cmd-j" }, cx), false);
});

test("loading, failed and read states; commits only once git was read", () => {
  let drawn = detail(view(), cx, element(), 440);
  assert.ok(texts(drawn).includes("Reading…"));
  assert.ok(!texts(drawn).includes("Commits"));

  const retried = [];
  drawn = detail(view({ detailError: "database is locked", retryDetail: () => retried.push(1), linksKey: "k" }), cx, {}, 440);
  assert.ok(texts(drawn).includes("database is locked") && texts(drawn).includes("None of the last 1000 on local branches names it"));
  flatten(drawn).find((n) => n?.fields?.id === "detail-retry").handlers.on_click(null, cx);
  assert.equal(retried.length, 1);

  drawn = detail(view({ detail: { id: "demo-a", description: "Words", design: " ", acceptance: "Done when", notes: "", closeReason: null } }), cx, {}, 440);
  assert.ok(texts(drawn).includes("Description") && texts(drawn).includes("Acceptance") && !texts(drawn).includes("Design"));
  const md = flatten(drawn).find((n) => n?.fields?.new?.[0] === "bead-description-demo-a");
  assert.equal(md.fields.raw_html, false);
  assert.ok(ids(drawn).includes("detail-copy"));
});

test("a closed bead shows why, and no dependents", () => {
  const m = model([bead("demo-z", { status: "closed", closed: 2000, closeReason: "Shipped" })]);
  const seen = texts(detail(view({ model: m, sel: "demo-z" }), cx, {}, 440));
  assert.ok(seen.includes("Shipped") && !seen.includes("Dependents") && !seen.includes("Waits on"));
});

test("a commit row opens the git window at that commit", () => {
  const seen = [];
  globalThis.beadsHost.openOverlay = (spec) => { seen.push(spec); };
  const hash = "a".repeat(40);
  const drawn = detail(view({ links: new Map([["demo-a", [{ hash, at: 1, subject: "demo-a: x" }]]]), git: { on: "box", repo: { root: "/r" }, here: null, rows: [] } }), cx, {}, 440);
  flatten(drawn).find((n) => n?.fields?.id === "commit-" + hash).handlers.on_click({}, cx);
  assert.equal(seen[0].mod, "git");
  assert.deepEqual(seen[0].props, { folder: "/r", on: "box", commit: hash });
});
