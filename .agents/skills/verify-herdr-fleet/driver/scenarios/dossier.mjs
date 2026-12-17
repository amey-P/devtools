// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
export async function dossier(run) {
  const { overview } = await import("../fixtures.mjs");
  await run.startWith(overview());
  await run.resize(1200, 800);

  await run.step("clicking a card opens its dossier in place", async () => {
    await run.clickCard("card-t1");
    run.expect("open card for t1", Boolean(run.byId("open-t1")));
    run.expect("working state", run.hasText("W O R K I N G"));
    run.expect("agent line has model and effort", run.hasText("model opus") && run.hasText("effort high"));
    run.expect("task from argv", run.hasText("Implement the verification skill carefully"));
    run.expect("cwd tilde-shortened", run.hasText("~/app"));
    run.expect("child link present", Boolean(run.byId("go-t1-t2")));
    run.expect("focus button", Boolean(run.byId("act-focus-t1")));
    run.expect("peek button", Boolean(run.byId("act-peek-t1")));
    run.expect("pin button for a pane agent", Boolean(run.byId("act-pin-t1")));
    run.expect("fold button for an agent with children", Boolean(run.byId("act-fold-t1")));
    run.expect("no keep button for a pane agent", !run.byId("act-keep-t1"));
    run.expect("dossier header closes it back", Boolean(run.byId("open-head-t1")));
  });

  await run.step("dossier header closes the card; Esc ladder closes card then Fleet", async () => {
    await run.click("open-head-t1");
    run.expect("dossier closed", !run.byId("open-t1"));
    await run.clickCard("card-t1");
    run.expect("dossier reopened", Boolean(run.byId("open-t1")));
    await run.key("escape");
    run.expect("Esc cleared selection", !run.byId("open-t1"));
    run.expect("Fleet not closed yet", run.host.closed.length === 0);
    await run.key("escape");
    run.expect("second Esc closes Fleet", run.host.closed.length === 1);
  });

  await run.step("child link opens the child dossier; headless action gives a pane", async () => {
    await run.clickCard("card-t1");
    await run.click("go-t1-t2");
    run.expect("child dossier open", Boolean(run.byId("open-t2")));
    run.expect("keep button for headless agent", Boolean(run.byId("act-keep-t2")));
    run.expect("no pin button for headless agent", !run.byId("act-pin-t2"));
    await run.click("act-keep-t2");
    const keep = run.host.runs.find((r) => r.cmd === "terminal.keep");
    run.expect("terminal.keep dispatched for t2", Boolean(keep) && keep.args.terminal === "t2", run.host.runs);
  });

  await run.step("peek, pin and focus dispatch host commands; focus closes Fleet", async () => {
    await run.clickCard("card-t1");
    await run.click("act-peek-t1");
    run.expect("terminal.peek dispatched", run.host.runs.some((r) => r.cmd === "terminal.peek" && r.args.terminal === "t1"));
    await run.click("act-pin-t1");
    run.expect("terminal.pin dispatched with pinned true", run.host.runs.some((r) => r.cmd === "terminal.pin" && r.args.terminal === "t1" && r.args.pinned === true));
    await run.click("act-focus-t1");
    run.expect("agent.focus dispatched", run.host.runs.some((r) => r.cmd === "agent.focus" && r.args.terminal === "t1"));
    run.expect("Fleet closed after focus", run.host.closed.length >= 1);
  });

  await run.step("fold persists across a reload", async () => {
    await run.startWith(overview());
    await run.resize(1200, 800);
    await run.clickCard("card-t1");
    await run.click("act-fold-t1");
    const stored = run.storageData;
    run.expect("folded t1 written to storage", stored.folded?.includes("t1"), stored.folded);
    run.expect("child card hidden while folded", !run.byId("card-t2"));
    await run.reload();
    await run.resize(1200, 800);
    run.expect("still folded after reload", !run.byId("card-t2"));
    run.expect("fold persisted marker on parent card", run.hasText("+1"));
  });
}
