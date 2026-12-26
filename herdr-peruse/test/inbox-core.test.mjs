// The inbox's rules (mod/inbox-core.js).
//   node --test herdr-peruse/test/inbox-core.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { FILTERS, buildQueue, counts, isDoc, matches, mergeArrivals, nextWaiting, resolveSelection } from "../mod/inbox-core.js";

const NOW = 1e12;
const WEEK = 7 * 86400e3;
const NEEDS = ["pending", "draft", "open"];

/** A record as readReview() returns it, plus `live`. Each id is its own group unless `terminal` says otherwise. */
const rec = (id, state = "pending", { created = 1, at = created, live = true, who, where, ...req } = {}) =>
  ({ id, state, at, needsYou: NEEDS.includes(state), live, who, where, req: { id, terminal: id, kind: "plan", mode: "decision", session: "s", created, title: id, ...req } });
const version = (id, state, created, extra) => rec(id, state, { terminal: "t", created, ...extra });
const queue = (...records) => buildQueue(records, NOW);
const ids = (items) => items.map((x) => x.id);
const resolved = (id, at, extra) => rec(id, "approved", { at, ...extra });
/** The first load: everything is shown. */
const open = (...records) => mergeArrivals([], queue(...records)).items;
const merge = (shown, records, opts) => mergeArrivals(shown, queue(...records), opts);
const keyOf = (items, id) => items.find((x) => x.id === id).key;

test("order: pending oldest first, then drafts and unread together, then resolved newest first", () => {
  const items = queue(
    resolved("old", NOW - 20), rec("open", "open", { created: 3 }), rec("p2", "pending", { created: 9 }),
    rec("draft", "draft", { created: 4 }), resolved("new", NOW - 10), rec("p1", "pending", { created: 5 }),
    rec("open2", "open", { created: 5 }),
  );
  assert.deepEqual(ids(items), ["p1", "p2", "open", "draft", "open2", "new", "old"]);
  assert.deepEqual(items.map((x) => x.section), ["needs", "needs", "needs", "needs", "needs", "done", "done"]);
});

test("order: ties break by id in every section", () => {
  const items = queue(
    resolved("r-b", NOW - 1), resolved("r-a", NOW - 1), rec("d-b", "open"), rec("d-a", "draft"), rec("p-b"), rec("p-a"),
  );
  assert.deepEqual(ids(items), ["p-a", "p-b", "d-a", "d-b", "r-a", "r-b"]);
});

test("resolved: kept strictly less than 7 days, by `at`; what needs you never ages out", () => {
  const items = queue(resolved("in", NOW - WEEK + 1), resolved("edge", NOW - WEEK), resolved("out", NOW - WEEK - 1), rec("ancient", "open", { created: 0 }));
  assert.deepEqual(ids(items), ["ancient", "in"]);
});

test("agent gone: a pending request becomes orphaned; drafts keep needing you", () => {
  const items = queue(rec("p", "pending", { live: false, created: NOW - 5 }), rec("d", "draft", { live: false }));
  assert.deepEqual(items.map((x) => [x.id, x.state, x.needsYou, x.section]), [["d", "draft", true, "needs"], ["p", "orphaned", false, "done"]]);
  assert.equal(items[1].members[0].state, "orphaned");
});

test("versions fold into the newest created, and the input is left alone", () => {
  const records = [version("v1", "replaced", 1), version("v3", "pending", 3), version("v2", "pending", 2, { live: false })];
  const before = structuredClone(records);
  const [item, ...rest] = buildQueue(records, NOW);
  assert.deepEqual(records, before);
  assert.equal(rest.length, 0);
  assert.equal(item.id, "v3");
  assert.equal(item.versions, 3);
  assert.deepEqual(ids(item.members), ["v3", "v2", "v1"]);
  assert.equal(item.members[1].state, "orphaned");
  assert.equal(typeof item.key, "string");
});

test("empty input", () => {
  assert.deepEqual(buildQueue([], NOW), []);
  assert.deepEqual(counts([]), { decisions: 0, drafts: 0, unread: 0, filters: { all: 0, docs: 0, plan: 0, ask: 0, choice: 0 } });
  assert.equal(resolveSelection("x", []), null);
  assert.equal(nextWaiting("x", []), null);
  assert.deepEqual(mergeArrivals([], []), { items: [], held: [], unshown: 0 });
});

test("filters: today's taxonomy", () => {
  const items = queue(
    rec("plan"), rec("legacy", "pending", { kind: null }), rec("ask", "pending", { kind: "ask" }),
    rec("sendask", "open", { kind: "ask", mode: "send" }), rec("doc", "open", { kind: "doc", mode: "send" }),
    rec("file", "open", { kind: "file", mode: "send" }), rec("choice", "pending", { kind: "choice" }),
  );
  const under = (f) => ids(items.filter((x) => matches(x, f, ""))).sort();
  assert.deepEqual(FILTERS.map(([f]) => f), ["all", "docs", "plan", "ask", "choice"]);
  assert.equal(under("all").length, 7);
  assert.deepEqual(under("docs"), ["doc", "file", "sendask"]);
  assert.deepEqual(under("plan"), ["legacy", "plan"]);
  assert.deepEqual(under("ask"), ["ask"]);
  assert.deepEqual(under("choice"), ["choice"]);
  assert.equal(isDoc(items.find((x) => x.id === "ask").req), false);
});

test("search: title, agent name, space and tab, any case; blank matches all", () => {
  const [item] = queue(rec("a", "pending", { title: "Ship the Parser", who: "Claude Code", where: "devtools › review" }));
  for (const q of ["parser", "CLAUDE", "devTools", "review", "", "   ", " parser "]) assert.ok(matches(item, "all", q), q);
  assert.ok(!matches(item, "all", "codex"));
  assert.ok(!matches(item, "docs", "parser"));
  const [bare] = queue(rec("b", "pending", { title: undefined }));
  assert.ok(matches(bare, "all", ""));
  assert.ok(!matches(bare, "all", "undefined"));
});

test("counts: requests not agents; filter counts follow the query, the header's don't", () => {
  const items = queue(
    rec("p1", "pending", { terminal: "one", session: "a" }), rec("p2", "pending", { terminal: "one", session: "b", kind: "choice" }),
    rec("d", "draft", { kind: "doc" }), rec("o", "open", { kind: "doc" }), rec("gone", "pending", { live: false, created: NOW }), resolved("r", NOW),
  );
  assert.deepEqual(counts(items), { decisions: 2, drafts: 1, unread: 1, filters: { all: 6, docs: 2, plan: 3, ask: 0, choice: 1 } });
  assert.deepEqual(counts(items, "p2"), { decisions: 2, drafts: 1, unread: 1, filters: { all: 1, docs: 0, plan: 0, ask: 0, choice: 1 } });
  assert.equal(counts(items, "nothing like it").filters.all, 0);
});

test("selection: the key if it survives, else first needing you, else first, else null", () => {
  const items = queue(resolved("r", NOW), rec("p"));
  const [p, r] = items;
  assert.equal(resolveSelection(r.key, items), r.key);
  assert.equal(resolveSelection("gone", [r, p]), p.key);
  assert.equal(resolveSelection(null, [r]), r.key);
  assert.equal(resolveSelection(p.key, items.filter((x) => matches(x, "docs", ""))), null);
});

test("next waiting: after the key, wrapping once, never itself", () => {
  const [a, b, c, r] = queue(rec("a"), rec("b"), rec("c"), resolved("r", NOW));
  const all = [a, b, r, c];
  assert.equal(nextWaiting(a.key, all), b);
  assert.equal(nextWaiting(b.key, all), c);
  assert.equal(nextWaiting(c.key, all), a);
  assert.equal(nextWaiting(r.key, all), c);
  assert.equal(nextWaiting("gone", all), a);
  assert.equal(nextWaiting(a.key, [a, r]), null);
  assert.equal(nextWaiting(r.key, [r]), null);
});

test("arrivals: the first load holds nothing", () => {
  const out = mergeArrivals([], queue(rec("a"), rec("b"), resolved("r", NOW)));
  assert.deepEqual(ids(out.items), ["a", "b", "r"]);
  assert.equal(out.unshown, 0);
});

test("arrivals: new requests that need you wait; resolved ones and updates don't", () => {
  const shown = open(rec("a"), rec("d", "open"));
  const now = [rec("a"), rec("d", "draft"), rec("b", "pending", { created: 0 }), resolved("r", NOW)];
  const out = merge(shown, now);
  assert.deepEqual(ids(out.items), ["a", "d", "r"]);
  assert.equal(out.items[1].state, "draft");
  assert.deepEqual(ids(out.held), ["b"]);
  assert.equal(out.unshown, 1);
  // Still held on the next load, and shown in order when asked for.
  assert.deepEqual(ids(merge(out.items, now).held), ["b"]);
  const all = merge(out.items, now, { hold: false });
  assert.deepEqual(ids(all.items), ["b", "a", "d", "r"]);
  assert.equal(all.unshown, 0);
});

test("arrivals: nothing is held once nothing shown needs you", () => {
  for (const before of [[], [resolved("a", NOW)]]) {
    const out = merge(open(...before), [...before, rec("b")]);
    assert.equal(out.items[0].id, "b");
    assert.equal(out.unshown, 0);
  }
  // Answered elsewhere, or removed, in the same load.
  for (const gone of [[resolved("a", NOW)], []]) {
    const out = merge(open(rec("a")), [...gone, rec("b")]);
    assert.equal(out.items[0].id, "b");
    assert.equal(out.held.length, 0);
  }
});

test("arrivals: a newer version that needs you is offered, not swapped in", () => {
  const shown = open(rec("a"), version("v1", "pending", 2), rec("z", "pending", { created: 3 }));
  const now = [rec("a"), version("v1", "replaced", 2, { at: 2 }), version("v2", "pending", 8), rec("z", "pending", { created: 3 })];
  for (const selected of [null, keyOf(shown, "v1")]) {
    const out = merge(shown, now, { selected });
    assert.deepEqual(ids(out.items), ["a", "v1", "z"]);
    const item = out.items[1];
    assert.equal(item.newer.id, "v2");
    assert.equal(item.state, "replaced");
    assert.equal(item.needsYou, false);
    assert.equal(item.section, "needs");
    assert.equal(item.versions, 2);
    assert.equal(item.fate, selected ? "replaced" : undefined);
    assert.equal(out.held.length, 0);
    assert.equal(out.unshown, 1);
    // A second load changes nothing.
    assert.deepEqual(merge(out.items, now, { selected }), out);
    const taken = merge(out.items, now, { selected, hold: false });
    assert.deepEqual(ids(taken.items), ["a", "z", "v2"]);
    assert.equal(taken.items[2].newer, undefined);
    assert.equal(taken.items[2].fate, undefined);
  }
});

test("arrivals: with nothing else waiting, a newer version swaps in unless it's selected", () => {
  const shown = open(version("v1", "changes", 1, { at: NOW }));
  const now = [version("v1", "changes", 1, { at: NOW }), version("v2", "pending", 2)];
  assert.deepEqual(ids(merge(shown, now).items), ["v2"]);
  const out = merge(shown, now, { selected: shown[0].key });
  assert.deepEqual(ids(out.items), ["v1"]);
  assert.equal(out.items[0].newer.id, "v2");
  assert.equal(out.unshown, 1);
});

test("arrivals: the selected item is not swapped for a newer version that needs nothing", () => {
  const shown = open(version("v1", "pending", 1));
  const now = [version("v1", "replaced", 1), version("v2", "approved", 2, { at: NOW })];
  const [item] = merge(shown, now, { selected: shown[0].key }).items;
  assert.equal(item.id, "v1");
  assert.equal(item.newer.id, "v2");
  assert.deepEqual(ids(merge(shown, now).items), ["v2"]);
});

test("arrivals: the selected item answered elsewhere keeps its slot until the selection moves", () => {
  const records = [rec("a", "pending", { created: 1 }), rec("b", "pending", { created: 2 }), rec("c", "pending", { created: 3 })];
  const shown = open(...records);
  const selected = keyOf(shown, "b");
  const now = [records[0], resolved("b", NOW, { created: 2 }), records[2]];
  const out = merge(shown, now, { selected });
  assert.deepEqual(ids(out.items), ["a", "b", "c"]);
  assert.equal(out.items[1].state, "approved");
  assert.equal(out.items[1].section, "needs");
  assert.equal(out.items[1].fate, "answered");
  assert.equal(nextWaiting(selected, out.items).id, "c");
  const again = merge(out.items, now, { selected });
  assert.deepEqual(again, out);
  // Others moving doesn't move it: a is answered too, and goes down past it.
  const more = merge(again.items, [resolved("a", NOW), now[1], now[2]], { selected });
  assert.deepEqual(ids(more.items), ["b", "c", "a"]);
  const left = merge(out.items, now, { selected: keyOf(out.items, "c") });
  assert.deepEqual(ids(left.items), ["a", "c", "b"]);
  assert.equal(left.items[2].section, "done");
  assert.equal(left.items[2].fate, undefined);
});

test("arrivals: the selected item replaced with no successor, or orphaned", () => {
  const shown = open(rec("a"));
  const selected = shown[0].key;
  assert.equal(merge(shown, [rec("a", "replaced", { at: NOW })], { selected }).items[0].fate, "replaced");
  const [gone] = merge(shown, [rec("a", "pending", { live: false, created: NOW })], { selected }).items;
  assert.equal(gone.state, "orphaned");
  assert.equal(gone.fate, undefined);
});

test("arrivals: a key removed from disk goes, unless it's selected", () => {
  const records = [rec("a", "pending", { created: 1 }), rec("b", "pending", { created: 2 }), rec("c", "pending", { created: 3 })];
  const shown = open(...records);
  const now = [records[0], records[2]];
  assert.deepEqual(ids(merge(shown, now).items), ["a", "c"]);
  const selected = keyOf(shown, "b");
  for (const hold of [true, false]) {
    const out = merge(shown, now, { selected, hold });
    assert.deepEqual(ids(out.items), ["a", "b", "c"]);
    const item = out.items[1];
    assert.deepEqual([item.removed, item.needsYou, item.fate], [true, false, "removed"]);
    assert.equal(resolveSelection(selected, out.items), selected);
    assert.equal(counts(out.items).decisions, 2);
    assert.deepEqual(merge(out.items, now, { selected, hold }), out);
    assert.deepEqual(ids(merge(out.items, now).items), ["a", "c"]);
  }
  assert.deepEqual(ids(merge(shown, [], { selected }).items), ["b"]);
});

test("arrivals: the shown version deleted, leaving an older one", () => {
  const shown = open(version("v1", "replaced", 1), version("v2", "pending", 2));
  const now = [version("v1", "replaced", 1, { at: NOW })];
  assert.deepEqual(ids(merge(shown, now).items), ["v1"]);
  const [item] = merge(shown, now, { selected: shown[0].key }).items;
  assert.deepEqual([item.id, item.removed, item.newer], ["v2", true, undefined]);
});

test("arrivals: the shown version deleted, with a newer one there: it is offered, and taken when asked for", () => {
  const shown = open(version("v1", "pending", 1));
  const selected = shown[0].key, now = [version("v2", "pending", 2)];
  const out = merge(shown, now, { selected });
  assert.deepEqual([out.items[0].id, out.items[0].removed, out.items[0].newer.id, out.unshown], ["v1", true, "v2", 1]);
  assert.deepEqual(ids(merge(out.items, now, { selected, hold: false }).items), ["v2"]);
});

test("arrivals: inputs are left alone", () => {
  const shown = open(rec("a"), rec("b"));
  const latest = queue(resolved("a", NOW));
  const before = structuredClone([shown, latest]);
  mergeArrivals(shown, latest, { selected: shown[1].key });
  assert.deepEqual([shown, latest], before);
});

test("all filtered out: nothing to select or move to", () => {
  const items = queue(rec("a"), rec("b"));
  const visible = items.filter((x) => matches(x, "all", "zzz"));
  assert.equal(resolveSelection(items[0].key, visible), null);
  assert.equal(nextWaiting(items[0].key, visible), null);
});
