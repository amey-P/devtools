// Peruse: documents, plans and decisions from agents, to read, annotate and answer in Herdr. This file only picks what
// this copy of the mod shows, by its props:
//   {overlay}               the launcher (launcher.js): opens what is waiting, then closes
//   {pill, w}               the arrival notch (pill.js)
//   {inbox, float}          the review inbox (inbox.js), opened by the peruse-inbox mod
//   {settings, float}       the settings (settings.js), opened by the peruse-settings mod
//   {id} or {kind, file}    a review (reader.js), a decision form included
import { View, div } from "gpui-kit";
import { props, theme } from "herdr";
import { withFont } from "./config.js";
import { Inbox } from "./inbox.js";
import { Launcher } from "./launcher.js";
import { Pill } from "./pill.js";
import { Reader } from "./reader.js";
import { renderReader } from "./reader-view.js";
import { Settings } from "./settings.js";

export default class Peruse extends View {
  /** @param {import("gpui-shell").Props | undefined} _props @param {import("gpui-kit").AsyncContext} cx */
  init(_props, cx) {
    const p = props() ?? {}, overlay = p.overlay ?? null;
    if (p.settings && p.float) this.settingsWindow = new Settings(overlay, cx);
    else if (overlay && !p.id && !p.kind && !p.float && !p.pill) this.launcher = new Launcher(overlay, cx);
    else if (p.pill) this.arrivalPill = new Pill(overlay, cx);
    else if (p.inbox) this.inbox = new Inbox(overlay, cx);
    else this.reader = new Reader(p, cx);
  }

  /** @param {import("gpui-kit").Context} cx @returns {import("gpui-kit").Element} */
  render(cx) {
    if (this.settingsWindow) return withFont(div().size_full(), this.settingsWindow.saved).child(this.settingsWindow.render(theme()));
    if (this.reader) return renderReader(this.reader);
    return this.launcher ? this.launcher.render() : (this.arrivalPill ?? this.inbox).render(cx);
  }

  /** Resolves once what was typed in the settings is written. */
  async close() {
    if (this.settingsWindow) await this.settingsWindow.release();
    else await (this.arrivalPill ?? this.inbox ?? this.reader)?.close();
  }
}
