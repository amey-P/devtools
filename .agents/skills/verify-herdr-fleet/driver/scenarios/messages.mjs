// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
import { find, nodeOf, textOf } from "../element.mjs";

const MESSAGE_TEXT = "Please check the login flow";
const NOTE_TEXT = "t2 pi is blocked (permission). See: hc read t2";
const MESSAGE_TOOLTIP = "t1 → t2 · 1 message · last: Please check the login flow";
const T2_DOSSIER_ROWS = [
  { id: "msg-t2-734d3739", arrowId: "msgto-t2-734d3739", arrow: "← t1 Claude Code", body: MESSAGE_TEXT },
  { id: "msg-t2-0e3c09cc", arrowId: "msgto-t2-0e3c09cc", arrow: "•→ t1 Claude Code", body: NOTE_TEXT },
];
const T1_DOSSIER_ROWS = [
  { id: "msg-t1-734d3739", arrowId: "msgto-t1-734d3739", arrow: "→ t2 pi", body: MESSAGE_TEXT },
  { id: "msg-t1-0e3c09cc", arrowId: "msgto-t1-0e3c09cc", arrow: "• t2 pi", body: NOTE_TEXT },
];

export async function messages(run) {
  const { messages, overview } = await import("../fixtures.mjs");
  const fixture = messages();
  const screens = { ...fixture.screens };

  await run.step("empty log shows the no-messages legend, message edges hide it", async () => {
    await run.startWith(overview());
    await run.resize(1100, 700);
    run.expect("empty log legend shows no messages seen yet", run.hasText("no messages seen yet"));
    const emptyEdges = run.view().ids.filter((id) => id.startsWith("edge-"));
    run.expect("empty log has no message edge ids", emptyEdges.length === 0, emptyEdges);

    await run.startWith(fixture);
    await run.resize(1100, 700);
    run.expect("message legend hides the no-messages note once edges exist", !run.hasText("no messages seen yet"));
    const edgeIds = run.view().ids.filter((id) => id.startsWith("edge-"));
    run.expect("messages fixture shows both message edge ids", edgeIds.includes("edge-t1-t2") && edgeIds.includes("edge-t2-t1"), edgeIds);
  });

  await run.step("screen reads find <hc> blocks and draw a dashed message edge", async () => {
    await run.startWith(fixture);
    await run.resize(1100, 700);
    const edge = run.byId("edge-t1-t2") ?? run.byId("edge-t2-t1");
    run.expect("message edge label present", Boolean(edge));
    run.expect("edge count x1", run.hasText("×1"));
    const en = edge.__node();
    run.expect("edge tooltip names both agents and last text", en.tooltip.includes(MESSAGE_TEXT) && en.tooltip.includes("t1") && en.tooltip.includes("t2"), en.tooltip);
    const resize = run.current.actions.at(-1);
    const paint = resize?.delta?.paint;
    const dashPath = paint?.paths?.find((p) => p.ops.some((op) => op[0] === "dash"));
    run.expect(
      "message path dashed",
      Boolean(dashPath) && paint.frame === run.host.paintFrame,
      { action: resize?.action ?? null, frame: paint?.frame ?? null, hostFrame: run.host.paintFrame, matchedPath: dashPath ?? null },
    );
    const start = run.current.actions[0]?.delta;
    run.expect("hc read issued for t2", Boolean(start) && start.hcCalls.some((a) => a[0] === "read" && a[1] === "t2" && a[2] === "--lines" && a[3] === "600"), start?.hcCalls);
  });

  await run.step("clicking the count jumps between the two agents", async () => {
    const edgeId = run.byId("edge-t1-t2") ? "edge-t1-t2" : "edge-t2-t1";
    await run.click(edgeId);
    run.expect("selection opened one endpoint", Boolean(run.byId("open-t1")) || Boolean(run.byId("open-t2")));
    const first = run.fleet.sel;
    await run.click(edgeId);
    const sel = run.fleet.sel;
    run.expect("second click selects the other endpoint", sel === "t1" || sel === "t2", sel);
    run.expect("the endpoint changed", sel !== first, { first, sel });
    await run.key("escape");
  });

  await run.step("dossier lists messages and the recipient link selects the other agent", async () => {
    await run.clickCard("card-t2");
    run.expect("message log heading", run.hasText("M E S S A G E S · 2"));
    run.expect("message text shown", run.hasText(MESSAGE_TEXT));
    expectMessageRows(run, "t2", T2_DOSSIER_ROWS, "dossier");
    const link = findMsgTo(run);
    run.expect("recipient link exists", Boolean(link));
    await run.click(link.__node().id);
    run.expect("recipient link selected the other agent", Boolean(run.byId("open-t1")));
    expectMessageRows(run, "t1", T1_DOSSIER_ROWS, "dossier");
  });

  await run.step("message log persists across a cold reopen with blank screens", async () => {
    await run.coldReopen();
    await run.resize(1100, 700);
    await run.render();
    const reopen = run.current.actions.find((a) => a.action === "coldReopen");
    run.expect("cold reopen starts from blank screens", Object.keys(run.host.screens).length === 0, { ...run.host.screens });
    const reopenReads = reopen?.delta.hcCalls.filter((a) => a[0] === "read") ?? [];
    run.expect(
      "cold reopen issued its normal screen reads for live agents",
      JSON.stringify(reopenReads.map((a) => a[1]).sort()) === JSON.stringify(["t1", "t2", "t3"]),
      reopenReads,
    );

    const edge = run.byId("edge-t1-t2");
    run.expect("message edge still present after cold reopen", Boolean(edge));
    run.expect("edge count still x1 after cold reopen", edge ? textOf(edge) === "×1" : false, edge ? textOf(edge) : null);
    run.expect("edge tooltip preserved after cold reopen", edge?.__node().tooltip === MESSAGE_TOOLTIP, edge?.__node().tooltip ?? null);
    const noteEdge = run.byId("edge-t2-t1");
    run.expect("note edge still present after cold reopen", Boolean(noteEdge));
    run.expect("note edge count still x1 after cold reopen", noteEdge ? textOf(noteEdge) === "×1" : false, noteEdge ? textOf(noteEdge) : null);

    const log = storedLog(run);
    run.expect("storage log preserved after cold reopen", Array.isArray(log) && log.length === 2, log);
    const msg = Array.isArray(log) ? log.find((m) => m.kind === "message") : null;
    run.expect("stored message kept in the storage file", msg?.from === "t1" && msg?.to === "t2" && msg?.text === MESSAGE_TEXT, msg ?? null);
    const note = Array.isArray(log) ? log.find((m) => m.kind === "note") : null;
    run.expect("stored hc note kept in the storage file", note?.about === "t2" && note?.to === "t1" && note?.text === NOTE_TEXT, note ?? null);

    await run.clickCard("card-t2");
    expectMessageRows(run, "t2", T2_DOSSIER_ROWS, "cold reopen");
    await run.clickCard("card-t1");
    expectMessageRows(run, "t1", T1_DOSSIER_ROWS, "cold reopen");
  });

  await run.step("unchanged turns issue no reads and do not duplicate the message", async () => {
    const unchanged = await changeFixtureAndRender(run, "restoreScreensSameTurn", { addresses: ["t1", "t2"], turnsUnchanged: true }, (host) => {
      host.screens.t1 = screens.t1;
      host.screens.t2 = screens.t2;
    });
    const reads = unchanged.hcCalls.filter((a) => a[0] === "read");
    run.expect("unchanged turns issue zero read calls", reads.length === 0, reads);
    run.expect("unchanged render makes no hc calls", unchanged.hcCalls.length === 0, unchanged.hcCalls);
    run.expect("storage log is not rewritten on an unchanged turn", !Object.prototype.hasOwnProperty.call(unchanged.storageChanges, "log"), Object.keys(unchanged.storageChanges));
    const log = storedLog(run);
    run.expect("same block on screen does not duplicate the log", Array.isArray(log) && log.length === 2, log);
    const edge = run.byId("edge-t1-t2");
    run.expect("edge count unchanged at x1 without turn change", edge ? textOf(edge) === "×1" : false, edge ? textOf(edge) : null);
    run.expect("edge tooltip unchanged without turn change", edge?.__node().tooltip === MESSAGE_TOOLTIP, edge?.__node().tooltip ?? null);
  });

  await run.step("advanced turn reads only t2 once and a duplicate reread does not duplicate the message", async () => {
    const advanced = await changeFixtureAndRender(run, "advanceTurn", { address: "t2", turn: 3 }, (host) => {
      const t2 = host.terminals.find((t) => t.address === "t2");
      if (!t2) throw new Error("fixture missing t2");
      t2.turn = 3;
    });
    const reads = advanced.hcCalls.filter((a) => a[0] === "read");
    run.expect("advanced turn for t2 issues exactly one read for t2", JSON.stringify(reads) === JSON.stringify([["read", "t2", "--lines", "600"]]), reads);
    run.expect("unchanged t1 is not read", !reads.some((a) => a[1] === "t1"), reads);
    run.expect("duplicate reread does not rewrite storage log", !Object.prototype.hasOwnProperty.call(advanced.storageChanges, "log"), Object.keys(advanced.storageChanges));
    const log = storedLog(run);
    run.expect("duplicate reread does not increase log length", Array.isArray(log) && log.length === 2, log);
    const msgs = Array.isArray(log) ? log.filter((m) => m.kind === "message") : [];
    run.expect("duplicate reread keeps exactly one stored message", msgs.length === 1 && msgs[0].text === MESSAGE_TEXT, msgs);
    const edge = run.byId("edge-t1-t2");
    run.expect("edge count stays x1 after duplicate reread", edge ? textOf(edge) === "×1" : false, edge ? textOf(edge) : null);
    run.expect("edge tooltip stays exact after duplicate reread", edge?.__node().tooltip === MESSAGE_TOOLTIP, edge?.__node().tooltip ?? null);
  });
}

/** Parse the serialized message log stored in the run's storage file. */
function storedLog(run) {
  const raw = run.storageData.log;
  if (typeof raw !== "string") return raw;
  try { return JSON.parse(raw); } catch { return null; }
}

/** Mutate fixture inputs (screens/turns), render, and return the recorded action delta. */
async function changeFixtureAndRender(run, action, detail, mutate) {
  const index = run.current.actions.length;
  await run.act(action, detail, async () => {
    mutate(run.host);
    await run.render();
  });
  return run.current.actions[index].delta;
}

/** Find the `msgto-*` link inside the open dossier, if any. */
function findMsgTo(run) {
  return find(run.root, (_e, n) => typeof n.id === "string" && n.id.startsWith("msgto-"));
}

/** Dossier message rows for one agent, in rendered tree order. */
function messageRows(run, addr) {
  const prefix = `msg-${addr}-`;
  const rows = [];
  const walk = (e) => {
    const n = nodeOf(e);
    if (typeof n.id === "string" && n.id.startsWith(prefix)) {
      const suffix = n.id.slice(prefix.length);
      const arrowId = `msgto-${addr}-${suffix}`;
      const arrowEl = run.byId(arrowId);
      const rowEl = run.byId(n.id);
      rows.push({ id: n.id, arrowId, arrow: arrowEl ? textOf(arrowEl) : null, text: rowEl ? textOf(rowEl) : null });
    }
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(run.root);
  return rows;
}

function expectMessageRows(run, addr, expected, label) {
  const rows = messageRows(run, addr);
  const actual = rows.map(({ id, arrowId, arrow }) => ({ id, arrowId, arrow }));
  const want = expected.map(({ id, arrowId, arrow }) => ({ id, arrowId, arrow }));
  const orderOk = JSON.stringify(actual) === JSON.stringify(want);
  const bodiesOk = rows.length === expected.length && rows.every((row, i) => typeof row.text === "string" && row.text.includes(expected[i].body));
  run.expect(
    `${label}: ${addr} dossier message rows in exact newest-first order with arrow text`,
    orderOk && bodiesOk,
    { actual, expected: want, bodiesOk },
  );
}
