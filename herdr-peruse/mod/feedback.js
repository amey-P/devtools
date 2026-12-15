// Annotations -> the markdown the agent receives.
// An annotation: { id, block: index | null (general, or stale), type: "comment" | "delete" | "replace" | "general" | "choice", quote, text, stale? }
// A choice (a pick in a ```choice block, see blocks.js) also has {question, picked: [labels]}; its text is the picks joined.
import { plain } from "./blocks.js";

/** @param {string} s @param {number} [n] @returns {string} */
const clip = (s, n = 70) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? one.slice(0, n - 1) + "…" : one;
};
/** @param {string} s @returns {string} */
const quoted = (s) => s.split("\n").map((l) => `> ${l}`).join("\n");
/** @param {string} s @returns {string} */
const fenced = (s) => {
  const ticks = /```/.test(s) ? "````" : "```";
  return `${ticks}\n${s}\n${ticks}`;
};

/**
 * Orders annotations as they appear in the plan, general ones last.
 * @param {import("./types.js").Annotation[]} anns @returns {import("./types.js").Annotation[]}
 */
export function ordered(anns) {
  return [...anns].sort((a, b) => (a.block ?? 1e9) - (b.block ?? 1e9) || a.created - b.created);
}

/** The wording, as in config.defaults.json `prompts.feedback` (the review passes the person's settings). */
export const LABELS = {
  intro: "I've reviewed {subject} and have {count} of feedback:",
  sections: { remove: "Remove this", change: "Change this", on: "Feedback on: \"{quote}\"", decision: "Decision: \"{quote}\"", general: "General feedback", generalOnly: "Feedback" },
};
/** @param {import("./types.js").Text} v @param {Record<string, string>} vars @returns {string} */
const fill = (v, vars) => (Array.isArray(v) ? v.join("\n") : String(v)).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m));

/**
 * `subject`: what was reviewed, for the intro ("this plan", "`docs/spec.md`", "your last reply").
 * `intro`: a string, or (count) => string, replacing the intro. `labels`: {intro, sections}, see LABELS.
 */
/** `file` relative to the folder of `mainFile` (POSIX, absolute paths); `../` for files outside it.
 *  @param {string} mainFile @param {string} file @returns {string} */
export function relativeTo(mainFile, file) {
  const dir = mainFile.split("/").slice(0, -1).filter(Boolean);
  const to = file.split("/").filter(Boolean);
  let i = 0;
  while (i < dir.length && i < to.length - 1 && dir[i] === to[i]) i++;
  return [...dir.slice(i).map(() => ".."), ...to.slice(i)].join("/");
}

/** The review's notes in groups: main-page notes (`file: null`) first, then one group per hopped file by earliest `created`;
 *  each group in block order. @param {import("./types").Annotation[]} anns
 *  @returns {{ file: string | null, notes: import("./types").Annotation[] }[]} */
export function fileGroups(anns) {
  const list = ordered(anns);
  /** @type {Map<string, import("./types").Annotation[]>} */
  const by = new Map();
  for (const a of list) if (a.file) by.set(a.file, [...(by.get(a.file) ?? []), a]);
  const first = (/** @type {string} */ f) => Math.min(...by.get(f).map((a) => a.created ?? 0));
  const main = list.filter((a) => !a.file);
  return [...(main.length ? [{ file: null, notes: main }] : []), ...[...by.keys()].sort((x, y) => first(x) - first(y)).map((file) => ({ file, notes: by.get(file) }))];
}

/** The label of a hopped file's group: relative to the main file's folder; with no main file, the absolute path
 *  (home shown as `~` when `home` is given). @param {string} file @param {string | null | undefined} mainFile @param {string | undefined} home */
export function fileLabel(file, mainFile, home) {
  if (mainFile) return relativeTo(mainFile, file);
  if (home && (file === home || file.startsWith(home.replace(/\/$/, "") + "/"))) return "~" + file.slice(home.replace(/\/$/, "").length);
  return file;
}

/**
 * Notes made on hopped pages (`file`) follow the main page's notes, one `## From <label>` group per file, ordered
 * by each group's earliest note; numbering continues across groups.
 * @param {import("./types").Annotation[]} anns
 * @param {import("./types").MarkdownOpts} [opts]
 * @param {{ mainFile?: string | null, home?: string }} [where] `mainFile`: the review's own file; `home`: for `~` when it has none
 */
export function toMarkdown(anns, { heading = "Plan Feedback", intro, subject = "this plan", labels = LABELS } = {}, { mainFile = null, home } = {}) {
  const sec = { ...LABELS.sections, ...labels?.sections };
  const list = ordered(anns).filter((a) => a.type !== "general" || a.text.trim());
  if (!list.length) return "";
  const all = fileGroups(list);
  const mainList = all.find((g) => !g.file)?.notes ?? [];
  const hopGroups = all.filter((g) => g.file);
  const out = [`# ${heading}`, ""];
  const pieces = `${list.length} piece${list.length === 1 ? "" : "s"}`;
  out.push(typeof intro === "function" ? intro(list.length) : fill(intro ?? labels?.intro ?? LABELS.intro, { subject, count: pieces }), "");
  let n = 0;
  /** @param {import("./types").Annotation} a */
  const specificNote = (a) => {
    n++;
    const q = a.quote ?? "";
    if (a.type === "choice") {
      out.push(`## ${n}. ${fill(sec.decision ?? LABELS.sections.decision, { quote: clip(a.question ?? plain(q), 90) })}`, "",
        `**Picked:** ${(a.picked ?? []).join(", ") || a.text.trim()}`, "");
    } else if (a.type === "delete") {
      out.push(`## ${n}. ${fill(sec.remove, {})}`, "", fenced(q), "");
      if (a.text.trim()) out.push(a.text.trim(), "");
    } else if (a.type === "replace") {
      out.push(`## ${n}. ${fill(sec.change, {})}`, "", "**From:**", fenced(q), "", "**To:**", fenced(a.text.trim()), "");
    } else {
      out.push(`## ${n}. ${fill(sec.on, { quote: clip(plain(q)) })}`, "", quoted(q), "", a.text.trim(), "");
    }
  };
  const mainSpecific = mainList.filter((a) => a.type !== "general");
  mainSpecific.forEach(specificNote);
  const mainGeneral = mainList.filter((a) => a.type === "general");
  if (mainGeneral.length) {
    out.push(`## ${fill(mainSpecific.length || hopGroups.length ? sec.general : sec.generalOnly, {})}`, "");
    for (const a of mainGeneral) out.push(a.text.trim(), "");
  }
  for (const { file: f, notes: g } of hopGroups) {
    out.push(`## From ${fileLabel(f, mainFile, home)}`, "");
    g.filter((a) => a.type !== "general").forEach(specificNote);
    for (const a of g.filter((a) => a.type === "general")) out.push(a.text.trim(), "");
  }
  out.push("---");
  return out.join("\n");
}
