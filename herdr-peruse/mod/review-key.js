// Shared identity helpers for reviews: when is a new request a revision of an earlier one, and which reviews fold
// together in the inbox. Pure JS (no Node or Herdr imports) so both the Node bridge (bin/bridge.mjs) and the
// QuickJS inbox mod (inbox.js) can use it.

/** A question as callers hand it in (AskUserQuestion's shape, raw or normalized). */
/** @typedef {{ question?: string; header?: string; multiSelect?: boolean; context?: string; options?: ({ label?: string; description?: string; preview?: string; recommended?: boolean } | string)[] }} QuestionLike */

/** The fields reviewGroupKey() reads from a request.json. */
/** @typedef {{ terminal?: string | null; kind?: string | null; session?: string | null; file?: string | null; id?: string; questions?: QuestionLike[] }} GroupableRequest */

/** @param {unknown} v @returns {string} */
const str = (v) => (typeof v === "string" ? v.trim() : "");

/** The question's canonical form: only what defines it as the same question (text, header, multi, context, options).
 *  @param {QuestionLike} q @returns {{ question: string; header?: string; multiSelect: boolean; context?: string; options: { label: string; description?: string; preview?: string; recommended?: boolean }[] }} */
function canonicalQuestion(q) {
  const options = (Array.isArray(q?.options) ? q.options : [])
    .map((o) => (typeof o === "string" ? { label: o.trim() } : {
      label: str(o?.label),
      ...(str(o?.description) ? { description: str(o?.description) } : {}),
      ...(str(o?.preview) ? { preview: str(o?.preview) } : {}),
      ...(o?.recommended === true ? { recommended: true } : {}),
    }))
    .filter((o) => o.label)
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  const header = str(q?.header);
  const context = str(q?.context);
  return {
    question: str(q?.question),
    ...(header ? { header } : {}),
    multiSelect: !!q?.multiSelect,
    ...(context ? { context } : {}),
    options,
  };
}

/** A stable signature for a choice request's questions: identical questions (in any order) get the same signature;
 *  different question text, header, pick-one/pick-any or options get a different one. Requests with no valid
 *  question all share the empty signature.
 *  @param {QuestionLike[] | undefined | null} questions @returns {string} */
export function questionSignature(questions) {
  const qs = (Array.isArray(questions) ? questions : [])
    .map(canonicalQuestion)
    .filter((q) => q.question && q.options.length)
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return JSON.stringify(qs);
}

/** Which requests are versions of each other (the inbox folds only these; the bridge versions only these):
 *  - plans (and asks): one agent terminal, kind and session, as before;
 *  - documents and files: the same file (or the request's own id when it has no file), as before;
 *  - quick decisions (choice): the same terminal, kind, session and questionSignature, so two unrelated questions
 *    from the same terminal are separate reviews, while asking the same question again is a revision.
 *  @param {GroupableRequest} req @returns {string} */
export function reviewGroupKey(req) {
  const kind = req?.kind ?? "plan";
  const base = `${req?.terminal ?? ""}|${kind}|${req?.session ?? ""}`;
  if (kind === "choice") return `${base}|${questionSignature(req?.questions)}`;
  if (kind === "doc" || kind === "file") return `${base}|${req?.file ?? req?.id ?? ""}`;
  return base;
}

const RECOMMENDED = /\s*\((?:recommended|recommend)\)\s*$/i;
/** Whether the asking agent recommends this option: pi's `recommended`, or Claude's "(Recommended)" label suffix.
 *  (web/app.js keeps its own copy: the page loads no modules.)
 *  @param {{ label: string; recommended?: boolean }} o @returns {boolean} */
export const isRecommended = (o) => o.recommended === true || RECOMMENDED.test(o.label);
/** The label as shown: without the "(Recommended)" suffix, which the badge says instead (the answer keeps the label).
 *  @param {{ label: string }} o @returns {string} */
export const shownLabel = (o) => o.label.replace(RECOMMENDED, "") || o.label;
