import test from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { cardHeight, cardLayout, textWidth, wrap2 } from "../text.js";

test("widths include kerning and the file stays small", () => {
  // Measured on a screenshot of Herdr itself. A browser's Geist is a few px wider.
  for (const [text, px] of /** @type {const} */ ([["Publish the full-matrix report with n=3", 243], ["Rebuild scoreboard.csv from the regraded runs", 299]])) {
    assert.ok(Math.abs(textWidth(text) - px) < 1, text);
  }
  assert.ok(textWidth("To") < textWidth("T") + textWidth("o"));
  assert.ok(statSync(new URL("../widths.js", import.meta.url)).size < 25000);
});

test("every line fits, no text is lost while two lines are enough", () => {
  const title = "Regrade the six runs after the zero-score fix and compare them";
  for (let w = 60; w < 460; w += 7) {
    const lines = wrap2(title, w);
    assert.ok(lines.length <= 2);
    for (const l of lines) assert.ok(textWidth(l) <= w, `${l} at ${w}`);
    if (!lines.at(-1).endsWith("…")) assert.equal(lines.join(lines[0].endsWith("-") ? "" : " "), title);
  }
  assert.deepEqual(wrap2(title, 1000), [title]);
});

test("long words, hyphens, odd spacing and other scripts", () => {
  const long = wrap2("x".repeat(200), 100);
  assert.equal(long.length, 2);
  assert.ok(long[1].endsWith("…"));
  assert.deepEqual(wrap2("  a \n b ", 100), ["a b"]);
  assert.deepEqual(wrap2("", 100), [""]);
  assert.equal(wrap2("日本語のとても長いタイトルです。続きもあります。", 120).length, 2);
  assert.ok(!wrap2("🎉".repeat(60), 100)[0].includes("\ufffd"));
  assert.equal(wrap2("a - b", 14).length, 2);
});

test("cards are 62 or 78 px, and laid out once per width", () => {
  const cache = new Map(), bead = /** @type {any} */ ({ id: "demo-1", title: "Pin the tool versions in the script" });
  assert.equal(cardHeight(cache, bead, 600), 62);
  assert.equal(cardHeight(cache, bead, 200), 78);
  assert.equal(cardLayout(cache, bead, 200), cardLayout(cache, bead, 200));
  assert.equal(cache.size, 2);
});
