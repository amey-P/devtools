import { overview, wide } from "../fixtures.mjs";
import { label } from "./accuracy.mjs";

const style = (r, id) => r.byId(id).__node().styles;
export function boxes(r) {
  const plane = style(r, "fleet-plane");
  const width = r.fleet.width - (r.byId("fleet-rail") ? 184 : 0);
  const height = r.fleet.height - 64 - style(r, "fleet-legend").h;
  return r.fleet.cards.map(({ id }) => {
    const c = style(r, "card-" + id);
    const x = plane.left + c.left, y = plane.top + c.top;
    return { id, x, y, inside: x >= 0 && x + c.w <= width, vertical: y >= 0 && y + c.h <= height,
      visible: x < width && y < height && x + c.w > 0 && y + c.h > 0 };
  });
}
export async function narrow(r) {
  for (const w of [400, 420, 475, 476, 520]) await r.step("scope at " + w, async () => {
    await r.startFresh(overview());
    await r.resize(w, 300);
    const home = () => {
      const cards = boxes(r);
      r.expect("both cards contained, root visible", cards.map(c => c.id).sort().join() === "t1,t2"
        && cards.every(c => c.inside) && cards.find(c => c.id === "t1").vertical, cards);
    };
    home();
    r.expect("computed picker breakpoint", Boolean(r.byId("fleet-picker")) === (w < 476) && Boolean(r.byId("fleet-rail")) === (w >= 476));
    await r.wheel(-120, -220);
    r.expect("real pan", !boxes(r)[0].vertical);
    await r.click("fleet-home");
    home();
    await r.key("tab");
    await r.key("tab");
    r.expect("reveal reaches child", r.isOpen("t2") && boxes(r).find(c => c.id === "t2").vertical);
    await r.key("escape");
    if (w < 476) {
      const picker = r.byId("fleet-picker");
      r.expect("picker name and target", label(picker).includes("space") && style(r, "fleet-picker").min_h >= 24);
      await r.click("fleet-picker");
      r.expect("includes empty scratch", r.hasText("scratch"));
      await r.click("rail-space:s2");
      r.expect("picker persists Docs", r.byId("card-t3") && r.storageData.space === '"space:s2"' && !r.byId("rail-overview"));
      await r.coldReopen();
      await r.resize(w, 300);
      r.expect("Docs cold", r.byId("card-t3"));
      await r.key("[");
      r.expect("previous", r.byId("card-t1"));
      await r.key("]");
      r.expect("next", r.byId("card-t3"));
      await r.click("fleet-picker");
      await r.click("rail-overview");
      r.expect("overview", !r.byId("fleet-picker") && !r.fleet.scoped);
    }
  });
}

export async function recovery(r) {
  const blank = () => !boxes(r).some(b => b.visible);
  for (const w of [1100, 620]) await r.step("recover pan " + w, async () => {
    await r.startFresh(overview());
    const resize = () => r.resize(w, w === 620 ? 320 : 700);
    await resize();
    if (w === 620) await r.clickCard("card-t2");
    else await r.key("n");
    await r.wheel(-1700, 0);
    r.expect("blank with recovery", blank() && r.hasText("Show agents"), boxes(r));
    await r.coldReopen();
    await resize();
    r.expect("still offered", blank() && r.byId("fleet-show-agents"));
    await r.click("fleet-show-agents");
    r.expect("agents visible", !blank() && !r.byId("fleet-show-agents") && !r.storageData.pan);
  });
  await r.step("moved cards", async () => {
    await r.startFresh(overview());
    await r.resize(620, 320);
    await r.key("z");
    for (const id of ["t1", "t2", "t3"]) await r.drag("card-" + id, 2000, 0);
    const offsets = r.storageData.moved;
    await r.coldReopen();
    await r.resize(1100, 700);
    r.expect("pinned and blank", blank() && offsets && !r.fleet.scoped);
    await r.click("fleet-show-agents");
    r.expect("recover without deleting offsets", !blank() && offsets === r.storageData.moved);
  });
  for (const key of ["enter", "p"]) for (const pan of [true, false]) await r.step(key + " pan " + pan, async () => {
    await r.startFresh(overview());
    await r.resize(1100, 700);
    await r.clickCard("card-t2");
    if (pan) {
      await r.wheel(-1700, 0);
      await r.key(key);
      const { runs, closed } = r.current.actions.at(-1).delta;
      r.expect("reveal only", !runs.length && !closed.length && boxes(r).find(c => c.id === "t2").visible);
    }
    await r.key(key);
    const { runs, closed } = r.current.actions.at(-1).delta;
    r.expect("dispatch once", runs.length === 1 && runs[0].cmd === (key === "p" ? "terminal.peek" : "agent.focus")
      && runs[0].args.terminal === "t2" && closed.length === Number(key === "enter"));
  });
}

export async function badges(r) {
  for (const pairs of [[[10,11],[11,10]], [[11,13],[10,14]]]) await r.step("badge spacing " + pairs, async () => {
    const f = wide();
    for (const [a,b] of pairs) f.screens["t" + b] = `<hc from="t${a} pi">hello</hc>`;
    await r.startFresh(f);
    await r.resize(1400, 800);
    const rects = pairs.map(([a,b]) => style(r, `edge-t${a}-t${b}`));
    r.expect("24px badges with 4px separation", rects.every((a,i) => a.w >= 24 && a.h >= 24
      && rects.slice(i+1).every(b => a.left+a.w+4 <= b.left || b.left+b.w+4 <= a.left
        || a.top+a.h+4 <= b.top || b.top+b.h+4 <= a.top)), rects);
  });
}
