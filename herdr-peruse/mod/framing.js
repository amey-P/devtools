// How feedback is headed, for code outside the review view (the web server, bin/web.mjs).
// The same wording as main.js `framing` and `approve()`: main.js keeps its own copy, so a change here goes there too.
// Pure: imports only config-core.js, so both Node and QuickJS can load it.
/** @import { MarkdownOpts, Prompts, ReviewKind } from "./types.js" */
import { text } from "./config-core.js";

/** The last path segment. @param {string | null | undefined} f @returns {string} */
const base = (f) => /** @type {string} */ ((f ?? "").split(/[\\/]/).pop());

/** The fields of a review that decide its framing.
 *  @typedef {{ kind: ReviewKind; file?: string | null; title?: string | null }} Framed */

/** The heading, subject and labels for a review's feedback (deny / send).
 *  @param {Framed} r @param {Prompts | null | undefined} prompts @param {string} home
 *  @returns {MarkdownOpts} */
export function framing(r, prompts, home) {
  const k = r.kind;
  const fb = prompts?.feedback;
  const labels = fb ? { intro: fb.intro, sections: fb.sections } : undefined;
  if (k === "plan" || k === "reply") {
    const f = fb?.[k] ?? (k === "plan" ? { heading: "Plan Feedback", subject: "this plan" } : { heading: "Feedback on your last reply", subject: "your last reply" });
    return { heading: text(f.heading), subject: text(f.subject), labels };
  }
  const file = r.file ?? null;
  const title = r.title || (k === "file" ? base(file) || "File" : k === "doc" ? base(file) || "Document" : "Review");
  const name = file ? base(file) : title;
  const path = file ? (home && file.startsWith(home) ? "~" + file.slice(home.length) : file) : null;
  const f = (k === "doc" ? fb?.doc : null) ?? fb?.file
    ?? (k === "doc" ? { heading: "Notes on {name}", subject: "`{path}`" } : { heading: "Feedback on {name}", subject: "`{path}`" });
  const vars = { name, path: path ?? title };
  const subject = path ? text(f.subject, vars) : `"${title}"`;
  return { heading: text(f.heading, vars), subject, labels };
}

/** The heading and intro for notes sent with an approval.
 *  @param {Framed} r @param {Prompts | null | undefined} prompts @param {string} home
 *  @returns {MarkdownOpts} */
export function notesFraming(r, prompts, home) {
  const plan = r.kind === "plan";
  const n = prompts?.notes?.[plan ? "plan" : "other"]
    ?? (plan ? { heading: "Implementation notes", intro: "Notes on the approved plan:" } : { heading: "Notes", intro: "Approved, with these notes:" });
  return { heading: text(n.heading), intro: text(n.intro), labels: framing(r, prompts, home).labels };
}
