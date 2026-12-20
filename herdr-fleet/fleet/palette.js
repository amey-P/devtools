// Contrast-safe palette derivation for Fleet. Pure (tested in Node): takes a host theme and
// returns calm surface, text, edge and status tokens that follow the theme while meeting WCAG AA
// (4.5:1 text, 3:1 meaningful marks and control boundaries).

/** @typedef {{ r: number, g: number, b: number, a: number }} Rgba */
/** @typedef {import("./types").Theme} Theme */
/** @typedef {import("gpui-kit").Color} Color */

/**
 * Parse #rgb, #rrggbb or #rrggbbaa. Returns null for anything else.
 * @param {string | null | undefined} value
 * @returns {Rgba | null}
 */
export function parseColor(value) {
  if (typeof value !== "string") return null;
  const h = value.trim();
  if (!h.startsWith("#")) return null;
  const s = h.slice(1);
  if (s.length === 3 && /^[0-9a-fA-F]{3}$/.test(s)) {
    return { r: parseInt(s[0] + s[0], 16), g: parseInt(s[1] + s[1], 16), b: parseInt(s[2] + s[2], 16), a: 1 };
  }
  if ((s.length === 6 || s.length === 8) && /^[0-9a-fA-F]+$/.test(s)) {
    return {
      r: parseInt(s.slice(0, 2), 16),
      g: parseInt(s.slice(2, 4), 16),
      b: parseInt(s.slice(4, 6), 16),
      a: s.length === 8 ? parseInt(s.slice(6, 8), 16) / 255 : 1,
    };
  }
  return null;
}

/** @param {Rgba} c @returns {Color} */
export function toHex(c) {
  const h = (/** @type {number} */ v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return /** @type {Color} */ (`#${h(c.r)}${h(c.g)}${h(c.b)}`);
}

/** @param {Rgba} c @returns {Rgba} */
const opaque = (c) => ({ r: c.r, g: c.g, b: c.b, a: 1 });

/** Composite a possibly translucent foreground over an opaque background. @param {Rgba} fg @param {Rgba} bg @returns {Rgba} */
export function composite(fg, bg) {
  const b = opaque(bg);
  const a = Math.max(0, Math.min(1, fg.a));
  return {
    r: fg.r * a + b.r * (1 - a),
    g: fg.g * a + b.g * (1 - a),
    b: fg.b * a + b.b * (1 - a),
    a: 1,
  };
}

/** Linear mix in sRGB channels, 0 keeps a, 1 returns b. @param {Rgba} a @param {Rgba} b @param {number} t @returns {Rgba} */
export function mix(a, b, t) {
  const k = Math.max(0, Math.min(1, t));
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k, a: 1 };
}

/** @param {Rgba} c */
export function luminance(c) {
  const f = (/** @type {number} */ v) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}

/** WCAG contrast ratio between two opaque colors. @param {Rgba} a @param {Rgba} b */
export function contrastRatio(a, b) {
  const l1 = luminance(a), l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * Contrast ratio of a color (possibly with alpha) over an opaque background string.
 * @param {string} color
 * @param {string} bg
 */
export function contrast(color, bg) {
  const c = parseColor(color), b = parseColor(bg);
  if (!c || !b) return 0;
  return contrastRatio(composite(c, b), opaque(b));
}

/** Hex color composited over an opaque background hex. @param {string} color @param {string} bg */
export function overHex(color, bg) {
  const c = parseColor(color), b = parseColor(bg);
  if (!c || !b) return /** @type {Color} */ (color);
  return toHex(composite(c, b));
}

/** @param {Rgba} bg @returns {Rgba} */
function bestAnchor(bg) {
  const dark = { r: 0, g: 0, b: 0, a: 1 };
  const light = { r: 255, g: 255, b: 255, a: 1 };
  return contrastRatio(dark, bg) >= contrastRatio(light, bg) ? dark : light;
}

/**
 * Adjust `color` toward `anchor` (or black/white when omitted) until its contrast over `bg`
 * reaches `target`. A color that already passes is returned unchanged.
 * @param {string} color
 * @param {string} bg
 * @param {number} target
 * @param {string | null} [anchor]
 * @returns {Color}
 */
export function ensureContrast(color, bg, target, anchor = null) {
  const c0 = parseColor(color), b0 = parseColor(bg);
  if (!c0 || !b0) return /** @type {Color} */ (color);
  const bgRgb = opaque(b0);
  const original = composite(c0, bgRgb);
  if (contrastRatio(original, bgRgb) >= target) return toHex(original);
  const a0 = parseColor(anchor);
  const targetRgb = a0 ? opaque(a0) : bestAnchor(bgRgb);
  if (contrastRatio(composite(targetRgb, bgRgb), bgRgb) < target) {
    return toHex(bestAnchor(bgRgb));
  }
  let lo = 0, hi = 1, best = toHex(targetRgb);
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    const candidateHex = toHex(mix(original, targetRgb, mid));
    const candidate = parseColor(candidateHex);
    if (candidate && contrastRatio(candidate, bgRgb) >= target) { best = candidateHex; hi = mid; }
    else lo = mid;
  }
  const check = parseColor(best);
  return check && contrastRatio(check, bgRgb) >= target ? best : toHex(targetRgb);
}

/** @param {string} bg @param {string} tint @param {number} a @returns {Color} */
function tintOver(bg, tint, a) {
  const b = parseColor(bg), t = parseColor(tint);
  if (!b || !t) return /** @type {Color} */ (bg);
  return toHex(composite({ ...opaque(t), a }, opaque(b)));
}

/** Status hues used when the theme names none. Gentle, mid-saturation; contrast is enforced after. */
export const STATUS_FALLBACK = { working: "#6fa8dc", done: "#7fb685", blocked: "#d9a441", error: "#e06c75" };

/**
 * @typedef {Theme & {
 *   background: Color, foreground: Color, muted: Color, dim: Color,
 *   area: Color, card: Color, raised: Color, hover: Color, selected: Color,
 *   hairline: Color, washBorder: Color, border: Color, focus: Color,
 *   line: Color, lineMuted: Color, lineDim: Color,
 *   working: Color, done: Color, blocked: Color, error: Color,
 *   workingWash: Color, doneWash: Color, blockedWash: Color, errorWash: Color,
 *   blockedEdge: Color, errorEdge: Color,
 *   primary: Color, primaryText: Color,
 * }} Tokens
 */

/**
 * Derive Fleet's tokens from a host theme. Every theme color is composited over the background
 * first, so translucent host tokens (hover #ffffff0e, border #ffffff18) behave as the surfaces they
 * paint, never as opaque white. Roles:
 * - surfaces, quietest to loudest: background (the window), area (a space), card, raised (dossier,
 *   help, chips), hover, selected; each one step further from the background than the last.
 * - text: foreground (primary, >= 7:1), muted (secondary, >= 5.6:1), dim (tertiary, >= 4.5:1),
 *   measured on the hardest surface text sits on.
 * - edges: hairline/washBorder are quiet decorative outlines (about 1.5:1); border (controls), focus,
 *   line, lineMuted and lineDim are meaningful marks (>= 3:1).
 * - status: working, done, blocked, error inks (>= 4.5:1) from the theme's own status colors, each
 *   softened toward the text; washes are faint fills of that hue over a card.
 * @param {Theme} theme
 * @returns {Tokens}
 */
export function palette(theme) {
  const bgSeed = parseColor(theme?.background);
  const background0 = bgSeed ? toHex(opaque(bgSeed)) : /** @type {Color} */ ("#1e1e2e");
  /** A theme color as the opaque color it paints over `over`, or null. @param {string | undefined} v @param {string} [over] */
  const solid = (v, over = background0) => {
    const c = parseColor(v), b = parseColor(over);
    return c && b ? toHex(composite(c, b)) : null;
  };
  const fgSeed = solid(theme?.foreground) ?? /** @type {Color} */ ("#cdd6f4");
  /** @param {string} a @param {string} b @param {number} k */
  const mixHex = (a, b, k) => /** @type {Color} */ (toHex(mix(/** @type {Rgba} */ (parseColor(a)), /** @type {Rgba} */ (parseColor(b)), k)));
  const lumOf = (/** @type {string} */ c) => luminance(/** @type {Rgba} */ (parseColor(c)));
  /** A host surface is usable when it sits near the background (not a stray opaque white). @param {Color | null} c @param {number} [max] */
  const near = (c, max = 0.12) => (c && Math.abs(lumOf(c) - lumOf(background0)) <= max ? c : null);
  const dark = lumOf(background0) < lumOf(fgSeed);

  // The window: the host's popover surface when it is a quiet step off the terminal background,
  // so Fleet reads as its own object over the terminals.
  const background = near(solid(theme?.popover), 0.06) ?? mixHex(background0, fgSeed, 0.03);
  // Primary text: the host foreground, softened 6% toward the window so it is not stark, >= 7:1.
  const foreground = ensureContrast(mixHex(fgSeed, background, 0.06), background, 7, fgSeed);
  const step = (/** @type {number} */ k) => mixHex(background, foreground, k);
  const area = step(0.022);
  const card = step(0.05);
  const raised = step(0.08);
  const hover = near(solid(theme?.hover, card)) ?? step(0.09);
  const selected = near(solid(theme?.selected, background)) ?? step(0.12);
  // Status seeds: the theme's own status colors (Herdr's sidebar uses the same ones), then ANSI,
  // then fixed gentle hues. Washes are faint fills of a hue over a card.
  const seedOf = (/** @type {(string | undefined)[]} */ cands, /** @type {string} */ fallback) => /** @type {Color} */ (cands.map((c) => solid(c)).find(Boolean) ?? fallback);
  const seeds = {
    working: seedOf([theme?.working, theme?.ansi4], STATUS_FALLBACK.working),
    done: seedOf([theme?.done, theme?.ansi2], STATUS_FALLBACK.done),
    blocked: seedOf([theme?.blocked, theme?.ansi3], STATUS_FALLBACK.blocked),
    error: seedOf([theme?.ansi1, theme?.error], STATUS_FALLBACK.error),
  };
  const wash = (/** @type {string} */ c) => mixHex(card, c, dark ? 0.12 : 0.1);
  const washes = { working: wash(seeds.working), done: wash(seeds.done), blocked: wash(seeds.blocked), error: wash(seeds.error) };
  // Every surface text can sit on. A token raised on each in turn passes on all of them.
  const surfaces = [background, area, card, raised, hover, selected, ...Object.values(washes)];
  const onAll = (/** @type {string} */ c, /** @type {number} */ target) => /** @type {Color} */ (surfaces.reduce((x, s) => ensureContrast(x, s, target, foreground), c));
  const fgLum = lumOf(foreground);
  const worst = surfaces.reduce((a, b) => (Math.abs(lumOf(a) - fgLum) <= Math.abs(lumOf(b) - fgLum) ? a : b));
  const textSeed = (/** @type {string | undefined} */ v, /** @type {number} */ k) => solid(v) ?? mixHex(foreground, background, k);
  const muted = onAll(textSeed(theme?.muted, 0.3), 5.6);
  const dimRaw = onAll(textSeed(theme?.dim, 0.48), 4.5);
  // Keep a visible step between secondary and tertiary text.
  const dim = contrast(dimRaw, worst) < contrast(muted, worst) - 0.6 ? dimRaw : onAll(mixHex(muted, background, 0.3), 4.5);
  /** A mark at `target` contrast on every surface, blended from the background toward the text. */
  const mark = (/** @type {number} */ target) => onAll(background, target);
  /** A quiet decorative outline: about `target` over a card (not a WCAG mark). */
  const hairline = ensureContrast(card, card, 1.45, foreground);
  const focus = onAll(solid(theme?.ring) ?? solid(theme?.accent) ?? foreground, 3);
  // Inks: each seed softened toward the text (18% dark, 8% light), then raised to 4.5:1 everywhere.
  const ink = (/** @type {string} */ seed) => onAll(mixHex(seed, muted, dark ? 0.18 : 0.08), 4.5);
  const working = ink(seeds.working), done = ink(seeds.done), blocked = ink(seeds.blocked), error = ink(seeds.error);
  const edgeOf = (/** @type {"blocked" | "error"} */ k) => ensureContrast(mixHex(seeds[k], card, 0.25), washes[k], 3, foreground);
  // The one primary action: the host's solid pair when it reads, else ink on paper.
  const primary = solid(theme?.solid) ?? foreground;
  const primaryText = ensureContrast(solid(theme?.solid_foreground) ?? background, primary, 4.5);
  return {
    ...theme,
    background, foreground, muted, dim,
    area, card, raised, hover, selected,
    hairline, washBorder: hairline, border: mark(3.1), focus,
    line: mark(3.4), lineMuted: mark(3.2), lineDim: mark(3.05),
    working, done, blocked, error,
    workingWash: washes.working, doneWash: washes.done, blockedWash: washes.blocked, errorWash: washes.error,
    blockedEdge: edgeOf("blocked"), errorEdge: edgeOf("error"),
    primary, primaryText,
  };
}
