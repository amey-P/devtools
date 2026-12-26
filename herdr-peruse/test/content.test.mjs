// What a review's text is and how it becomes blocks (mod/content.js), alone and through the review itself.
//   node --test herdr-peruse/test/content.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { writeFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HTML, asMarkdown, fileText, requestText, toBlocks } from "../mod/content.js";
import { load } from "../../scripts/harness/host.mjs";
import { arrive } from "./notch.scenario.js";

const MOD = fileURLToPath(new URL("../mod", import.meta.url));
const never = async () => { throw new Error("must not be read"); };

test("HTML: by extension only", () => {
  for (const f of ["a.html", "a.HTM", "a.xhtml"]) assert.ok(HTML.test(f), f);
  for (const f of ["a.md", "html", "a.html.md"]) assert.ok(!HTML.test(f), f);
});

test("asMarkdown: prose and HTML pass through, anything else becomes one fence per run", () => {
  for (const f of [null, "a.md", "a.txt", "a.html"]) assert.equal(asMarkdown("a\n\nb", f), "a\n\nb");
  assert.equal(asMarkdown("a\r\nb\r\n\r\n\r\nc", "x.PY"), "```py\na\nb\n```\n\n```py\nc\n```");
  assert.equal(asMarkdown("say ```hi```", "x.js"), "````js\nsay ```hi```\n````");
  assert.equal(asMarkdown("all:", "Makefile"), "```\nall:\n```");
});

test("toBlocks splits by what the file is", () => {
  const kinds = (text, file) => toBlocks(text, file).map((b) => b.kind);
  assert.deepEqual(kinds("# T\n\ntext", null), ["heading", "para"]);
  assert.deepEqual(kinds("# T\n\ntext", "a.py"), ["code", "code"]);
  assert.deepEqual(kinds("<h1>T</h1><p>text</p>", "a.html"), ["heading", "para"]);
  assert.deepEqual(toBlocks("", null), []);
});

test("fileText: an empty file is text; one that can't be read says so", async () => {
  assert.deepEqual(await fileText("/a.md", async (p) => `read ${p}`), { text: "read /a.md", error: null });
  assert.deepEqual(await fileText("/a.md", async () => ""), { text: "", error: null });
  const missing = { text: null, error: "Can't read /a.md." };
  assert.deepEqual(await fileText("/a.md", async () => null), missing);
  assert.deepEqual(await fileText("/a.md", never), missing);
});

test("requestText: only a send-mode file is read live", async () => {
  const live = async () => "live";
  assert.equal((await requestText({ mode: "send", file: "/a.md", content: "old" }, live)).text, "live");
  assert.deepEqual(await requestText({ mode: "send", file: "/a.md", content: "old" }, never), { text: null, error: "Can't read /a.md." });
  assert.deepEqual(await requestText({ mode: "decision", file: "/a.md", content: "as sent" }, never), { text: "as sent", error: null });
  assert.equal((await requestText({ mode: "send", file: null, content: "as sent" }, never)).text, "as sent");
  assert.equal((await requestText({ mode: "decision", file: null, plan: "older request" }, never)).text, "older request");
  assert.equal((await requestText({ mode: "decision", file: null }, never)).text, "");
});

test("the review: a sent file is live and keeps its text when the file goes; a decision shows what was sent", async () => {
  const host = await load(MOD, { name: "peruse", mounts: () => false });
  try {
    arrive(host, "rv-doc", 1); arrive(host, "rv-plan", 2);
    const file = join(host.home, "notes.py");
    writeFileSync(file, "a = 1\n\nb = 2\n");
    const req = JSON.parse(host.read("data/peruse/rv-doc/request.json"));
    host.write("data/peruse/rv-doc/request.json", { ...req, kind: "doc", mode: "send", file, content: "old" });
    const doc = (await host.open({ id: "rv-doc", float: true, overlay: "o" })).view.reader;
    assert.equal(doc.text, "a = 1\n\nb = 2\n");
    assert.deepEqual(doc.blocks.map((b) => b.kind), ["code", "code"]);
    assert.equal(doc.error, null);
    rmSync(file);
    await doc.reloadContent(null, true);
    assert.equal(doc.error, `Can't read ${file}.`);
    assert.equal(doc.blocks.length, 2);
    const plan = (await host.open({ id: "rv-plan", float: true, overlay: "o2" })).view.reader;
    assert.equal(plan.text, "# Plan");
    assert.equal(plan.status, "open");
  } finally { host.close(); }
});
