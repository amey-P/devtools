// Shows the review inbox (ctrl-shift-i: mod.open {name: "peruse-inbox"}); Esc or ✕ in the inbox closes it.
// The inbox itself is the review mod with props {inbox: true} (mods/peruse/inbox.js), in one floating window
// that remembers where it was dropped (pressing the key again brings it back in place). This copy only opens it,
// then closes itself.
import { View, div } from "gpui-kit";
import { props, openOverlay, closeOverlay, settings } from "herdr";

/** min(1040, 92% of Herdr's width). The viewport is in window px and everything a mod sizes is before zoom.
 *  @returns {number} */
function width() {
  let w = 0;
  try { w = window.viewport_size().width / (Number(settings().zoom) || 1); } catch {}
  return w > 0 ? Math.min(1040, Math.floor(w * 0.92)) : 0.92;
}

export default class ReviewInbox extends View {
  init() {
    openOverlay({ kind: "window", mod: "peruse", props: { inbox: true, float: true }, key: "peruse-inbox", width: width(), height: 0.8 });
    const self = props()?.overlay;
    if (self) closeOverlay(self);
  }

  render() { return div(); }
}
