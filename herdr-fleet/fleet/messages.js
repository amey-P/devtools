// Message passing between agents, read back from their screens. Pure (tested in Node).
//
// herdr-core has no event for sends. What it does is type each one into the receiver as
//   <hc from="t7 review" reach="hc send t7 when done">Two bugs in x.rs</hc>
// and its own notes to a parent as
//   <hc>t1dg tessera-ref is blocked (permission). See: hc read t1dg</hc>
// So Fleet reads a receiver's screen (`hc read <t>`) when its turn counter moves, and parses these.
// Limits: no tags when hc's `notes = false`; what scrolled out of history before the first read is
// gone; `at` is when Fleet first saw a block, not when it was sent.

/** @typedef {import("./types").Message} Message */

/** FNV-1a, as hex: a stable id for a block. @param {string} s */
export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/** @param {string | null} addr @param {string} to */
function qualify(addr, to) {
  if (!addr) return null;
  const m = to.includes("/") ? to.slice(0, to.indexOf("/")) : null;
  return m && !addr.includes("/") ? `${m}/${addr}` : addr;
}

/** @param {string} attrs */
function attributes(attrs) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const m of attrs.matchAll(/(\w+)\s*=\s*"([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}

/**
 * A block's body as one line: TUI frames, prompt marks and the indentation of wrapped lines go.
 * @param {string} body
 */
export function tidy(body) {
  return body
    .split("\n")
    .map((l) => l.replace(/^[\s│┃|>❯›⎿]+/, "").replace(/[\s│┃|]+$/, ""))
    .filter(Boolean)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Every `<hc>` block in a receiver's screen text, oldest first.
 * Identical blocks get an occurrence number in their id, so a repeat is a second message.
 * @param {string} text screen and history, as `hc read` prints it
 * @param {string} to the receiver's address
 * @param {number} [at] when they were read
 * @returns {Message[]}
 */
export function parseHc(text, to, at = Date.now()) {
  /** @type {Message[]} */
  const out = [];
  /** @type {Map<string, number>} */
  const seen = new Map();
  // A delivery starts its line (after a prompt mark or a TUI frame). A tag mid-line is someone
  // quoting one (code, a log, this parser's own tests on screen), not a message.
  for (const m of text.matchAll(/(?:^|\n)[ \t│┃|>❯›]*<hc(\s[^>]*)?>([\s\S]*?)<\/hc>/g)) {
    const attrs = attributes(m[1] ?? "");
    const body = tidy(m[2]);
    if (!body) continue;
    let from = null, fromName = null, about = null;
    /** @type {"message" | "note"} */
    let kind = "note";
    if (attrs.from) {
      const [addr, ...name] = attrs.from.trim().split(/\s+/);
      from = qualify(addr, to);
      fromName = name.join(" ") || null;
      kind = "message";
    } else {
      // A note leads with the terminal it is about: "t1dg tessera-ref is blocked (permission)…"
      const a = /^((?:[\w.-]+\/)?t[0-9a-z]+)\b/.exec(body);
      about = a ? qualify(a[1], to) : null;
    }
    const key = `${to}\u0000${from ?? ""}\u0000${body}`;
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    out.push({ id: hash(`${key}\u0000${n}`), from, fromName, to, text: body, kind, reach: attrs.reach ?? null, about, at });
  }
  return out;
}

/**
 * Adds blocks not seen before (by id), keeping the log oldest first and at most `cap` long.
 * Returns the same array when nothing is new, so callers can skip saving.
 * @param {Message[]} log
 * @param {Message[]} found
 * @param {number} [cap]
 * @returns {Message[]}
 */
export function merge(log, found, cap = 500) {
  const ids = new Set(log.map((m) => m.id));
  const fresh = found.filter((m) => !ids.has(m.id));
  if (!fresh.length) return log;
  const next = [...log, ...fresh];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/**
 * Message edges: one per (from, to) pair, with how many and the latest.
 * A note about a sub-agent counts as that sub-agent reaching its parent.
 * @param {Message[]} log
 * @returns {import("./types").MessageEdge[]}
 */
export function edges(log) {
  /** @type {Map<string, import("./types").MessageEdge>} */
  const map = new Map();
  for (const [position, m] of log.entries()) {
    const from = m.from ?? m.about;
    if (!from || from === m.to) continue;
    const k = `${from}\u0000${m.to}`;
    const e = map.get(k) ?? { from, to: m.to, count: 0, last: m.at, text: m.text, latest: m, position };
    e.count++;
    if (m.at >= e.last) { e.last = m.at; e.text = m.text; e.latest = m; e.position = position; }
    map.set(k, e);
  }
  return [...map.values()];
}

/** The log entries an address sent or received, newest first. @param {Message[]} log @param {string} addr */
export function involving(log, addr) {
  return log.filter((m) => m.to === addr || m.from === addr || m.about === addr).reverse();
}
