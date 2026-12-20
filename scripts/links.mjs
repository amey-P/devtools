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
// Skills: every agents/skills/<name>/ with a SKILL.md whose frontmatter `name` is <name> is linked to
// both ~/.agents/skills/<name> (pi and other agents) and ~/.claude/skills/<name>. Adding, renaming or
// removing a skill needs `install links` again; it also removes links into those folders that point at a
// skill folder this repo no longer has.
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
    const name = frontmatterName(join(dir, f));
    if (name !== base) { warn?.(`  ${TEMPLATES_SRC}/${f}: frontmatter name '${name ?? "(none)"}' must be '${base}'; skipped`); continue; }
    out.push({ src: `${TEMPLATES_SRC}/${f}`, dst: join(TEMPLATES_DST, f) });
  }
  return out;
}

const SKILLS_SRC = "agents/skills";
export const SKILLS_DSTS = [join(H, ".agents", "skills"), join(H, ".claude", "skills")];

/** @param {string} file @returns {string | undefined} the frontmatter `name` */
const frontmatterName = (file) =>
  /^---\r?\n(?:.*\r?\n)*?name:\s*["']?(.+?)["']?\s*\r?\n/.exec(readFileSync(file, "utf8"))?.[1];

/**
 * The repo's skills, each linked into every folder in SKILLS_DSTS. A folder without a SKILL.md, or whose
 * frontmatter `name` differs from the folder name, is skipped: the agent would list it under the other name.
 * @param {(s: string) => void} [warn]
 * @returns {{ src: string, dst: string }[]}
 */
export function skillLinks(warn) {
  const dir = join(REPO, SKILLS_SRC);
  if (!existsSync(dir)) return [];
  /** @type {{ src: string, dst: string }[]} */
  const out = [];
  for (const n of readdirSync(dir).sort()) {
    if (n.startsWith(".") || !lstatSync(join(dir, n)).isDirectory()) continue;
    const md = join(dir, n, "SKILL.md");
    if (!existsSync(md)) { warn?.(`  ${SKILLS_SRC}/${n}: no SKILL.md; skipped`); continue; }
    const name = frontmatterName(md);
    if (name !== n) { warn?.(`  ${SKILLS_SRC}/${n}/SKILL.md: frontmatter name '${name ?? "(none)"}' must be '${n}'; skipped`); continue; }
    for (const d of SKILLS_DSTS) out.push({ src: `${SKILLS_SRC}/${n}`, dst: join(d, n) });
  }
  return out;
}

/** @param {(s: string) => void} [warn] */
const allLinks = (warn) => [...LINKS, ...skillLinks(warn), ...templateLinks(warn)];

/**
 * Links in `dstDir` that point into this checkout's `srcRel` folder but aren't wanted any more (the template
 * or skill was deleted or renamed in the repo). Real files and links pointing elsewhere never count.
 * @param {string} dstDir @param {string} srcRel @param {{ dst: string }[]} wanted
 * @returns {string[]}
 */
function staleLinksIn(dstDir, srcRel, wanted) {
  if (!existsSync(dstDir)) return [];
  const srcDir = resolve(REPO, srcRel);
  const want = new Set(wanted.map((l) => l.dst));
  return readdirSync(dstDir).map((n) => join(dstDir, n)).filter((p) => {
    if (want.has(p) || !lstat(p)?.isSymbolicLink()) return false;
    return dirname(resolve(dstDir, readlinkSync(p))) === srcDir;
  });
}

/** Links this checkout made whose template or skill is gone from the repo. @returns {string[]} */
function staleLinks() {
  const skills = skillLinks();
  return [
    ...staleLinksIn(TEMPLATES_DST, TEMPLATES_SRC, templateLinks()),
    ...SKILLS_DSTS.flatMap((d) => staleLinksIn(d, SKILLS_SRC, skills)),
  ];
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
  for (const p of staleLinks()) { unlinkSync(p); say(`  removed ${p} (its source is gone from the repo)`); }
}

/** @param {(label: string, state: string) => boolean} show @returns {boolean} */
export function statusLinks(show) {
  let ok = true;
  for (const l of allLinks()) ok = show(l.dst.replace(H, "~"), linkState(l)) && ok;
  for (const p of staleLinks()) ok = show(p.replace(H, "~"), "dangling") && ok;
  return ok;
}

/** @param {(s: string) => void} say */
export function uninstallLinks(say) {
  for (const p of staleLinks()) { unlinkSync(p); say(`removed ${p}`); }
  for (const l of allLinks()) {
    const s = linkState(l);
    if (s === "current") { unlinkSync(l.dst); say(`removed ${l.dst}`); }
    else if (s !== "missing") say(`left ${l.dst} (${s === "real" ? "not a link" : "links elsewhere"})`);
  }
}
