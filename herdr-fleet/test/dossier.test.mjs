// node --test herdr-fleet/test
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  dossier, duration, clip, stamp,
  TASK_LIMIT, RUN_LIMIT, MESSAGE_LIMIT, MESSAGE_ROWS,
} from "../fleet/dossier.js";

const FIXED_NOW = new Date(2026, 5, 15, 14, 30, 0, 0).getTime();
const at = (y, mo, d, h, mi) => new Date(y, mo, d, h, mi, 0, 0).getTime();

const program = (name = "Claude Code") => ({ key: name.toLowerCase(), name, icon: null, tint: false, agent: true, shell: false });

/** A fake normalized Term. @param {Record<string, any>} [o] */
const baseTerm = (o = {}) => ({
  address: "t1", machine: null, parent: null, name: null, template: null, argv: [],
  cwd: null, labels: {}, live: true, status: null, report: null, app: null, program: null,
  agent: true, shell: false, title: null, created: null, finished: null, statusAt: null,
  reason: null, exit: null, turn: 0, keep: false, notify: false, foreground: null,
  where: null, firstMessage: null, ...o,
});

/** @param {Record<string, any>} term @param {Record<string, any>} [o] */
const baseNode = (term, o = {}) => ({
  kind: "agent", id: term.address, label: term.name ?? term.address, term,
  pane: null, pinned: false, focused: false, headless: false,
  status: term.live ? term.status ?? null : null, rollup: null, count: 1, depth: 0, children: [],
  ...o,
});

/** @param {Record<string, any>} [o] */
const baseCtx = (o = {}) => ({
  terms: new Map(), messages: [], history: {}, now: FIXED_NOW, area: null, tab: null, home: null, ...o,
});

/** @param {Record<string, any>} [o] */
const msg = (id, o = {}) => ({
  id, fromName: null, to: "t1", text: id, kind: "message", reach: null, about: null, at: FIXED_NOW, from: null, ...o,
});

const field = (fields, label) => fields.find((f) => f.label === label);

test("dossier.js imports only allowed pure relative modules", () => {
  const src = readFileSync(new URL("../fleet/dossier.js", import.meta.url), "utf8");
  const imports = [...src.matchAll(/\bimport\s+(?:[^"'`]*?\s+from\s+)?["']([^"']+)["']/g)].map((m) => m[1]);
  const allowed = new Set(["./tree.js", "./messages.js", "./activity.js"]);
  assert.ok(imports.length > 0, "dossier.js should import its pure helpers");
  for (const p of imports) {
    assert.ok(allowed.has(p), `unexpected import path: ${p}`);
    assert.ok(!/(^|\/)(herdr|gpui-kit|gpui-base|ui|main|fs|node)(\.|\/|$)/.test(p), `forbidden import path: ${p}`);
    assert.ok(!p.startsWith("node:"), `node builtin import: ${p}`);
  }
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /\brequire\s*\(/);
  assert.doesNotMatch(code, /\bimport\s*\(/);
});

test("duration formats seconds, minutes, hours and days, and rejects invalid input", () => {
  assert.equal(duration(0), "0s");
  assert.equal(duration(18_000), "18s");
  assert.equal(duration(59_999), "59s");
  assert.equal(duration(60_000), "1m");
  assert.equal(duration(5 * 60_000 + 30_000), "5m");
  assert.equal(duration(3 * 3_600_000 + 8 * 60_000), "3h08");
  assert.equal(duration(24 * 3_600_000), "1d00");
  assert.equal(duration(2 * 86_400_000 + 5 * 3_600_000), "2d05");
  assert.equal(duration(-1), "");
  assert.equal(duration(NaN), "");
  assert.equal(duration(Infinity), "");
});

test("clip collapses whitespace and ellipsizes only past max", () => {
  assert.equal(clip("  hello\n\tworld  ", 20), "hello world");
  assert.equal(clip("abcdefghij", 10), "abcdefghij");
  assert.equal(clip("abcdefghijk", 10), "abcdefghi…");
  assert.equal(clip("abcdefghijklmnop", 10).length, 10);
  assert.equal(clip(null, 10), "");
});

test("stamp prints local HH:MM same day and a day prefix for earlier days", () => {
  const now = at(2026, 5, 15, 14, 30);
  assert.equal(stamp(at(2026, 5, 15, 9, 5), now), "09:05");
  assert.equal(stamp(at(2026, 5, 14, 23, 7), now), "1d 23:07");
  assert.equal(stamp(at(2026, 5, 12, 8, 0), now), "3d 08:00");
  assert.equal(stamp(NaN, now), "");
  assert.equal(stamp(now, NaN), "");
});

test("full node: task first, ordered system facts, links, flags and messages", () => {
  const parentTerm = baseTerm({ address: "t0", name: "lead", live: true, status: "working" });
  const childTerm = baseTerm({ address: "t2", name: "beta", live: true, status: "working" });
  const term = baseTerm({
    address: "t1", parent: "t0",
    program: program("Claude Code"), app: "claude-code",
    argv: ["claude", "--model", "opus", "--effort", "high", "--permission-mode", "acceptEdits", "Read BRIEF.md and build the reference implementation"],
    cwd: "/Users/amey/work/app", live: true, status: "working",
    report: { msg: "Editing x.rs", kind: null, progress: 40, title: null },
    title: "✋ Fix the bug", created: FIXED_NOW - 18 * 60_000, statusAt: FIXED_NOW - 4 * 60_000,
    turn: 3, keep: true, notify: true, foreground: ["pytest", "-q", "tests/"], firstMessage: { sent: true },
  });
  const childNode = baseNode(childTerm, { label: "beta", pane: "p2", status: "working" });
  const node = baseNode(term, { label: "alpha", pane: "p1", pinned: true, status: "working", children: [childNode] });
  const history = [[FIXED_NOW - 1000, "working"], [FIXED_NOW - 500, "idle"]];
  const messages = [
    msg("m2", { from: "t3", to: "t1", text: "incoming from elsewhere", at: at(2026, 5, 14, 23, 7) }),
    msg("m1", { from: "t1", to: "t2", text: "outgoing hello", at: at(2026, 5, 15, 9, 5) }),
    msg("m3", { kind: "note", from: null, to: "t0", about: "t1", text: "t1 alpha is blocked (permission)", at: at(2026, 5, 15, 10, 15) }),
    msg("m4", { kind: "note", from: null, to: "t1", about: "t3", text: "t3 is idle", at: at(2026, 5, 15, 11, 20) }),
    msg("m5", { from: "t9", to: "t9", text: "unrelated", at: at(2026, 5, 15, 12, 0) }),
  ];
  const ctx = baseCtx({
    terms: new Map([[parentTerm.address, parentTerm], [childTerm.address, childTerm]]),
    messages, history: { t1: history }, area: { label: "web", branch: "main" }, tab: "api", home: "/Users/amey",
  });
  const d = dossier(node, ctx);

  assert.equal(d.id, "t1");
  assert.equal(d.label, "alpha");
  assert.deepEqual(d.state, { word: "working", hot: false });
  assert.equal(d.reason, null);
  assert.deepEqual(d.task.metrics, [
    { label: "state", value: "4m" },
    { label: "up", value: "18m" },
    { label: "turn", value: "3" },
  ]);
  assert.deepEqual(d.task.fields, [
    { label: "now", value: "Editing x.rs" },
    { label: "title", value: "Fix the bug" },
    { label: "task", value: "Read BRIEF.md and build the reference implementation", tip: "Read BRIEF.md and build the reference implementation" },
    { label: "running", value: "pytest -q tests/", tip: "pytest -q tests/" },
  ]);
  assert.deepEqual(d.task.progress, { pct: 40, value: "40%", tip: "progress 40%" });
  assert.deepEqual(d.system.fields, [
    { label: "program", value: "Claude Code" },
    { label: "model", value: "opus" },
    { label: "effort", value: "high" },
    { label: "permission", value: "acceptEdits" },
    { label: "machine", value: "local" },
    { label: "space", value: "web" },
    { label: "tab", value: "api" },
    { label: "branch", value: "main" },
    { label: "session", value: "pane" },
    { label: "cwd", value: "~/work/app", tip: "/Users/amey/work/app" },
  ]);
  assert.deepEqual(d.system.flags, ["keep", "notifies parent", "pinned", "task sent"]);
  assert.deepEqual(d.system.parent, { address: "t0", label: "lead", status: "working", live: true });
  assert.deepEqual(d.system.children, [{ address: "t2", label: "beta", status: "working", live: true }]);
  assert.strictEqual(d.activity.history, history);
  assert.equal(d.messages.total, 4);
  assert.equal(d.messages.shown, 4);
  assert.deepEqual(d.messages.items.map((m) => m.id), ["m4", "m3", "m1", "m2"]);
  assert.deepEqual(d.messages.items[0], {
    id: "m4", time: "11:20", tip: "t3 is idle", arrow: "•", other: "t3", otherName: null,
    text: "t3 is idle", full: "t3 is idle", note: true,
  });
  assert.deepEqual(d.messages.items[1], {
    id: "m3", time: "10:15", tip: "t1 alpha is blocked (permission)", arrow: "•→", other: "t0", otherName: "lead",
    text: "t1 alpha is blocked (permission)", full: "t1 alpha is blocked (permission)", note: true,
  });
  assert.deepEqual(d.messages.items[2], {
    id: "m1", time: "09:05", tip: "outgoing hello", arrow: "→", other: "t2", otherName: "beta",
    text: "outgoing hello", full: "outgoing hello", note: false,
  });
  assert.deepEqual(d.messages.items[3], {
    id: "m2", time: "1d 23:07", tip: "incoming from elsewhere", arrow: "←", other: "t3", otherName: null,
    text: "incoming from elsewhere", full: "incoming from elsewhere", note: false,
  });
  assert.deepEqual(d.sections, [
    { id: "task", label: "task" },
    { id: "system", label: "system" },
    { id: "activity", label: "activity" },
  ]);
});

test("empty unknown node: no fabricated turn, progress, reason or fields", () => {
  const term = baseTerm({ live: true, status: null, report: null });
  const node = baseNode(term, { pane: "p1", status: null });
  const d = dossier(node, baseCtx());
  assert.deepEqual(d.state, { word: "unknown", hot: false });
  assert.equal(d.reason, null);
  assert.equal(d.task.progress, null);
  assert.deepEqual(d.task.metrics, []);
  assert.deepEqual(d.task.fields, []);
  assert.deepEqual(d.system.fields, [
    { label: "machine", value: "local" },
    { label: "session", value: "pane" },
  ]);
  assert.deepEqual(d.system.flags, []);
  assert.equal(d.system.parent, null);
  assert.deepEqual(d.system.children, []);
  assert.deepEqual(d.activity.history, []);
  assert.deepEqual(d.messages, { total: 0, shown: 0, messages: 0, notes: 0, items: [] });
  assert.deepEqual(d.sections.map((s) => s.id), ["task", "system", "activity"]);
});

test("ended node: state ended, ended reason/exit or finished, no live-only metrics", () => {
  const term = baseTerm({
    live: false, status: null, created: null, statusAt: FIXED_NOW - 1000, turn: 0,
    reason: "exited", exit: 0,
  });
  const node = baseNode(term, { status: null });
  const d = dossier(node, baseCtx());
  assert.deepEqual(d.state, { word: "ended", hot: false });
  assert.equal(d.reason, null);
  assert.deepEqual(d.task.metrics, []);
  assert.deepEqual(d.task.fields, [{ label: "ended", value: "exited · exit 0" }]);
  assert.equal(d.task.progress, null);
  assert.equal(field(d.system.fields, "session"), undefined, "no pane and not headless means session is unknown");

  const plain = dossier(baseNode(baseTerm({ live: false, status: null }), { status: null }), baseCtx());
  assert.deepEqual(plain.task.fields, [{ label: "ended", value: "finished" }]);
});

test("blocked node: hot true, reason from report.kind, and reason hidden when not hot", () => {
  const term = baseTerm({
    live: true, status: "blocked", statusAt: FIXED_NOW - 30_000, created: FIXED_NOW - 120_000, turn: 2,
    report: { msg: "Waiting for permission", kind: "permission", progress: null, title: null },
  });
  const node = baseNode(term, { pane: "p1", status: "blocked" });
  const d = dossier(node, baseCtx());
  assert.deepEqual(d.state, { word: "blocked", hot: true });
  assert.equal(d.reason, "permission");
  assert.deepEqual(d.task.metrics.map((m) => [m.label, m.value]), [["state", "30s"], ["up", "2m"], ["turn", "2"]]);
  assert.deepEqual(d.task.fields[0], { label: "now", value: "Waiting for permission" });
  assert.equal(d.task.progress, null);

  const calmTerm = baseTerm({
    live: true, status: "working",
    report: { msg: "Working", kind: "permission", progress: null, title: null },
  });
  const calm = dossier(baseNode(calmTerm, { pane: "p1", status: "working" }), baseCtx());
  assert.equal(calm.state.hot, false);
  assert.equal(calm.reason, null, "kind is not a reason unless blocked/error");
});

test("headless and pane sessions are system fields, not duplicated in flags", () => {
  const headlessTerm = baseTerm({ live: true, status: "working", keep: true, notify: true, firstMessage: { sent: false, reason: "quota" } });
  const headlessNode = baseNode(headlessTerm, { headless: true, pane: null, pinned: true, status: "working" });
  const h = dossier(headlessNode, baseCtx());
  assert.equal(field(h.system.fields, "session").value, "headless");
  assert.deepEqual(h.system.flags, ["keep", "notifies parent", "pinned", "task not sent: quota"]);
  assert.ok(!h.system.flags.includes("headless"));

  const paneTerm = baseTerm({ live: true, status: "idle", firstMessage: { sent: false } });
  const paneNode = baseNode(paneTerm, { headless: false, pane: "p3", status: "idle" });
  const p = dossier(paneNode, baseCtx());
  assert.equal(field(p.system.fields, "session").value, "pane");
  assert.deepEqual(p.system.flags, ["task not sent"]);
});

test("long task, running command and message clip with ellipsis while tips keep full text", () => {
  const longTaskRaw = "task  with\nnewlines and more words ".repeat(20).trim();
  const longTask = longTaskRaw.replace(/\s+/g, " ");
  const longRunRaw = ["pytest", "-q", ...Array.from({ length: 30 }, (_, i) => `tests/test_file_${i}.py`), "  --maxfail=1"];
  const longRun = longRunRaw.join(" ").replace(/\s+/g, " ");
  const longMessage = "m".repeat(260);
  const term = baseTerm({
    live: true, status: "working", argv: ["claude", longTaskRaw], foreground: longRunRaw,
  });
  const node = baseNode(term, { pane: "p1", status: "working" });
  const ctx = baseCtx({ messages: [msg("m1", { from: "t2", to: "t1", text: longMessage })] });
  const d = dossier(node, ctx);

  const task = field(d.task.fields, "task");
  assert.equal(task.value.length, TASK_LIMIT);
  assert.equal(task.value, `${longTask.slice(0, TASK_LIMIT - 1)}…`);
  assert.equal(task.tip, longTask);
  assert.ok(task.tip.length > TASK_LIMIT);
  assert.ok(!task.tip.includes("\n"));

  const running = field(d.task.fields, "running");
  assert.equal(running.value.length, RUN_LIMIT);
  assert.equal(running.value, `${longRun.slice(0, RUN_LIMIT - 1)}…`);
  assert.equal(running.tip, longRun);
  assert.ok(running.tip.length > RUN_LIMIT);

  const item = d.messages.items[0];
  assert.equal(item.text.length, MESSAGE_LIMIT);
  assert.equal(item.text, `${longMessage.slice(0, MESSAGE_LIMIT - 1)}…`);
  assert.equal(item.full, longMessage);
  assert.equal(item.tip, longMessage);
});

test("progress formats/rounds percents, clamps pct, and ignores non-finite values", () => {
  const withProgress = (progress) => dossier(
    baseNode(baseTerm({ live: true, status: "working", report: { msg: null, kind: null, progress, title: null } }), { pane: "p1", status: "working" }),
    baseCtx(),
  ).task.progress;

  assert.deepEqual(withProgress(40), { pct: 40, value: "40%", tip: "progress 40%" });
  assert.deepEqual(withProgress(33.6), { pct: 33.6, value: "34%", tip: "progress 34%" });
  assert.deepEqual(withProgress(0), { pct: 0, value: "0%", tip: "progress 0%" });
  assert.equal(withProgress(150).pct, 100);
  assert.equal(withProgress(150).value, "100%");
  assert.equal(withProgress(-20).pct, 0);
  assert.equal(withProgress(-20).value, "0%");
  assert.equal(withProgress(null), null);
  assert.equal(withProgress(NaN), null);
  assert.equal(withProgress(Infinity), null);
  assert.equal(withProgress("40"), null);
});

test("turn metric is omitted for missing or non-positive turns", () => {
  const metricLabels = (turn) => dossier(
    baseNode(baseTerm({ live: true, status: "working", turn }), { pane: "p1", status: "working" }),
    baseCtx(),
  ).task.metrics.map((m) => m.label);

  assert.deepEqual(metricLabels(0), []);
  assert.deepEqual(metricLabels(undefined), []);
  assert.deepEqual(metricLabels(4), ["turn"]);
  assert.deepEqual(metricLabels(4).length, 1);
});

test("messages report total and shown, newest first, capped at MESSAGE_ROWS", () => {
  const messages = Array.from({ length: 10 }, (_, i) => msg(`m${i}`, {
    from: "t2", to: "t1", text: `message ${i}`, at: at(2026, 5, 15, 9, i),
  }));
  const node = baseNode(baseTerm({ live: true, status: "working" }), { pane: "p1", status: "working" });
  const d = dossier(node, baseCtx({ messages, terms: new Map([["t2", baseTerm({ address: "t2", name: "beta", live: true })]]) }));
  assert.equal(MESSAGE_ROWS, 8);
  assert.equal(d.messages.total, 10);
  assert.equal(d.messages.shown, 8);
  assert.equal(d.messages.items.length, 8);
  assert.deepEqual(d.messages.items.map((m) => m.id), ["m9", "m8", "m7", "m6", "m5", "m4", "m3", "m2"]);
  assert.equal(d.messages.items[0].time, "09:09");
  assert.equal(d.messages.items[0].other, "t2");
  assert.equal(d.messages.items[0].otherName, "beta");
  assert.equal(d.messages.items[0].arrow, "←");
});
