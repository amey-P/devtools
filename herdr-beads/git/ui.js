// Small drawing helpers shared by the full view (main.js) and the sidebar section (sidebar.js).

/** @import { Theme } from "./types" */
/** @import { Color } from "gpui-kit" */

/** @type {(name: string) => string} */
export const ICON = (name) => `mods/git/${name}.svg`;

// Git is installed independently. Keep the same neutral roles and contrast
// floors as Fleet, with a small pair of opaque ramps checked in roles.test.mjs.
/** @param {Color} c */
function luminance(c) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const v = parseInt(c.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}

/** @param {Theme} host @returns {Theme} */
export function roles(host) {
  const light = luminance(host.background ?? "#181818") > 0.18;
  /** @type {Theme} */
  const t = light ? {
    background: "#fafafa", chrome: "#f5f5f5", surface: "#ffffff", raised: "#ededed",
    border: "#cdcdcd", hover: "#e9e9e9", selected: "#dedede", foreground: "#202020",
    muted: "#494949", dim: "#5d5d5d", lane: "#787878", accent: "#3459af",
    error: "#a12331", added: "#176438", blocked: "#794700",
  } : {
    background: "#181818", chrome: "#1c1c1c", surface: "#212121", raised: "#292929",
    border: "#414141", hover: "#303030", selected: "#383838", foreground: "#eeeeee",
    muted: "#cacaca", dim: "#ababab", lane: "#878787", accent: "#96baff",
    error: "#ff9999", added: "#87d9a3", blocked: "#f2c16f",
  };
  const focus = host.ring ?? host.accent;
  if (typeof focus === "string" && /^#[0-9a-f]{6}$/i.test(focus)) {
    const ratio = (luminance(focus) + 0.05) / (luminance(t.selected) + 0.05);
    if (light ? ratio <= 1 / 3 : ratio >= 3) t.accent = focus;
  }
  return t;
}

/** @param {number} sec @returns {string} */
export function ago(sec) {
  const d = Date.now() / 1000 - sec;
  if (d < 60) return "now";
  if (d < 3600) return `${Math.floor(d / 60)}m`;
  if (d < 86400) return `${Math.floor(d / 3600)}h`;
  if (d < 86400 * 30) return `${Math.floor(d / 86400)}d`;
  if (d < 86400 * 365) return `${Math.floor(d / (86400 * 30))}mo`;
  return `${Math.floor(d / (86400 * 365))}y`;
}

/** A count in at most four characters: 999, 1.2k, 12k, 1.2m. @param {number} n @returns {string} */
export function compact(n) {
  const a = Math.abs(n);
  if (a < 1000) return String(n);
  /** @param {number} v @param {string} u */
  const f = (v, u) => (v < 10 ? (Math.floor(v * 10) / 10).toString() : String(Math.floor(v))) + u;
  return (n < 0 ? "-" : "") + (a < 1e6 ? f(a / 1e3, "k") : f(a / 1e6, "m"));
}

/** @param {number} n @param {string} word @returns {string} */
export const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
