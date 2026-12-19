// The open card's dossier: a pure model of what Fleet knows about one agent, grouped into
// task, system and activity facts. It formats its own text and imports only pure modules, so
// the UI renders exactly what the model returns and Node tests can run it.
//
// Honest by construction: absent facts are omitted (no fabricated turn 0, progress or reason),
// and long text carries its full normalized value as a tooltip.

import { displayedState, taskOf, flagsOf, nameOf } from "./tree.js";
import { involving } from "./messages.js";

/** @typedef {import("./types").Node} Node */
/** @typedef {import("./types").Term} Term */
/** @typedef {import("./types").History} History */
/** @typedef {import("./types").Message} Message */
/** @typedef {{ label: string, value: string, tip?: string }} Field */
/** @typedef {{ label: string, value: string, tip?: string, hot?: boolean }} Metric */
/** @typedef {{ address: string, label: string, status: string | null, live: boolean }} Link */
/** @typedef {{ id: string, time: string, tip: string, arrow: string, other: string, otherName: string | null, text: string, full: string, note: boolean }} MessageItem */
/**
 * @typedef {{
 *   id: string,
 *   label: string,
 *   state: { word: string, hot: boolean },
 *   reason: string | null,
 *   task: {
 *     metrics: Metric[],
 *     fields: Field[],
 *     progress: { pct: number, value: string, tip: string } | null,
 *   },
 *   system: {
 *     fields: Field[],
 *     flags: string[],
 *     parent: Link | null,
 *     children: Link[],
 *   },
 *   activity: { history: [number, string][] },
 *   messages: { total: number, shown: number, messages: number, notes: number, items: MessageItem[] },
 *   sections: { id: string, label: string }[],
 * }} Dossier
 */

export const TASK_LIMIT = 300;
export const RUN_LIMIT = 110;
export const MESSAGE_LIMIT = 220;
export const MESSAGE_ROWS = 8;

/** @param {number} n */
const pad2 = (n) => String(n).padStart(2, "0");

/** @param {string | null | undefined} text */
const oneLine = (text) => (text == null ? "" : String(text)).replace(/\s+/g, " ").trim();

// What an agent puts before its title: a status glyph or spinner and its separator (from the shipped agents mod).
/** @param {string | null | undefined} s */
const clean = (s) => (s ?? "").replace(/^(?:\[ [!.] \] |[✋⏳]️?(?=\s)|(?!(?:\p{Emoji}️|[#*]⃣))[^\p{L}\p{N}\p{Ps}\p{Pi}\p{Emoji_Presentation}])+/u, "").trim();

/** @param {string | null | undefined} p @param {string | null | undefined} home */
const tilde = (p, home) => (p && home && p.startsWith(home) ? `~${p.slice(home.length)}` : p ?? "");

/** @param {number} ms */
export function duration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h${pad2(m % 60)}` : `${Math.floor(h / 24)}d${pad2(h % 24)}`;
}

/** @param {string | null | undefined} text @param {number} max */
export function clip(text, max) {
  const s = oneLine(text);
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

/** @param {number} at @param {number} now */
export function stamp(at, now) {
  if (typeof at !== "number" || typeof now !== "number" || !Number.isFinite(at) || !Number.isFinite(now)) return "";
  const d = new Date(at);
  const ref = new Date(now);
  if (!Number.isFinite(d.getTime()) || !Number.isFinite(ref.getTime())) return "";
  const hhmm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const ay = d.getFullYear(), am = d.getMonth(), ad = d.getDate();
  const ry = ref.getFullYear(), rm = ref.getMonth(), rd = ref.getDate();
  if (ay === ry && am === rm && ad === rd) return hhmm;
  const days = Math.max(1, Math.round((Date.UTC(ry, rm, rd) - Date.UTC(ay, am, ad)) / 86400000));
  return `${days}d ${hhmm}`;
}

/**
 * The dossier model for one agent node from the context the canvas already has.
 * @param {Node} n
 * @param {{
 *   terms: Map<string, Term>,
 *   messages: Message[],
 *   history?: History,
 *   now: number,
 *   area?: { label: string | null, branch: string | null } | null,
 *   tab?: string | null,
 *   home?: string | null,
 * }} ctx
 * @returns {Dossier}
 */
export function dossier(n, ctx) {
  const term = n.term;
  const terms = ctx.terms;
  const now = ctx.now;
  const live = Boolean(term.live);
  const status = displayedState(n);
  const hot = status === "blocked" || status === "error";
  const state = { word: status, hot };

  /** @type {Metric[]} */
  const metrics = [];
  if (live && term.statusAt != null) metrics.push({ label: "state", value: duration(now - term.statusAt) });
  if (term.created != null) metrics.push({ label: "up", value: duration(now - term.created) });
  if (typeof term.turn === "number" && term.turn > 0) metrics.push({ label: "turn", value: String(term.turn) });

  /** @type {Field[]} */
  const fields = [];
  const nowMsg = term.report?.msg;
  if (nowMsg != null && nowMsg !== "") fields.push({ label: "now", value: String(nowMsg) });
  const title = clean(term.title);
  if (title) fields.push({ label: "title", value: title });
  const task = taskOf(term);
  if (task) {
    const full = oneLine(task);
    if (full) fields.push({ label: "task", value: clip(full, TASK_LIMIT), tip: full });
  }
  if (Array.isArray(term.foreground) && term.foreground.length > 0) {
    const full = oneLine(term.foreground.join(" "));
    if (full) fields.push({ label: "running", value: clip(full, RUN_LIMIT), tip: full });
  }
  if (!live) {
    const ended = [term.reason, term.exit != null ? `exit ${term.exit}` : null].filter(Boolean).join(" · ") || "finished";
    fields.push({ label: "ended", value: ended });
  }

  const progressRaw = term.report?.progress;
  /** @type {{ pct: number, value: string, tip: string } | null} */
  let progress = null;
  if (typeof progressRaw === "number" && Number.isFinite(progressRaw)) {
    const pct = Math.max(0, Math.min(100, progressRaw));
    const rounded = Math.round(pct);
    progress = { pct, value: `${rounded}%`, tip: `progress ${rounded}%` };
  }

  const f = flagsOf(term);
  /** @type {Field[]} */
  const sysFields = [];
  const program = term.program?.name ?? term.app ?? null;
  if (program) sysFields.push({ label: "program", value: String(program) });
  if (f.model) sysFields.push({ label: "model", value: String(f.model) });
  if (f.effort) sysFields.push({ label: "effort", value: String(f.effort) });
  if (f["permission-mode"]) sysFields.push({ label: "permission", value: String(f["permission-mode"]) });
  sysFields.push({ label: "machine", value: term.machine ?? "local" });
  const area = ctx.area ?? null;
  if (area?.label) sysFields.push({ label: "space", value: String(area.label) });
  if (ctx.tab) sysFields.push({ label: "tab", value: String(ctx.tab) });
  if (area?.branch) sysFields.push({ label: "branch", value: String(area.branch) });
  const session = n.headless ? "headless" : n.pane ? "pane" : null;
  if (session) sysFields.push({ label: "session", value: session });
  if (term.cwd) sysFields.push({ label: "cwd", value: tilde(term.cwd, ctx.home), tip: term.cwd });

  /** @type {string[]} */
  const flags = [];
  if (term.keep) flags.push("keep");
  if (term.notify) flags.push("notifies parent");
  if (n.pinned) flags.push("pinned");
  if (term.firstMessage) {
    flags.push(term.firstMessage.sent ? "task sent" : `task not sent${term.firstMessage.reason ? `: ${term.firstMessage.reason}` : ""}`);
  }

  const parentTerm = term.parent ? terms.get(term.parent) ?? null : null;
  /** @type {Link | null} */
  const parent = parentTerm ? {
    address: parentTerm.address,
    label: nameOf(parentTerm),
    status: parentTerm.live ? (parentTerm.status ?? null) : null,
    live: Boolean(parentTerm.live),
  } : null;
  /** @type {Link[]} */
  const children = (n.children ?? []).filter((k) => k.kind === "agent").map((k) => ({
    address: k.id,
    label: k.label,
    status: k.status ?? null,
    live: Boolean(k.term?.live),
  }));

  const all = involving(ctx.messages ?? [], n.id);
  const total = all.length;
  const notes = all.filter(m => m.kind === "note").length;
  const shown = Math.min(MESSAGE_ROWS, total);
  /** @type {MessageItem[]} */
  const items = all.slice(0, MESSAGE_ROWS).map((m) => {
    const out = m.from === n.id || (m.kind === "note" && m.about === n.id);
    const other = (out ? m.to : m.from ?? m.about) ?? "hc";
    const arrow = m.kind === "note" ? (out ? "•→" : "•") : out ? "→" : "←";
    const ot = terms.get(other) ?? null;
    return {
      id: m.id,
      time: stamp(m.at, now),
      tip: m.text,
      arrow,
      other,
      otherName: ot ? nameOf(ot) : null,
      text: clip(m.text, MESSAGE_LIMIT),
      full: m.text,
      note: m.kind === "note",
    };
  });

  return {
    id: n.id,
    label: n.label,
    state,
    reason: hot ? (term.report?.kind ?? null) : null,
    task: { metrics, fields, progress },
    system: { fields: sysFields, flags, parent, children },
    activity: { history: ctx.history?.[n.id] ?? [] },
    messages: { total, shown, messages: total - notes, notes, items },
    sections: [
      { id: "task", label: "task" },
      { id: "system", label: "system" },
      { id: "activity", label: "activity" },
    ],
  };
}
