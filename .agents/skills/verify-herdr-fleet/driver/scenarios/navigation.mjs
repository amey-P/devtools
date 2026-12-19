import { overview, crossSpace } from "../fixtures.mjs";

const web = "space:s1", docs = "space:s2";
async function start(r, fixture = overview(), width = 620) {
  await r.startFresh(fixture);
  await r.resize(width, width === 620 ? 320 : 700);
}
export async function commit(r, text) {
  await r.key("/");
  await r.type(text);
  await r.key("enter");
}
function space(r, shown, preferred, id = null) {
  const f = r.fleet;
  r.expect(`show ${shown}, prefer ${preferred}, select ${id}`,
    f.scoped && f.space === shown && r.storageData.space === JSON.stringify(preferred) &&
    f.sel === id && (!id || r.isOpen(id)), [f.space, r.storageData.space, f.sel]);
}

export async function navigation(r) {
  for (const action of ["n", "click", "rail", "saved"]) {
    await r.step("docs filter then " + action, async () => {
      await start(r);
      if (action === "saved") await r.click("rail-" + docs);
      await commit(r, "docs");
      const saved = action === "saved" ? docs : undefined;
      space(r, docs, saved);
      r.expect("transient origin", r.fleet.filterAutoFrom === (saved ? null : web));
      if (action === "rail") await r.click("rail-" + web);
      else if (action === "click") await r.click("fleet-next");
      else await r.key("n");
      space(r, web, web, action === "rail" ? null : "t2");
      await r.render();
      r.expect("visible suspension survives rerender", r.fleet.space === web && r.hasText("Filter suspended") && r.byId("fleet-restore"));
      if (action === "click") {
        await r.click("fleet-filter-clear");
        space(r, web, web, "t2");
        r.expect("clear stays unfiltered", !r.fleet.filter && !r.byId("fleet-restore"));
      } else {
        await r.key("n");
        await r.click("fleet-restore");
        space(r, docs, saved);
        r.expect("restore committed query", r.fleet.filter === "docs" && !r.fleet.filtering);
        await r.key("escape");
        space(r, saved ?? web, saved);
      }
    });
  }
  await r.step("explicit stub and matching jump", async () => {
    await start(r, crossSpace());
    await commit(r, "mapping");
    await r.click("stub-t1-t4");
    space(r, docs, docs, "t4");
    await start(r);
    await commit(r, "approval");
    await r.key("n");
    space(r, web, web, "t2");
    r.expect("matching jump keeps query", r.fleet.filter === "approval" && !r.byId("fleet-restore"));
  });
  await r.step("zero matches", async () => {
    for (const urgent of [true, false]) {
      const fixture = overview();
      const t = fixture.terminals[1];
      if (!urgent) t.status = t.report.state = "idle";
      await start(r, fixture, 1100);
      await commit(r, "zzz");
      if (urgent) {
        await r.click("fleet-next");
        r.expect("Next reveals despite no matches", r.isOpen("t2") && r.byId("fleet-restore"));
      } else r.expect("Next disabled", !r.byId("fleet-next").__node().handlers.some(h => h.event === "click"));
    }
  });
}

export async function preference(r) {
  await r.step("transient selection wins shrink", async () => {
    await start(r);
    await r.click("rail-" + docs);
    space(r, docs, docs);
    await r.resize(1100, 700);
    await r.key("n");
    r.expect("overview keeps preference", !r.fleet.scoped && r.isOpen("t2") && r.storageData.space === JSON.stringify(docs));
    await r.resize(620, 320);
    space(r, web, docs, "t2");
    await r.clickCanvas();
    await r.resize(1100, 700);
    await r.resize(620, 320);
    space(r, docs, docs);
    await r.coldReopen();
    await r.resize(620, 320);
    space(r, docs, docs);
  });
}
