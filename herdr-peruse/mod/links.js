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
