// node --test 'herdr-git/test/*.test.mjs'   (dev-only)
// createNav: back/forward history of {view, target, sel}.
import { test } from "node:test";
import assert from "node:assert/strict";

const createNav = async (...a) => {
  const mod = await import("../nav.js");
  assert.equal(typeof mod.createNav, "function", "nav.js must export createNav");
  return mod.createNav(...a);
};

const E = (view, path, sel) => ({ view, target: path == null ? null : { path }, sel });
const overview = E("overview", null, null);
const wt = E("worktree", "/r/wt", null);
const a = E("worktree", "/r/wt", "A");
const b = E("worktree", "/r/wt", "B");

test("nav: current() of a new nav is its seed", async () => {
  const nav = await createNav(overview);
  assert.deepEqual(nav.current(), overview);
});

test("nav: push, back and forward return the right entries", async () => {
  const nav = await createNav(overview);
  nav.push(wt);
  nav.push(a);
  assert.deepEqual(nav.current(), a);
  assert.deepEqual(nav.back(), wt);
  assert.deepEqual(nav.current(), wt);
  assert.deepEqual(nav.back(), overview);
  assert.deepEqual(nav.forward(), wt);
  assert.deepEqual(nav.forward(), a);
  assert.deepEqual(nav.current(), a);
});

test("nav: push returns nothing", async () => {
  const nav = await createNav(overview);
  assert.equal(nav.push(wt), undefined);
});

test("nav: a push after back drops the forward entries", async () => {
  const nav = await createNav(overview);
  nav.push(wt);
  nav.push(a);
  nav.back();
  nav.push(b);
  assert.equal(nav.forward(), null);
  assert.deepEqual(nav.current(), b);
  assert.deepEqual(nav.back(), wt);
  assert.deepEqual(nav.forward(), b);
});

test("nav: pushing an entry equal to current() does nothing", async () => {
  const nav = await createNav(overview);
  nav.push(wt);
  nav.push(E("worktree", "/r/wt", null));
  assert.deepEqual(nav.back(), overview);
  assert.equal(nav.back(), null);
});

test("nav: an equal push after back keeps the forward entries", async () => {
  const nav = await createNav(overview);
  nav.push(wt);
  nav.push(a);
  nav.back();
  nav.push(E("worktree", "/r/wt", null));
  assert.deepEqual(nav.forward(), a);
});

test("nav: equality ignores unrelated metadata", async () => {
  const nav = await createNav(overview);
  nav.push({ view: "worktree", target: { path: "/r/wt", name: "x", extra: 1 }, sel: "A", other: 1 });
  nav.push({ view: "worktree", target: { path: "/r/wt", name: "y", extra: 2 }, sel: "A", other: 2 });
  assert.deepEqual(nav.back(), overview);
  assert.equal(nav.back(), null);
});

test("nav: differing view, path or sel are different entries", async () => {
  const nav = await createNav(E("overview", null, null));
  nav.push(E("worktree", "/r/one", null));
  nav.push(E("worktree", "/r/two", null));
  nav.push(E("worktree", "/r/two", "A"));
  nav.push(E("other", "/r/two", "A"));
  assert.equal(nav.back().view, "worktree");
  assert.equal(nav.back().sel, null);
  assert.equal(nav.back().target.path, "/r/one");
  assert.equal(nav.back().view, "overview");
  assert.equal(nav.back(), null);
});

test("nav: back at the seed and forward at the end return null", async () => {
  const nav = await createNav(overview);
  assert.equal(nav.back(), null);
  assert.equal(nav.forward(), null);
  assert.deepEqual(nav.current(), overview);
  nav.push(wt);
  assert.equal(nav.forward(), null);
  nav.back();
  assert.equal(nav.back(), null);
  assert.deepEqual(nav.current(), overview);
});

test("nav: the cap of 50 drops the oldest entry, even the seed", async () => {
  const nav = await createNav(E("seed", null, null));
  for (let i = 1; i <= 49; i++) nav.push(E("v", "/p", i));
  // 50 entries: the seed is still reachable.
  let steps = 0;
  let last = null;
  for (let e = nav.back(); e; e = nav.back()) { steps++; last = e; }
  assert.equal(steps, 49);
  assert.equal(last.view, "seed");
  for (let i = 0; i < 49; i++) nav.forward();
  nav.push(E("v", "/p", 50));
  // 51st entry pushed: the seed is dropped.
  steps = 0;
  for (let e = nav.back(); e; e = nav.back()) { steps++; last = e; }
  assert.equal(steps, 49);
  assert.equal(last.view, "v");
  assert.equal(last.sel, 1);
});

test("nav: cap option is honoured", async () => {
  const nav = await createNav(E("seed", null, null), { cap: 3 });
  nav.push(E("v", "/p", 1));
  nav.push(E("v", "/p", 2));
  nav.push(E("v", "/p", 3));
  assert.equal(nav.back().sel, 2);
  assert.equal(nav.back().sel, 1);
  assert.equal(nav.back(), null);
});

test("Back restores the picked integration base, machine and traversal", async () => {
  const start = { ...overview, choice: "plan/serve" };
  const detail = { ...start, view: "detail", target: { path: "/r", on: "box" }, mode: "ahead" };
  const nav = await createNav(start);
  nav.push(detail);
  nav.push({ ...detail, mode: "current" });
  assert.equal(nav.back().mode, "ahead");
  assert.equal(nav.back().choice, "plan/serve");
  assert.equal(nav.forward().target.on, "box");
});
