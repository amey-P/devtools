// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
export async function filterAndNavigation(run) {
  const { overview } = await import("../fixtures.mjs");
  await run.startWith(overview());
  await run.resize(1100, 700);

  await run.step("slash filter dims unmatched cards, backspace edits, Enter commits, Esc clears", async () => {
    await run.key("/");
    run.expect("footer enters filter mode", run.hasText("filter:"));
    await run.type("worker");
    const t1 = run.byId("card-t1").__node();
    const t2 = run.byId("card-t2").__node();
    const t3 = run.byId("card-t3").__node();
    run.expect("unmatched cards dim to opacity 0.25", t1.styles.opacity === 0.25 && t3.styles.opacity === 0.25, { t1: t1.styles, t3: t3.styles });
    run.expect("matched card stays undimmed", t2.styles.opacity === undefined, t2.styles);
    run.expect("unmatched cards are not removed from a populated fleet", !run.hasText("Nothing matches"));
    await run.key("backspace");
    run.expect("backspace edited the filter", run.fleet.filter === "worke", run.fleet.filter);
    await run.key("enter");
    run.expect("Enter commits the filter", !run.fleet.filtering && run.fleet.filter === "worke");
    run.expect("footer shows committed filter", run.hasText("/ worke"));
    await run.key("escape");
    run.expect("Esc clears the committed filter", run.fleet.filter === "");
  });

  await run.step("s and f toggle shells and finished terminals and persist", async () => {
    run.expect("shell hidden initially", !run.byId("card-t9"));
    await run.key("s");
    run.expect("shell appears after s", Boolean(run.byId("card-t9")));
    run.expect("shells on persisted", run.storageData.shells === "true", run.storageData.shells);
    run.expect("footer says shells on", run.hasText("shells on"));
    await run.key("s");
    run.expect("shell hides again", !run.byId("card-t9"));
    await run.key("f");
    run.expect("finished on persisted", run.storageData.finished === "true", run.storageData.finished);
    run.expect("footer says finished on", run.hasText("finished on"));
  });

  await run.step("n jumps to blocked; arrows and Tab move selection; Space folds; p and Shift-K dispatch", async () => {
    await run.key("n");
    run.expect("n selected the blocked agent", run.fleet.sel === "t2", run.fleet.sel);
    await run.key("tab");
    run.expect("Tab moved selection", run.fleet.sel !== "t2" && Boolean(run.fleet.sel), run.fleet.sel);
    await run.key("tab", { shift: true });
    run.expect("Shift-Tab moved back", run.fleet.sel === "t2", run.fleet.sel);
    await run.key("p");
    run.expect("p dispatched terminal.peek", run.host.runs.some((r) => r.cmd === "terminal.peek" && r.args.terminal === "t2"));
    await run.key("k", { shift: true });
    run.expect("Shift-K dispatched terminal.keep", run.host.runs.some((r) => r.cmd === "terminal.keep" && r.args.terminal === "t2"));
    await run.key("space");
    run.expect("Space folded the selected agent", run.storageData.folded?.includes("t2"), run.storageData.folded);
    await run.clickCard("card-t1");
    await run.key("space");
    run.expect("Space folds an agent with children", run.storageData.folded?.includes("t1"), run.storageData.folded);
  });

  await run.step("double-click focuses; close button, canvas click and wheel pan work; drag persists until r", async () => {
    await run.clickCard("card-t3", { clickCount: 2 });
    run.expect("double-click dispatched agent.focus and closed", run.host.runs.some((r) => r.cmd === "agent.focus" && r.args.terminal === "t3") && run.host.closed.length >= 1);

    await run.click("fleet-close");
    run.expect("close button closed Fleet", run.host.closed.length >= 2);

    await run.clickCanvas();
    run.expect("canvas click cleared selection", run.fleet.sel === null);

    await run.wheel(40, 30);
    run.expect("wheel pan persisted", Boolean(run.storageData.pan), run.storageData.pan);

    await run.drag("card-t1", 50, 20);
    run.expect("card drag persisted offset", String(run.storageData.moved ?? "").includes("t1"), run.storageData.moved);
    await run.key("r");
    run.expect("r resets moved offsets", run.storageData.moved === "{}", run.storageData.moved);
  });
}
