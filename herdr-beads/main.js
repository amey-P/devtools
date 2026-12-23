// Beads: the focused repo's beads (`bd`), as a sidebar section and a floating board.
import { View, div } from "gpui-kit";

export default class Beads extends View {
  render() {
    return div().h(28).child("Beads");
  }
}
