// Finds the commits that belong to each bead, no herdr imports: `git(args)` is
// bound to the repo's folder and machine, with herdr-git's READ flags in front.
//
// An empty repo gives an empty map. A failing git rejects, so the caller can
// keep the links it had; a bad hash in a close reason is only skipped.

/** @import { Bead, CommitLink, CommitLinks, RunIn } from "./types" */

export const LOG_LIMIT = 1000;
// Keeps the command line short enough for any machine.
const HASHES_PER_CALL = 500;
// A repo's log.showSignature would put gpg output between the fields.
const FORMAT = ["-z", "--no-show-signature", "--format=%H%x00%ct%x00%s%x00%b"];

/** @param {import("./types").ExecResult} result */
function output(result) {
  if (result.code !== 0) throw new Error("Commit links: " + (result.stderr.trim() || "git failed"));
  return result.stdout;
}

/** `log` output in FORMAT. @param {string} text */
export function parseCommits(text) {
  const fields = text.split("\0");
  /** @type {(CommitLink & { body: string })[]} */
  const out = [];
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const [hash, at, subject, body] = fields.slice(i, i + 4);
    out.push({ hash, at: Number(at), subject, body });
  }
  return out;
}

/**
 * The bead IDs named in a text. Only whole IDs count: `demo-3ol` is not in
 * `demo-3ol.3`, `demo-3ola` or `xdemo-3ol`.
 * @param {string} text
 * @param {ReadonlySet<string>} ids
 * @param {string} prefix without the dash
 * @returns {string[]}
 */
export function findIds(text, ids, prefix) {
  const literal = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const token = new RegExp(`(?<![\\w-])${literal}-[A-Za-z0-9]+(?:\\.[A-Za-z0-9]+)*`, "g");
  const found = new Set();
  for (const m of text.matchAll(token)) {
    // Checked after the match: a lookahead would backtrack to a shorter ID.
    if (!/[\w-]/.test(text.charAt(m.index + m[0].length)) && ids.has(m[0])) found.add(m[0]);
  }
  return [...found];
}

/** Words that could be commit hashes. @param {string} text @returns {string[]} */
export function findHashes(text) {
  return [...text.matchAll(/(?<![\w-])[0-9a-f]{7,40}(?![\w-])/gi)].map((m) => m[0].toLowerCase());
}

/**
 * The commits git knows among these hashes. Unknown, ambiguous and non-commit
 * ones are left out by --ignore-missing.
 * @param {RunIn} git
 * @param {string[]} hashes
 */
async function lookUp(git, hashes) {
  const chunks = [];
  for (let i = 0; i < hashes.length; i += HASHES_PER_CALL) chunks.push(hashes.slice(i, i + HASHES_PER_CALL));
  const found = await Promise.all(chunks.map(async (chunk) =>
    parseCommits(output(await git(["log", "--no-walk=unsorted", "--ignore-missing", ...FORMAT, ...chunk, "--"])))));
  return found.flat();
}

/**
 * Commits that name a bead in their message (the last LOG_LIMIT on local
 * branches), plus commits named by hash in its close reason.
 * @param {RunIn} git
 * @param {readonly Bead[]} beads
 * @param {string} prefix
 * @returns {Promise<CommitLinks>}
 */
export async function loadCommitLinks(git, beads, prefix) {
  const ids = new Set(beads.map((b) => b.id));
  const named = beads.map((b) => ({ id: b.id, hashes: findHashes(b.closeReason ?? "") })).filter((b) => b.hashes.length);
  const [log, confirmed] = await Promise.all([
    git(["log", "--branches", "-n", String(LOG_LIMIT), ...FORMAT, "--"]).then(output),
    lookUp(git, [...new Set(named.flatMap((b) => b.hashes))]),
  ]);

  /** @type {Map<string, Map<string, CommitLink>>} */
  const links = new Map();
  /** @param {string} id @param {CommitLink} commit */
  const add = (id, { hash, at, subject }) => {
    let of = links.get(id);
    if (!of) links.set(id, of = new Map());
    of.set(hash, { hash, at, subject });
  };
  for (const c of parseCommits(log)) for (const id of findIds(c.subject + "\n" + c.body, ids, prefix)) add(id, c);
  // The prefix test drops a hex word that git read as a branch or tag name.
  for (const b of named) for (const word of b.hashes) {
    const commit = confirmed.find((c) => c.hash.startsWith(word));
    if (commit) add(b.id, commit);
  }
  return new Map([...links].map(([id, of]) => [id, [...of.values()].sort((a, b) => b.at - a.at)]));
}

/**
 * Changes when a local branch moves, appears or goes, so links are reloaded
 * only then. Close reasons are not part of it: reload when the beads change too.
 * @param {RunIn} git
 * @returns {Promise<string>}
 */
export async function refsKey(git) {
  return output(await git(["for-each-ref", "refs/heads", "--format=%(objectname) %(refname)"]));
}
