// The document scroll area's rows, so scroll_to_item can reach what it must show. Pure, no imports, so Node can test it.
//
// GPUI's ScrollHandle.scroll_to_item reveals only a direct child of the scroll area, with the smallest scroll. So the
// open note editor is a row of its own: [head, ...blocks], with the editor right after head (a global note, or a note
// whose block is gone) or right after its block. The spacer at the end is never a target.

/** @param {{ block: number | null } | null | undefined} editing @param {number} blockCount
 *  @returns {{ editor: number | null, block: (i: number) => number }} */
export function docRows(editing, blockCount) {
  const b = editing?.block;
  const editor = !editing ? null : b != null && b >= 0 && b < blockCount ? b + 2 : 1;
  return { editor, block: (i) => i + 1 + (editor !== null && editor <= i + 1 ? 1 : 0) };
}
