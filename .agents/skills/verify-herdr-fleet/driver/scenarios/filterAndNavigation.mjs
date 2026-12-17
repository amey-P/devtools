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
  const { overview, empty, crossSpace, wide, finishedSummary } = await import("../fixtures.mjs");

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
    expectPlane(run, dragged, "after warm reload restores the persisted overview pan");

    await run.key("r");
    const rDelta = lastAction(run).delta;
    expectCardPos(run, "t1", t1Home, "after r resets moved offsets");
    expectStoredJson(run, "moved", {}, "after r resets moved offsets");
    expectPlane(run, dragged, "after r (plane unchanged)");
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
  await run.step("Space on a leaf is a no-op and folds a parent with children", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.key("n");
    expectVisibleSelection(run, "t2", "before leaf Space");
    await run.key("space");
    run.expect("Space on leaf t2 stores no folded entry", run.storageData.folded === undefined, run.storageData.folded);
    run.expect("Space on leaf t2 keeps the card and selection visible", Boolean(run.byId("card-t2")) && run.isOpen("t2"), run.view().ids);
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

  // Clear folded storage left by the fold step so this independent fresh-start step begins empty.
  run.storage.api.clear();
  await run.step("folded selection stays visible and a filter auto-unfolds folded matches", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    await run.key("space");
    run.expect("precondition: t1 is folded and hides t2", String(run.storageData.folded ?? "").includes("t1") && !run.byId("card-t2"), run.storageData.folded);
    await run.key("escape");
    expectVisibleSelection(run, null, "after Esc clears folded t1 selection");
    await run.key("n");
    run.expect("n never leaves an invisible selection; it reveals or skips folded t2", run.fleet.sel === null || (run.isOpen(run.fleet.sel) && Boolean(run.byId(`card-${run.fleet.sel}`))), { sel: run.fleet.sel, open: openIds(run), ids: run.view().ids });
    run.expect("n reveals and selects folded t2 and unfolds its ancestor t1", run.fleet.sel === "t2" && run.isOpen("t2") && Boolean(run.byId("card-t2")) && !String(run.storageData.folded ?? "").includes("t1"), { sel: run.fleet.sel, folded: run.storageData.folded, ids: run.view().ids });
    await run.key("p");
    let guardedDelta = lastAction(run).delta;
    run.expect("p acts only on the revealed visible selection t2", JSON.stringify(guardedDelta.runs) === JSON.stringify([{ cmd: "terminal.peek", args: { terminal: "t2" } }]) && guardedDelta.closed.length === 0, { runs: guardedDelta.runs, closed: guardedDelta.closed });
    await run.key("escape");
    await run.key("tab");
    run.expect("Tab never leaves an invisible selection on folded fan-out", run.fleet.sel === null || (run.isOpen(run.fleet.sel) && Boolean(run.byId(`card-${run.fleet.sel}`))), { sel: run.fleet.sel, open: openIds(run), ids: run.view().ids });

    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    await run.key("space");
    run.expect("precondition: folded t1 before Tab/action guard", String(run.storageData.folded ?? "").includes("t1") && !run.byId("card-t2"), run.view().ids);
    await run.key("escape");
    await run.key("tab");
    run.expect("first Tab selects the visible folded parent t1", run.fleet.sel === "t1" && run.isOpen("t1") && Boolean(run.byId("card-t1")), { sel: run.fleet.sel, ids: run.view().ids });
    await run.key("tab");
    run.expect("second Tab reveals folded t2 and selects it visibly", run.fleet.sel === "t2" && run.isOpen("t2") && Boolean(run.byId("card-t2")) && !String(run.storageData.folded ?? "").includes("t1"), { sel: run.fleet.sel, folded: run.storageData.folded, ids: run.view().ids });
    await run.key("k", { shift: true });
    guardedDelta = lastAction(run).delta;
    run.expect("Shift-K acts on the visible unfolded selection t2", JSON.stringify(guardedDelta.runs) === JSON.stringify([{ cmd: "terminal.keep", args: { terminal: "t2" } }]) && guardedDelta.closed.length === 0, { runs: guardedDelta.runs, closed: guardedDelta.closed });
    await run.key("enter");
    guardedDelta = lastAction(run).delta;
    run.expect("Enter focuses the visible unfolded selection t2 and closes Fleet once", JSON.stringify(guardedDelta.runs) === JSON.stringify([{ cmd: "agent.focus", args: { terminal: "t2" } }]) && guardedDelta.closed.length === 1 && guardedDelta.closedIds[0] === "fleet", { runs: guardedDelta.runs, closed: guardedDelta.closed, closedIds: guardedDelta.closedIds });

    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    await run.key("space");
    await run.key("escape");
    for (const k of ["right", "left", "j", "k", "down", "up"]) {
      await run.key(k);
      run.expect(`${k} never leaves an invisible selection on folded t2`, run.fleet.sel === null || (run.isOpen(run.fleet.sel) && Boolean(run.byId(`card-${run.fleet.sel}`))), { key: k, sel: run.fleet.sel, open: openIds(run), ids: run.view().ids });
      if (run.fleet.sel) await run.key("escape");
    }

    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    await run.key("space");
    run.expect("precondition: folded t1 with hidden t2", !run.byId("card-t2"), run.view().ids);
    await run.key("escape");
    await run.key("/");
    await run.type("worker");
    run.expect("matching a folded descendant renders it and never says Nothing matches", Boolean(run.byId("card-t2")) && !run.hasText("Nothing matches"), run.view().ids);
    run.expect("filter auto-unfold is render-level and preserves stored folded t1", String(run.storageData.folded ?? "").includes("t1"), run.storageData.folded);
    await run.key("escape");
    run.expect("clearing the filter folds t2 again", !run.byId("card-t2") && String(run.storageData.folded ?? "").includes("t1"), { ids: run.view().ids, folded: run.storageData.folded });

    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.key("/");
    await run.type("zzzz");
    run.expect("zero matches across every agent hides tiles and shows exact Nothing matches", run.hasText('Nothing matches "zzzz".') && cardIds(run).length === 0, { ids: run.view().ids, cards: cardIds(run) });
  });

  // Clear folded/filter storage for the filter-reopen and scoped-filter steps below.
  run.storage.api.clear();
  await run.step("filter reopen prefills, Esc restores the committed query, Enter commits an empty edit", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.key("/");
    await run.type("worke");
    await run.key("enter");
    run.expect("committed filter is worke", run.fleet.filter === "worke" && !run.fleet.filtering, run.fleet.filter);
    await run.key("/");
    run.expect("/ prefills the committed query", run.fleet.filtering && run.fleet.filter === "worke", { filtering: run.fleet.filtering, filter: run.fleet.filter });
    await run.type("r");
    run.expect("typing appends to the prefilled query", run.fleet.filter === "worker", run.fleet.filter);
    await run.key("escape");
    run.expect("Esc while editing restores the previously committed filter", !run.fleet.filtering && run.fleet.filter === "worke", run.fleet.filter);
    await run.key("/");
    for (let i = 0; i < 5; i++) await run.key("backspace");
    run.expect("clearing the edit to empty leaves the draft empty while editing", run.fleet.filtering && run.fleet.filter === "", run.fleet.filter);
    await run.key("escape");
    run.expect("Esc from empty edit restores the committed filter", !run.fleet.filtering && run.fleet.filter === "worke", run.fleet.filter);
    await run.key("/");
    for (let i = 0; i < 5; i++) await run.key("backspace");
    await run.key("enter");
    run.expect("Enter from empty edit commits an empty filter", !run.fleet.filtering && run.fleet.filter === "", run.fleet.filter);
    run.expect("all cards visible again after empty commit", cardIds(run).join(",") === "t1,t2,t3", cardIds(run));

    await run.startFresh(wide());
    await run.resize(620, 320);
    run.expect("precondition: scoped on web with wide fleet", Boolean(run.byId("rail-space:s1")) && Boolean(run.byId("card-t10")) && !run.byId("card-t15"), run.view().ids);
    await run.key("/");
    await run.type("t15");
    run.expect("scoped filter searches the fleet and reveals the matching space", Boolean(run.byId("card-t15")) && Boolean(run.byId("rail-space:s2")) && !run.hasText("Nothing matches"), run.view().ids);
    const s2Row = run.byId("rail-space:s2")?.__node();
    const s1Row = run.byId("rail-space:s1")?.__node();
    run.expect("scoped cross-space filter auto-switches the rail selection to docs", Boolean(s2Row && s1Row) && (s2Row.styles.bg ?? null) !== null && (s1Row.styles.bg ?? null) === null, { s1: s1Row?.styles ?? null, s2: s2Row?.styles ?? null });
    run.expect("scoped cross-space filter renders the matched card undimmed and unmatched space cards dimmed", Boolean(run.byId("card-t15")) && run.byId("card-t15").__node().styles.opacity === 1 && run.byId("card-t13").__node().styles.opacity === 0.25, { t15: run.byId("card-t15")?.__node().styles, t13: run.byId("card-t13")?.__node().styles });
    await run.key("escape");
    await run.key("/");
    await run.type("zzzz");
    run.expect("scoped zero match across the fleet shows exact Nothing matches and hides tiles", run.hasText('Nothing matches "zzzz".') && cardIds(run).length === 0, { ids: run.view().ids, cards: cardIds(run) });
  });

  // Clear log/history/space storage before pointer/help/header steps.
  run.storage.api.clear();
  await run.step("pointer controls, home reset, help overlay, roles and footer/header budgets", async () => {
    const hasCall = (id, name, val) => {
      const n = run.byId(id)?.__node();
      return Boolean(n && n.calls.some((c) => c[0] === name && (val === undefined || c[1] === val)));
    };
    await run.startFresh(overview());
    await run.resize(1100, 700);
    for (const id of ["fleet-shells", "fleet-finished", "fleet-home", "fleet-mode", "fleet-help"]) {
      const el = run.byId(id);
      run.expect(`${id} is a visible pointer control with tooltip and button role`, Boolean(el) && Boolean(el.__node().tooltip) && hasCall(id, "role", "button") && hasCall(id, "accessibility_label") && hasCall(id, "tab_stop", true), el ? { tip: el.__node().tooltip, calls: el.__node().calls } : null);
    }
    for (const id of ["fleet-shells", "fleet-finished", "fleet-home", "fleet-mode", "fleet-help"]) {
      const el = run.byId(id);
      run.expect(`${id} is at least a 24x24 pointer target`, Boolean(el) && nodeOf(el).styles.h >= 24 && nodeOf(el).styles.min_h >= 24 && nodeOf(el).styles.min_w >= 24, el ? nodeOf(el).styles : null);
    }
    const closeBtn = run.byId("fleet-close");
    run.expect("header close is a 24x24 button with tooltip, role, label and tab stop", Boolean(closeBtn) && nodeOf(closeBtn).styles.w >= 24 && nodeOf(closeBtn).styles.h >= 24 && Boolean(closeBtn.__node().tooltip) && hasCall("fleet-close", "role", "button") && hasCall("fleet-close", "accessibility_label") && hasCall("fleet-close", "tab_stop", true), closeBtn ? { styles: nodeOf(closeBtn).styles, calls: closeBtn.__node().calls } : null);
    await run.click("fleet-shells");
    run.expect("fleet-shells shows shells and persists", Boolean(run.byId("card-t9")) && run.storageData.shells === "true" && run.hasText("shells on"), { shells: run.storageData.shells });
    await run.click("fleet-shells");
    run.expect("fleet-shells hides shells again", !run.byId("card-t9") && run.storageData.shells === "false");
    await run.click("fleet-finished");
    run.expect("fleet-finished toggles finished", run.storageData.finished === "true" && run.hasText("finished on"));
    await run.click("fleet-mode");
    run.expect("fleet-mode pins one space like z", run.storageData.mode === '"space"' && Boolean(run.byId("fleet-rail")) && run.hasText("S P A C E · P I N N E D"), { mode: run.storageData.mode, footer: run.textNorm().slice(-120) });
    await run.click("fleet-mode");
    run.expect("fleet-mode returns to auto like z", run.storageData.mode === '"auto"' && !run.byId("fleet-rail"), { mode: run.storageData.mode });
    await run.click("fleet-help");
    run.expect("fleet-help opens the shortcut overlay with new keys", Boolean(run.byId("fleet-help-overlay")) && run.hasText("Shift-P") && run.hasText("message peer") && run.hasText("toggle this shortcut help"), run.textNorm().slice(-500));
    await run.key("escape");
    run.expect("Esc closes the help overlay without closing Fleet", !run.byId("fleet-help-overlay") && Boolean(run.byId("fleet")));
    await run.key("?");
    run.expect("? opens the help overlay", Boolean(run.byId("fleet-help-overlay")));
    await run.key("?");
    run.expect("? closes the help overlay", !run.byId("fleet-help-overlay"));
    const home = planePos(run);
    await run.wheel(40, 30);
    const panned = planePos(run);
    run.expect("wheel pans the overview", panned.x === home.x + 40 && panned.y === home.y + 30, { home, panned });
    await run.click("fleet-home");
    expectPlane(run, home, "after fleet-home resets the overview home");

    await run.resize(620, 320);
    const headerText = run.textNorm().slice(0, 220);
    const overflow = run.byId("header-overflow");
    run.expect("header at 620 keeps FLEET, LIVE, BLOCKED, WORKING and right controls", headerText.includes("F L E E T") && headerText.includes("L I V E") && headerText.includes("B L O C K E D") && headerText.includes("W O R K I N G") && headerText.includes("local") && Boolean(run.byId("fleet-close")), headerText);
    run.expect("header at 620 collapses secondary counters into +N with tooltip", Boolean(overflow) && /^\+\d+$/.test(overflow.__node().texts.join("")) && overflow.__node().tooltip.includes("HEADLESS") && overflow.__node().tooltip.includes("MSGS") && !headerText.includes("H E A D L E S S") && !headerText.includes("M S G S"), overflow ? { text: overflow.__node().texts.join(""), tip: overflow.__node().tooltip } : null);
    run.expect("header overflow tooltip lists every secondary counter", Boolean(overflow) && ["DONE", "IDLE", "UNKNOWN", "HEADLESS", "MSGS", "ENDED"].every((k) => overflow.__node().tooltip.includes(k)), overflow ? overflow.__node().tooltip : null);
    const footer620 = run.textNorm().slice(-260);
    run.expect("footer at 620 names r relayout, 0 home, ? help, z and esc", footer620.includes("r relayout") && footer620.includes("0 home") && footer620.includes("? help") && footer620.includes("z") && footer620.includes("esc"), footer620);
    const hint = run.byId("fleet-hint");
    run.expect("footer hint is not truncated", Boolean(hint) && !hint.__node().calls.some((c) => c[0] === "truncate"), hint ? hint.__node().calls : null);
    await run.key("?");
    const help620 = run.byId("fleet-help-overlay");
    const canvasW620 = run.byId("fleet-rail") ? 620 - 184 : 620;
    run.expect("help overlay opens at 620 and fits the canvas width", Boolean(help620) && help620.__node().styles.w >= 220 && help620.__node().styles.w <= canvasW620 - 32 + 1e-6, help620 ? { styles: help620.__node().styles, canvasW620 } : null);
    run.expect("help overlay height is bounded at 620 and lists the full shortcut surface", Boolean(help620) && help620.__node().styles.max_h <= 320 - 38 - 26 - 20 + 1e-6 && hasCall("fleet-help-overlay", "role", "dialog") && hasCall("fleet-help-overlay", "accessibility_label") && run.hasText("Shift-P") && run.hasText("message peer") && run.hasText("toggle this shortcut help"), help620 ? { styles: help620.__node().styles, calls: help620.__node().calls } : null);
    await run.key("?");
    run.expect("? closes the help overlay at 620 without closing Fleet", !run.byId("fleet-help-overlay") && Boolean(run.byId("fleet")));
    await run.resize(520, 300);
    const header520 = run.textNorm().slice(0, 220);
    run.expect("header at 520 still keeps FLEET, primary counts, machine and close", header520.includes("F L E E T") && header520.includes("L I V E") && header520.includes("B L O C K E D") && header520.includes("W O R K I N G") && header520.includes("local") && Boolean(run.byId("fleet-close")) && Boolean(run.byId("header-overflow")), header520);
    await run.resize(1100, 700);
    const header1100 = run.textNorm().slice(0, 260);
    run.expect("header at 1100 shows secondary counts", header1100.includes("H E A D L E S S") && header1100.includes("M S G S"), header1100);
    const footer1100 = run.textNorm().slice(-300);
    run.expect("footer at 1100 names r relayout, 0 home, ? help, z and esc", footer1100.includes("r relayout") && footer1100.includes("0 home") && footer1100.includes("? help") && footer1100.includes("z") && footer1100.includes("esc"), footer1100);
    const card = run.byId("card-t1");
    run.expect("card exposes button role, accessible name and tab stop", Boolean(card) && card.__node().calls.some((c) => c[0] === "role" && c[1] === "button") && card.__node().calls.some((c) => c[0] === "accessibility_label") && card.__node().calls.some((c) => c[0] === "tab_stop" && c[1] === true), card ? card.__node().calls : null);
    const sizes = new Set();
    const walkSizes = (e) => {
      const n = nodeOf(e);
      if (typeof n.styles.text_size === "number") sizes.add(n.styles.text_size);
      for (const c of n.children) if (typeof c !== "string") walkSizes(c);
    };
    walkSizes(run.root);
    run.expect("rendered type scale uses readable sizes 11/12/13/14 with nothing below 11",
      [...sizes].every((s) => s >= 11) && [11, 12, 13, 14].every((s) => sizes.has(s)), [...sizes].sort((a, b) => a - b));
  });

  // Clear storage for empty-hidden-state and malformed-storage steps.
  run.storage.api.clear();
  await run.step("empty state names hidden shells and finished terminals with clickable show controls", async () => {
    const shellOnly = overview();
    shellOnly.terminals = shellOnly.terminals.filter((t) => t.address === "t9");
    shellOnly.agents = [];
    await run.startFresh(shellOnly);
    await run.resize(900, 600);
    run.expect("hidden shell copy names count and category", run.hasText("No agents shown") && run.hasText("1 shell hidden"), run.textNorm().slice(0, 260));
    const showShells = run.byId("empty-show-shells");
    run.expect("hidden shell show control exists with key hint and click handler", Boolean(showShells) && run.hasText("show shells (s)") && showShells.__node().handlers.some((h) => h.event === "click"));
    run.expect("hidden shell show control is a 24px button with role, label and tab stop", Boolean(showShells) && nodeOf(showShells).styles.h >= 24 && nodeOf(showShells).styles.min_h >= 24 && showShells.__node().calls.some((c) => c[0] === "role" && c[1] === "button") && showShells.__node().calls.some((c) => c[0] === "accessibility_label") && showShells.__node().calls.some((c) => c[0] === "tab_stop" && c[1] === true), showShells ? { styles: nodeOf(showShells).styles, calls: showShells.__node().calls } : null);
    await run.click("empty-show-shells");
    run.expect("clicking show shells reveals card-t9", Boolean(run.byId("card-t9")) && run.storageData.shells === "true", run.view().ids);

    const finishedOnly = overview();
    finishedOnly.terminals = [];
    finishedOnly.agents = [];
    finishedOnly.finished = [finishedSummary("t8", { agent: "claude-code", name: "Old runner", title: "Old runner", labels: { "herdr.space": "s1", "herdr.tab": "tab1" }, reason: "exited", exit_code: 0 })];
    await run.startFresh(finishedOnly);
    await run.resize(900, 600);
    run.expect("hidden finished copy names count and category", run.hasText("No agents shown") && run.hasText("1 finished hidden"), run.textNorm().slice(0, 260));
    const showFinished = run.byId("empty-show-finished");
    run.expect("hidden finished show control exists with key hint and click handler", Boolean(showFinished) && run.hasText("show finished (f)") && showFinished.__node().handlers.some((h) => h.event === "click"));
    run.expect("hidden finished show control is a 24px button with role, label and tab stop", Boolean(showFinished) && nodeOf(showFinished).styles.h >= 24 && nodeOf(showFinished).styles.min_h >= 24 && showFinished.__node().calls.some((c) => c[0] === "role" && c[1] === "button") && showFinished.__node().calls.some((c) => c[0] === "accessibility_label") && showFinished.__node().calls.some((c) => c[0] === "tab_stop" && c[1] === true), showFinished ? { styles: nodeOf(showFinished).styles, calls: showFinished.__node().calls } : null);
    await run.click("empty-show-finished");
    run.expect("clicking show finished reveals card-t8", Boolean(run.byId("card-t8")) && run.storageData.finished === "true", run.view().ids);
  });

  run.storage.api.clear();
  await run.step("malformed persisted view storage falls back to safe defaults", async () => {
    const bad = {
      folded: JSON.stringify({ t1: true }),
      shells: JSON.stringify("yes"),
      finished: JSON.stringify(3),
      ended: JSON.stringify(["t2"]),
      log: JSON.stringify({ not: "an array" }),
      history: JSON.stringify([1, 2, 3]),
      pan: JSON.stringify("nope"),
      mode: JSON.stringify("weird"),
      space: JSON.stringify(99),
      spacePans: JSON.stringify([1, 2]),
      moved: JSON.stringify("x"),
    };
    for (const [k, v] of Object.entries(bad)) run.storage.api.setItem(k, v);
    await run.startWith(overview());
    await run.resize(1100, 700);
    run.expect("malformed storage renders safely with defaults", Boolean(run.byId("card-t1")) && Boolean(run.byId("card-t2")) && !run.byId("card-t9") && run.fleet.mode === "auto" && run.fleet.space === null && run.fleet.panned === false, { mode: run.fleet.mode, space: run.fleet.space, panned: run.fleet.panned });
    run.expect("malformed pan falls back to origin and auto-centres", run.fleet.pan.x === 0 && run.fleet.pan.y === 0 && planePos(run).x > 0, { pan: run.fleet.pan, plane: planePos(run) });
    run.expect("malformed folded does not hide t2", Boolean(run.byId("card-t2")) && run.fleet.folded instanceof Set && run.fleet.folded.size === 0, { folded: Array.from(run.fleet.folded) });
    run.expect("malformed flags, log, ended, spacePans and moved fall back to empty/false defaults",
      run.fleet.showShells === false && run.fleet.showFinished === false && run.fleet.log.length === 0
        && Object.keys(run.fleet.ended).length === 0 && Object.keys(run.fleet.spacePans).length === 0 && Object.keys(run.fleet.moved).length === 0,
      { shells: run.fleet.showShells, finished: run.fleet.showFinished, log: run.fleet.log.length, ended: run.fleet.ended, spacePans: run.fleet.spacePans, moved: run.fleet.moved });
    run.expect("malformed history falls back to valid span arrays",
      Object.values(run.fleet.history).every((v) => Array.isArray(v) && v.every((e) => Array.isArray(e) && e.length >= 2 && Number.isFinite(e[0]) && typeof e[1] === "string")),
      run.fleet.history);
    await run.key("/");
    await run.type("t2");
    run.expect("malformed log/history do not break filter/render", Boolean(run.byId("card-t2")), run.view().ids);
  });

  run.storage.api.clear();
  await run.step("cold reopen restores the persisted overview pan and home resets it", async () => {
    await run.startFresh(crossSpace());
    await run.resize(700, 700);
    const clean = planePos(run);
    await run.wheel(25, 15);
    const moved = planePos(run);
    run.expect("wheel pans the overview by the wheel delta", moved.x === clean.x + 25 && moved.y === clean.y + 15, { clean, moved });
    expectStoredJson(run, "pan", moved, "after wheel on overview");
    await run.coldReopen();
    await run.resize(700, 700);
    expectPlane(run, moved, "cold reopen restores the persisted overview pan");
    run.expect("cold reopen keeps the stored pan valid", storedValue(run, "pan") !== undefined, { pan: run.storageData.pan });
    expectStoredJson(run, "pan", moved, "cold reopen restores the exact stored overview pan");
    run.expect("cold reopen marks the overview as panned", run.fleet.panned === true, { panned: run.fleet.panned });
    await run.click("fleet-home");
    expectPlane(run, clean, "fleet-home resets the overview home after cold reopen");
    run.expect("fleet-home clears the overview panned state", run.fleet.panned === false, { panned: run.fleet.panned });
    expectStoredJson(run, "pan", moved, "fleet-home leaves the stored pan unchanged");
    await run.key("0");
    expectPlane(run, clean, "0 keeps the overview at home");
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
