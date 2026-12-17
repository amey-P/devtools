// Contrast-safe palette derivation for Fleet. Pure (tested in Node): takes a host theme and
// returns readable text, border, hairline and line tokens that keep the theme's hues and
// hierarchy while meeting WCAG AA (4.5:1 text, 3:1 meaningful marks/boundaries).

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

/**
 * Derive Fleet's readable tokens from a host theme. Text tokens reach 4.5:1 on every rendered
 * surface (background, hover, and foreground-tinted card/wash/selected surfaces); boundary
 * and line tokens reach 3:1. Original theme colors are kept when they already pass.
 * @param {Theme} theme
 * @returns {Theme & { border: Color, hairline: Color, washBorder: Color, line: Color, lineMuted: Color, lineDim: Color }}
 */
export function palette(theme) {
  const hex = (/** @type {string | undefined} */ v, /** @type {Color} */ fallback) => {
    const c = parseColor(v);
    return c ? toHex(c) : fallback;
  };
  const background = hex(theme?.background, "#1e1e2e");
  const foregroundSeed = hex(theme?.foreground, "#cdd6f4");
  // Anchor foreground at >= 7:1 so muted and dim can sit below it yet above 4.5:1.
  const foreground = ensureContrast(foregroundSeed, background, 7, null);
  const hover = hex(theme?.hover, tintOver(background, foreground, 0.08));
  // Surfaces text can sit on: tinted card/wash/selected/active backgrounds and the hover fill.
  const tinted = tintOver(background, foreground, 0.08);
  // Pick whichever surface is nearer the foreground; that is the hardest for a text token.
  const fgLum = luminance(parseColor(foreground));
  const harder = (/** @type {string} */ a, /** @type {string} */ b) => {
    const ca = parseColor(a), cb = parseColor(b), cf = parseColor(foreground);
    if (!ca || !cb || !cf) return a;
    const da = Math.abs(luminance(ca) - fgLum), db = Math.abs(luminance(cb) - fgLum);
    return da < db ? a : b;
  };
  const surface = harder(tinted, hover);
  const muted = ensureContrast(hex(theme?.muted, "#7f849c"), surface, 5.5, foreground);
  const dim = ensureContrast(hex(theme?.dim, "#585b70"), surface, 4.65, foreground);
  const blocked = ensureContrast(hex(theme?.blocked, "#f38ba8"), surface, 4.6, foreground);
  /** Minimal visible mark: blend from background toward foreground until it reaches target. */
  const mark = (/** @type {number} */ target) => ensureContrast(background, surface, target, foreground);
  return {
    ...theme,
    background,
    foreground,
    muted,
    dim,
    blocked,
    hover,
    border: mark(3.6),
    hairline: mark(3.15),
    washBorder: mark(3.2),
    line: mark(3.4),
    lineMuted: mark(3.3),
    lineDim: mark(3.05),
  };
}
