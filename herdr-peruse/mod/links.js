// Terminal link clicks → peruse file views: which paths qualify, plus the per-file draft folder.
// Pure (no "herdr" import) so node --test can load it.

/** @param {string} s @returns {string} */
export const safe = (s) => String(s).replace(/[^\w.-]/g, "_");

/** @param {string} path @returns {boolean} */
export const isMarkdownPath = (path) => /\.(md|markdown|mdx)$/i.test(path);

/** FNV-1a 32-bit over the UTF-8 bytes of `s`, as 8 lowercase hex digits.
 *  @param {string} s @returns {string} */
export function fnv1a32(s) {
  let h = 0x811c9dc5;
  const bytes = unescape(encodeURIComponent(s)); // UTF-8, one char per byte
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes.charCodeAt(i), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

/** Draft folder of a person-opened file view: one per absolute path.
 *  @param {string} appHome @param {string} file @returns {string} */
export const fileDraftDir = (appHome, file) =>
  `${appHome}/data/peruse/file-${safe(file.split(/[\\/]/).pop() ?? "")}-${fnv1a32(file)}`;

/** @param {{ link: { kind: string, path?: string | null } }} click
 *  @param {{ exists: (p: string) => Promise<boolean>, open: (p: string) => void | Promise<void> }} deps
 *  @returns {Promise<"handled" | "pass">} */
export async function decideLink(click, deps) {
  const path = click.link.kind === "file" ? click.link.path : null;
  if (!path || !isMarkdownPath(path)) return "pass";
  try {
    if (!(await deps.exists(path))) return "pass";
    await deps.open(path);
    return "handled";
  } catch { return "pass"; }
}

/** `/a/b/../c` → `/a/c` (absolute POSIX paths). @param {string} p @returns {string} */
function normalize(p) {
  /** @type {string[]} */
  const out = [];
  for (const seg of p.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return "/" + out.join("/");
}

/** @param {string} s @returns {string} */
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

/** Where a link inside a peruse document goes. `url` is what a TextView's on_link_click reports.
 *  doc: a local markdown file to hop to · open: an external URL, or a local non-markdown file (absolute path) ·
 *  anchor: a same-page #x · null: can't be resolved.
 *  @param {string} url @param {string | null} baseFile @param {string | null} cwd
 *  @returns {{ kind: "doc", path: string } | { kind: "open", target: string } | { kind: "anchor" } | null} */
export function resolveDocLink(url, baseFile, cwd) {
  if (typeof url !== "string" || !url) return null;
  if (url.startsWith("#")) return { kind: "anchor" };
  /** @type {string} */
  let path;
  if (/^file:\/\//i.test(url)) {
    path = decode(url.replace(/^file:\/\/[^/]*/i, "").replace(/[?#].*$/s, ""));
  } else if (/^[a-z][a-z0-9+.-]*:/i.test(url)) {
    return { kind: "open", target: url };
  } else {
    const rel = decode(url.replace(/[?#].*$/s, ""));
    if (!rel) return null;
    if (rel.startsWith("/")) path = rel;
    else {
      const dir = baseFile ? baseFile.replace(/[\\/][^\\/]*$/, "") || "/" : cwd;
      if (!dir) return null;
      path = `${dir}/${rel}`;
    }
  }
  if (!path.startsWith("/")) return null;
  path = normalize(path);
  return isMarkdownPath(path) ? { kind: "doc", path } : { kind: "open", target: path };
}

/** The Back stack of a peruse view that followed links. A push at the cap replaces the top entry.
 *  @template T @param {number} [cap]
 *  @returns {{ push: (e: T) => void, pop: () => T | null, top: () => T | null, readonly depth: number, clear: () => void }} */
export function hopStack(cap = 20) {
  /** @type {T[]} */
  const a = [];
  return {
    push(e) { if (a.length >= cap) a[a.length - 1] = e; else a.push(e); },
    pop() { return a.length ? /** @type {T} */ (a.pop()) : null; },
    top() { return a.length ? a[a.length - 1] : null; },
    get depth() { return a.length; },
    clear() { a.length = 0; },
  };
}
