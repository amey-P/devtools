// The arrival notch, played step by step: in Node by notch.test.mjs, and in real, slowed-down frames by
// scripts/harness/lab.mjs. Each step calls the view's own methods or writes the files an agent would.
//   [ms from the start, name, (view, cx, files) => …]

const SPOOL = "data/peruse";
const option = (/** @type {string} */ label, /** @type {string} */ description = "") => (description ? { label, description } : { label });
export const QUESTIONS = [
  { question: "Which database should the index use?", options: [option("SQLite", "One file, no server"), option("Postgres", "Shared, needs a server")] },
  { question: "Keep the old index until the new one is built?", options: [option("Yes"), option("No")] },
];

/** A waiting review. @param {any} files @param {string} id @param {number} created @param {"plan" | "choice"} [kind] */
export function arrive(files, id, created, kind = "plan") {
  // meta.json first: the notch only lists a review that has both, so it never sees half of one.
  files.write(`${SPOOL}/${id}/meta.json`, { pill: true, pane: null });
  return files.write(`${SPOOL}/${id}/request.json`, { id, kind, mode: "decision", agent: "pi", terminal: "t-none", target: null, cwd: "/", title: id,
    content: "# Plan", file: null, session: null, version: 1, created, space: "elsewhere", tab: "t9", place: "float",
    parent: { app: "pi", space_name: "api", tab_name: id.slice(3), name: null }, ...(kind === "choice" ? { questions: QUESTIONS } : {}) });
}
/** @param {any} files @param {string} id */
export const vanish = (files, id) => files.remove(`${SPOOL}/${id}`);

export const props = { pill: true, w: 1400 };

/** Three reviews wait: open the list, one goes, close it, the rest go. */
export const list = {
  props,
  seed(/** @type {any} */ files) { arrive(files, "rv-one", 1); arrive(files, "rv-two", 2); arrive(files, "rv-three", 3); },
  steps: /** @type {import("../../scripts/harness/host.mjs").Step[]} */ ([
    [0, "arrive", () => {}],
    [500, "open list", (v, cx) => v.arrivalPill.toggle(cx)],
    [1000, "one goes", (_v, _cx, files) => vanish(files, "rv-two")],
    [1400, "close list", (v, cx) => v.arrivalPill.toggle(cx)],
    [1800, "all go", (v, cx) => v.arrivalPill.later(cx)],
  ]),
};

/** A decision is answered in the notch: two questions, back, answered again, undone, folded. */
export const card = {
  props,
  seed(/** @type {any} */ files) { arrive(files, "rv-ask", 1, "choice"); },
  steps: /** @type {import("../../scripts/harness/host.mjs").Step[]} */ ([
    [0, "arrive", () => {}],
    [500, "open card", (v, cx) => v.arrivalPill.answerOrOpen(v.arrivalPill.items[0], cx)],
    [1100, "first pick", (v, cx) => v.arrivalPill.pick(0, cx)],
    [1600, "last pick", (v, cx) => v.arrivalPill.pick(1, cx)],
    [2000, "undo", (v, cx) => v.arrivalPill.undo(cx)],
    [2500, "fold", (v, cx) => v.arrivalPill.fold(cx, true)],
  ]),
};
