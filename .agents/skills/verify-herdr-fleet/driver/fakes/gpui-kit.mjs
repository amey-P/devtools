// Fake "gpui-kit" for the Fleet headless harness.
import { el, PathBuilder } from "../element.mjs";

export class View {}
export const div = () => el("div");
export const svg = (/** @type {string} */ path) => el("svg").src(path);
export const image = (/** @type {string} */ path) => el("image").src(path);
export { PathBuilder };
