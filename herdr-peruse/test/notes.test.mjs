// The changes to a review's notes (mod/notes.js), on plain data.
//   node --test herdr-peruse/test/notes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { addNote, editNote, holds, isPartial, isRepeat, lastId, pickOption, reanchor, removeNote, saysSomething } from "../mod/notes.js";

/** Fails on any change to what is passed in. */
const frozen = (list) => Object.freeze(list.map((a) => Object.freeze({ ...a })));
const note = (id, block, quote, more = {}) => ({ id, block, type: "comment", quote, text: "t", created: 1, ...more });
const block = (src, more = {}) => ({ kind: "para", src, line: 0, level: 0, ...more });

test("add, edit and remove give a new list and leave the old one alone", () => {
  const was = frozen([note("n1", 0, "a"), note("n2", 1, "b")]);
  assert.deepEqual(addNote(was, note("n3", 2, "c", { file: undefined })).at(-1), note("n3", 2, "c"), "no `file` on the main page");
  assert.equal(addNote(was, note("n3", 2, "c", { file: "/a.md" })).at(-1).file, "/a.md");
  assert.deepEqual(editNote(was, "n2", { text: "new" }).map((a) => a.text), ["t", "new"]);
  assert.deepEqual(removeNote(was, "n1").map((a) => a.id), ["n2"]);
});

test("the last id is the highest used, not the count, and odd ids don't break it", () => {
  assert.equal(lastId([]), 0);
  assert.equal(lastId([note("n7", 0, ""), note("n2", 0, "")]), 7);
  assert.equal(lastId([note("x", 0, ""), note("y", 0, "")]), 2);
});

test("an empty note, or a replacement that changes nothing, isn't one; a deletion needs no words", () => {
  assert.deepEqual([saysSomething({ type: "comment" }, " \n"), saysSomething({ type: "comment" }, "a"), saysSomething({ type: "delete" }, "")], [false, true, true]);
  assert.deepEqual([saysSomething({ type: "replace", quote: "as is" }, " as is "), saysSomething({ type: "replace", quote: "as is" }, "new")], [false, true]);
});

test("picking: one per block, or several in the options' order; again takes it back; the last one takes the note", () => {
  const options = [{ label: "A" }, { label: "B" }, { label: "C" }], fresh = { id: "n9", created: 5 };
  const one = block("q", { kind: "choice", question: "Which?", options }), many = { ...one, multi: true };
  const pick = (list, b, ...labels) => labels.reduce((l, x) => frozen(pickOption(l, b, 3, x, fresh)), list);
  assert.deepEqual(pick([], one, "B"), [{ id: "n9", block: 3, type: "choice", quote: "q", question: "Which?", picked: ["B"], text: "B", created: 5 }]);
  assert.deepEqual(pick([], one, "B", "A").map((a) => a.picked), [["A"]]);
  assert.deepEqual(pick([], many, "C", "A").map((a) => a.text), ["A, C"]);
  assert.deepEqual(pick([], many, "C", "A", "C").map((a) => a.picked), [["A"]]);
  const other = frozen([note("n1", 3, "q")]);
  assert.deepEqual(pick(other, one, "B", "B"), other, "a comment on the same block stays");
});

test("a quote is found as written or as it reads, and is partial when it isn't the whole block", () => {
  const b = block("It is **checked** now");
  assert.deepEqual([holds(b, "**checked**"), holds(b, "is checked"), holds(b, "gone"), holds(undefined, "x")], [true, true, false, false]);
  assert.deepEqual([isPartial({ block: 0, quote: "checked" }, [b]), isPartial({ block: 0, quote: b.src }, [b]), isPartial({ block: null, quote: "x" }, [b]), isPartial({ block: 0 }, [b])], [true, false, false, false]);
});

test("re-anchoring: stay, else the nearest block with the quote, else stale, and back", () => {
  const blocks = ["same", "x", "far", "x", "x", "same"].map((s) => block(s));
  const { notes, moved } = reanchor(frozen([note("stay", 0, "same"), note("near", 2, "same"), note("lost", 1, "nowhere"),
    note("general", null, null, { type: "general" }), note("hop", 1, "nowhere", { file: "/b.md" })]), blocks);
  assert.deepEqual(notes.map((a) => [a.id, a.block, a.stale]), [["stay", 0, undefined], ["near", 0, false], ["lost", null, true], ["general", null, undefined], ["hop", 1, undefined]]);
  assert.equal(moved, true);
  assert.equal(reanchor([note("far", 4, "same")], blocks).notes[0].block, 5, "the nearest, not the first");
  assert.equal(reanchor([note("stay", 0, "same")], blocks).moved, false);
  assert.deepEqual(reanchor([note("back", null, "far", { stale: true })], blocks).notes[0], note("back", 2, "far", { stale: false }));
  assert.deepEqual(reanchor([note("cut", 9, "gone")], blocks).notes[0].block, null, "its block no longer exists");
});

test("a chord that comes twice at once is one", () => {
  assert.deepEqual([isRepeat(1000, 1249), isRepeat(1000, 1250), isRepeat(0, 1000)], [true, false, false]);
});
