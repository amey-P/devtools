// What a code block's text is and which colours it takes: fences, language names and the code themes. No herdr or gpui
// imports, so Node tests it; code.js draws.
/** @import { Theme } from "./types"
 *  @import { Color } from "gpui-kit" */

/** Names Herdr's editor doesn't colour, or colours under another one. TypeScript has no grammar of its own there, so it
 *  takes JavaScript's. @type {Record<string, string>} */
export const ALIASES = { jsx: "javascript", ts: "javascript", tsx: "javascript", typescript: "javascript", mjs: "javascript",
  cjs: "javascript", mts: "javascript", cts: "javascript", shell: "bash", yml: "yaml", md: "markdown", patch: "diff" };

/** A fence taken apart: its language as written (lowercase, "" for none) and the text inside it, without the fence's own
 *  indent. An unclosed fence runs to the end.
 *  @param {string} src @returns {{ lang: string, code: string }} */
export function fence(src) {
  const lines = src.split("\n");
  const open = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(lines[0]);
  if (!open) return { lang: "", code: src };
  const [, indent, mark, info] = open;
  const body = lines.slice(1);
  if (body.at(-1)?.trimStart().startsWith(mark)) body.pop();
  const strip = new RegExp(`^ {0,${indent.length}}`);
  return { lang: info.trim().split(/[\s{,]+/)[0].toLowerCase(), code: body.map((l) => l.replace(strip, "")).join("\n") };
}

/** What each diff line does: "add", "remove", "hunk", "file" (the ---/+++ and index headers) or "" for context. `---`
 *  is a header only with `+++` under it: otherwise it is a removed `-- comment`.
 *  @param {string[]} lines @returns {("add" | "remove" | "hunk" | "file" | "")[]} */
export function diffKinds(lines) {
  const from = (/** @type {number} */ i) => /^---( |$)/.test(lines[i] ?? "") && /^\+\+\+( |$)/.test(lines[i + 1] ?? "");
  return lines.map((line, i) => {
    if (from(i) || from(i - 1) || /^(diff|index) /.test(line)) return "file";
    if (line.startsWith("@@")) return "hunk";
    return line.startsWith("+") ? "add" : line.startsWith("-") ? "remove" : "";
  });
}

/** A diff fence as TextView draws it: without its language (the block has its own label), with where each added and
 *  removed line is. `map`: an offset into `src`, as one into `text`.
 *  @param {string} src */
export function diffSource(src) {
  const lines = src.split("\n");
  const first = /^ {0,3}(`{3,}|~{3,})/.exec(lines[0])?.[0] ?? lines[0];
  const cut = lines[0].length - first.length;
  const closed = lines.length > 1 && lines.at(-1)?.trimStart().startsWith(first.trimStart());
  const body = lines.slice(1, closed ? -1 : undefined);
  /** @type {{ kind: "add" | "remove", start: number, end: number }[]} */
  const marks = [];
  let at = first.length + 1;
  diffKinds(body).forEach((kind, i) => {
    if (kind === "add" || kind === "remove") marks.push({ kind, start: at, end: at + body[i].length });
    at += body[i].length + 1;
  });
  return { text: [first, ...lines.slice(1)].join("\n"), marks, map: (/** @type {number} */ x) => Math.max(0, x - cut) };
}

/** Herdr's editor places lines this far apart at `size` px, and doesn't size itself to them.
 *  @param {number} size */
export const linePitch = (size) => Math.round(size * 1.618);

/** Per theme, light then dark: keyword, string, comment, function, type, number.
 *  @type {Record<string, [string[], string[]]>} */
const PALETTES = {
  github: [["#cf222e", "#0a3069", "#6e7781", "#8250df", "#953800", "#0550ae"], ["#ff7b72", "#a5d6ff", "#8b949e", "#d2a8ff", "#ffa657", "#79c0ff"]],
  one: [["#a626a4", "#50a14f", "#a0a1a7", "#4078f2", "#c18401", "#986801"], ["#c678dd", "#98c379", "#7f848e", "#61afef", "#e5c07b", "#d19a66"]],
  catppuccin: [["#8839ef", "#40a02b", "#8c8fa1", "#1e66f5", "#df8e1d", "#fe640b"], ["#cba6f7", "#a6e3a1", "#7f849c", "#89b4fa", "#f9e2af", "#fab387"]],
};

/** The editor's `syntax` for a code theme. "herdr" and "grey" are made from Herdr's own theme, so they follow it by
 *  themselves; the others have a light and a dark set.
 *  @param {string} name @param {Theme} t @param {boolean} dark @returns {Record<string, Color>} */
export function syntaxFor(name, t, dark) {
  const fg = t.foreground, soft = t.muted, faint = t.dim;
  const [keyword, string, comment, fn, type, number] = /** @type {Color[]} */ (PALETTES[name]?.[dark ? 1 : 0]
    ?? (name === "grey" ? [fg, soft, faint, fg, soft, soft] : [t.ansi5, t.ansi2, t.dim, t.ansi4, t.ansi3, t.ansi1]));
  const plain = name === "grey" || PALETTES[name];
  return { keyword, string, comment, function: fn, type, number, constant: number, boolean: number,
    variable: fg, punctuation: soft, operator: plain ? soft : t.muted, "string.escape": number };
}
