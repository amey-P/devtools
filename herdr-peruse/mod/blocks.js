// Splits a markdown plan into annotatable blocks.
//   splitBlocks(text) -> [{ kind, src, line, level }]
// Kinds: heading, item (one list item, any depth, with its continuation lines), code, table,
//        quote, rule, para, choice. `level`: list nesting depth (0 for everything else).
// A choice is a fence with the info string `choice` (or `choice multi`): a question the reader answers by picking.
//   ```choice
//   Which storage backend?
//   - Postgres: durable, needs a server
//   - SQLite: zero setup
//   ```
// It carries {question, options: [{label, description}], multi}.
/** @import { Block, BlockKind } from "./types.js" */

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}#{1,6}(\s|$)/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+/;
const RULE = /^ {0,3}([-*_])(\s*\1){2,}\s*$/;
const TABLE = /^\s*\|/;
const QUOTE = /^ {0,3}>/;
/** A line that starts like none of the above, as most do: one test instead of six, since Herdr also stops a load that takes
 *  too long. */
const WORDS = /^\s*[^\s\d#>|`~*+_-]/;

/** Splits a markdown plan into annotatable blocks (skipping front matter).
 *  @param {string} text @returns {Block[]} */
export function splitBlocks(text) {
  const lines = (text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text).split("\n");
  /** @type {Block[]} */
  const out = [];
  let i = 0;
  // Front matter is not part of the plan's prose.
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end > 0) i = end + 1;
  }
  /** @param {BlockKind} kind @param {number} from @param {number} to @param {number} [level] */
  const push = (kind, from, to, level = 0) => {
    const src = lines.slice(from, to).join("\n").trimEnd();
    if (src.trim()) out.push({ kind, src, line: from, level });
  };
  /** The paragraph that starts at line `from`: where it ends. @param {number} from */
  const para = (from) => {
    let j = from + 1;
    while (j < lines.length && lines[j].trim() && (WORDS.test(lines[j]) || (!FENCE.test(lines[j]) && !HEADING.test(lines[j]) &&
      !ITEM.test(lines[j]) && !TABLE.test(lines[j]) && !QUOTE.test(lines[j]) && !RULE.test(lines[j])))) j++;
    push("para", from, j);
    return j;
  };
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    if (WORDS.test(l)) { i = para(i); continue; }
    const fence = FENCE.exec(l);
    if (fence) {
      const mark = fence[1];
      let j = i + 1;
      while (j < lines.length && !lines[j].trimStart().startsWith(mark)) j++;
      const info = l.trim().slice(mark.length).trim().toLowerCase().split(/\s+/);
      const choice = info[0] === "choice" ? parseChoice(lines.slice(i + 1, j), info.includes("multi")) : null;
      if (choice) out.push({ kind: "choice", src: lines.slice(i, Math.min(j + 1, lines.length)).join("\n"), line: i, level: 0, ...choice });
      else push("code", i, Math.min(j + 1, lines.length));
      i = j + 1;
      continue;
    }
    if (HEADING.test(l)) { push("heading", i, i + 1); i++; continue; }
    if (RULE.test(l)) { push("rule", i, i + 1); i++; continue; }
    if (TABLE.test(l)) {
      let j = i + 1;
      while (j < lines.length && TABLE.test(lines[j])) j++;
      push("table", i, j); i = j; continue;
    }
    if (QUOTE.test(l)) {
      let j = i + 1;
      while (j < lines.length && QUOTE.test(lines[j])) j++;
      push("quote", i, j); i = j; continue;
    }
    const item = ITEM.exec(l);
    if (item) {
      const indent = item[1].replace(/\t/g, "    ").length;
      let j = i + 1;
      // Continuation: lines indented past the marker (fences inside too), or lazy paragraph lines.
      while (j < lines.length) {
        const n = lines[j];
        if (!n.trim()) {
          let k = j + 1;
          while (k < lines.length && !lines[k].trim()) k++;
          if (k < lines.length && leading(lines[k]) > indent && !ITEM.test(lines[k])) { j = k; continue; }
          break;
        }
        if (ITEM.test(n)) break;
        if (leading(n) > indent) {
          const f = FENCE.exec(n.trimStart());
          if (f) { j++; while (j < lines.length && !lines[j].trimStart().startsWith(f[1])) j++; }
          j++;
          continue;
        }
        if (HEADING.test(n) || FENCE.test(n) || TABLE.test(n) || QUOTE.test(n) || RULE.test(n)) break;
        j++;
      }
      const level = Math.floor(indent / 2);
      const src = lines.slice(i, j).map((x) => x.slice(Math.min(indent, leading(x)))).join("\n").replace(/\s+$/, "");
      out.push({ kind: "item", src, line: i, level });
      i = j;
      continue;
    }
    i = para(i);
  }
  return out;
}

/** A choice fence's body: question lines, then `- label: description` options. Null without a question and an option.
 *  @param {string[]} body @param {boolean} multi
 *  @returns {{ question: string; options: { label: string; description?: string }[]; multi: boolean } | null} */
function parseChoice(body, multi) {
  /** @type {string[]} */
  const q = [];
  /** @type {{ label: string; description?: string }[]} */
  const options = [];
  for (const raw of body) {
    const l = raw.trim();
    if (!l) continue;
    const m = /^(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/.exec(l);
    if (m) {
      const t = m[1].replace(/^\*\*(.+?)\*\*/, "$1");
      const k = t.search(/:\s|\s[—–-]\s/);
      options.push(k > 0 ? { label: t.slice(0, k).trim(), description: t.slice(k).replace(/^(:|\s[—–-])\s*/, "").trim() } : { label: t.trim() });
    } else if (!options.length) q.push(l.replace(/^#+\s*/, ""));
  }
  return q.length && options.length ? { question: q.join(" "), options, multi } : null;
}

/** Indentation of `s` in spaces (tabs count as 4).
 *  @param {string} s @returns {number} */
const leading = (s) => s.replace(/\t/g, "    ").length - s.replace(/\t/g, "    ").trimStart().length;

/** Plain text of a block, for quotes and labels.
 *  @param {string} src @returns {string} */
export function plain(src) {
  if (/^\s*</.test(src)) return htmlText(src);
  const md = src
    .replace(/^ {0,3}#{1,6}\s+/, "")
    .replace(/^(\s*)([-*+]|\d{1,9}[.)])\s+(\[[ xX]\]\s+)?/, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .trim();
  return /<\/?[a-z][\w-]*(\s[^>]*)?>/i.test(md) ? htmlText(md) : md;
}

// ---- HTML ---------------------------------------------------------------------------------------------------
// splitHtmlBlocks(html) -> the same Block shape, for .html files. `src` is the element's own source (so quotes are
// greppable and re-anchor like markdown); `html` is what to draw when that differs (a lone <li> inside its list).
// Head, script, style, template and comments are blanked (kept as whitespace, so offsets and lines stay true).
// Wrappers (div, section, article, …) open up into their children. A choice is <pre class="choice"> (or
// data-choice; "multi" in either for several picks) holding the same text as a ```choice fence.

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const WRAPPER = new Set(["html", "body", "main", "div", "section", "article", "header", "footer", "nav", "aside", "figure", "details", "form", "center", "hgroup", "search"]);
const LISTS = new Set(["ul", "ol", "menu"]);
const BLOCKISH = new Set([...WRAPPER, ...LISTS, "p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "table", "blockquote", "hr", "li", "dl", "figcaption", "summary", "address", "fieldset"]);

/** @typedef {{ tag: string; attrs: string; start: number; end: number; inStart: number; inEnd: number; kids: HNode[] }} HElem */
/** @typedef {HElem | { tag: "#text"; start: number; end: number }} HNode */

/** The last index in `a` where `f` holds, or -1. @template T @param {T[]} a @param {(x: T) => boolean} f */
const lastIndex = (a, f) => { for (let i = a.length - 1; i >= 0; i--) if (f(a[i])) return i; return -1; };
/** Blanks a match, keeping its newlines. @param {string} m @returns {string} */
const blank = (m) => m.replace(/[^\n]/g, " ");

/** A forgiving element tree over `s` (offsets into `s`). @param {string} s @returns {HElem} */
function parseHtml(s) {
  /** @type {HElem} */
  const root = { tag: "#root", attrs: "", start: 0, end: s.length, inStart: 0, inEnd: s.length, kids: [] };
  /** @type {HElem[]} */
  const stack = [root];
  const top = () => stack[stack.length - 1];
  /** @param {number} at */
  const closeTop = (at) => { const e = /** @type {HElem} */ (stack.pop()); e.inEnd = at; e.end = at; };
  /** @param {number} a @param {number} b */
  const text = (a, b) => { if (b > a && s.slice(a, b).trim()) top().kids.push({ tag: "#text", start: a, end: b }); };
  const TAG = /<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
  let last = 0;
  for (let m; (m = TAG.exec(s));) {
    text(last, m.index);
    last = TAG.lastIndex;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const k = lastIndex(stack, (e) => e.tag === tag);
      if (k <= 0) continue; // a stray close tag
      while (stack.length > k + 1) closeTop(m.index);
      const e = /** @type {HElem} */ (stack.pop());
      e.inEnd = m.index; e.end = last;
      continue;
    }
    // Implied ends: a <p> ends at the next block; an <li> at the next <li>; a cell or row at the next one.
    if (BLOCKISH.has(tag)) while (top().tag === "p") closeTop(m.index);
    if (tag === "li") { const k = lastIndex(stack, (e) => e.tag === "li" || LISTS.has(e.tag)); if (k > 0 && stack[k].tag === "li") while (stack.length > k) closeTop(m.index); }
    if (tag === "tr" || tag === "td" || tag === "th") { const k = lastIndex(stack, (e) => e.tag === tag || e.tag === "table"); if (k > 0 && stack[k].tag === tag) while (stack.length > k) closeTop(m.index); }
    /** @type {HElem} */
    const e = { tag, attrs: m[3], start: m.index, end: last, inStart: last, inEnd: last, kids: [] };
    top().kids.push(e);
    if (!VOID.has(tag) && !/\/\s*$/.test(m[3])) stack.push(e);
  }
  text(last, s.length);
  while (stack.length > 1) closeTop(s.length);
  return root;
}

/** Text of HTML: tags dropped, entities decoded, whitespace collapsed. @param {string} s @returns {string} */
function htmlText(s) {
  return decode(s.replace(/<br\s*\/?>|<\/(p|li|tr|h[1-6]|div|pre|blockquote|dt|dd)\s*>/gi, "\n").replace(/<\/t[dh]\s*>/gi, " ").replace(/<[^>]*>/g, "")).replace(/[ \t\r\f\v]+/g, " ").replace(/ *\n */g, "\n").trim();
}
/** @param {string} s @returns {string} */
const decode = (s) => s.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|#39);/gi, (_, e) => {
  const l = e.toLowerCase();
  if (l[0] === "#") { const n = l[1] === "x" ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10); try { return String.fromCodePoint(n); } catch { return ""; } }
  return /** @type {Record<string, string>} */ ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " })[l] ?? "";
});

/** Splits an HTML document into annotatable blocks. @param {string} html @returns {Block[]} */
export function splitHtmlBlocks(html) {
  const s = html.replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/<!doctype[^>]*>/gi, blank)
    .replace(/<(script|style|head|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, blank);
  /** @type {Block[]} */
  const out = [];
  /** @param {number} at */
  const lineOf = (at) => { let n = 0; for (let i = s.indexOf("\n"); i >= 0 && i < at; i = s.indexOf("\n", i + 1)) n++; return n; };
  /** @param {import("./types.js").BlockKind} kind @param {number} a @param {number} b @param {Partial<Block>} [extra] */
  const push = (kind, a, b, extra = {}) => {
    const src = s.slice(a, b).trim();
    if (src && (kind === "rule" || htmlText(src) || /<img\b/i.test(src))) out.push({ kind, src, line: lineOf(a + s.slice(a, b).search(/\S/)), level: 0, ...extra });
  };
  /** @param {HNode[]} kids @param {number} level */
  const walk = (kids, level) => {
    /** @type {HNode[]} */
    let run = []; // loose text and inline elements, gathered into one paragraph
    const flush = () => { if (run.length) push("para", run[0].start, run[run.length - 1].end); run = []; };
    for (const n of kids) {
      const t = n.tag;
      if (t === "#text" || !("kids" in n) || !BLOCKISH.has(t)) { run.push(n); continue; }
      flush();
      if (/^h[1-6]$/.test(t)) push("heading", n.start, n.end);
      else if (t === "p" || t === "dl" || t === "address" || t === "figcaption" || t === "summary" || t === "fieldset") push("para", n.start, n.end);
      else if (t === "hr") push("rule", n.start, n.end);
      else if (t === "table") push("table", n.start, n.end);
      else if (t === "blockquote") push("quote", n.start, n.end);
      else if (t === "pre") {
        const cls = /\b(?:class|data-choice)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i.exec(n.attrs)?.[1] ?? "";
        const isChoice = /\bdata-choice\b/i.test(n.attrs) || /\bchoice\b/i.test(cls);
        const choice = isChoice ? parseChoice(htmlText(s.slice(n.inStart, n.inEnd)).split("\n"), /\bmulti\b/i.test(cls)) : null;
        if (choice) out.push({ kind: "choice", src: s.slice(n.start, n.end), line: lineOf(n.start), level: 0, ...choice });
        else {
          // Drawn as a markdown fence: TextView.html shows <pre> like inline code.
          const lang = /\blang(?:uage)?-([\w+-]+)/i.exec(s.slice(n.start, n.inEnd))?.[1] ?? "";
          const code = decode(s.slice(n.inStart, n.inEnd).replace(/<[^>]*>/g, "")).replace(/^\n/, "").replace(/\s+$/, "");
          const ticks = /```/.test(code) ? "````" : "```";
          push("code", n.start, n.end, { markdown: `${ticks}${lang}\n${code}\n${ticks}` });
        }
      } else if (LISTS.has(t)) list(n, level);
      else if (t === "li") list({ ...n, tag: "ul", kids: [n] }, level);
      else walk(n.kids, level); // a wrapper
    }
    flush();
  };
  /** Each <li> is an item; a nested list inside one is walked a level deeper. @param {HElem} n @param {number} level */
  const list = (n, level) => {
    const ordered = n.tag === "ol";
    let num = Number(/\bstart\s*=\s*["']?(\d+)/i.exec(n.attrs)?.[1] ?? 1);
    for (const li of n.kids) {
      if (!("kids" in li) || li.tag !== "li") { if ("kids" in li && LISTS.has(li.tag)) list(li, level + 1); continue; }
      const nested = li.kids.filter((k) => "kids" in k && (LISTS.has(k.tag) || (BLOCKISH.has(k.tag) && k.tag !== "p")));
      const cut = nested.length ? nested[0].start : li.end;
      const src = s.slice(li.start, cut).trim();
      const inner = s.slice(li.inStart, Math.min(cut, li.inEnd)).trim();
      // TextView.html ignores <ol start>, so an ordered item carries its own number.
      const wrap = ordered ? `<p>${num}.&nbsp; ${inner}</p>` : `<ul><li>${inner}</li></ul>`;
      if (htmlText(inner)) out.push({ kind: "item", src, line: lineOf(li.start), level, html: wrap });
      num++;
      for (const k of nested) {
        if (!("kids" in k)) continue;
        if (LISTS.has(k.tag)) list(k, level + 1); else walk([k], level + 1);
      }
    }
  };
  const root = parseHtml(s);
  walk(root.kids, 0);
  return out;
}
