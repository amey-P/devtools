import { overview } from "../fixtures.mjs";
import { commit } from "./navigation.mjs";
import { textOf } from "../element.mjs";

export async function search(r) {
  for (const query of ["blocked", "permission", "docs", "zzz"]) await r.step("committed " + query, async () => {
    await r.startFresh(overview());
    await r.resize(1100, 700);
    await commit(r, query);
    const id = query === "docs" ? "t3" : query === "zzz" ? null : "t2";
    for (const shift of [false, true]) {
      await r.key("tab", { shift });
      r.expect("Tab restricted to " + id, r.fleet.sel === id, r.fleet.sel);
    }
    r.expect("global matches", textOf(r.byId("fleet-matches")).includes(id ? "1" : "0"));
    if (query === "docs") {
      await r.key("enter");
      const { runs, closed } = r.current.actions.at(-1).delta;
      r.expect("one focus and close", runs.length === 1 && runs[0].cmd === "agent.focus" && runs[0].args.terminal === id && closed.length === 1);
    } else {
      await r.click("fleet-filter-clear");
      r.expect("committed Clear", !r.fleet.filter && !r.byId("fleet-matches"));
    }
  });
  await r.step("two spaces", async () => {
    await r.startFresh(overview());
    await r.resize(400, 300);
    await commit(r, "claude");
    r.expect("global count across spaces", textOf(r.byId("fleet-matches")).includes("2"));
    for (const id of ["t1", "t3", "t1"]) {
      await r.key("tab");
      r.expect("cycle " + id, r.fleet.sel === id && r.isOpen(id));
    }
    await r.key("n");
    r.expect("urgency remains global", r.isOpen("t2"));
  });
}

export async function helpKeys(r) {
  for (const [key, opts] of [["/", { shift: true, keyChar: "?" }], ["/", { keyChar: "?" }], ["?", {}]]) {
    await r.step("Help " + key + JSON.stringify(opts), async () => {
      await r.startFresh(overview());
      await r.key(key, opts);
      r.expect("Help without filter", r.byId("fleet-help-overlay") && !r.fleet.filtering);
      await r.click("fleet-filter");
      await r.type("a?");
      r.expect("literal question mark", !r.byId("fleet-help-overlay") && r.fleet.filter === "a?");
      await r.key("escape");
      r.expect("cancel edit", !r.fleet.filtering && !r.fleet.filter);
      await r.key("/");
      await r.type("docs");
      await r.click("fleet-help");
      r.expect("Help commits", r.byId("fleet-help-overlay") && !r.fleet.filtering && r.fleet.filter === "docs");
    });
  }
}
