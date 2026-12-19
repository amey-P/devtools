import { overview, messages } from "../fixtures.mjs";
import { textOf } from "../element.mjs";
import { label } from "./accuracy.mjs";
import { boxes } from "./narrow.mjs";
import { commit } from "./navigation.mjs";
import { urgentFixture } from "./filterAndNavigation.mjs";

function origin(r) {
  const { mode, space, sel, folded, filterAutoFrom, filter, filtering, filterPrev, spacePans } = r.fleet;
  return JSON.stringify([mode, space, sel, [...folded], filterAutoFrom, filter, filtering, filterPrev,
    r.fleet.getPan(), spacePans, ...["mode","space","folded","pan","spacePans"].map(k => r.storageData[k])]);
}

function restored(r, before) {
  const { runs, closed } = r.current.actions.at(-1).delta;
  r.expect("exact return without dispatch", before === origin(r) && !r.byId("fleet-back") && !runs.length && !closed.length, [before, origin(r)]);
}

function unique(r) {
  const ids = r.view().ids;
  const stops = ids.flatMap(id => r.byId(id).__node().calls.filter(c => c[0] === "tab_index").map(c => c[1]));
  r.expect("unique ids and stops", ids.length === new Set(ids).size && stops.length === new Set(stops).size, { ids, stops });
}

export async function inspector(r) {
  await r.step("fitting inspector", async () => {
    await r.startFresh(messages());
    await r.resize(1400, 900);
    const button = r.byId("fleet-attention");
    r.expect("summary named and focusable", button && label(button).includes("1 needs input") && label(button).includes("0 errors")
      && button.__node().styles.min_h >= 24 && button.__node().styles.min_w >= 24
      && ["role","tab_stop","tab_index","focus"].every(k => button.__node().calls.some(c => c[0] === k)));
    const before = origin(r);
    const map = () => JSON.stringify([r.fleet.cards, boxes(r)]);
    const initial = map();
    await r.click("fleet-attention");
    r.expect("stationary closed map", r.isOpen("t2") && r.byId("fleet-panel") && map() === initial);
    const lead = textOf(r.byId("attention-lead"));
    r.expect("reason and time", lead.includes("Waiting for approval") && lead.includes("30s"), lead);
    const ids = r.view().ids;
    const order = ["fleet-back","attention-lead","act-peek-t2","act-focus-t2","open-messages-t2","go-t2-t1","open-activity-t2","fleet-system"];
    r.expect("section order", order.every((id,i) => ids.includes(id) && (!i || ids.indexOf(id) > ids.indexOf(order[i-1]))) && !r.byId("open-system-t2"), ids);
    unique(r);
    await r.click("fleet-system");
    r.expect("System expands", r.byId("open-system-t2"));
    await r.click("fleet-back");
    restored(r, before);
    await r.coldReopen();
    await r.resize(1400, 900);
    await r.key("n");
    r.expect("same inspector with System persisted", r.byId("fleet-panel") && r.byId("open-system-t2"));
    await r.click("go-t2-t1");
    r.expect("relationship target", r.isOpen("t1") && r.byId("fleet-back"));
    await r.click("fleet-back");
    r.expect("Back skips intermediate jumps", !r.fleet.sel && !r.byId("fleet-panel"));
  });
  await r.step("stale origin", async () => {
    await r.startFresh(overview());
    await r.resize(1400, 900);
    await r.clickCard("card-t3");
    await r.key("n");
    await r.act("remove Docs agent", {}, async () => {
      r.host.terminals = r.host.terminals.filter(t => t.address !== "t3");
      r.host.agents = r.host.agents.filter(a => a.address !== "t3");
      await r.render();
    });
    await r.click("fleet-back");
    r.expect("missing agent leaves no selection", !r.fleet.sel && !r.byId("card-t3") && !r.byId("fleet-back"));
  });
  await r.step("forced reveal, repeated Next and user pan", async () => {
    await r.startFresh(urgentFixture(overview));
    await r.resize(1400, 900);
    await r.wheel(-1800, 0);
    const before = origin(r);
    await r.key("n");
    r.expect("revealed", boxes(r).find(c => c.id === "t2").visible);
    await r.key("n");
    r.expect("next error", r.isOpen("t3"));
    await r.wheel(100, 90);
    await r.key("escape");
    restored(r, before);
  });
  await r.step("folds and previous selection", async () => {
    await r.startFresh(overview());
    await r.resize(1400, 900);
    await r.clickCard("card-t1");
    await r.key("space");
    const before = origin(r);
    await r.key("n");
    r.expect("unfolded", r.byId("card-t2") && r.isOpen("t2"));
    await r.click("fleet-back");
    restored(r, before);
    r.expect("refolded", !r.byId("card-t2") && r.isOpen("t1"));
  });
  for (const editing of [false, true]) await r.step("full detail, resize and Back " + editing, async () => {
    const f = overview();
    f.terminals[1].report.msg = null;
    await r.startFresh(f);
    await r.resize(400, 300);
    await commit(r, "docs");
    if (editing) await r.key("/");
    const before = origin(r);
    await r.click("fleet-attention");
    r.expect("detail replaces map, permission fallback", r.byId("fleet-detail") && !r.byId("card-t1")
      && textOf(r.byId("attention-lead")).includes("permission") && r.fleet.space === "space:s1");
    unique(r);
    await r.resize(1400, 900);
    r.expect("panel on grow", r.byId("fleet-panel") && r.isOpen("t2"));
    await r.resize(400, 300);
    if (editing) await r.click("fleet-back");
    else await r.key("escape");
    restored(r, before);
  });
}
