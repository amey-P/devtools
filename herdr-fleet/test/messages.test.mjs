import { test } from "node:test";
import assert from "node:assert/strict";
import { parseHc, merge, edges, involving, tidy } from "../fleet/messages.js";

const screen = `
some output
❯ <hc>t1dg tessera-ref is blocked (permission). See: hc read t1dg</hc>

⏺ ok
❯ <hc from="t1dg tessera-ref">Tessera ref build: starting. Plan: backend -> WS -> frontend.</hc>
❯ <hc from="t1dg tessera-ref" reach="hc send t1dc when done">Questions (I'll proceed with defaults):
  Q1 does the API need auth?
  Q2 member.removed closes with 4003. OK?</hc>
❯ <hc from="t1dg tessera-ref">Tessera ref build: starting. Plan: backend -> WS -> frontend.</hc>
`;

test("parses messages, notes, reach and multi-line bodies", () => {
  const ms = parseHc(screen, "t1dc", 5);
  assert.equal(ms.length, 4);
  assert.deepEqual(ms[0], { ...ms[0], kind: "note", from: null, about: "t1dg", to: "t1dc" });
  assert.equal(ms[1].from, "t1dg");
  assert.equal(ms[1].fromName, "tessera-ref");
  assert.equal(ms[2].reach, "hc send t1dc when done");
  assert.equal(ms[2].text, "Questions (I'll proceed with defaults): Q1 does the API need auth? Q2 member.removed closes with 4003. OK?");
  assert.notEqual(ms[1].id, ms[3].id, "a repeated block is a second message");
  assert.equal(ms[1].at, 5);
});

test("tags quoted mid-line are not messages", () => {
  const quoted = '  12 ❯ <hc from="t9 x">fixture</hc>\n  const s = \'<hc from="t9 x">code</hc>\';\n';
  assert.equal(parseHc(quoted, "t1").length, 0);
});

test("remote receivers qualify bare senders", () => {
  const [m] = parseHc('<hc from="t3 lead">go</hc>', "pi/t9");
  assert.equal(m.from, "pi/t3");
});

test("merge dedupes by id across reads and caps", () => {
  const a = parseHc(screen, "t1dc", 1);
  const b = parseHc(screen + '\n<hc from="t1dg x">done</hc>', "t1dc", 2);
  const log = merge(merge([], a), b);
  assert.equal(log.length, 5);
  assert.equal(log.at(-1).text, "done");
  assert.equal(log.at(-1).at, 2);
  assert.equal(merge(log, a), log, "nothing new: same array");
  assert.equal(merge([], b, 3).length, 3);
});

test("edges aggregate per pair; notes count as the subject reaching the receiver", () => {
  const log = merge([], parseHc(screen, "t1dc", 1));
  const es = edges(log);
  assert.equal(es.length, 1);
  assert.equal(es[0].from, "t1dg");
  assert.equal(es[0].to, "t1dc");
  assert.equal(es[0].count, 4);
  assert.equal(involving(log, "t1dg").length, 4);
});

test("tidy strips TUI frames and prompt marks", () => {
  assert.equal(tidy("│ hello   │\n│   world │"), "hello world");
});
