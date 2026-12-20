import { test } from "node:test";
import assert from "node:assert/strict";
import { palette, contrast, overHex, parseColor, luminance } from "../fleet/palette.js";

const CATPPUCCIN = {
  background: "#1e1e2e",
  foreground: "#cdd6f4",
  muted: "#7f849c",
  dim: "#585b70",
  blocked: "#f38ba8",
  hover: "#313244",
  ansi1: "#f38ba8", ansi2: "#a6e3a1", ansi3: "#f9e2af", ansi4: "#89b4fa",
};
const LIGHT = {
  background: "#ffffff",
  foreground: "#1f2328",
  muted: "#656d76",
  dim: "#8c959f",
  blocked: "#cf222e",
  hover: "#f3f4f6",
};
// What Herdr's own theme() hands a mod: translucent hover/border/input over an opaque background.
const HOST = {
  background: "#17191d", foreground: "#eeeeef", muted: "#98999b", dim: "#696a6d",
  hover: "#ffffff0e", border: "#ffffff18", input: "#ffffff24", popover: "#25272b", raised: "#2c2e31",
  ring: "#adaeb0", accent: "#96b2d7", solid: "#eeeeef", solid_foreground: "#111215",
  working: "#e5c07b", done: "#76a8ff", blocked: "#f0705f", ansi1: "#dc8c95",
};
const WIN98 = { background: "#c0c0c0", foreground: "#000000", muted: "#404040", dim: "#808080", blocked: "#800000", hover: "#000080" };

const SURFACES = ["background", "area", "card", "raised", "hover", "selected", "workingWash", "doneWash", "blockedWash", "errorWash"];
const lum = (/** @type {string} */ c) => luminance(/** @type {any} */ (parseColor(c)));

for (const [name, theme] of [["catppuccin", CATPPUCCIN], ["light", LIGHT], ["host translucent", HOST], ["win98", WIN98]]) {
  test(`${name}: text and status inks reach 4.5:1 on every surface`, () => {
    const p = palette(theme);
    for (const token of ["foreground", "muted", "dim", "working", "done", "blocked", "error"]) {
      for (const s of SURFACES) {
        const r = contrast(p[token], p[s]);
        assert.ok(r >= 4.5, `${token} ${p[token]} on ${s} ${p[s]}: ${r.toFixed(2)} < 4.5`);
      }
    }
  });

  test(`${name}: control borders, focus and lines reach 3:1 on every surface`, () => {
    const p = palette(theme);
    for (const token of ["border", "focus", "line", "lineMuted", "lineDim"]) {
      for (const s of SURFACES) {
        const r = contrast(p[token], p[s]);
        assert.ok(r >= 3, `${token} on ${s}: ${r.toFixed(2)} < 3`);
      }
    }
  });

  test(`${name}: hierarchy reads primary > secondary > tertiary, and quiet outlines stay visible`, () => {
    const p = palette(theme);
    const on = (/** @type {string} */ k) => contrast(p[k], p.card);
    assert.ok(on("foreground") >= 7, `primary ${on("foreground").toFixed(2)} >= 7`);
    assert.ok(on("foreground") > on("muted") && on("muted") > on("dim"), "primary > secondary > tertiary");
    assert.ok(contrast(p.hairline, p.card) >= 1.3, "a quiet outline still shows on a card");
    assert.notEqual(p.border, p.background, "control borders never vanish into the window");
  });

  test(`${name}: surfaces step away from the window in order (cards sit above their space)`, () => {
    const p = palette(theme);
    const d = (/** @type {string} */ k) => Math.abs(lum(p[k]) - lum(p.background));
    assert.ok(d("card") > d("area"), "card above area");
    assert.ok(d("raised") > d("card"), "raised above card");
  });

  test(`${name}: blocked and error edges mark their washes at 3:1`, () => {
    const p = palette(theme);
    assert.ok(contrast(p.blockedEdge, p.blockedWash) >= 3);
    assert.ok(contrast(p.errorEdge, p.errorWash) >= 3);
    assert.ok(contrast(p.primaryText, p.primary) >= 4.5, "the primary action's label reads");
  });
}

test("translucent host tokens are composited, not read as opaque white", () => {
  const p = palette(HOST);
  // The old bug: #ffffff0e became #ffffff, pushing muted to black and borders to the background.
  assert.notEqual(p.hover, "#ffffff");
  assert.ok(lum(p.hover) < 0.1, `hover ${p.hover} stays a dark surface`);
  assert.ok(lum(p.muted) > lum(p.background), "muted text is lighter than a dark window");
  assert.notEqual(p.muted, "#000000");
  assert.ok(contrast(p.border, p.background) >= 3);
});

test("status inks follow the theme's own status colors", () => {
  const p = palette(HOST);
  const warm = (/** @type {string} */ c) => { const x = /** @type {any} */ (parseColor(c)); return x.r > x.b; };
  assert.ok(warm(p.working), "host working is amber, so Fleet's is too");
  assert.ok(!warm(p.done), "host done is blue, so Fleet's is too");
  const fb = palette({ background: "#1e1e2e", foreground: "#cdd6f4" });
  assert.ok(!warm(fb.working) && warm(fb.blocked), "fallbacks: blue working, amber blocked");
});

test("contrast math handles alpha compositing and invalid colors", () => {
  assert.equal(contrast("#ffffff", "#000000"), 21);
  assert.equal(contrast("#000000", "#000000"), 1);
  const halfWhite = contrast("#ffffff80", "#000000");
  assert.ok(halfWhite > 4.5 && halfWhite < 6, `half white on black: ${halfWhite}`);
  assert.equal(contrast("not-a-color", "#000000"), 0);
  assert.equal(overHex("#ff000080", "#ffffff"), "#ff7f7f");
});
