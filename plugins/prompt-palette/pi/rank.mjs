// Pure matching and ordering for the prompt picker. No Pi imports, no filesystem,
// no side effects. The only optional runtime dependency is the npm `fzf` package,
// imported lazily on the first query that needs fuzzy matching and replaced by a
// small literal + Levenshtein fallback if it is unavailable or throws.

/**
 * Candidate shape (treat these objects as immutable; rankCandidates never mutates them):
 *
 *   {
 *     id: string,          // stable unique id, e.g. `stash:3`, `prompt:<session>:<entry>`
 *     kind: "stash" | "prompt" | "command",
 *     title: string,       // display title / first line for drafts and prompts; command name
 *                          // (without leading slash) for commands
 *     text: string,        // exact text inserted into the editor; commands use `/<name> `
 *     detail: string,      // secondary display text: command description, otherwise ""
 *     source: string,      // "here" | "older session" | "built-in" | "extension" | "skill" | "template"
 *     time?: number,       // epoch milliseconds; commands may omit it
 *     flags?: Record<string, unknown>,
 *   }
 *
 * Input arrays may arrive in any order. For drafts and prompts, newer `time` sorts first
 * (input order is preserved when times are equal or missing). Commands preserve the input
 * order, which is expected to be Pi's `/` menu order.
 *
 * Returned entries are new objects: the candidate fields plus
 *
 *   {
 *     tier: 0 | 1 | 2 | 3, // 0 = empty query; 1 = command name; 2 = literal; 3 = fuzzy
 *     score: number,       // ordering score inside a tier
 *     positions: number[], // highlight indexes into `matchText` (empty when unavailable)
 *     matchText: string,   // the exact string `positions` indexes into
 *     action: {
 *       kind: "insert" | "command",
 *       text: string,      // text to insert / place in the editor
 *       removeFromStash?: boolean,
 *       stashId?: string,
 *       command?: string,  // command name without slash
 *       parkDraftFirst?: boolean,
 *     },
 *   }
 */

/** @typedef {"stash" | "prompt" | "command"} CandidateKind */

/**
 * @typedef {{
 *   id: string,
 *   kind: CandidateKind,
 *   title: string,
 *   text: string,
 *   detail?: string,
 *   source: string,
 *   time?: number,
 *   flags?: Record<string, unknown>,
 * }} Candidate
 */

/**
 * @typedef {{
 *   kind: "insert" | "command",
 *   text: string,
 *   removeFromStash?: boolean,
 *   stashId?: string,
 *   command?: string,
 *   parkDraftFirst?: boolean,
 * }} CandidateAction
 */

/**
 * @typedef {Candidate & {
 *   tier: 0 | 1 | 2 | 3,
 *   score: number,
 *   positions: number[],
 *   matchText: string,
 *   action: CandidateAction,
 * }} RankedEntry
 */

/**
 * RankOptions: `loadFzf` overrides how the fzf module is loaded (tests return null or
 * throw); `fzfModule` overrides the module object directly (`null` forces fallback).
 *
 * @typedef {{
 *   query?: string,
 *   stashes?: Candidate[],
 *   prompts?: Candidate[],
 *   commands?: Candidate[],
 *   loadFzf?: () => Promise<unknown> | unknown,
 *   fzfModule?: unknown,
 * }} RankOptions
 */

/**
 * @typedef {{
 *   candidate: Candidate,
 *   kind: CandidateKind,
 *   index: number,
 * }} InternalItem
 */

/**
 * @typedef {{
 *   item: InternalItem,
 *   score: number,
 *   positions: number[],
 * }} FuzzyHit
 */

/** @type {Promise<unknown> | undefined} */
let defaultFzfPromise;

/** @returns {null} */
function failedFzfImport() {
  return null;
}

/**
 * Load the real `fzf` package once; a failed import stays failed.
 * @returns {Promise<unknown>}
 */
function loadDefaultFzf() {
  if (defaultFzfPromise === undefined) {
    defaultFzfPromise = import("fzf").catch(failedFzfImport);
  }
  return defaultFzfPromise;
}

/**
 * Resolve the fzf module for one call.
 * @param {RankOptions} options
 * @returns {Promise<unknown>}
 */
async function resolveFzfModule(options) {
  if (options.fzfModule !== undefined) return options.fzfModule;
  if (typeof options.loadFzf === "function") return await options.loadFzf();
  return await loadDefaultFzf();
}

/** @param {unknown} value */
function asString(value) {
  return typeof value === "string" ? value : "";
}

/**
 * @param {string} text
 * @returns {string}
 */
export function firstLine(text) {
  const value = typeof text === "string" ? text : "";
  const nl = value.search(/\r?\n/);
  return nl === -1 ? value : value.slice(0, nl);
}

/**
 * Command name without its leading slash (first whitespace-delimited token).
 * @param {Candidate} candidate
 * @returns {string}
 */
function commandNameOf(candidate) {
  let name = asString(candidate.title).trim();
  if (name === "") name = asString(candidate.text).trim();
  if (name.startsWith("/")) name = name.slice(1);
  const space = name.search(/\s/);
  if (space !== -1) name = name.slice(0, space);
  return name;
}

/**
 * @param {Candidate} candidate
 * @returns {string}
 */
function commandSearchText(candidate) {
  const name = commandNameOf(candidate);
  const detail = asString(candidate.detail);
  return detail ? `${name} ${detail}` : name;
}

/**
 * @param {Candidate} candidate
 * @returns {string}
 */
function draftSearchText(candidate) {
  const title = asString(candidate.title).trim();
  const first = firstLine(asString(candidate.text)).trim();
  if (title === "") return first;
  if (first === "" || title === first) return title;
  return `${title}\n${first}`;
}

/**
 * @param {Candidate} candidate
 * @param {CandidateKind} kind
 * @returns {string}
 */
function fuzzySearchText(candidate, kind) {
  return kind === "command" ? commandSearchText(candidate) : draftSearchText(candidate);
}

/**
 * @param {Candidate} candidate
 * @returns {string}
 */
function commandInsertionText(candidate) {
  const name = commandNameOf(candidate);
  const raw = asString(candidate.text);
  if (raw.trim() === "") return `/${name} `;
  return /\s$/.test(raw) ? raw : `${raw} `;
}

/**
 * @param {Candidate} candidate
 * @param {CandidateKind} kind
 * @returns {CandidateAction}
 */
function buildAction(candidate, kind) {
  const text = asString(candidate.text);
  if (kind === "command") {
    return {
      kind: "command",
      text: commandInsertionText(candidate),
      command: commandNameOf(candidate),
      parkDraftFirst: true,
    };
  }
  if (kind === "stash") {
    return {
      kind: "insert",
      text,
      removeFromStash: true,
      stashId: asString(candidate.id),
    };
  }
  return { kind: "insert", text, removeFromStash: false };
}

/**
 * @param {Candidate} candidate
 * @returns {number}
 */
function timeOf(candidate) {
  return typeof candidate.time === "number" && Number.isFinite(candidate.time)
    ? candidate.time
    : Number.NaN;
}

/**
 * Stable newest-first ordering; missing times and ties keep input order.
 * @template {{ candidate: Candidate, kind: CandidateKind, index: number }} T
 * @param {T[]} items
 * @returns {T[]}
 */
function orderNewestFirst(items) {
  return items
    .map((item, position) => ({ item, position }))
    .sort((a, b) => {
      const at = timeOf(a.item.candidate);
      const bt = timeOf(b.item.candidate);
      if (!Number.isNaN(at) && !Number.isNaN(bt) && at !== bt) return bt - at;
      return a.position - b.position;
    })
    .map((entry) => entry.item);
}

/**
 * @param {Candidate} candidate
 * @param {CandidateKind} kind
 * @param {0 | 1 | 2 | 3} tier
 * @param {number} score
 * @param {number[]} positions
 * @param {string} matchText
 * @returns {RankedEntry}
 */
function makeEntry(candidate, kind, tier, score, positions, matchText) {
  return {
    ...candidate,
    kind: candidate.kind ?? kind,
    tier,
    score,
    positions,
    matchText,
    action: buildAction(candidate, kind),
  };
}

/**
 * @param {string} text
 * @param {string[]} tokens
 * @returns {number[]}
 */
function literalPositions(text, tokens) {
  const lower = text.toLowerCase();
  /** @type {Set<number>} */
  const positions = new Set();
  for (const token of tokens) {
    if (token === "") continue;
    const needle = token.toLowerCase();
    let from = 0;
    while (from <= lower.length - needle.length) {
      const at = lower.indexOf(needle, from);
      if (at === -1) break;
      for (let i = 0; i < needle.length; i++) positions.add(at + i);
      from = at + Math.max(1, needle.length);
    }
  }
  return [...positions].sort((a, b) => a - b);
}

/**
 * @param {string} text
 * @param {string[]} tokens
 * @returns {boolean}
 */
function containsAllLiterally(text, tokens) {
  const lower = text.toLowerCase();
  return tokens.every((token) => lower.includes(token.toLowerCase()));
}

/**
 * Command name variants for matching, with `skill:` optional on either side.
 * @param {string} name
 * @returns {string[]}
 */
function nameVariants(name) {
  const lower = name.toLowerCase();
  const variants = [lower];
  if (lower.startsWith("skill:")) variants.push(lower.slice(6));
  return variants;
}

/**
 * @param {string} token
 * @returns {string[]}
 */
function tokenVariants(token) {
  const lower = token.toLowerCase();
  const variants = [lower];
  if (lower.startsWith("skill:")) variants.push(lower.slice(6));
  return variants;
}

/**
 * @param {string} name
 * @param {string} token
 * @returns {boolean}
 */
function commandPrefixMatch(name, token) {
  for (const nv of nameVariants(name)) {
    for (const tv of tokenVariants(token)) {
      if (tv !== "" && nv.startsWith(tv)) return true;
    }
  }
  return false;
}

/**
 * @param {string} name
 * @param {string} token
 * @returns {boolean}
 */
function commandExactMatch(name, token) {
  for (const nv of nameVariants(name)) {
    for (const tv of tokenVariants(token)) {
      if (tv !== "" && nv === tv) return true;
    }
  }
  return false;
}

/**
 * Bounded Levenshtein distance. Returns max + 1 when the true distance exceeds max.
 * @param {string} a
 * @param {string} b
 * @param {number} max
 * @returns {number}
 */
function boundedLevenshtein(a, b, max) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      const value = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      curr[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return max + 1;
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return Math.min(prev[b.length], max + 1);
}

/**
 * @param {string} token
 * @returns {number}
 */
function maxTypoDistance(token) {
  if (token.length <= 2) return 0;
  if (token.length <= 4) return 1;
  return 2;
}

/**
 * @param {string} text
 * @param {string} token
 * @param {boolean} literal
 * @returns {number}
 */
function fallbackTokenScore(text, token, literal) {
  const needle = token.toLowerCase();
  if (literal) return 100 + Math.min(needle.length, 20);
  const words = text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const max = maxTypoDistance(needle);
  let best = max + 1;
  for (const word of words) {
    const distance = boundedLevenshtein(needle, word, max);
    if (distance < best) best = distance;
    if (best === 0) break;
  }
  if (best > max) return Number.NaN;
  return Math.max(1, (max + 1 - best) * 10);
}

/**
 * Built-in fallback: literal substrings first, then bounded Levenshtein on words.
 * Levenshtein-only hits have no highlight positions.
 * @param {InternalItem[]} items
 * @param {string[]} tokens
 * @returns {FuzzyHit[]}
 */
function fallbackFuzzy(items, tokens) {
  /** @type {FuzzyHit[]} */
  const hits = [];
  for (const item of items) {
    const text = fuzzySearchText(item.candidate, item.kind);
    const lower = text.toLowerCase();
    let score = 0;
    let matched = true;
    /** @type {string[]} */
    const literalTokens = [];
    for (const token of tokens) {
      const literal = lower.includes(token.toLowerCase());
      if (literal) literalTokens.push(token);
      const tokenScore = fallbackTokenScore(text, token, literal);
      if (Number.isNaN(tokenScore)) {
        matched = false;
        break;
      }
      score += tokenScore;
    }
    if (!matched) continue;
    hits.push({
      item,
      score,
      positions: literalTokens.length > 0 ? literalPositions(text, literalTokens) : [],
    });
  }
  return hits;
}

/**
 * Run the real fzf matcher per token over all fuzzy items, intersecting matches,
 * summing scores and unioning highlight positions.
 * @param {any} FzfClass
 * @param {InternalItem[]} items
 * @param {string[]} tokens
 * @returns {FuzzyHit[]}
 */
function fzfFuzzy(FzfClass, items, tokens) {
  const searchItems = items.map((item, index) => ({
    index,
    text: fuzzySearchText(item.candidate, item.kind),
  }));
  const fzf = new FzfClass(searchItems, {
    selector: (/** @type {{ text: string }} */ item) => item.text,
  });
  /** @type {Map<number, { score: number, positions: number[] }>[]} */
  const perToken = [];
  for (const token of tokens) {
    const results = fzf.find(token);
    if (!Array.isArray(results)) throw new Error("fzf returned a non-array result");
    /** @type {Map<number, { score: number, positions: number[] }>} */
    const map = new Map();
    for (const result of results) {
      if (!result || !result.item || typeof result.item.index !== "number") {
        throw new Error("fzf returned an invalid result");
      }
      const positions = [];
      if (result.positions && typeof result.positions[Symbol.iterator] === "function") {
        for (const position of result.positions) {
          if (Number.isInteger(position) && position >= 0) positions.push(position);
        }
      }
      map.set(result.item.index, {
        score: typeof result.score === "number" && Number.isFinite(result.score) ? result.score : 0,
        positions,
      });
    }
    perToken.push(map);
  }

  /** @type {FuzzyHit[]} */
  const hits = [];
  for (let index = 0; index < items.length; index++) {
    let score = 0;
    let matched = true;
    /** @type {Set<number>} */
    const positions = new Set();
    for (const map of perToken) {
      const hit = map.get(index);
      if (!hit) {
        matched = false;
        break;
      }
      score += hit.score;
      for (const position of hit.positions) positions.add(position);
    }
    if (!matched) continue;
    hits.push({
      item: items[index],
      score,
      positions: [...positions].sort((a, b) => a - b),
    });
  }
  return hits;
}

/**
 * Rank candidates for the picker.
 *
 * Query rules:
 * - Empty/whitespace query: stashes newest first, then prompts newest first; no commands.
 * - Leading `/`: commands only; `/` alone lists all commands in slash-menu (input) order.
 * - Otherwise split on whitespace and require every token to match (AND).
 *
 * Tiers for a query:
 * 1. Commands whose name starts with the first token (exact name first, then input order).
 *    `skill:` is optional on either side, so `brainstorm` finds `skill:brainstorm` and
 *    `skill:foo` finds `foo`.
 * 2. Stashes, then prompts containing every token literally anywhere in their text.
 * 3. Fuzzy matches (fzf, or the built-in fallback) on command names + descriptions and
 *    draft/prompt titles + first lines, ranked by score then kind (command, stash, prompt)
 *    then source order.
 *
 * @param {RankOptions} [options]
 * @returns {Promise<RankedEntry[]>}
 */
export async function rankCandidates(options = {}) {
  const rawQuery = asString(options.query);
  const trimmed = rawQuery.trim();
  const commandsOnly = trimmed.startsWith("/");
  const stripped = commandsOnly ? trimmed.slice(1) : trimmed;
  const query = stripped.trim();
  const tokens = query === "" ? [] : query.split(/\s+/).filter((token) => token !== "");

  const commandItems = (options.commands ?? []).map((candidate, index) => ({
    candidate,
    kind: /** @type {CandidateKind} */ ("command"),
    index,
  }));
  const stashItems = orderNewestFirst(
    (options.stashes ?? []).map((candidate, index) => ({
      candidate,
      kind: /** @type {CandidateKind} */ ("stash"),
      index,
    })),
  );
  const promptItems = orderNewestFirst(
    (options.prompts ?? []).map((candidate, index) => ({
      candidate,
      kind: /** @type {CandidateKind} */ ("prompt"),
      index,
    })),
  );

  if (tokens.length === 0) {
    if (commandsOnly) {
      // "/" alone: every command in slash-menu order.
      return commandItems.map((item) =>
        makeEntry(item.candidate, item.kind, 1, 0, [], commandSearchText(item.candidate)),
      );
    }
    // Empty query: parked drafts newest first, then prompts newest first, no commands.
    return [...stashItems, ...promptItems].map((item) =>
      makeEntry(item.candidate, item.kind, 0, 0, [], fuzzySearchText(item.candidate, item.kind)),
    );
  }

  /** @type {Set<Candidate>} */
  const seen = new Set();
  /** @type {RankedEntry[]} */
  const result = [];

  // Tier 1: command name prefix / exact command name.
  const firstToken = tokens[0];
  /** @type {InternalItem[]} */
  const exactCommands = [];
  /** @type {InternalItem[]} */
  const prefixCommands = [];
  for (const item of commandItems) {
    const name = commandNameOf(item.candidate);
    if (!commandPrefixMatch(name, firstToken)) continue;
    const searchText = commandSearchText(item.candidate);
    if (!containsAllLiterally(searchText, tokens.slice(1))) continue;
    if (commandExactMatch(name, firstToken)) exactCommands.push(item);
    else prefixCommands.push(item);
  }
  for (const item of [...exactCommands, ...prefixCommands]) {
    if (seen.has(item.candidate)) continue;
    seen.add(item.candidate);
    const matchText = commandSearchText(item.candidate);
    result.push(
      makeEntry(
        item.candidate,
        item.kind,
        1,
        exactCommands.includes(item) ? 1000 : 500,
        literalPositions(matchText, tokens),
        matchText,
      ),
    );
  }

  // Tier 2: literal matches in drafts, then prompts.
  if (!commandsOnly) {
    for (const item of [...stashItems, ...promptItems]) {
      if (seen.has(item.candidate)) continue;
      const text = asString(item.candidate.text);
      if (text.trim() === "") continue;
      if (!containsAllLiterally(text, tokens)) continue;
      seen.add(item.candidate);
      result.push(
        makeEntry(
          item.candidate,
          item.kind,
          2,
          tokens.length * 100,
          literalPositions(text, tokens),
          text,
        ),
      );
    }
  }

  // Tier 3: fuzzy matches on command name+description and draft/prompt title+first line.
  /** @type {InternalItem[]} */
  const fuzzyItems = [];
  const addFuzzyItems = (/** @type {InternalItem[]} */ items) => {
    for (const item of items) {
      if (!seen.has(item.candidate)) fuzzyItems.push(item);
    }
  };
  if (commandsOnly) addFuzzyItems(commandItems);
  else {
    addFuzzyItems(commandItems);
    addFuzzyItems(stashItems);
    addFuzzyItems(promptItems);
  }

  if (fuzzyItems.length > 0) {
    /** @type {FuzzyHit[] | null} */
    let hits = null;
    try {
      const module = await resolveFzfModule(options);
      const mod = /** @type {any} */ (module);
      const FzfClass = mod && typeof mod === "object" ? mod.Fzf ?? mod.default?.Fzf : undefined;
      if (typeof FzfClass === "function") {
        hits = fzfFuzzy(FzfClass, fuzzyItems, tokens);
      }
    } catch {
      hits = null;
    }
    if (hits === null) hits = fallbackFuzzy(fuzzyItems, tokens);

    const kindOrder = { command: 0, stash: 1, prompt: 2 };
    hits.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const ak = kindOrder[a.item.kind];
      const bk = kindOrder[b.item.kind];
      if (ak !== bk) return ak - bk;
      return a.item.index - b.item.index;
    });
    for (const hit of hits) {
      if (seen.has(hit.item.candidate)) continue;
      seen.add(hit.item.candidate);
      result.push(
        makeEntry(
          hit.item.candidate,
          hit.item.kind,
          3,
          hit.score,
          hit.positions,
          fuzzySearchText(hit.item.candidate, hit.item.kind),
        ),
      );
    }
  }

  return result;
}
