// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
import { nodeOf } from "../element.mjs";

function lastAction(run) {
  const entry = run.actions[run.actions.length - 1];
  if (!entry || !entry.delta) throw new Error("no action delta recorded for assertion");
  return entry;
}

function openIds(run) {
  return run.openIds();
}

function cardIds(run) {
  const out = [];
  const walk = (e) => {
    const n = nodeOf(e);
    if (typeof n.id === "string" && n.id.startsWith("card-summary-") && n.styles.opacity === 1) out.push(n.id.slice("card-summary-".length));
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(run.root);
  return out.sort();
}

function expectVisibleCards(run, expected, label) {
  const actual = cardIds(run);
  const want = [...expected].sort();
  run.expect(
    `${label}: visible cards are exactly ${want.join(", ") || "none"}`,
    actual.length === want.length && actual.every((id, i) => id === want[i]),
    { actual, expected: want },
  );
}

function expectVisibleSelection(run, expected, label) {
  const actual = openIds(run);
  const want = expected ? [expected] : [];
  run.expect(
    `${label}: visible selection is exactly ${expected ?? "none"}`,
    actual.length === want.length && actual.every((id, i) => id === want[i]),
    { open: actual, expected: want, sel: run.fleet.sel },
  );
  run.expect(`${label}: Fleet selection state matches the visible selection`, run.fleet.sel === expected, { sel: run.fleet.sel, expected });
  if (expected) {
    const summary = run.byId(`card-summary-${expected}`);
    run.expect(
      `${label}: selected card ${expected} shows its dossier over the closed summary`,
      Boolean(run.byId(`card-${expected}`)) && run.isOpen(expected) && Boolean(summary) && nodeOf(summary).styles.opacity === 0,
      { card: Boolean(run.byId(`card-${expected}`)), open: run.isOpen(expected), summaryOpacity: summary ? nodeOf(summary).styles.opacity : null },
    );
  }
}

function planePos(run) {
  const canvas = run.byId("fleet-canvas");
  if (!canvas) throw new Error("no #fleet-canvas");
  const plane = canvas.__node().children.find((c) => typeof c !== "string");
  if (!plane) throw new Error("no canvas plane under #fleet-canvas");
  const n = plane.__node();
  return { x: n.styles.left, y: n.styles.top };
}

function cardPos(run, id) {
  const card = run.byId(`card-${id}`);
  if (!card) throw new Error(`no rendered #card-${id}`);
  const n = card.__node();
  return { x: n.styles.left, y: n.styles.top };
}

function expectPlane(run, expected, label) {
  const actual = planePos(run);
  run.expect(
    `${label}: rendered plane origin is (${expected.x}, ${expected.y})`,
    actual.x === expected.x && actual.y === expected.y,
    { actual, expected },
  );
}

function expectCardPos(run, id, expected, label) {
  const actual = cardPos(run, id);
  run.expect(
    `${label}: rendered card-${id} origin is (${expected.x}, ${expected.y})`,
    actual.x === expected.x && actual.y === expected.y,
    { actual, expected },
  );
}

function storedValue(run, key) {
  const raw = run.storageData[key];
  if (raw === undefined) return undefined;
  if (typeof raw !== "string") return raw;
  try { return JSON.parse(raw); } catch { return raw; }
}

function expectStoredJson(run, key, expected, label) {
  const actual = storedValue(run, key);
  run.expect(
    `${label}: stored ${key} is ${JSON.stringify(expected)}`,
    JSON.stringify(actual) === JSON.stringify(expected),
    { actual, expected },
  );
}

/** Overview with t3 as an error, so the tree has both a blocked (t2) and an error (t3) agent. */
function urgentFixture(overview) {
  const f = overview();
  f.terminals = f.terminals.map((t) => (t.address === "t3"
    ? { ...t, status: "error", report: { ...t.report, state: "error", msg: "Tool failed", kind: "error" } }
    : t));
  return f;
}

export async function filterAndNavigation(run) {
  const { overview, empty, crossSpace } = await import("../fixtures.mjs");

  await run.startFresh(overview());
  await run.resize(1100, 700);

  await run.step("slash filter dims unmatched cards, backspace edits, Enter commits, Esc clears", async () => {
    await run.key("/");
    run.expect("footer enters filter mode", run.hasText("filter:"));
    await run.type("worker");
    const t1 = run.byId("card-t1").__node();
    const t2 = run.byId("card-t2").__node();
    const t3 = run.byId("card-t3").__node();
    run.expect("unmatched cards dim to opacity 0.25", t1.styles.opacity === 0.25 && t3.styles.opacity === 0.25, { t1: t1.styles, t3: t3.styles });
    run.expect("matched card stays undimmed", t2.styles.opacity === 1, t2.styles);
    run.expect("unmatched cards are not removed from a populated fleet", !run.hasText("Nothing matches"));
    await run.key("backspace");
    run.expect("backspace edited the filter", run.fleet.filter === "worke", run.fleet.filter);
    await run.key("enter");
    run.expect("Enter commits the filter", !run.fleet.filtering && run.fleet.filter === "worke");
    run.expect("footer shows committed filter", run.hasText("/ worke"));
    await run.key("escape");
    run.expect("Esc clears the committed filter", run.fleet.filter === "");
    run.expect("clearing filter keeps all cards visible", cardIds(run).join(",") === "t1,t2,t3", cardIds(run));
  });

  // Deliberately continues the same Fleet instance from the filter step (same-instance Esc ladder).
  await run.step("Esc ladder runs filter to selection to close on the same Fleet instance", async () => {
    const instance = run.fleet;
    await run.clickCard("card-t1");
    expectVisibleSelection(run, "t1", "after selecting t1");

    await run.key("/");
    await run.type("worker");
    run.expect("active filter shows its query and keeps the selection", run.hasText("filter: worker") && openIds(run).join(",") === "t1", { open: openIds(run) });
    await run.key("escape");
    let delta = lastAction(run).delta;
    run.expect("Esc while filtering clears the query only with no close", !run.fleet.filtering && run.fleet.filter === "" && delta.closed.length === 0 && delta.runs.length === 0, { filter: run.fleet.filter, closed: delta.closed, runs: delta.runs });
    expectVisibleSelection(run, "t1", "after Esc clearing the active filter");

    await run.key("/");
    await run.type("worker");
    await run.key("enter");
    delta = lastAction(run).delta;
    run.expect("Enter commits the filter with no close or host run", !run.fleet.filtering && run.fleet.filter === "worker" && delta.closed.length === 0 && delta.runs.length === 0, { filter: run.fleet.filter, closed: delta.closed, runs: delta.runs });
    expectVisibleSelection(run, "t1", "after committing the filter");

    await run.key("escape");
    delta = lastAction(run).delta;
    run.expect("Esc clears the committed filter with no close", run.fleet.filter === "" && delta.closed.length === 0 && delta.runs.length === 0, { filter: run.fleet.filter, closed: delta.closed });
    expectVisibleSelection(run, "t1", "after Esc clearing the committed filter");

    await run.key("escape");
    delta = lastAction(run).delta;
    run.expect("Esc clears selection with no close or host run", delta.closed.length === 0 && delta.runs.length === 0, { closed: delta.closed, runs: delta.runs });
    expectVisibleSelection(run, null, "after Esc clearing selection");

    await run.key("escape");
    delta = lastAction(run).delta;
    run.expect(
      "final Esc closes Fleet exactly once with overlay fleet and no host runs",
      delta.closed.length === 1 && delta.closedIds.length === 1 && delta.closedIds[0] === "fleet" && delta.runs.length === 0,
      { closed: delta.closed, closedIds: delta.closedIds, runs: delta.runs },
    );
    run.expect("filter, selection and close all ran on the same Fleet instance", run.fleet === instance);
  });

  await run.step("keys and Tab show the exact selection; p, Shift-K and Enter dispatch exactly", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    expectVisibleSelection(run, null, "before navigation");
    expectVisibleCards(run, ["t1", "t2", "t3"], "before navigation");

    await run.key("n");
    let delta = lastAction(run).delta;
    run.expect("n has no host runs or close", delta.runs.length === 0 && delta.closed.length === 0, { runs: delta.runs, closed: delta.closed });
    expectVisibleSelection(run, "t2", "after n");
    expectVisibleCards(run, ["t1", "t3"], "after n");

    await run.key("tab");
    expectVisibleSelection(run, "t3", "after Tab");
    expectVisibleCards(run, ["t1", "t2"], "after Tab");

    await run.key("tab", { shift: true });
    expectVisibleSelection(run, "t2", "after Shift-Tab");

    await run.key("right");
    expectVisibleSelection(run, "t3", "after right arrow");
    await run.key("left");
    expectVisibleSelection(run, "t2", "after left arrow (nearest to open t3)");
    await run.key("j");
    expectVisibleSelection(run, "t2", "after j (no card below open t2)");
    await run.key("k");
    expectVisibleSelection(run, "t1", "after k (up to t1)");

    await run.key("n");
    expectVisibleSelection(run, "t2", "before peek and keep");
    await run.key("p");
    delta = lastAction(run).delta;
    run.expect("p dispatches exactly terminal.peek for t2 with no close", JSON.stringify(delta.runs) === JSON.stringify([{ cmd: "terminal.peek", args: { terminal: "t2" } }]) && delta.closed.length === 0, { runs: delta.runs, closed: delta.closed });
    expectVisibleSelection(run, "t2", "after p");

    await run.key("k", { shift: true });
    delta = lastAction(run).delta;
    run.expect("Shift-K dispatches exactly terminal.keep for t2 with no close", JSON.stringify(delta.runs) === JSON.stringify([{ cmd: "terminal.keep", args: { terminal: "t2" } }]) && delta.closed.length === 0, { runs: delta.runs, closed: delta.closed });
    expectVisibleSelection(run, "t2", "after Shift-K");

    await run.key("enter");
    delta = lastAction(run).delta;
    run.expect("Enter-to-focus dispatches exactly agent.focus for t2", JSON.stringify(delta.runs) === JSON.stringify([{ cmd: "agent.focus", args: { terminal: "t2" } }]), delta.runs);
    run.expect(
      "Enter-to-focus closes Fleet exactly once with overlay fleet",
      delta.closed.length === 1 && delta.closedIds.length === 1 && delta.closedIds[0] === "fleet" && delta.closed[0]?.id === "fleet",
      { closed: delta.closed, closedIds: delta.closedIds },
    );

    await run.startFresh(overview());
    await run.resize(1100, 700);
    expectVisibleSelection(run, null, "after reopening a fresh Fleet");
    expectVisibleCards(run, ["t1", "t2", "t3"], "after reopening a fresh Fleet");
  });

  await run.step("n visits blocked and error agents and wraps across them", async () => {
    await run.startFresh(urgentFixture(overview));
    await run.resize(1100, 700);
    const statuses = run.host.terminals.map((t) => [t.address, t.status]);
    run.expect("fixture has blocked t2 and error t3", statuses.some(([a, s]) => a === "t2" && s === "blocked") && statuses.some(([a, s]) => a === "t3" && s === "error"), statuses);

    await run.key("n");
    expectVisibleSelection(run, "t2", "urgent 1 (blocked t2)");
    expectVisibleCards(run, ["t1", "t3"], "urgent 1 (blocked t2)");
    await run.key("n");
    expectVisibleSelection(run, "t3", "urgent 2 (error t3)");
    expectVisibleCards(run, ["t1", "t2"], "urgent 2 (error t3)");
    await run.key("n");
    expectVisibleSelection(run, "t2", "urgent 3 (wraps from error t3 to blocked t2)");
    await run.key("n");
    expectVisibleSelection(run, "t3", "urgent 4 (cycles back to error t3)");
  });

  await run.step("pan, line wheel, drag threshold, card drag, reload and resets move rendered coordinates exactly", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    const home = planePos(run);
    const t1Home = cardPos(run, "t1");
    const t3Home = cardPos(run, "t3");
    run.expect("precondition: no stored pan or moved offsets", storedValue(run, "pan") === undefined && storedValue(run, "moved") === undefined, { pan: run.storageData.pan, moved: run.storageData.moved });

    await run.wheel(40, 30);
    const wheeled = { x: home.x + 40, y: home.y + 30 };
    expectPlane(run, wheeled, "after wheel(40, 30)");
    expectStoredJson(run, "pan", wheeled, "after wheel(40, 30)");

    await run.wheelLines(2, -1);
    const lined = { x: wheeled.x + 48, y: wheeled.y - 24 };
    expectPlane(run, lined, "after line-wheel delta_lines (2, -1)");
    expectStoredJson(run, "pan", lined, "after line-wheel delta_lines (2, -1)");
    const lineEntry = lastAction(run);
    run.expect("line-wheel action reports notify and a pan storage change", lineEntry.handlerNotify >= 1 && Boolean(lineEntry.delta.storageChanges.pan), { handlerNotify: lineEntry.handlerNotify, storageChanges: lineEntry.delta.storageChanges });

    await run.dragCanvas(2, 2);
    expectPlane(run, lined, "after sub-threshold canvas drag(2, 2)");
    expectStoredJson(run, "pan", lined, "after sub-threshold canvas drag(2, 2)");

    await run.dragCanvas(30, 20);
    const dragged = { x: lined.x + 30, y: lined.y + 20 };
    expectPlane(run, dragged, "after canvas drag(30, 20)");
    expectStoredJson(run, "pan", dragged, "after canvas drag(30, 20)");

    await run.key("0");
    const zeroDelta = lastAction(run).delta;
    expectPlane(run, home, "after 0 resets the unscoped view home");
    expectStoredJson(run, "pan", dragged, "after 0 (stored pan unchanged)");
    run.expect("0 has no host runs or close", zeroDelta.runs.length === 0 && zeroDelta.closed.length === 0, { runs: zeroDelta.runs, closed: zeroDelta.closed });

    await run.drag("card-t3", 2, 2);
    run.expect("sub-threshold card drag does not store a moved offset", storedValue(run, "moved") === undefined, { moved: run.storageData.moved });
    expectVisibleSelection(run, "t3", "after sub-threshold card drag acts as a click");
    await run.key("escape");
    expectVisibleSelection(run, null, "after Esc clears threshold click selection");
    expectCardPos(run, "t3", t3Home, "after sub-threshold card drag");
    expectPlane(run, home, "after sub-threshold card drag (plane unchanged)");

    await run.drag("card-t1", 50, 20);
    const moved = { x: t1Home.x + 50, y: t1Home.y + 20 };
    expectCardPos(run, "t1", moved, "after card drag(50, 20)");
    expectStoredJson(run, "moved", { t1: { dx: 50, dy: 20 } }, "after card drag(50, 20)");
    expectPlane(run, home, "after card drag (plane unchanged)");

    await run.reload();
    const reloadDelta = lastAction(run).delta;
    await run.resize(1100, 700);
    run.expect("reload replaces host call history", reloadDelta.reset === true, reloadDelta.reset);
    expectCardPos(run, "t1", moved, "after warm reload");
    expectStoredJson(run, "moved", { t1: { dx: 50, dy: 20 } }, "after warm reload");
    expectStoredJson(run, "pan", dragged, "after warm reload");
    expectPlane(run, home, "after warm reload (unscoped overview re-centres)");

    await run.key("r");
    const rDelta = lastAction(run).delta;
    expectCardPos(run, "t1", t1Home, "after r resets moved offsets");
    expectStoredJson(run, "moved", {}, "after r resets moved offsets");
    expectPlane(run, home, "after r (plane unchanged)");
    run.expect("r has no host runs or close", rDelta.runs.length === 0 && rDelta.closed.length === 0, { runs: rDelta.runs, closed: rDelta.closed });
  });

  // Clear pan/moved storage left by the pan step so this independent fresh-start step begins empty.
  run.storage.api.clear();
  await run.step("s and f toggle shells and finished terminals and persist", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    run.expect("shell hidden initially", !run.byId("card-t9"));
    await run.key("s");
    run.expect("shell appears after s", Boolean(run.byId("card-t9")));
    run.expect("shells on persisted", run.storageData.shells === "true", run.storageData.shells);
    run.expect("footer says shells on", run.hasText("shells on"));
    await run.key("s");
    run.expect("shell hides again", !run.byId("card-t9"));
    run.expect("shells off persisted", run.storageData.shells === "false", run.storageData.shells);
    await run.key("f");
    run.expect("finished on persisted", run.storageData.finished === "true", run.storageData.finished);
    run.expect("footer says finished on", run.hasText("finished on"));
    await run.key("s");
    run.expect("shell appears again after second s toggle", Boolean(run.byId("card-t9")));
    run.expect("shells on persisted again", run.storageData.shells === "true", run.storageData.shells);
    run.expect("footer says shells on and finished on before cold reopen", run.hasText("shells on") && run.hasText("finished on"));
    await run.coldReopen();
    run.expect("shell card-t9 still appears after cold reopen", Boolean(run.byId("card-t9")));
    run.expect("footer still says shells on and finished on after cold reopen", run.hasText("shells on") && run.hasText("finished on"));
    run.expect("shells on persisted across cold reopen", run.storageData.shells === "true", run.storageData.shells);
    run.expect("finished on persisted across cold reopen", run.storageData.finished === "true", run.storageData.finished);
  });

  // Clear shells/finished storage left by the toggle step so this independent fresh-start step begins empty.
  run.storage.api.clear();
  await run.step("Space folds the selected agent and a parent with children", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.key("n");
    expectVisibleSelection(run, "t2", "before folding selected t2");
    await run.key("space");
    run.expect("Space folded selected t2", String(run.storageData.folded ?? "").includes("t2"), run.storageData.folded);
    await run.clickCard("card-t1");
    expectVisibleSelection(run, "t1", "after selecting t1");
    await run.key("space");
    run.expect("Space folds t1 with child", String(run.storageData.folded ?? "").includes("t1"), run.storageData.folded);
    run.expect("folded t1 hides its child card-t2", !run.byId("card-t2"));
  });

  // Clear folded storage left by the fold step so this independent fresh-start step begins empty.
  run.storage.api.clear();
  await run.step("double-click focuses and closes once; single-click header/link stays sane; canvas click clears selection; close button closes once", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    // A realistic double-click is two press/release cycles at the same position: the first opens
    // the dossier (replacing card-t3 with open-t3), and the second lands on that dossier.
    await run.mouseDown("card-t3", { clickCount: 1, x: 10, y: 10 });
    await run.mouseUp();
    let delta = lastAction(run).delta;
    run.expect(
      "first press/release of double-click opens the t3 dossier with no focus or close",
      run.isOpen("t3") && run.fleet.sel === "t3" && delta.runs.length === 0 && delta.closed.length === 0,
      { sel: run.fleet.sel, open: openIds(run), runs: delta.runs, closed: delta.closed },
    );
    const nBefore = run.current.actions.length;
    await run.mouseDown("card-t3", { clickCount: 2, x: 10, y: 10 });
    const pressDelta = run.current.actions[nBefore].delta;
    await run.mouseUp();
    const upDelta = lastAction(run).delta;
    delta = pressDelta;
    run.expect("second press/release of double-click dispatches exactly agent.focus for t3", JSON.stringify(delta.runs) === JSON.stringify([{ cmd: "agent.focus", args: { terminal: "t3" } }]), delta.runs);
    run.expect(
      "second press/release of double-click closes Fleet exactly once with overlay fleet",
      delta.closed.length === 1 && delta.closedIds.length === 1 && delta.closedIds[0] === "fleet" && delta.closed[0]?.id === "fleet" && upDelta.runs.length === 0 && upDelta.closed.length === 0,
      { closed: delta.closed, closedIds: delta.closedIds, upRuns: upDelta.runs, upClosed: upDelta.closed },
    );

    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    expectVisibleSelection(run, "t1", "before single-click header close");
    await run.click("open-head-t1");
    delta = lastAction(run).delta;
    run.expect(
      "single click on dossier header closes it with no host runs or overlay close",
      run.fleet.sel === null && !run.isOpen("t1") && delta.runs.length === 0 && delta.closed.length === 0,
      { sel: run.fleet.sel, open: openIds(run), runs: delta.runs, closed: delta.closed },
    );
    await run.clickCard("card-t1");
    await run.click("go-t1-t2");
    delta = lastAction(run).delta;
    run.expect(
      "single click on a dossier link selects t2 with no host runs or overlay close",
      run.fleet.sel === "t2" && run.isOpen("t2") && delta.runs.length === 0 && delta.closed.length === 0,
      { sel: run.fleet.sel, open: openIds(run), runs: delta.runs, closed: delta.closed },
    );
    await run.clickCanvas();
    delta = lastAction(run).delta;
    run.expect("canvas click cleared selection", run.fleet.sel === null && openIds(run).length === 0, { sel: run.fleet.sel, open: openIds(run) });
    run.expect("canvas click has no host runs or close", delta.runs.length === 0 && delta.closed.length === 0, { runs: delta.runs, closed: delta.closed });

    await run.click("fleet-close");
    delta = lastAction(run).delta;
    run.expect(
      "close button closes Fleet exactly once with overlay fleet and no host runs",
      delta.closed.length === 1 && delta.closedIds.length === 1 && delta.closedIds[0] === "fleet" && delta.runs.length === 0,
      { closed: delta.closed, closedIds: delta.closedIds, runs: delta.runs },
    );
  });

  await run.step("unscoped message-edge reveal pan is transient and Esc or cold reopen restores the clean overview", async () => {
    await run.startFresh(crossSpace());
    await run.resize(700, 700);
    const clean = planePos(run);
    run.expect(
      "precondition: fresh crossSpace at 700x700 is unscoped centered overview at clean x=14 with no stored pan",
      !run.byId("fleet-rail") && clean.x === 14 && clean.y > 0 && storedValue(run, "pan") === undefined,
      { plane: clean, rail: Boolean(run.byId("fleet-rail")), pan: run.storageData.pan },
    );

    await run.click("edge-t1-t4");
    let entry = lastAction(run);
    run.expect(
      "first edge click opens t1 with no stored pan",
      run.isOpen("t1") && run.fleet.sel === "t1" && storedValue(run, "pan") === undefined && !Object.prototype.hasOwnProperty.call(entry.delta.storageChanges, "pan"),
      { sel: run.fleet.sel, open: openIds(run), storageChanges: entry.delta.storageChanges, pan: run.storageData.pan },
    );

    await run.click("edge-t1-t4");
    entry = lastAction(run);
    const revealed = planePos(run);
    run.expect(
      "second edge click opens t4 without persisting pan",
      run.isOpen("t4") && run.fleet.sel === "t4" && !Object.prototype.hasOwnProperty.call(entry.delta.storageChanges, "pan") && storedValue(run, "pan") === undefined,
      { sel: run.fleet.sel, open: openIds(run), storageChanges: entry.delta.storageChanges, pan: run.storageData.pan },
    );
    run.expect(
      "edge selection reveals t4 with a transient pan of the plane",
      revealed.x !== clean.x || revealed.y !== clean.y,
      { clean, revealed },
    );

    await run.key("escape");
    const afterEsc = planePos(run);
    run.expect(
      "Esc clears selection and restores the clean overview pan with no stored pan",
      run.fleet.sel === null && openIds(run).length === 0 && afterEsc.x === clean.x && afterEsc.y === clean.y && storedValue(run, "pan") === undefined,
      { sel: run.fleet.sel, open: openIds(run), plane: afterEsc, pan: run.storageData.pan },
    );

    await run.coldReopen();
    await run.resize(700, 700);
    const afterCold = planePos(run);
    run.expect(
      "cold reopen renders the clean overview pan with no stored pan",
      !run.byId("fleet-rail") && run.fleet.sel === null && afterCold.x === clean.x && afterCold.y === clean.y && storedValue(run, "pan") === undefined,
      { plane: afterCold, sel: run.fleet.sel, pan: run.storageData.pan },
    );
  });

  // Clear log/history left by the crossSpace step so this independent fresh-start step begins empty.
  run.storage.api.clear();
  await run.step("empty fleet filter shows Nothing matches and Esc clears it", async () => {
    await run.startFresh(empty());
    await run.resize(900, 600);
    await run.key("/");
    await run.type("x");
    run.expect("empty filter shows exact no-match message", run.hasText('Nothing matches "x".'));
    run.expect("footer shows active filter query", run.hasText("filter: x"));
    await run.key("escape");
    run.expect("Esc clears the empty filter", run.fleet.filter === "" && !run.fleet.filtering && !run.hasText("Nothing matches"));
    run.expect("empty canvas keeps the no-agents message", run.hasText("No agents yet."));
  });
}
