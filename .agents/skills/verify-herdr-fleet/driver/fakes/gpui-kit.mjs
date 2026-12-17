// Fake "gpui-kit" for the Fleet headless harness.
import { el, PathBuilder } from "../element.mjs";

export class View {}
export const div = () => el("div");
export const svg = (/** @type {string} */ path) => el("svg").src(path);
export const image = (/** @type {string} */ path) => el("image").src(path);
export { PathBuilder };
/** Compatibility export: `checking()` is on herdr in the real host; the harness is never checking. */
export const checking = () => false;
