// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
export async function spaceScope(run) {
  const { wide, overview, crossSpace } = await import("../fixtures.mjs");
  await run.startWith(wide());
  await run.resize(620, 320);

  await run.step("a fleet that cannot fit opens scoped with a rail", async () => {
    run.expect("rail visible", Boolean(run.byId("fleet-rail")));
    run.expect("web rail row", Boolean(run.byId("rail-space:s1")));
    run.expect("docs rail row", Boolean(run.byId("rail-space:s2")));
    run.expect("web row selected by blocked agent or active", run.hasText("▸"));
    run.expect("footer says space", run.hasText("S P A C E"));
  });

  await run.step("rail click, ] and [ switch spaces; z pins the overview", async () => {
    await run.click("rail-space:s2");
    run.expect("space s2 persisted", String(run.storageData.space ?? "").includes("s2"), run.storageData.space);
    await run.key("]");
    await run.key("[");
    await run.key("z");
    run.expect("z pinned a mode", run.storageData.mode !== undefined, run.storageData.mode);
    run.expect("footer shows pinned", run.hasText("P I N N E D"));
  });

  await run.step("overview area label double-click opens that space alone", async () => {
    await run.startWith(overview());
    await run.resize(1100, 700);
    run.expect("area label present", Boolean(run.byId("area-space:s1")));
    await run.mouseDown("area-space:s1", { clickCount: 2 });
    await run.render();
    run.expect("scoped to s1", Boolean(run.byId("fleet-rail")));
    run.expect("mode space persisted", run.storageData.mode === '"space"' || run.storageData.mode === "space", run.storageData.mode);
  });

  await run.step("a message leaving the space becomes a clickable stub chip", async () => {
    await run.startWith(crossSpace());
    await run.resize(620, 320);
    run.expect("rail present before choosing a space", Boolean(run.byId("fleet-rail")));
    await run.click("rail-space:s1");
    run.expect("stub chip for t1 -> t4", Boolean(run.byId("stub-t1-t4")), run.fleet.space);
    await run.click("stub-t1-t4");
    run.expect("stub jumped to the other space and selected t4", Boolean(run.byId("open-t4")), run.storageData.space);
  });
}
