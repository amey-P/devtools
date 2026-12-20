// draw.mjs: how big a box must be for its text. Measures with a canvas, so it needs a browser.

export const FONT = {
  title: "600 12px ui-sans-serif, system-ui, -apple-system, sans-serif",
  sub: "10px ui-sans-serif, system-ui, -apple-system, sans-serif",
  head: "600 12px ui-sans-serif, system-ui, -apple-system, sans-serif",
};
export const LEAF_H = 38;
const PAD_X = 12;

const ctx = document.createElement("canvas").getContext("2d");
const cache = new Map();
export function measure(text, font) {
  const k = `${font}|${text}`;
  if (!cache.has(k)) { ctx.font = font; cache.set(k, ctx.measureText(text ?? "").width); }
  return cache.get(k);
}

/** Leaf size for ELK: title on one line, sub below it. */
export const leafSize = (inf) => ({
  width: Math.ceil(Math.max(measure(inf.title, FONT.title), measure(inf.sub ?? "", FONT.sub), 40) + 2 * PAD_X),
  height: inf.sub ? LEAF_H : 26,
});

/** Narrowest a container may be so its header (title, then sub) fits. */
export const headerWidth = (inf) => Math.ceil(measure(inf.title, FONT.head) + (inf.sub ? measure(inf.sub, FONT.sub) + 16 : 0) + 2 * PAD_X);
