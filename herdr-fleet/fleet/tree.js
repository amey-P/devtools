// Builds Fleet's hierarchy (machine → space → tab → agent → sub-agents) from what Herdr and
// herdr-core report. Pure: no "herdr" import, so `node --test herdr-fleet/test` can run it.
//
// Sources, merged per terminal address:
//   terminals()  live core terminals (status as a word, the agent's own report in `report`)
//   extra        finished ones from `hc ls --all --json` (a summary: no report, no times)
//   agents()     terminals with a pane: their space and tab for sure
//   spaces()     names and order of spaces and tabs
// A headless sub-agent (spawned with visible=false) has no pane and no Herdr labels: it is only
// in terminals(), and it goes under its parent. Every terminal is placed by, in order:
// its agents() entry, its herdr.space / herdr.tab labels, its parent's place, its `where`
// label ("space / tab") matched by name, else UNPLACED on its machine.

/** @typedef {import("./types").Term} Term */
/** @typedef {import("./types").Node} Node */
/** @typedef {import("./types").Row} Row */

/** How urgent a state is: rollups show the most urgent one below. */
export const RANK = /** @type {Record<string, number>} */ ({ blocked: 5, error: 5, working: 3, done: 2, idle: 1 });
export const rank = (/** @type {string | null | undefined} */ s) => (s ? RANK[s] ?? 0 : 0);
/** @param {(string | null | undefined)[]} list @returns {string | null} */
export const top = (list) => list.reduce((m, s) => (rank(s) > rank(m) ? s : m), /** @type {string | null} */ (null));

/** The machine an address lives on: `pi/t7` → "pi", `t7` → null. @param {string} address */
export const machineOf = (address) => (address.includes("/") ? address.slice(0, address.indexOf("/")) : null);

/**
 * A parent address in the same terms as its child: a remote child's bare parent is on its machine.
 * @param {string | null | undefined} parent @param {string} child
 */
export function qualify(parent, child) {
  if (!parent) return null;
  const m = machineOf(child);
  return m && !parent.includes("/") ? `${m}/${parent}` : parent;
}

/** Agents a core summary names by its `agent` field (hc ls), when there's no program table entry. */
const AGENT_APPS = /^(claude|claude-code|pi|codex|opencode|gemini|aider|amp|cursor-agent|goose|crush|droid)$/;

/**
 * One terminal in Fleet's terms, from terminals() or an hc ls summary.
 * @param {Record<string, any>} t
 * @returns {Term}
 */
export function normalize(t) {
  const live = t.state !== "finished";
  const rep = t.report && typeof t.report === "object" ? t.report : (t.status && typeof t.status === "object" ? t.status : null);
  let status = typeof t.status === "string" ? t.status : rep?.state ?? null;
  if (!live) status = null;
  const program = t.program ?? null;
  const app = rep?.app ?? (typeof t.agent === "string" ? t.agent : null) ?? program?.key ?? null;
  return {
    address: t.address,
    machine: machineOf(t.address),
    parent: qualify(t.parent, t.address),
    name: t.name ?? null,
    template: t.template ?? null,
    argv: Array.isArray(t.argv) ? t.argv : [],
    cwd: t.foreground?.cwd ?? t.cwd ?? null,
    labels: t.labels ?? {},
    live,
    status,
    report: rep ? { msg: rep.msg ?? null, kind: rep.kind ?? null, progress: rep.progress ?? null, title: rep.title ?? null } : null,
    app,
    program,
    agent: Boolean(program?.agent || t.reported || (app && AGENT_APPS.test(app))),
    shell: Boolean(program?.shell) || /^(zsh|bash|sh|fish|nu|pwsh|powershell)$/.test(app ?? ""),
    title: t.title ?? null,
    created: t.created_ms ?? null,
    finished: t.finished_ms ?? null,
    statusAt: t.status_ms ?? null,
    reason: t.reason ?? null,
    exit: t.exit_code ?? null,
    turn: typeof t.turn === "number" ? t.turn : 0,
    keep: Boolean(t.keep),
    notify: Boolean(t.notify),
    foreground: t.foreground?.argv ?? null,
    where: t.labels?.where ?? (typeof t.where === "string" ? t.where : null),
    firstMessage: t.first_message ?? null,
  };
}

/**
 * A sub-agent with no pane reports to its parent: its "done" is the parent's news, so it reads idle.
 * Error counts as blocked for urgency but keeps its own glyph.
 * @param {Term} t @param {boolean} hasPane
 */
export function shownStatus(t, hasPane) {
  if (!t.live) return null;
  if (!hasPane && t.parent && t.status === "done") return "idle";
  return t.status;
}

/** The agent's task: its template's, else the prompt in its argv (the last long argument). @param {Term} t */
export function taskOf(t) {
  const args = t.argv.slice(1).filter((a) => !a.startsWith("-"));
  const long = [...args].reverse().find((a) => a.length > 24 && /\s/.test(a));
  return long ?? null;
}

/** Model and effort flags in an agent's argv (`--model opus --effort high`). @param {Term} t */
export function flagsOf(t) {
  /** @type {Record<string, string>} */
  const out = {};
  const a = t.argv;
  for (let i = 0; i < a.length - 1; i++) {
    const m = /^--(model|effort|permission-mode|thinking|provider|profile)$/.exec(a[i]);
    if (m) out[m[1]] = a[i + 1];
  }
  return out;
}

/** A row's name: what someone named it, else its template, else the program. @param {Term} t */
export const nameOf = (t) => t.name || t.template || t.program?.name || t.app || t.address;

/**
 * @param {{
 *   terminals: Record<string, any>[],
 *   extra?: Record<string, any>[],
 *   agents: { address: string, space: string, tab: string, pane: string, pinned?: boolean, focused?: boolean }[],
 *   panes?: { pane: string, terminal: string | null, tab: string | null, focused?: boolean }[],
 *   spaces: { id: string, name: string, machine: string | null, branch?: string | null, active?: boolean, tabs: { id: string, name: string, index: number }[] }[],
 *   showShells?: boolean,
 *   showFinished?: boolean,
 *   ended?: Record<string, number>,
 *   now?: number,
 *   keepFinishedMs?: number,
 * }} input
 * @returns {{ roots: Node[], byAddress: Map<string, Node>, terms: Map<string, Term>, machines: (string | null)[] }}
 */
export function buildTree(input) {
  const now = input.now ?? Date.now();
  const keepMs = input.keepFinishedMs ?? 15 * 60000;
  const ended = input.ended ?? {};
  /** @type {Map<string, Term>} */
  const terms = new Map();
  for (const raw of input.terminals) if (raw?.address) terms.set(raw.address, normalize(raw));
  for (const raw of input.extra ?? []) if (raw?.address && !terms.has(raw.address)) terms.set(raw.address, normalize(raw));
  const agentPanes = new Map(input.agents.map((a) => [a.address, a]));
  /** @type {Map<string, { space: string | null, tab: string | null, pane: string | null, pinned?: boolean, focused?: boolean }>} */
  const panes = new Map(agentPanes);
  if (input.panes) {
    const spaceByTab = new Map();
    for (const s of input.spaces) for (const tab of s.tabs) spaceByTab.set(tab.id, s.id);
    panes.clear();
    for (const p of input.panes) {
      if (!p?.terminal) continue;
      const a = agentPanes.get(p.terminal);
      const derived = p.tab != null ? spaceByTab.get(p.tab) ?? null : null;
      panes.set(p.terminal, {
        space: a?.space ?? derived,
        tab: p.tab ?? a?.tab ?? null,
        pane: p.pane ?? a?.pane ?? null,
        pinned: Boolean(a?.pinned),
        focused: a ? Boolean(a.focused) : Boolean(p.focused),
      });
    }
    for (const [address, a] of agentPanes) if (!panes.has(address)) panes.set(address, a);
  }

  /** @type {Map<string, Term[]>} */
  const kids = new Map();
  for (const t of terms.values()) {
    if (!t.parent || !terms.has(t.parent)) continue;
    if (!kids.has(t.parent)) kids.set(t.parent, []);
    kids.get(t.parent).push(t);
  }

  // What gets a node: agents, anything an agent started, shells when asked, finished ones
  // that ended moments ago (or all of them when asked), and anything with a shown descendant.
  /** @param {Term} t */
  const wanted = (t) => {
    if (!t.live) {
      const at = ended[t.address];
      if (!input.showFinished && !(at && now - at < keepMs)) return false;
      return t.agent || Boolean(t.parent) || Boolean(t.template) || Boolean(t.name);
    }
    if (t.agent || agentPanes.has(t.address)) return true;
    if (t.parent && terms.get(t.parent)?.agent) return true; // a helper process an agent started
    return Boolean(input.showShells);
  };
  /** @type {Map<string, boolean>} */
  const memo = new Map();
  /** @param {Term} t @param {Set<string>} [seen] @returns {boolean} */
  const shown = (t, seen = new Set()) => {
    if (memo.has(t.address)) return memo.get(t.address);
    if (seen.has(t.address)) return false;
    seen.add(t.address);
    const r = wanted(t) || (kids.get(t.address) ?? []).some((k) => shown(k, seen));
    memo.set(t.address, r);
    return r;
  };

  // Places: space and tab ids (or null for unplaced) per address.
  const spaceById = new Map(input.spaces.map((s) => [s.id, s]));
  /** @param {string} where @param {string | null} machine */
  const byWhere = (where, machine) => {
    const i = where.lastIndexOf(" / ");
    if (i < 0) return null;
    const sName = where.slice(0, i), tName = where.slice(i + 3);
    const s = input.spaces.find((x) => x.name === sName && (x.machine ?? null) === machine);
    if (!s) return null;
    const tab = s.tabs.find((x) => x.name === tName) ?? s.tabs.find((x) => `tab ${x.index}` === tName || String(x.index) === tName);
    return { space: s.id, tab: tab?.id ?? null };
  };
  /** @type {Map<string, { space: string | null, tab: string | null }>} */
  const placeMemo = new Map();
  /** @param {Term} t @param {number} [depth] @returns {{ space: string | null, tab: string | null }} */
  const place = (t, depth = 0) => {
    if (placeMemo.has(t.address)) return placeMemo.get(t.address);
    let p = null;
    const a = panes.get(t.address);
    if (a?.space) p = { space: a.space, tab: a.tab ?? null };
    else if (t.labels["herdr.space"] && spaceById.has(t.labels["herdr.space"])) p = { space: t.labels["herdr.space"], tab: t.labels["herdr.tab"] ?? a?.tab ?? null };
    else if (t.parent && terms.has(t.parent) && depth < 32) p = place(terms.get(t.parent), depth + 1);
    if ((!p || !p.space) && t.where) p = byWhere(t.where, t.machine) ?? p;
    p = p ?? { space: null, tab: null };
    placeMemo.set(t.address, p);
    return p;
  };

  // A child nests under its parent only in the parent's space; one placed in another valid space
  // is a root of that space (its term.parent still names its parent in the dossier).
  /** @param {Term} child @param {Term} parent */
  const nestsUnder = (child, parent) => {
    const cp = place(child), pp = place(parent);
    return !(cp.space && spaceById.has(cp.space) && cp.space !== pp.space);
  };

  /** @type {Map<string, Node>} */
  const byAddress = new Map();
  /** @param {Term} t @param {number} depth @param {Set<string>} seen @returns {Node} */
  const agentNode = (t, depth, seen) => {
    seen.add(t.address);
    const a = panes.get(t.address);
    const children = (kids.get(t.address) ?? [])
      .filter((k) => !seen.has(k.address) && shown(k) && nestsUnder(k, t))
      .sort((x, y) => Number(y.live) - Number(x.live) || (x.created ?? 0) - (y.created ?? 0) || x.address.localeCompare(y.address))
      .map((k) => agentNode(k, depth + 1, seen));
    const status = shownStatus(t, Boolean(a));
    /** @type {Node} */
    const n = {
      kind: "agent",
      id: t.address,
      label: nameOf(t),
      term: t,
      pane: a?.pane ?? null,
      pinned: Boolean(a?.pinned),
      focused: Boolean(a?.focused),
      headless: t.live && !a,
      status,
      rollup: top([status, ...children.map((c) => c.rollup)]),
      count: 1 + children.reduce((s, c) => s + c.count, 0),
      depth,
      children,
    };
    byAddress.set(t.address, n);
    return n;
  };

  // Roots: shown terminals whose parent isn't a shown terminal they nest under.
  const roots = [...terms.values()].filter((t) => {
    if (!shown(t)) return false;
    if (!t.parent || !terms.has(t.parent)) return true;
    const p = terms.get(t.parent);
    return !(shown(p) && nestsUnder(t, p));
  });
  const order = new Map(input.agents.map((a, i) => [a.address, i]));
  roots.sort((x, y) => (order.get(x.address) ?? 1e9) - (order.get(y.address) ?? 1e9) || (x.created ?? 0) - (y.created ?? 0) || x.address.localeCompare(y.address));

  // Group roots by machine → space → tab.
  /** @type {Map<string, Map<string, Node[]>>} space id → tab id → agent nodes */
  const grouped = new Map();
  /** @type {Map<string, Node[]>} machine key → unplaced */
  const unplaced = new Map();
  const seen = new Set();
  for (const t of roots) {
    if (seen.has(t.address)) continue;
    const node = agentNode(t, 0, seen);
    const p = place(t);
    if (!p.space || !spaceById.has(p.space)) {
      const k = t.machine ?? "";
      if (!unplaced.has(k)) unplaced.set(k, []);
      unplaced.get(k).push(node);
      continue;
    }
    if (!grouped.has(p.space)) grouped.set(p.space, new Map());
    const tabs = grouped.get(p.space);
    const tk = p.tab ?? "";
    if (!tabs.has(tk)) tabs.set(tk, []);
    tabs.get(tk).push(node);
  }

  /** @param {Node[]} children */
  const sum = (children) => children.reduce((s, c) => s + c.count, 0);
  /** @type {Map<string, Node[]>} machine key → space nodes */
  const perMachine = new Map();
  for (const s of input.spaces) {
    const tabs = grouped.get(s.id) ?? /** @type {Map<string, Node[]>} */ (new Map());
    /** @type {Node[]} */
    const tabNodes = [];
    for (const tab of s.tabs) {
      const members = tabs.get(tab.id);
      if (members?.length) tabNodes.push({ kind: "tab", id: `tab:${tab.id}`, label: tab.name, rollup: top(members.map((m) => m.rollup)), count: sum(members), depth: 0, children: members });
    }
    const loose = [...(tabs.get("") ?? [])];
    for (const [tk, members] of tabs) if (tk && !s.tabs.some((x) => x.id === tk)) loose.push(...members);
    if (loose.length) tabNodes.push({ kind: "tab", id: `tab:${s.id}:?`, label: "?", rollup: top(loose.map((m) => m.rollup)), count: sum(loose), depth: 0, children: loose });
    // One tab with agents: the tab level says nothing, so its agents sit under the space.
    const children = tabNodes.length === 1 ? tabNodes[0].children : tabNodes;
    const k = s.machine ?? "";
    if (!perMachine.has(k)) perMachine.set(k, []);
    perMachine.get(k).push({
      kind: "space", id: `space:${s.id}`, label: s.name, branch: s.branch ?? null, active: Boolean(s.active),
      tab: tabNodes.length === 1 ? tabNodes[0].label : null,
      rollup: top(children.map((c) => c.rollup)), count: sum(children), depth: 0, children,
    });
  }
  for (const [k, members] of unplaced) {
    if (!perMachine.has(k)) perMachine.set(k, []);
    perMachine.get(k).push({ kind: "space", id: `space:?:${k}`, label: "UNPLACED", unplaced: true, rollup: top(members.map((m) => m.rollup)), count: sum(members), depth: 0, children: members });
  }

  const machineKeys = [...perMachine.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b)));
  const machines = machineKeys.map((k) => (k === "" ? null : k));
  // Any remote machine with a space or unplaced group (even an empty space with no agents) gets
  // machine nodes so its groups carry the `pi · ` prefix in spacesOf/rail/headings/a11y labels.
  // Local-only fleets stay flat.
  const hasRemote = machineKeys.some((k) => k !== "");
  /** @type {Node[]} */
  let rootsOut;
  if (hasRemote) {
    rootsOut = machineKeys.map((k) => {
      const children = perMachine.get(k);
      return { kind: "machine", id: `machine:${k}`, label: k === "" ? "LOCAL" : k.toUpperCase(), rollup: top(children.map((c) => c.rollup)), count: sum(children), depth: 0, children };
    });
  } else rootsOut = machineKeys.flatMap((k) => perMachine.get(k));
  return { roots: rootsOut, byAddress, terms, machines };
}

/**
 * Text a filter matches against, per agent node.
 * @param {Node} n
 */
const haystack = (n) => n.kind === "agent"
  ? [n.label, n.id, n.term.title, n.term.template, n.term.app, n.term.report?.msg, displayedState(n), n.term.report?.kind, taskOf(n.term)].filter(Boolean).join(" ").toLowerCase()
  : (n.label ?? "").toLowerCase();

/** Whether an agent node matches a filter (name, address, title, role, app, what it says, task). @param {Node} n @param {string} q */
export const matches = (n, q) => !q.trim() || haystack(n).includes(q.trim().toLowerCase());

/**
 * The rows to draw: depth-first, skipping folded nodes' children. With a filter, only matching
 * agents and their ancestors, folds ignored. Agent rows carry tree lines (├ └ │) under their root agent.
 * @param {Node[]} roots
 * @param {Set<string>} folded
 * @param {string} [filter]
 * @returns {Row[]}
 */
export function flatten(roots, folded, filter = "") {
  const q = filter.trim().toLowerCase();
  /** @type {Map<Node, boolean>} */
  const hit = new Map();
  /** @param {Node} n @returns {boolean} */
  const match = (n) => {
    if (hit.has(n)) return hit.get(n);
    const r = (q !== "" && haystack(n).includes(q)) || n.children.some(match);
    hit.set(n, r);
    return r;
  };
  /** @type {Row[]} */
  const rows = [];
  /** @param {Node} n @param {number} level @param {string[]} lines */
  const walk = (n, level, lines) => {
    if (q && !match(n)) return;
    rows.push({ node: n, level, lines });
    if (!q && folded.has(n.id)) return;
    const kids = q ? n.children.filter(match) : n.children;
    kids.forEach((c, i) => {
      const last = i === kids.length - 1;
      const sub = n.kind === "agent" ? [...lines.map((l) => (l === "└" ? "" : l === "├" ? "│" : l)), last ? "└" : "├"] : [];
      walk(c, n.kind === "agent" ? level : level + 1, sub);
    });
  };
  for (const r of roots) walk(r, 0, []);
  return rows;
}

/** Every agent node in a tree, depth first. @param {Node[]} roots @returns {Node[]} */
export function agentsIn(roots) {
  /** @type {Node[]} */
  const out = [];
  /** @param {Node} n */
  const walk = (n) => { if (n.kind === "agent") out.push(n); n.children.forEach(walk); };
  roots.forEach(walk);
  return out;
}

/** @param {Node} n */
export const displayedState = n => n.term.live ? n.status ?? "unknown" : "ended";

/** Counts by shown state over agent nodes. @param {Node[]} roots */
export function census(roots) {
  const c = { live: 0, blocked: 0, error: 0, working: 0, done: 0, idle: 0, unknown: 0, headless: 0, finished: 0 };
  for (const n of agentsIn(roots)) {
    if (!n.term.live) { c.finished++; continue; }
    c.live++;
    if (n.headless) c.headless++;
    const s = displayedState(n);
    if (s === "blocked" || s === "error" || s === "working" || s === "done" || s === "idle") c[s]++;
    else c.unknown++;
  }
  return c;
}
