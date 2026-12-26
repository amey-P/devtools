// The dev copy's main.js (lab.mjs puts it there): the real mod on an opaque, fixed-size stage in one corner of the
// Herdr window, playing a scenario by itself. It takes no keyboard, does nothing outside its own window (_herdr.js,
// _fs.js) and closes by itself, whatever happens to the script that opened it.
import { View, div } from "gpui-kit";
import { appHome, checking, closeOverlay, openOverlay, props } from "herdr";
import Mod from "./_main.js";
import { stage } from "./_herdr.js";
import * as fs from "./_fs.js";
import { PLAN } from "./_plan.js";
import * as scenarios from "./_scenario.js";

const DATA = "data/motion-dev";
const { steps, props: modProps } = scenarios[PLAN.scenario];

/** Files as the scenario names them, in the dev copy's data. In order: a watcher never sees a later one first. */
let queue = Promise.resolve();
const path = (p) => `${appHome()}/${p.replace(`data/${PLAN.name}/`, `${DATA}/`)}`;
const inOrder = (work) => (queue = queue.then(work).catch((e) => { stage.errors.push(String(e)); }));
const files = {
  at: path,
  write: (p, value) => inOrder(async () => {
    const to = path(p);
    await fs.mkdir(to.slice(0, to.lastIndexOf("/")), { recursive: true });
    await fs.writeFile(to, typeof value === "string" ? value : JSON.stringify(value));
  }),
  remove: (p) => inOrder(async () => {
    for (const f of await fs.readdir(path(p))) await fs.unlink(`${path(p)}/${f}`);
    await fs.rmdir(path(p));
  }),
};

export default class Lab extends View {
  init(_props, cx) {
    const p = props() ?? {};
    if (checking()) return;
    const { width } = window.viewport_size();
    if (!p.lab) { // opened by lab.mjs: put the stage at the right-hand side, then go
      // The stage goes 16 px from the right and 60 px from the top, whole, or not at all.
      const room = window.viewport_size();
      if (PLAN.width + 16 > room.width || PLAN.height + 60 > room.height) {
        cx.spawn(async () => { try { await fs.writeFile(`${appHome()}/${DATA}/unfit.json`, JSON.stringify(room)); } finally { closeOverlay(p.overlay); } });
        return;
      }
      openOverlay({ kind: "window", frame: "none", mod: "motion-dev", key: "motion-dev", props: { ...modProps, lab: true, w: width },
        at: { x: width - PLAN.width - 16, y: 60 }, width: PLAN.width, height: PLAN.height });
      closeOverlay(p.overlay);
      return;
    }
    cx.timer.after(PLAN.end, () => closeOverlay(p.overlay)); // first of all
    const handle = cx.focus_handle.bind(cx);
    const handles = [];
    cx.focus_handle = () => { const h = handle(); h.focus = () => {}; handles.push(h); return h; };
    const test = cx.focus_handle();
    if (/\[native code\]/.test(String(test.focus))) { closeOverlay(p.overlay); return; } // couldn't be switched off
    stage.closed = false;
    this.mod = new Mod();
    this.mod.init(p, cx);
    const t0 = Date.now();
    for (const [ms, , act] of steps) {
      cx.timer.after(ms * PLAN.slow, (cx) => {
        try { if (!stage.closed) act(this.mod, cx, files); } catch (e) { stage.errors.push(String(e)); }
        cx.notify();
      });
    }
    cx.timer.every(100, () => { if (handles.some((h) => h.is_focused())) stage.keyboard = true; });
    cx.spawn(async () => fs.writeFile(`${appHome()}/${DATA}/started.json`, JSON.stringify({ t0, x: width - PLAN.width - 16, y: 60, width })));
    cx.timer.after(PLAN.end - 300, (cx) => cx.spawn(async () => fs.writeFile(`${appHome()}/${DATA}/done.json`, JSON.stringify(stage))));
  }
  render(cx) {
    const floor = div().w(PLAN.width).h(PLAN.height).bg("#8c9098").flex().flex_col().items_center();
    return this.mod && !stage.closed ? floor.child(this.mod.render(cx)) : floor;
  }
  close() { this.mod?.close?.(); }
}
