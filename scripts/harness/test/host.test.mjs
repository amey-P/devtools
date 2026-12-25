// The harness itself, on a tiny mod.
//   node --test scripts/harness/test/*.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load, walk } from "../host.mjs";

const MOD = mkdtempSync(join(tmpdir(), "tiny-mod-"));
after(() => rmSync(MOD, { recursive: true, force: true }));
writeFileSync(join(MOD, "main.js"), `import { View, div, PathBuilder } from "gpui-kit";
import { props, closeOverlay, openOverlay, watchFolder } from "herdr";
const stopPress = (_e, cx) => cx.stop_propagation();
export default class Tiny extends View {
  init(_p, cx) { this.p = props(); this.width = 100; this.log = []; this.on = false; this.api = { div, openOverlay, closeOverlay, watchFolder }; }
  render() {
    const hear = (name) => (e, cx) => { this.log.push([name, e]); cx.notify(); };
    return div().id("root").on_mouse_down("left", stopPress)
      .on_size_change((size, cx) => { this.width = size.width; cx.notify(); })
      .child(div().id("button").on_click((e, cx) => { this.on = !this.on; cx.notify(); }))
      .child(div().id("still").on_mouse_down("left", stopPress))
      .child(div().id("list").on_scroll_wheel(hear("wheel")).on_hover(hear("list hover")).child(div().id("row").on_hover(hear("row hover"))))
      .child(div().id("bar").w(this.width).transition("width", 100).opacity(this.on ? 1 : 0).spring("opacity", { response: 200 }))
      .child(this.on ? div().id("late").opacity(1).transition("opacity", 100) : div().opacity(0).transition("opacity", 100))
      .child(window.paint_path(PathBuilder.stroke(2).move_to(0, 0).line_to(3, 4).line_to(5, 6).build(), "#fff"));
  }
  close() { closeOverlay(this.p.overlay); }
}
`);
const tiny = async (t) => { const host = await load(MOD); t.after(() => host.close()); return { host, copy: await host.open() }; };

test("a click nothing takes is an error, unless the test says so; and then nothing may take it", async (t) => {
  const { copy } = await tiny(t);
  await assert.rejects(copy.click("still"), /nothing takes a left click on still/); // only stop_propagation, on it and around it
  await copy.click("still", { inert: true });
  await assert.rejects(copy.click("button", { inert: true }), /button takes a left click/);
  await assert.rejects(copy.click("nowhere"), /nothing drawn/);
});

test("other events arrive: sizes and hovers where they are, wheels around it too", async (t) => {
  const { copy } = await tiny(t);
  await copy.send("root", "on_size_change", { width: 60, height: 10 });
  assert.equal(copy.get("bar").styles.w[0], 60);
  await copy.send("row", "on_hover", true);
  await copy.send("row", "on_scroll_wheel", { delta: { x: 0, y: 3 } });
  assert.deepEqual(copy.view.log, [["row hover", true], ["wheel", { delta: { x: 0, y: 3 } }]]);
  await assert.rejects(copy.send("button", "on_mouse_move", {}), /nothing takes on_mouse_move/);
});

test("moves: only a value that has motion and changed, with where it came from; never a first draw", async (t) => {
  const { host, copy } = await tiny(t);
  copy.draw();
  assert.deepEqual(host.moves, []);
  await host.advance(40);
  await copy.click("button");
  assert.deepEqual(host.moves.map(({ id, prop, from, to, kind }) => [id, prop, from, to, kind]), [["bar", "opacity", 0, 1, "spring"]]); // "late" is new
  assert.equal(host.moves[0].at, host.state.now);
});

test("a path keeps the calls that drew it", async (t) => {
  const { copy } = await tiny(t);
  assert.deepEqual(walk(copy.tree).find((n) => n.node.tag === "path").node.styles.new, [[["stroke", 2], ["move_to", 0, 0], ["line_to", 3, 4], ["line_to", 5, 6]], "#fff"]);
});

test("a view may close itself while it closes", async (t) => {
  const { host, copy } = await tiny(t);
  copy.close();
  assert.deepEqual(host.did.closed, [copy.props.overlay]);
});

// What Herdr refuses, so a mod that does it can't pass here.
const wrong = async (t, act) => { const { host, copy } = await tiny(t); await act(copy.view, copy, host); };

test("a handler's cx is no good after an await; a task's is", (t) => wrong(t, async (view, copy) => {
  const press = (fn) => { copy.view.render = () => view.api.div().id("x").on_click(fn); copy.draw(); return copy.click("x"); };
  let failed = null;
  await press(async (_e, cx) => { await null; try { cx.notify(); } catch (e) { failed = e; } });
  assert.match(String(failed), /stale context: cx.notify/);
  await press((_e, cx) => cx.spawn(async (cx) => { await null; cx.notify(); }));
}));

test("a draw may not ask for another, use an element twice, or draw nothing", (t) => wrong(t, async (view, copy) => {
  view.render = (cx) => { cx.notify(); return view.api.div(); };
  assert.throws(() => copy.draw(), /notify\(\) while rendering/);
  view.render = () => { const e = view.api.div(); return view.api.div().child(e).child(e); };
  assert.throws(() => copy.draw(), /already a child/);
  view.render = () => undefined;
  assert.throws(() => copy.draw(), /returned no element/);
}));

test("a closed copy hears nothing, starts nothing and takes no clicks", (t) => wrong(t, async (view, copy, host) => {
  const heard = [];
  copy.cx.spawn(async (cx) => { for (;;) { await view.api.watchFolder(`${host.home}/data`); heard.push("watch"); cx.timer.after(5, () => heard.push("timer")); } });
  host.write("data/a", ""); await host.advance(10);
  assert.deepEqual(heard, ["watch", "timer"]);
  copy.close();
  copy.cx.timer.after(5, () => heard.push("late"));
  host.write("data/b", ""); await host.advance(10);
  assert.deepEqual(heard, ["watch", "timer"]);
  await assert.rejects(copy.click("button"), /its window has closed/);
}));

test("a window opened under a key that is up keeps its place", (t) => wrong(t, async (view, _copy, host) => {
  const { openOverlay, closeOverlay } = view.api, place = () => host.did.opened.at(-1).at;
  const first = openOverlay({ key: "k", at: { x: 1, y: 0 } });
  const second = openOverlay({ key: "k", at: { x: 2, y: 0 } });
  assert.deepEqual(place(), { x: 1, y: 0 });
  closeOverlay(first); // no longer the one that is up
  openOverlay({ key: "k", at: { x: 3, y: 0 } });
  assert.deepEqual(place(), { x: 1, y: 0 });
  closeOverlay(host.did.opened.at(-1).id);
  openOverlay({ key: "k", at: { x: 4, y: 0 } });
  assert.deepEqual([place(), second], [{ x: 4, y: 0 }, "o3"]);
}));
