// A stand-in with the contract's methods, until the real right side is merged.
import { div } from "gpui-kit";

/** @import { Context, Element } from "gpui-kit"
 *  @import { ReviewConfig, Theme } from "./types"
 *  @import { QueueItem } from "./inbox-core.js" */
/** @typedef {{ sz: (n: number) => number, cfg: ReviewConfig | null }} Look */

export class Detail {
  /** @param {Look & { refocusList: () => void, onOutcome: (key: string, outcome: string) => void,
   *    openFull: (item: QueueItem) => void, goToAgent: (item: QueueItem) => void }} _opts @param {Context} _cx */
  constructor(_opts, _cx) { this.typing = false; }
  /** @param {Look} _look */
  configure(_look) {}
  /** @param {QueueItem | null} _item @param {Context} _cx */
  show(_item, _cx) {}
  /** @param {QueueItem} _item @param {Context} _cx */
  update(_item, _cx) {}
  /** @param {Theme} _t @param {{ narrow: boolean, focused: boolean }} _o @returns {Element} */
  render(_t, _o) { return div().id("inbox-detail").size_full(); }
  /** @param {string} _k @param {Context} _cx @returns {boolean} */
  onKey(_k, _cx) { return false; }
  release() {}
}
