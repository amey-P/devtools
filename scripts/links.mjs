// The `links` install target: symlink this repo's agent configs (agents/) into the
// places each coding agent reads them from, so edits in the repo apply at once.
// Unlike Herdr mods these load fine through a symlink.
//
//   node install.mjs install links     create or re-point the links (an existing real file or
//                                      folder is moved to ~/.local/state/agentctl/backup/ first:
//                                      a .bak beside it would still be loaded by pi or as a skill)
//   node install.mjs status links      which links are in place
//   node install.mjs uninstall links   remove the links (backups are left for you)
//
// hc role templates: every agents/herdr-templates/<name>.md is linked to
// ~/.config/herdr-core/templates/<name>.md. Editing one applies at once; adding, renaming or
// removing one needs `install links` again, which also removes links into that folder whose
// source is gone (status shows them as dangling). Real files and links pointing elsewhere are
// never touched.
//
// Windows: folders become junctions (no admin needed); files need Developer Mode for a
// symlink, so they're copied instead, with a warning.
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, symlinkSync, unlinkSync,
} from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = dirname(dirname(fileURLToPath(import.meta.url)));
const H = homedir();
const WIN = platform() === "win32";
const BACKUP = join(H, ".local", "state", "agentctl", "backup");

/** repo source → where the agent looks for it. @type {{ src: string, dst: string }[]} */
export const LINKS = [
  { src: "agents/claude/statusline.sh", dst: join(H, ".claude", "statusline.sh") },
  { src: "agents/pi/extensions/powerline-statusline", dst: join(H, ".pi", "agent", "extensions", "powerline-statusline") },
  // the default instructions: one file, both agents
  { src: "agents/AGENTS.md", dst: join(H, ".pi", "agent", "AGENTS.md") },
  { src: "agents/AGENTS.md", dst: join(H, ".claude", "CLAUDE.md") },
  { src: "agents/skills/explainer", dst: join(H, ".agents", "skills", "explainer") },
  { src: "agents/skills/git", dst: join(H, ".agents", "skills", "git") },
  { src: "agents/skills/andragogy", dst: join(H, ".agents", "skills", "andragogy") },
  { src: "agents/skills/andragogy", dst: join(H, ".claude", "skills", "andragogy") },
];

/** @param {string} p */
const lstat = (p) => { try { return lstatSync(p); } catch { return null; } };

const TEMPLATES_SRC = "agents/herdr-templates";
export const TEMPLATES_DST = join(H, ".config", "herdr-core", "templates");

/**
 * The hc role templates in the repo, as links. A file whose frontmatter `name` differs from
 * its filename is skipped: hc would list it under the other name.
 * @param {(s: string) => void} [warn]
 * @returns {{ src: string, dst: string }[]}
 */
export function templateLinks(warn) {
  const dir = join(REPO, TEMPLATES_SRC);
  if (!existsSync(dir)) return [];
  /** @type {{ src: string, dst: string }[]} */
  const out = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".md")).sort()) {
    if (!lstatSync(join(dir, f)).isFile()) continue;
    const base = f.slice(0, -3);
    const name = /^---\r?\n(?:.*\r?\n)*?name:\s*(.+?)\s*\r?\n/.exec(readFileSync(join(dir, f), "utf8"))?.[1];
    if (name !== base) { warn?.(`  ${TEMPLATES_SRC}/${f}: frontmatter name '${name ?? "(none)"}' must be '${base}'; skipped`); continue; }
    out.push({ src: `${TEMPLATES_SRC}/${f}`, dst: join(TEMPLATES_DST, f) });
  }
  return out;
}

/** @param {(s: string) => void} [warn] */
const allLinks = (warn) => [...LINKS, ...templateLinks(warn)];

/**
 * Links in the templates folder that this checkout made but no longer has a template for
 * (deleted or renamed in the repo). Only links resolving into this checkout's template folder count.
 * @returns {string[]}
 */
function staleTemplateLinks() {
  if (!existsSync(TEMPLATES_DST)) return [];
  const srcDir = resolve(REPO, TEMPLATES_SRC);
  const want = new Set(templateLinks().map((l) => l.dst));
  return readdirSync(TEMPLATES_DST).map((n) => join(TEMPLATES_DST, n)).filter((p) => {
    if (want.has(p) || !lstat(p)?.isSymbolicLink()) return false;
    return dirname(resolve(TEMPLATES_DST, readlinkSync(p))) === srcDir;
  });
}

/** @param {{ src: string, dst: string }} l @returns {"current" | "missing" | "elsewhere" | "real"} */
export function linkState({ src, dst }) {
  const st = lstat(dst);
  if (!st) return "missing";
  if (!st.isSymbolicLink()) return "real";
  return resolve(dirname(dst), readlinkSync(dst)) === resolve(REPO, src) ? "current" : "elsewhere";
}

/** @param {string} dst */
function moveAside(dst) {
  let bak = join(BACKUP, relative(H, dst));
  if (lstat(bak)) bak = `${bak}-${Date.now()}`;
  mkdirSync(dirname(bak), { recursive: true });
  renameSync(dst, bak);
  return bak;
}

/** @param {(s: string) => void} say @param {(s: string) => void} warn */
export function installLinks(say, warn) {
  say("links:");
  for (const l of allLinks(warn)) {
    const src = join(REPO, l.src);
    if (!existsSync(src)) { warn(`  ${l.src} missing from the repo; skipped`); continue; }
    const state = linkState(l);
    if (state === "current") { say(`  ${l.dst} (already linked)`); continue; }
    if (state === "real" && lstatSync(l.dst).isDirectory() && !lstatSync(src).isDirectory()) {
      warn(`  ${l.dst} is a folder, not a file; left alone and not linked`); continue;
    }
    if (state === "elsewhere") unlinkSync(l.dst);
    if (state === "real") say(`  moved existing ${l.dst} → ${moveAside(l.dst)}`);
    mkdirSync(dirname(l.dst), { recursive: true });
    const isDir = lstatSync(src).isDirectory();
    if (WIN && !isDir) {
      copyFileSync(src, l.dst);
      warn(`  copied ${l.src} → ${l.dst} (Windows: re-run after editing it)`);
      continue;
    }
    symlinkSync(src, l.dst, isDir ? (WIN ? "junction" : "dir") : "file");
    say(`  ${l.dst} → ${l.src}`);
  }
  for (const p of staleTemplateLinks()) { unlinkSync(p); say(`  removed ${p} (its template is gone from the repo)`); }
}

/** @param {(label: string, state: string) => boolean} show @returns {boolean} */
export function statusLinks(show) {
  let ok = true;
  for (const l of allLinks()) ok = show(l.dst.replace(H, "~"), linkState(l)) && ok;
  for (const p of staleTemplateLinks()) ok = show(p.replace(H, "~"), "dangling") && ok;
  return ok;
}

/** @param {(s: string) => void} say */
export function uninstallLinks(say) {
  for (const p of staleTemplateLinks()) { unlinkSync(p); say(`removed ${p}`); }
  for (const l of allLinks()) {
    const s = linkState(l);
    if (s === "current") { unlinkSync(l.dst); say(`removed ${l.dst}`); }
    else if (s !== "missing") say(`left ${l.dst} (${s === "real" ? "not a link" : "links elsewhere"})`);
  }
}
