// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
import { find, nodeOf, textOf } from "../element.mjs";

const MESSAGE_TEXT = "Please check the login flow";
const NOTE_TEXT = "t2 pi is blocked (permission). See: hc read t2";
const NEW_MESSAGE_TEXT = "Follow-up on the login flow";
const MESSAGE_TOOLTIP = "t1 → t2 · 1 message · last: Please check the login flow";
const NEW_MESSAGE_TOOLTIP = "t2 → t1 · 2 messages · last: Follow-up on the login flow";
function lastAction(run) {
  const entry = run.actions[run.actions.length - 1];
  if (!entry || !entry.delta) throw new Error("no action delta recorded for assertion");
  return entry;
}

const T2_DOSSIER_ROWS = [
  { id: "msg-t2-734d3739", arrowId: "msgto-t2-734d3739", arrow: "arrow-left t1 Claude Code", body: MESSAGE_TEXT },
  { id: "msg-t2-0e3c09cc", arrowId: "msgto-t2-0e3c09cc", arrow: "note t1 Claude Code", body: NOTE_TEXT },
];
const T1_DOSSIER_ROWS = [
  { id: "msg-t1-734d3739", arrowId: "msgto-t1-734d3739", arrow: "arrow-right t2 pi", body: MESSAGE_TEXT },
  { id: "msg-t1-0e3c09cc", arrowId: "msgto-t1-0e3c09cc", arrow: "note t2 pi", body: NOTE_TEXT },
];
const T1_DOSSIER_ROWS_GROWN = [
  { id: "msg-t1-66ae0f5f", arrowId: "msgto-t1-66ae0f5f", arrow: "arrow-left t2 pi", body: NEW_MESSAGE_TEXT },
  ...T1_DOSSIER_ROWS,
];
const TEN_MESSAGE_CAP_ROWS = [
  { id: "msg-t2-707326ee", arrowId: "msgto-t2-707326ee", arrow: "arrow-left t1 Claude Code", body: "Message number 9" },
  { id: "msg-t2-738cdb89", arrowId: "msgto-t2-738cdb89", arrow: "arrow-left t1 Claude Code", body: "Message number 8" },
  { id: "msg-t2-25768c9c", arrowId: "msgto-t2-25768c9c", arrow: "arrow-left t1 Claude Code", body: "Message number 7" },
  { id: "msg-t2-c88faa17", arrowId: "msgto-t2-c88faa17", arrow: "arrow-left t1 Claude Code", body: "Message number 6" },
  { id: "msg-t2-8343c0d2", arrowId: "msgto-t2-8343c0d2", arrow: "arrow-left t1 Claude Code", body: "Message number 5" },
  { id: "msg-t2-265cde4d", arrowId: "msgto-t2-265cde4d", arrow: "arrow-left t1 Claude Code", body: "Message number 4" },
  { id: "msg-t2-e9db5ab0", arrowId: "msgto-t2-e9db5ab0", arrow: "arrow-left t1 Claude Code", body: "Message number 3" },
  { id: "msg-t2-8cf4782b", arrowId: "msgto-t2-8cf4782b", arrow: "arrow-left t1 Claude Code", body: "Message number 2" },
];

export async function messages(run) {
  const { messages, overview, crossSpace } = await import("../fixtures.mjs");
  const fixture = messages();
  const screens = { ...fixture.screens };

  await run.step("empty log shows the no-messages legend, message edges hide it", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    run.expect("empty log legend shows no messages seen yet", run.hasText("no messages seen yet"));
    const emptyEdges = run.view().ids.filter((id) => id.startsWith("edge-"));
    run.expect("empty log has no message edge ids", emptyEdges.length === 0, emptyEdges);

    await run.startFresh(fixture);
    await run.resize(1100, 700);
    run.expect("message legend hides the no-messages note once edges exist", !run.hasText("no messages seen yet"));
    const edgeIds = run.view().ids.filter((id) => id.startsWith("edge-"));
    run.expect("messages fixture shows both message edge ids", edgeIds.includes("edge-t1-t2") && edgeIds.includes("edge-t2-t1"), edgeIds);
  });

  // Clear stale storage before this independent fresh-start step so steps.json effectsBefore is empty;
  // startFresh below also clears via storage.api.clear() before starting the messages fixture.
  run.storage.api.clear();
  await run.step("screen reads find <hc> blocks and draw a dashed message edge", async () => {
    await run.startFresh(fixture);
    await run.resize(1100, 700);
    const edge = run.byId("edge-t1-t2") ?? run.byId("edge-t2-t1");
    run.expect("message edge label present", Boolean(edge));
    run.expect("edge count x1", run.hasText("×1"));
    const en = edge.__node();
    run.expect("edge badge has a 24x24 target and button semantics", en.styles.w >= 24 && en.styles.h >= 24 && en.calls.some((c) => c[0] === "role" && c[1] === "button") && en.calls.some((c) => c[0] === "accessibility_label") && en.calls.some((c) => c[0] === "tab_stop" && c[1] === true), { styles: en.styles, calls: en.calls });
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

  // The remaining steps deliberately share this Fleet instance and its stored log/message chain from
  // the discovery step (no fresh start); each persistence assertion checks the carried log and cold reopens keep it.
  await run.step("clicking the count jumps between the two agents", async () => {
    const edgeId = run.byId("edge-t1-t2") ? "edge-t1-t2" : "edge-t2-t1";
    await run.click(edgeId);
    run.expect("selection opened one endpoint", run.isOpen("t1") || run.isOpen("t2"));
    const first = run.fleet.sel;
    await run.click(edgeId);
    const sel = run.fleet.sel;
    run.expect("second click selects the other endpoint", sel === "t1" || sel === "t2", sel);
    run.expect("the endpoint changed", sel !== first, { first, sel });
    await run.key("m");
    const mDelta = lastAction(run).delta;
    run.expect("m jumps back to the other endpoint of the message edge with no host run or close",
      run.fleet.sel === first && (run.isOpen("t1") || run.isOpen("t2")) && mDelta.runs.length === 0 && mDelta.closed.length === 0,
      { before: sel, after: run.fleet.sel, open: run.openIds(), runs: mDelta.runs, closed: mDelta.closed });
    await run.key("escape");
  });

  await run.step("dossier lists messages and the recipient link selects the other agent", async () => {
    await run.clickCard("card-t2");
    run.expect("message log heading", run.hasText("1 message · 1 note") && !run.hasText("M E S S A G E S · 2"));
    run.expect("message text shown", run.hasText(MESSAGE_TEXT));
    expectMessageRows(run, "t2", T2_DOSSIER_ROWS, "dossier");
    const link = findMsgTo(run);
    run.expect("recipient link exists", Boolean(link));
    run.expect("recipient link has a 24px hit height, role, label, tab stop and full tooltip", link.__node().styles.min_h >= 24 && link.__node().calls.some((c) => c[0] === "role" && c[1] === "button") && link.__node().calls.some((c) => c[0] === "accessibility_label") && link.__node().calls.some((c) => c[0] === "tab_stop" && c[1] === true) && String(link.__node().tooltip).includes("t1"), { styles: link.__node().styles, calls: link.__node().calls, tip: link.__node().tooltip });
    await run.click(link.__node().id);
    run.expect("recipient link selected the other agent", run.isOpen("t1"));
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

  await run.step("a new message between agents grows the badge, tooltip, dossier and survives cold reopen", async () => {
    if (!run.isOpen("t1")) await run.clickCard("card-t1");
    const grown = await changeFixtureAndRender(
      run,
      "hostAppendMessageFromT2ToT1AndAdvanceTurn",
      { terminal: "t1", turn: 2 },
      (host) => {
        host.screens.t1 = `${screens.t1}\n<hc from="t2 pi">${NEW_MESSAGE_TEXT}</hc>\n`;
        const t1 = host.terminals.find((t) => t.address === "t1");
        if (!t1) throw new Error("fixture missing t1");
        t1.turn = 2;
      },
    );
    run.expect(
      "host mutation action records the changed t1 screen and turn",
      Boolean(grown.fixtureChanges.screens) && Boolean(grown.fixtureChanges.terminals),
      Object.keys(grown.fixtureChanges),
    );
    const reads = grown.hcCalls.filter((a) => a[0] === "read");
    run.expect("new message on t1 issues exactly one read for t1", JSON.stringify(reads) === JSON.stringify([["read", "t1", "--lines", "600"]]), reads);
    run.expect("new message write recorded in storage log delta", Object.prototype.hasOwnProperty.call(grown.storageChanges, "log"), Object.keys(grown.storageChanges));

    const log = storedLog(run);
    run.expect("persisted log now has three entries", Array.isArray(log) && log.length === 3, log);
    const fresh = Array.isArray(log) ? log.find((m) => m.text === NEW_MESSAGE_TEXT) : null;
    run.expect(
      "persisted log contains the new message with sender, receiver and kind",
      fresh?.from === "t2" && fresh?.to === "t1" && fresh?.kind === "message",
      fresh ?? null,
    );

    const noteEdge = run.byId("edge-t2-t1");
    run.expect("edge t2->t1 grows to x2", noteEdge ? textOf(noteEdge) === "×2" : false, noteEdge ? textOf(noteEdge) : null);
    run.expect("edge t2->t1 tooltip shows 2 messages and the new last text", noteEdge?.__node().tooltip === NEW_MESSAGE_TOOLTIP, noteEdge?.__node().tooltip ?? null);
    const msgEdge = run.byId("edge-t1-t2");
    run.expect("opposite edge t1->t2 remains x1", msgEdge ? textOf(msgEdge) === "×1" : false, msgEdge ? textOf(msgEdge) : null);
    run.expect("opposite edge t1->t2 keeps its original tooltip", msgEdge?.__node().tooltip === MESSAGE_TOOLTIP, msgEdge?.__node().tooltip ?? null);

    run.expect("t1 dossier heading shows two messages and a note", run.hasText("2 messages · 1 note") && !run.hasText("M E S S A G E S · 3"));
    expectMessageRows(run, "t1", T1_DOSSIER_ROWS_GROWN, "new message dossier");

    await run.coldReopen();
    await run.resize(1100, 700);
    await run.render();
    const reopen = run.current.actions.find((a) => a.action === "coldReopen");
    run.expect("cold reopen after new message starts from blank screens", Object.keys(run.host.screens).length === 0, { ...run.host.screens });
    const reopenReads = reopen?.delta.hcCalls.filter((a) => a[0] === "read") ?? [];
    run.expect(
      "cold reopen after new message issued its normal screen reads for live agents",
      JSON.stringify(reopenReads.map((a) => a[1]).sort()) === JSON.stringify(["t1", "t2", "t3"]),
      reopenReads,
    );
    const coldNoteEdge = run.byId("edge-t2-t1");
    run.expect("cold reopen keeps edge-t2-t1 at x2", coldNoteEdge ? textOf(coldNoteEdge) === "×2" : false, coldNoteEdge ? textOf(coldNoteEdge) : null);
    run.expect("cold reopen keeps the grown edge tooltip", coldNoteEdge?.__node().tooltip === NEW_MESSAGE_TOOLTIP, coldNoteEdge?.__node().tooltip ?? null);
    const coldMsgEdge = run.byId("edge-t1-t2");
    run.expect("cold reopen keeps opposite edge-t1-t2 at x1", coldMsgEdge ? textOf(coldMsgEdge) === "×1" : false, coldMsgEdge ? textOf(coldMsgEdge) : null);
    run.expect("cold reopen keeps opposite edge tooltip", coldMsgEdge?.__node().tooltip === MESSAGE_TOOLTIP, coldMsgEdge?.__node().tooltip ?? null);

    const coldLog = storedLog(run);
    run.expect("cold reopen storage keeps three entries", Array.isArray(coldLog) && coldLog.length === 3, coldLog);
    const coldFresh = Array.isArray(coldLog) ? coldLog.find((m) => m.text === NEW_MESSAGE_TEXT) : null;
    run.expect(
      "cold reopen storage keeps the new message fields",
      coldFresh?.from === "t2" && coldFresh?.to === "t1" && coldFresh?.kind === "message",
      coldFresh ?? null,
    );
    const coldNote = Array.isArray(coldLog) ? coldLog.find((m) => m.kind === "note") : null;
    run.expect("cold reopen storage keeps the original hc note", coldNote?.about === "t2" && coldNote?.to === "t1" && coldNote?.text === NOTE_TEXT, coldNote ?? null);

    await run.clickCard("card-t1");
    run.expect("cold reopen t1 dossier heading shows two messages and a note", run.hasText("2 messages · 1 note") && !run.hasText("M E S S A G E S · 3"));
    expectMessageRows(run, "t1", T1_DOSSIER_ROWS_GROWN, "cold reopen after new message");
  });

  run.storage.api.clear();
  await run.step("m jumps to message peers, switches space and unfolds, and is a no-op without messages", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    await run.key("m");
    let delta = lastAction(run).delta;
    run.expect("m on an agent with no messages is a safe no-op", run.fleet.sel === "t1" && run.isOpen("t1") && delta.runs.length === 0 && delta.closed.length === 0, { sel: run.fleet.sel, runs: delta.runs, closed: delta.closed });

    await run.startFresh(messages());
    await run.resize(1100, 700);
    await run.clickCard("card-t2");
    run.expect("precondition: t2 dossier open with a message from t1", run.isOpen("t2"), run.view().ids);
    await run.key("m");
    delta = lastAction(run).delta;
    run.expect("m from t2 jumps to the msgto/edge peer t1 with no host run or close",
      run.isOpen("t1") && run.fleet.sel === "t1" && delta.runs.length === 0 && delta.closed.length === 0,
      { sel: run.fleet.sel, open: run.openIds(), runs: delta.runs, closed: delta.closed });

    await run.startFresh(crossSpace());
    await run.resize(620, 320);
    await run.clickCard("card-t1");
    await run.key("m");
    delta = lastAction(run).delta;
    run.expect("m from t1 jumps to t4 across spaces and persists the shown space", run.isOpen("t4") && run.fleet.sel === "t4" && run.storageData.space === JSON.stringify("space:s2"), { sel: run.fleet.sel, open: run.openIds(), space: run.storageData.space });
    run.expect("m jump dispatches no host run or close", delta.runs.length === 0 && delta.closed.length === 0, { runs: delta.runs, closed: delta.closed });
    await run.key("m");
    run.expect("m from t4 returns to t1 in web", run.isOpen("t1") && run.fleet.sel === "t1" && run.storageData.space === JSON.stringify("space:s1"), { sel: run.fleet.sel, space: run.storageData.space });

    const foldedPeer = overview();
    foldedPeer.screens = { t2: '\n<hc from="t1 Claude Code">Ping child</hc>\n' };
    await run.startFresh(foldedPeer);
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    await run.key("space");
    run.expect("precondition: folding t1 hides child t2", !run.byId("card-t2") && String(run.storageData.folded ?? "").includes("t1"), run.storageData.folded);
    await run.key("m");
    run.expect("m to a folded peer unfolds its ancestor and renders the dossier", run.isOpen("t2") && run.fleet.sel === "t2" && Boolean(run.byId("card-t2")) && !String(run.storageData.folded ?? "").includes("t1"), { sel: run.fleet.sel, folded: run.storageData.folded, ids: run.view().ids });

    const multi = overview();
    multi.screens = {
      t2: '\n<hc from="t1 Claude Code">Older peer</hc>\n',
      t3: '\n<hc from="t1 Claude Code">Newer peer</hc>\n',
    };
    await run.startFresh(multi);
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    await run.key("m");
    const firstPeer = run.fleet.sel;
    run.expect("first m jumps to one of t1's peers", firstPeer === "t2" || firstPeer === "t3", firstPeer);
    await run.key("m");
    const secondPeer = run.fleet.sel;
    run.expect("repeated m cycles through t1's peers", (firstPeer === "t2" && secondPeer === "t3") || (firstPeer === "t3" && secondPeer === "t2"), { firstPeer, secondPeer });
  });

  // Clear leftover chain storage so this independent ten-message group starts with an empty effectsBefore;
  // startFresh below clears again and starts the overview fixture with ten messages on t2.
  run.storage.api.clear();
  await run.step("dossier caps ten stored messages at the newest eight rows", async () => {
    const ten = overview();
    const lines = [];
    for (let i = 0; i < 10; i++) lines.push(`<hc from="t1 Claude Code">Message number ${i}</hc>`);
    ten.screens = { t2: `\n${lines.join("\n")}\n` };
    ten.terminals = ten.terminals.map((t) => (t.address === "t2" ? { ...t, turn: 5 } : t));
    await run.startFresh(ten);
    await run.resize(1100, 700);
    const stored = storedLog(run);
    run.expect(
      "ten messages are stored for t2",
      Array.isArray(stored) && stored.length === 10 && stored.every((m) => m.to === "t2" && m.from === "t1"),
      Array.isArray(stored) ? stored.map((m) => ({ id: m.id, from: m.from, to: m.to, text: m.text })) : stored,
    );

    await run.clickCard("card-t2");
    run.expect("ten-message dossier heading counts all 10 stored messages", run.hasText("10 messages · 0 notes"));
    expectMessageRows(run, "t2", TEN_MESSAGE_CAP_ROWS, "ten-message cap");
    const rows = messageRows(run, "t2");
    const dossierText = norm(textOf(run.byId("card-dossier-t2")));
    const hiddenIndicator = dossierText.match(/\+\d+|\bmore\b|\bhidden\b/i);
    run.expect(
      "ten-message dossier shows the latest 8 of 10 truncation label",
      dossierText.includes("10 messages · 0 notes") && dossierText.includes("latest 8 of 10"),
      { dossierText },
    );
    run.expect(
      "ten-message dossier shows documented truncation: newest 8 rows and no hidden-count indicator",
      rows.length === 8 && !dossierText.includes("Message number 0") && !dossierText.includes("Message number 1") && !hiddenIndicator,
      { rowCount: rows.length, rowIds: rows.map((row) => row.id), hiddenIndicator: hiddenIndicator?.[0] ?? null },
    );
  });

  run.storage.api.clear();
  await run.step("stacked narrow message time column fits 1d HH:MM without misaligning recipients", async () => {
    const { overview } = await import("../fixtures.mjs");
    const now = Date.now();
    await run.startFresh(overview());
    run.storage.api.setItem("log", JSON.stringify([
      { id: "m_today", from: "t1", fromName: "Claude Code", to: "t2", text: "Today message", kind: "message", reach: null, about: null, at: now - 600000 },
      { id: "m_yesterday", from: "t1", fromName: "Claude Code", to: "t2", text: "Yesterday message", kind: "message", reach: null, about: null, at: now - 24 * 3600000 },
    ]));
    await run.startWith(overview());
    await run.resize(260, 300);
    await run.clickCard("card-t2");
    const rows = ["m_yesterday", "m_today"].map((mid) => {
      const row = run.byId(`msg-t2-${mid}`);
      const top = row ? nodeOf(row).children.find((c) => typeof c !== "string") : null;
      const topKids = top ? top.__node().children.filter((c) => typeof c !== "string") : [];
      const timeEl = topKids[0], toEl = topKids[1];
      const time = timeEl ? nodeOf(timeEl) : null, to = toEl ? nodeOf(toEl) : null;
      return {
        mid, timeText: timeEl ? norm(textOf(timeEl)) : "", timeW: time?.styles.w ?? null,
        timeTruncate: Boolean(time && (time.calls ?? []).some((c) => c[0] === "truncate")),
        timeTooltip: time?.tooltip ?? null, topKids: topKids.length, toMinH: to?.styles.min_h ?? null,
      };
    });
    const yest = rows.find((r) => r.mid === "m_yesterday");
    run.expect("yesterday message stamp renders `1d HH:MM` in the stacked narrow time column and fits (or truncates with tooltip)",
      Boolean(yest) && /^\d+d \d\d:\d\d$/.test(yest.timeText) && ((typeof yest.timeW === "number" && yest.timeW >= 8 * 0.62 * 12) || (yest.timeTruncate && Boolean(yest.timeTooltip))),
      rows);
    run.expect("stacked narrow message rows share the time column width so recipients stay aligned with 24px targets",
      rows.every((r) => r.topKids === 2 && r.timeW === yest?.timeW && typeof r.toMinH === "number" && r.toMinH >= 24),
      rows);
  });
}

function norm(s) {
  return s.replace(/[\s\u2000-\u200a\u202f\u205f\u3000]+/g, " ").trim();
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
      let arrow = null;
      if (arrowEl) {
        const an = nodeOf(arrowEl);
        const iconEl = an.children.find((c) => typeof c !== "string");
        const srcCall = iconEl?.__node().calls?.find((c) => c[0] === "src");
        const icon = srcCall ? String(srcCall[1]).split("/").pop().replace(/\.svg$/, "") : "";
        arrow = `${icon} ${textOf(arrowEl)}`.trim();
      }
      rows.push({ id: n.id, arrowId, arrow, text: rowEl ? textOf(rowEl) : null });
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
    `${label}: ${addr} dossier message rows in exact newest-first order with arrow icon and text`,
    orderOk && bodiesOk,
    { actual, expected: want, bodiesOk },
  );
}
