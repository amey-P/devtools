// Renders a mod's recorded element tree (scripts/harness/host.mjs) as HTML and CSS, so a person can
// look at and click the real view in a browser and a headless driver can prove its interaction.
// It approximates GPUI's layout and paint; it is not Herdr's renderer.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

/** @param {any} s */
const esc = (s) => String(s).replace(/[&<>"]/g, (/** @type {string} */ c) => /** @type {any} */ ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/** @param {any} v */
const num = (v) => (typeof v === "number" ? `${v}px` : String(v));
/** @param {any} v */
const length = (v) => (typeof v === "number" ? `${v}px` : /^-?[\d.]+$/.test(String(v)) ? `${v}px` : String(v));
/** @param {any} styles @param {string} key */
const f = (styles, key) => (styles[key] ? styles[key][0] : undefined);

/** Translate one recorded style map into CSS declarations. */
/** @param {any} styles @param {string} tag */
function cssOf(styles, tag) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} k @param {any} v */
  const add = (k, v) => { if (v !== undefined && v !== "" && v !== null) out.push(`${k}:${v}`); };
  /** @param {string} k */
  const has = (k) => Object.prototype.hasOwnProperty.call(styles, k);
  if (tag === "v_flex") { add("display", "flex"); add("flex-direction", "column"); }
  else if (tag === "h_flex") { add("display", "flex"); add("flex-direction", "row"); }
  else if (tag === "v_virtual_list") { add("display", "flex"); add("flex-direction", "column"); add("position", "relative"); add("overflow", "hidden"); }
  if (has("flex")) add("display", "flex");
  if (has("flex_row")) { add("display", "flex"); add("flex-direction", "row"); }
  if (has("flex_col")) { add("display", "flex"); add("flex-direction", "column"); }
  if (has("flex_wrap")) add("flex-wrap", "wrap");
  if (has("flex_none")) add("flex", "none");
  if (has("flex_1")) { add("flex", "1 1 0%"); add("min-width", "0"); }
  if (has("flex_initial")) add("flex", "0 1 auto");
  if (has("items_center")) add("align-items", "center");
  if (has("items_start")) add("align-items", "flex-start");
  if (has("items_end")) add("align-items", "flex-end");
  if (has("items_stretch")) add("align-items", "stretch");
  if (has("items_baseline")) add("align-items", "baseline");
  if (has("justify_center")) add("justify-content", "center");
  if (has("justify_between")) add("justify-content", "space-between");
  if (has("justify_end")) add("justify-content", "flex-end");
  if (has("justify_start")) add("justify-content", "flex-start");
  if (f(styles, "gap") !== undefined) add("gap", num(f(styles, "gap")));
  for (const [k, css] of [["p", "padding"], ["px", "padding-left,right"], ["py", "padding-top,bottom"], ["pl", "padding-left"], ["pr", "padding-right"], ["pt", "padding-top"], ["pb", "padding-bottom"],
    ["mx", "margin-left,right"], ["my", "margin-top,bottom"], ["mt", "margin-top"], ["mb", "margin-bottom"], ["ml", "margin-left"], ["mr", "margin-right"]]) {
    if (f(styles, k) === undefined) continue;
    for (const side of css.split(",")) add(side, num(f(styles, k)));
  }
  for (const [k, css] of [["w", "width"], ["h", "height"], ["min_w", "min-width"], ["min_h", "min-height"], ["max_w", "max-width"], ["max_h", "max-height"]]) {
    if (f(styles, k) !== undefined) add(css, length(f(styles, k)));
  }
  if (f(styles, "size") !== undefined) { add("width", length(f(styles, "size"))); add("height", length(f(styles, "size"))); }
  if (has("w_full")) add("width", "100%");
  if (has("h_full")) add("height", "100%");
  if (has("size_full")) { add("width", "100%"); add("height", "100%"); }
  if (has("max_w_full")) add("max-width", "100%");
  if (has("max_h_full")) add("max-height", "100%");
  if (has("absolute")) add("position", "absolute");
  if (has("relative")) add("position", "relative");
  if (has("inset_0")) { add("top", "0"); add("right", "0"); add("bottom", "0"); add("left", "0"); }
  for (const [k, css] of [["left", "left"], ["right", "right"], ["top", "top"], ["bottom", "bottom"]]) {
    if (f(styles, k) !== undefined) add(css, length(f(styles, k)));
  }
  if (has("overflow_hidden")) add("overflow", "hidden");
  if (has("overflow_y_scroll")) add("overflow-y", "auto");
  if (has("overflow_y_scrollbar")) add("overflow-y", "scroll");
  if (has("overflow_x_scroll")) add("overflow-x", "auto");
  if (f(styles, "rounded") !== undefined) add("border-radius", num(f(styles, "rounded")));
  if (has("rounded_full")) add("border-radius", "9999px");
  if (has("border_1")) add("border", "1px solid currentColor");
  if (f(styles, "border") !== undefined) add("border", `${num(f(styles, "border"))} solid currentColor`);
  for (const [k, css] of [["border_t", "top"], ["border_b", "bottom"], ["border_l", "left"], ["border_r", "right"]]) {
    if (f(styles, k) === undefined) continue;
    add(`border-${css}`, `${num(f(styles, k))} solid currentColor`);
  }
  if (f(styles, "border_color") !== undefined) add("border-color", f(styles, "border_color"));
  if (has("border_dashed")) add("border-style", "dashed");
  if (f(styles, "bg") !== undefined) add("background-color", f(styles, "bg"));
  if (f(styles, "text_color") !== undefined) add("color", f(styles, "text_color"));
  if (f(styles, "text_size") !== undefined) add("font-size", num(f(styles, "text_size")));
  if (f(styles, "line_height") !== undefined) {
    const v = f(styles, "line_height");
    add("line-height", typeof v === "number" ? String(v) : v);
  }
  if (f(styles, "font_family") !== undefined) {
    const v = String(f(styles, "font_family"));
    const stack = /mono/i.test(v) ? `"${v}", ui-monospace, SFMono-Regular, Menlo, monospace` : `"${v}", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    add("font-family", stack);
  }
  if (has("font_medium")) add("font-weight", "500");
  if (has("font_semibold")) add("font-weight", "600");
  if (has("font_bold")) add("font-weight", "700");
  if (has("italic")) add("font-style", "italic");
  if (has("text_center")) add("text-align", "center");
  if (has("text_right")) add("text-align", "right");
  if (has("truncate")) { add("overflow", "hidden"); add("text-overflow", "ellipsis"); add("white-space", "nowrap"); add("min-width", "0"); }
  if (has("text_ellipsis_middle")) { add("overflow", "hidden"); add("text-overflow", "ellipsis"); add("white-space", "nowrap"); }
  if (has("whitespace_nowrap")) add("white-space", "nowrap");
  if (has("whitespace_normal")) add("white-space", "normal");
  if (has("cursor_pointer")) add("cursor", "pointer");
  if (f(styles, "opacity") !== undefined) add("opacity", String(f(styles, "opacity")));
  if (has("shadow_lg")) add("box-shadow", "0 8px 24px rgba(0,0,0,.28)");
  if (has("shadow_md")) add("box-shadow", "0 4px 12px rgba(0,0,0,.22)");
  if (has("underline")) add("text-decoration", "underline");
  return out.join(";");
}

/** @param {any} styles */
const decls = (styles) => cssOf(styles, "div");

/** The SVG path for paint_path's recorded ops. */
/** @param {any[]} ops */
function dOf(ops) {
  /** @type {string[]} */
  const parts = [];
  for (const [k, ...a] of ops) {
    if (k === "move_to") parts.push(`M${a[0]} ${a[1]}`);
    else if (k === "line_to") parts.push(`L${a[0]} ${a[1]}`);
    else if (k === "cubic_bezier_to") parts.push(`C${a[0]} ${a[1]} ${a[2]} ${a[3]} ${a[4]} ${a[5]}`);
    else if (k === "close") parts.push("Z");
  }
  return parts.join(" ");
}

/** @param {any} node @param {string} cls @param {string} attrs */
function paintPath(node, cls, attrs) {
  const [ops, color] = node.styles.new ?? [];
  const [kind, width] = Array.isArray(ops?.[0]) ? ops[0] : ["stroke", 1];
  const dash = Array.isArray(ops) ? ops.find((o) => o[0] === "dash_array") : null;
  const d = dOf(Array.isArray(ops) ? ops : []);
  const stroke = kind === "stroke" ? color : "none";
  const fill = kind === "fill" ? color : "none";
  return `<svg class="gpui ${cls} gpui-path" ${attrs} style="position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none"><path d="${esc(d)}" fill="${fill}" stroke="${stroke}" stroke-width="${width ?? 1}"${dash ? ` stroke-dasharray="${dash.slice(1).join(" ")}"` : ""} stroke-linecap="round"/></svg>`;
}

/** @param {any} node @param {any} styles @param {any} ctx */
function svgHtml(node, styles, ctx) {
  const src = node.styles.new?.[0];
  const size = f(styles, "size") ?? 16;
  const color = f(styles, "text_color");
  const file = src && join(ctx.root, String(src));
  const fallback = src && ctx.modDir && join(ctx.modDir, String(src).split("/").pop());
  const path = file && existsSync(file) ? file : fallback && existsSync(fallback) ? fallback : null;
  const body = path ? readFileSync(path, "utf8").replace(/<\?xml[^>]*>/g, "").replace(/<svg\b([^>]*)>/, (/** @type {string} */ _, /** @type {string} */ a) => `<svg${a.replace(/\s(width|height)="[^"]*"/g, "")} width="100%" height="100%">`) : "";
  return { size, color, body };
}

/** Render the whole tree. `ctx`: { root, modDir, info } */
/** @param {any} tree @param {any} ctx */
export function renderTree(tree, ctx) {
  /** @type {string[]} */
  const rules = [];
  let uid = 0;
  const next = () => "u" + (++uid);

  /** @param {any} node @param {number[]} inds @returns {{ html: string, path: number[] }} */
  function render(node, inds) {
    if (typeof node === "string") return { html: esc(node), path: inds };
    const id = next(), path = inds;
    const styles = node.styles ?? {};
    const attrs = [`data-p="${path.join(".")}"`];
    if (node.id != null) attrs.push(`data-id="${esc(node.id)}"`);
    if (Object.prototype.hasOwnProperty.call(styles, "role")) attrs.push(`role="${esc(f(styles, "role"))}"`);
    if (Object.prototype.hasOwnProperty.call(styles, "accessibility_label")) attrs.push(`aria-label="${esc(f(styles, "accessibility_label"))}"`);
    else if (node.tag === "svg" && node.styles.new?.[0]) attrs.push(`aria-hidden="true"`);
    if (Object.prototype.hasOwnProperty.call(styles, "tooltip")) attrs.push(`title="${esc(f(styles, "tooltip"))}"`);
    if (Object.prototype.hasOwnProperty.call(styles, "tab_stop")) attrs.push(`tabindex="0"`);
    const css = cssOf(styles, node.tag);
    if (css) rules.push(`.${id}{${css}}`);
    for (const state of ["hover", "focus", "active"]) {
      for (const mod of styles[state] ?? []) {
        if (mod && typeof mod === "object") {
          const d = decls(mod);
          if (d) rules.push(`.${id}:${state === "hover" ? "hover" : state === "focus" ? "focus" : "active"}{${d}}`);
        }
      }
    }
    if ((node.handlers ?? []).some((/** @type {any} */ h) => h.event === "on_click" || h.event === "on_mouse_down") && !css.includes("cursor")) rules.push(`.${id}{cursor:pointer}`);

    if (node.tag === "svg") {
      const { size, color, body } = svgHtml(node, styles, ctx);
      const style = `width:${num(size)};height:${num(size)};flex:none;display:inline-flex;${color ? `color:${color};` : ""}${css ? css + ";" : ""}`;
      return { html: `<span class="gpui ${id} gpui-svg" ${attrs.join(" ")} style="${esc(style)}">${body}</span>`, path };
    }
    if (node.tag === "path") {
      return { html: paintPath(node, id, attrs.join(" ")), path };
    }
    if (node.tag === "Input.new") {
      const state = node.styles.new?.[0];
      const value = state?.value?.() ?? "";
      const placeholder = state?.placeholder?.() ?? "";
      return { html: `<input class="gpui ${id} gpui-input" ${attrs.join(" ")} type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" spellcheck="false" autocomplete="off">`, path };
    }
    if (node.tag === "TextView.markdown") {
      const text = node.styles.new?.[1] ?? "";
      const kids = String(text).split(/\n/).map((line) => esc(line)).join("<br>");
      return { html: `<div class="gpui ${id} gpui-markdown" ${attrs.join(" ")}>${kids}</div>`, path };
    }
    if (node.tag === "Scrollbar.vertical" || node.tag === "Scrollbar.horizontal" || node.tag.startsWith("scrollbar")) {
      return { html: `<div class="gpui ${id} gpui-scrollbar" style="pointer-events:none" ${attrs.join(" ")}></div>`, path };
    }
    if (node.tag === "Popup.new" || node.tag === "HoverCard.new") {
      const kids = (node.kids ?? []).map((/** @type {any} */ k, /** @type {number} */ i) => render(k, [...path, i])).map((/** @type {{ html: string }} */ r) => r.html);
      const anchorRaw = f(styles, "anchor");
      const anchor = typeof anchorRaw === "string" ? anchorRaw : "bottom_left";
      const kind = node.tag === "HoverCard.new" ? "hovercard" : "popup";
      const pos = anchor.includes("top_right") ? "right:0;top:100%" : anchor.includes("top_left") ? "left:0;top:100%"
        : anchor.includes("left_center") ? "left:100%;top:50%;transform:translateY(-50%)" : anchor.includes("right_center") ? "right:100%;top:50%;transform:translateY(-50%)" : "left:0;top:100%";
      if (kind === "hovercard" && kids.length > 1) {
        return { html: `<span class="gpui ${id} gpui-hovercard" ${attrs.join(" ")}>${kids[0]}<span class="gpui-hovercard-content" style="position:absolute;${pos};z-index:40">${kids.slice(1).join("")}</span></span>`, path };
      }
      if (kind === "popup" && kids.length > 1) {
        return { html: `<span class="gpui ${id} gpui-popup" ${attrs.join(" ")}>${kids[0]}<span class="gpui-popup-content" style="position:absolute;${pos};z-index:50">${kids.slice(1).join("")}</span></span>`, path };
      }
      return { html: `<span class="gpui ${id} gpui-${kind}" ${attrs.join(" ")}>${kids.join("")}</span>`, path };
    }

    // Normal element: count only element children for paths, matching host pathNode().
    let ei = 0;
    const kids = (node.kids ?? []).map((/** @type {any} */ k) => {
      if (typeof k === "string") return esc(k);
      const out = render(k, [...path, ei++]);
      return out.html;
    }).join("");
    const tag = node.tag === "Input.new" ? "span" : "div";
    return { html: `<${tag} class="gpui ${id}" ${attrs.join(" ")}>${kids}</${tag}>`, path };
  }

  const { html } = render(tree, []);
  return { html, css: rules.join("\n") };
}

export const PREVIEW_CSS = `
*,*::before,*::after{box-sizing:border-box}
html,body{margin:0;padding:0;height:100%}
body{background:#0d0d0f;color:#ddd;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:13px;line-height:1.35}
.gpui{display:block;position:relative;min-width:0}
.gpui[role="button"]{user-select:none}
.gpui-input{border:0;outline:0;background:transparent;color:inherit;font:inherit;width:100%;height:100%;min-width:0;padding:0}
.gpui-input::placeholder{color:inherit;opacity:.55}
.gpui-markdown{white-space:normal;word-break:break-word}
.gpui-hovercard{display:inline-flex;position:relative}
.gpui-hovercard-content{display:none}
.gpui-hovercard:hover>.gpui-hovercard-content{display:block}
.gpui-popup{display:inline-flex;position:relative}
.gpui-svg svg{display:block;flex:none}
.gpui-path{z-index:1}
.gpui-scrollbar{pointer-events:none}
.gpui{scrollbar-width:thin;scrollbar-color:rgba(128,128,128,.5) transparent}
.gpui::-webkit-scrollbar{width:7px;height:7px}
.gpui::-webkit-scrollbar-track{background:transparent}
.gpui::-webkit-scrollbar-thumb{background:rgba(128,128,128,.45);border-radius:4px}
.gpui::-webkit-scrollbar-corner{background:transparent}
`;
