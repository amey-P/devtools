// What a review's text is and how it becomes blocks: shared by the review (reader.js) and the inbox. The reader is passed
// in, so this has no herdr or gpui imports and Node tests it. What to redraw, and when, is the caller's.
/** @import { Block, ReviewRequest } from "./types.js" */

import { splitBlocks, splitHtmlBlocks } from "./blocks.js";

const MARKDOWN = /\.(md|mdx|markdown|txt|text)$/i;
export const HTML = /\.x?html?$/i;

/** Reads a file: null (or a rejection) when it can't. In the mod, `(p) => readTextFile(p)`, with `{ on }` for another machine.
 *  @typedef {(path: string) => Promise<string | null>} ReadFile */

/** Non-markdown files (code, logs) become fenced chunks, one per blank-line-separated run, so each is annotatable.
 *  @param {string} text @param {string | null} file @returns {string} */
export function asMarkdown(text, file) {
  if (!file || MARKDOWN.test(file) || HTML.test(file)) return text;
  const ext = (/\.([\w+-]+)$/.exec(file)?.[1] ?? "").toLowerCase();
  const chunks = text.replace(/\r\n?/g, "\n").split(/\n\s*\n/).filter((c) => c.trim());
  return chunks.map((c) => { const ticks = /```/.test(c) ? "````" : "```"; return `${ticks}${ext}\n${c}\n${ticks}`; }).join("\n\n");
}

/** The blocks of `text`, split by what `file` is (null: markdown).
 *  @param {string} text @param {string | null} file @returns {Block[]} */
export const toBlocks = (text, file) => (file && HTML.test(file) ? splitHtmlBlocks(text) : splitBlocks(asMarkdown(text, file)));

/** A file as it is now. `text` is null when it can't be read, and `error` says so.
 *  @param {string} file @param {ReadFile} read @returns {Promise<{ text: string | null, error: string | null }>} */
export async function fileText(file, read) {
  let text = null;
  try { text = await read(file); } catch {}
  return { text, error: text === null ? `Can't read ${file}.` : null };
}

/** A request's text: a send-mode review of a file shows the live file, anything else what the agent sent.
 *  @param {Pick<ReviewRequest, "mode" | "file" | "plan"> & { content?: string }} req @param {ReadFile} read
 *  @returns {Promise<{ text: string | null, error: string | null }>} */
export async function requestText(req, read) {
  if (req.mode === "send" && req.file) return fileText(req.file, read);
  return { text: req.content ?? req.plan ?? "", error: null };
}
