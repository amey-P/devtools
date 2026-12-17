// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
import { findHandler } from "../element.mjs";

function lastAction(run) {
  const entry = run.actions[run.actions.length - 1];
  if (!entry || !entry.delta) throw new Error("no action delta recorded for assertion");
  return entry;
}

function hasClickHandler(run, id) {
  const node = run.byId(id);
  return Boolean(node && findHandler(node, "click"));
}

function expectNoRunsOrClose(run, label) {
  const { delta } = lastAction(run);
  run.expect(`${label}: no host runs`, delta.runs.length === 0, delta.runs);
  run.expect(`${label}: no closeOverlay`, delta.closed.length === 0, delta.closed);
  return delta;
}

function expectExactRuns(run, label, expected, { noClose = true } = {}) {
  const { delta } = lastAction(run);
  run.expect(`${label}: exact runs`, JSON.stringify(delta.runs) === JSON.stringify(expected), delta.runs);
  if (noClose) run.expect(`${label}: no closeOverlay`, delta.closed.length === 0, delta.closed);
  return delta;
}

function expectCloseOnceFleet(run, label) {
  const { delta } = lastAction(run);
  run.expect(`${label}: exactly one closeOverlay`, delta.closed.length === 1, delta.closed);
  run.expect(`${label}: close overlay id is fleet`, delta.closedIds.length === 1 && delta.closedIds[0] === "fleet" && delta.closed[0]?.id === "fleet", delta.closed);
  return delta;
}

export async function dossier(run) {
  const { overview } = await import("../fixtures.mjs");
  await run.startWith(overview());
  await run.resize(1200, 800);

  await run.step("clicking a card opens its dossier in place", async () => {
    await run.clickCard("card-t1");
    expectNoRunsOrClose(run, "opening a card");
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
    run.expect("enabled dossier controls have click handlers",
      hasClickHandler(run, "open-head-t1")
      && hasClickHandler(run, "go-t1-t2")
      && hasClickHandler(run, "act-focus-t1")
      && hasClickHandler(run, "act-peek-t1")
      && hasClickHandler(run, "act-pin-t1")
      && hasClickHandler(run, "act-fold-t1"),
      ["open-head-t1", "go-t1-t2", "act-focus-t1", "act-peek-t1", "act-pin-t1", "act-fold-t1"].map((id) => [id, hasClickHandler(run, id)]));
  });

  await run.step("dossier header closes the card without closing Fleet and reopens", async () => {
    await run.click("open-head-t1");
    expectNoRunsOrClose(run, "header close");
    run.expect("dossier closed", !run.byId("open-t1"));
    await run.clickCard("card-t1");
    run.expect("dossier reopened", Boolean(run.byId("open-t1")));
    expectNoRunsOrClose(run, "reopening a card");
  });

  await run.step("Esc ladder clears selection with no close, then closes Fleet once with overlay fleet", async () => {
    await run.key("escape");
    const firstEsc = expectNoRunsOrClose(run, "first Esc");
    run.expect("first Esc cleared selection", !run.byId("open-t1"));
    run.expect("first Esc delta records zero closeOverlay", firstEsc.closed.length === 0, firstEsc.closed);
    await run.key("escape");
    const secondEsc = expectCloseOnceFleet(run, "second Esc");
    run.expect("second Esc dispatches no host runs", secondEsc.runs.length === 0, secondEsc.runs);
    await run.startWith(overview());
    await run.resize(1200, 800);
    run.expect("Fleet reopened after Esc close", Boolean(run.byId("fleet")) && !run.byId("open-t1"));
  });

  await run.step("child link opens the child dossier; headless keep dispatches exact terminal.keep", async () => {
    await run.clickCard("card-t1");
    run.expect("lead dossier open", Boolean(run.byId("open-t1")));
    await run.click("go-t1-t2");
    expectNoRunsOrClose(run, "child link");
    run.expect("child dossier open", Boolean(run.byId("open-t2")));
    run.expect("keep button for headless agent", Boolean(run.byId("act-keep-t2")));
    run.expect("no pin button for headless agent", !run.byId("act-pin-t2"));
    run.expect("keep control has click handler", hasClickHandler(run, "act-keep-t2"));
    await run.click("act-keep-t2");
    expectExactRuns(run, "keep", [{ cmd: "terminal.keep", args: { terminal: "t2" } }]);
  });

  await run.step("peek and pin dispatch exact host commands without closing Fleet", async () => {
    await run.clickCard("card-t1");
    run.expect("lead dossier open for peek and pin", Boolean(run.byId("open-t1")));
    await run.click("act-peek-t1");
    expectExactRuns(run, "peek", [{ cmd: "terminal.peek", args: { terminal: "t1" } }]);
    await run.click("act-pin-t1");
    expectExactRuns(run, "pin", [{ cmd: "terminal.pin", args: { terminal: "t1", pinned: true } }]);
  });

  await run.step("focus dispatches exactly one agent.focus and one new Fleet close, then reopens", async () => {
    run.expect("lead dossier open for focus", Boolean(run.byId("open-t1")));
    run.expect("focus control has click handler", hasClickHandler(run, "act-focus-t1"));
    await run.click("act-focus-t1");
    const focus = expectExactRuns(run, "focus", [{ cmd: "agent.focus", args: { terminal: "t1" } }], { noClose: false });
    const focusClose = expectCloseOnceFleet(run, "focus");
    run.expect("focus delta has one new close (not a repeated cumulative count)",
      focus.reset === false && focus.closed.length === 1 && focusClose.closedIds.length === 1,
      { reset: focus.reset, closed: focus.closed, closedIds: focus.closedIds });
    await run.startWith(overview());
    await run.resize(1200, 800);
    run.expect("Fleet reopened after focus close", Boolean(run.byId("fleet")) && !run.byId("open-t1"));
  });

  await run.step("fold writes storage and persists across a cold reopen", async () => {
    await run.startWith(overview());
    await run.resize(1200, 800);
    await run.clickCard("card-t1");
    run.expect("fold control has click handler", hasClickHandler(run, "act-fold-t1"));
    await run.click("act-fold-t1");
    const fold = expectNoRunsOrClose(run, "fold");
    const foldAfter = typeof fold.storageChanges.folded?.after === "string" ? JSON.parse(fold.storageChanges.folded.after) : null;
    run.expect("fold action changes folded storage", Array.isArray(foldAfter) && foldAfter.includes("t1"), fold.storageChanges);
    const stored = run.storageData;
    run.expect("folded t1 written to storage", stored.folded?.includes("t1"), stored.folded);
    run.expect("child card hidden while folded", !run.byId("card-t2"));
    await run.coldReopen();
    const reopened = lastAction(run).delta;
    run.expect("cold reopen replaced host logs", reopened.reset === true, reopened.reset);
    await run.resize(1200, 800);
    run.expect("still folded after cold reopen", !run.byId("card-t2"));
    run.expect("fold persisted marker on parent card", run.hasText("+1"));
    run.expect("storage still holds folded t1 after cold reopen", run.storageData.folded?.includes("t1"), run.storageData.folded);
  });
}
