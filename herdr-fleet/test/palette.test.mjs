import { test } from "node:test";
import assert from "node:assert/strict";
import { palette, contrast, parseColor, overHex } from "../fleet/palette.js";

const DARK = {
  background: "#1e1e2e",
  foreground: "#cdd6f4",
  muted: "#7f849c",
  dim: "#585b70",
  blocked: "#f38ba8",
  hover: "#313244",
};
const LIGHT = {
  background: "#ffffff",
  foreground: "#1f2328",
  muted: "#656d76",
  dim: "#8c959f",
  blocked: "#cf222e",
  hover: "#f3f4f6",
};

/** @param {string} color @param {number} alpha */
const tint = (color, alpha) => overHex(`${color}${Math.round(alpha * 255).toString(16).padStart(2, "0")}`, "#000000");

/** @param {{ [k: string]: string }} p */
function surfaces(p) {
  const withAlpha = (/** @type {string} */ c, /** @type {number} */ a) => {
    const rgb = parseColor(c);
    assert.ok(rgb, `parse ${c}`);
    return `#${[rgb.r, rgb.g, rgb.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}${Math.round(a * 255).toString(16).padStart(2, "0")}`;
  };
  return {
    base: p.background,
    card: overHex(withAlpha(p.foreground, 0.035), p.background),
    dimCard: overHex(withAlpha(p.foreground, 0.018), p.background),
    wash: overHex(withAlpha(p.foreground, 0.045), p.background),
    selected: overHex(withAlpha(p.foreground, 0.07), p.background),
    active: overHex(withAlpha(p.foreground, 0.08), p.background),
    hover: p.hover,
  };
}

for (const [name, theme] of [["dark", DARK], ["light", LIGHT]]) {
  test(`${name} palette: visible text tokens reach 4.5:1 on every rendered surface`, () => {
    const p = palette(theme);
    const ss = surfaces(p);
    for (const token of ["foreground", "muted", "dim", "blocked"]) {
      for (const [surface, bg] of Object.entries(ss)) {
        const r = contrast(p[token], bg);
        assert.ok(r >= 4.5, `${token} on ${surface}: ${r.toFixed(2)} < 4.5`);
      }
    }
  });

  test(`${name} steady blocked and error marks on normal and filtered cards`, () => {
    const p = palette(theme);
    const { card, dimCard } = surfaces(p);
    for (const [mark, fill] of [[p.blocked, card], [p.dim, dimCard]]) {
      const ratio = contrast(overHex(mark, fill), fill);
      assert.ok(ratio >= 4.5, `${mark} on ${fill}: ${ratio}`);
    }
  });

  test(`${name} palette: meaningful marks, hairlines and boundaries reach 3:1`, () => {
    const p = palette(theme);
    const ss = surfaces(p);
    for (const token of ["border", "hairline", "washBorder", "line", "lineMuted", "lineDim"]) {
      for (const [surface, bg] of Object.entries(ss)) {
        const r = contrast(p[token], bg);
        assert.ok(r >= 3, `${token} on ${surface}: ${r.toFixed(2)} < 3`);
      }
    }
  });

  test(`${name} palette: hierarchy and theme-derived colors are preserved`, () => {
    const p = palette(theme);
    const bg = p.background;
    const fg = contrast(p.foreground, bg);
    const muted = contrast(p.muted, bg);
    const dim = contrast(p.dim, bg);
    assert.ok(fg > muted, `foreground ${fg.toFixed(2)} should outrank muted ${muted.toFixed(2)}`);
    assert.ok(muted > dim, `muted ${muted.toFixed(2)} should outrank dim ${dim.toFixed(2)}`);
    assert.ok(dim >= 4.5, `dim ${dim.toFixed(2)} still readable`);
    assert.notEqual(p.muted, p.foreground);
    assert.notEqual(p.dim, p.muted);
    assert.equal(p.background, theme.background);
    assert.equal(p.hover, theme.hover);
    assert.equal(p.foreground, theme.foreground, "a passing foreground is kept verbatim");
  });
}

test("dark theme keeps the blocked accent verbatim (already AA) and raises muted/dim", () => {
  const p = palette(DARK);
  assert.equal(p.blocked, DARK.blocked);
  assert.ok(contrast(DARK.muted, DARK.background) < 4.5, "raw muted starts below AA");
  assert.ok(contrast(DARK.dim, DARK.background) < 4.5, "raw dim starts below AA");
  assert.ok(contrast(p.muted, DARK.background) >= 4.5);
  assert.ok(contrast(p.dim, DARK.background) >= 4.5);
});

test("light theme raises raw muted/dim/blocked to AA and keeps a visible boundary", () => {
  const p = palette(LIGHT);
  assert.ok(contrast(LIGHT.dim, LIGHT.background) < 4.5, "raw dim starts below AA");
  assert.ok(contrast(p.dim, LIGHT.background) >= 4.5);
  assert.ok(contrast(p.muted, LIGHT.background) >= 4.5);
  assert.ok(contrast(p.blocked, LIGHT.background) >= 4.5);
  assert.ok(contrast(p.washBorder, LIGHT.background) >= 3);
  assert.ok(contrast(p.washBorder, surfaces(p).wash) >= 3);
});

test("contrast math handles alpha compositing and invalid colors", () => {
  assert.equal(contrast("#ffffff", "#000000"), 21);
  assert.equal(contrast("#000000", "#000000"), 1);
  const halfWhite = contrast("#ffffff80", "#000000");
  assert.ok(halfWhite > 4.5 && halfWhite < 6, `half white on black: ${halfWhite}`);
  assert.equal(contrast("not-a-color", "#000000"), 0);
  assert.equal(overHex("#ff000080", "#ffffff"), "#ff7f7f");
  assert.ok(tint("#ffffff", 0.5).endsWith("80"));
});
