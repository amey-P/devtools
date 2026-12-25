// The sidebar block's height. Pure.

/** The strip with the branch, its state and the line under it (an operation or conflicts change its text, not its height). */
export const STRIP = 56;
/** The line above it while a read has failed. */
export const RETRY = 28;
/** Narrower than this, the section is a rail: one icon and a mark, which fit in STRIP. */
export const RAIL = 160;

/** The error gets a Retry line. @param {string | null} error */
export const canRetry = (error) => Boolean(error) && error !== "Not a git repository" && error !== "No folder";

/**
 * What to ask layout.resize for: just what is drawn while folded, a share of
 * the sidebar while open. Null while reading: the size there is stays.
 * @param {{ open: boolean, width: number, loaded: boolean, error: string | null }} now
 * @returns {{ px: number } | { weight: number } | null}
 */
export function blockSize({ open, width, loaded, error }) {
  if (!loaded && !error) return null;
  if (open && loaded && width >= RAIL) return { weight: 1 };
  return { px: STRIP + (canRetry(error) ? RETRY : 0) };
}

/**
 * What was asked of layout.resize, or "" when the block has another height:
 * Herdr drops the size when the layout file is read again, so it is asked for anew.
 * Called only when the height changed, so a refused size can't loop.
 * @param {string} asked @param {number} height
 */
export function stillAsked(asked, height) {
  const px = asked ? JSON.parse(asked).px : undefined;
  return px !== undefined && Math.abs(px - height) > 1 ? "" : asked;
}
