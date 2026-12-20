import { toggleIs } from "../chrome.mjs";
// Scenario recipe for live updates, finished agents, controllable host replies and activity.
import { find, nodeOf, textOf } from "../element.mjs";

const BASE_TIME = 1_700_000_000_000;

function norm(s) {
  return s.replace(/[\s\u2000-\u200a\u202f\u205f\u3000]+/g, " ").trim();
}

function clickHandlers(el) {
  return nodeOf(el).handlers.filter((h) => h.event === "click");
}

/** Braille runs drawn by a card/dossier sparkline, with their ink colors. */
function sparkRuns(el) {
  if (!el) return [];
  const out = [];
  const walk = (root) => {
    const n = nodeOf(root);
    const txt = n.texts.join("");
    if (/[\u2800-\u28ff]/.test(txt)) out.push({ text: txt, color: n.styles.text_color ?? null });
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(el);
  return out;
}

function sparkText(el) {
  return sparkRuns(el).map((r) => r.text).join("");
}

function jsonStore(raw) {
  if (typeof raw !== "string") return raw ?? {};
  try { return JSON.parse(raw); } catch { return {}; }
}

export async function liveUpdates(run) {
  const host = await import("../fakes/herdr.mjs");
  const fixtures = await import("../fixtures.mjs");
  host.instrumentRun(run);

  // Clear storage before each independent fresh-start step so steps.json effectsBefore is empty;
  // startFresh also clears via storage.api.clear() before starting the fixture.
  run.storage.api.clear();
  await run.step("poll failure recovers on the ten-second timer and f shows the older finished card", async () => {
    host.clearHcHook();
    host.clock.set(BASE_TIME);
    host.setHcHook("ls", () => ({ code: 1, stdout: "", stderr: "core restarting" }));
    await run.startFresh(fixtures.liveUpdates());
    const start = run.current.actions.find((a) => a.action === "startFresh");
    run.expect(
      "start polls finished terminals with hc ls --all --json",
      start.delta.hcCalls.some((a) => a[0] === "ls" && a[1] === "--all" && a[2] === "--json"),
      start.delta.hcCalls,
    );
    run.expect("failed poll leaves no finished extras", run.fleet.extra.length === 0, run.fleet.extra);
    run.expect("older finished card is hidden by default", !run.byId("card-t8"));
    run.expect("failed poll shows poll failed status and not the neutral empty legend", run.hasText("Poll failed · retrying") && !run.hasText("No messages seen yet"), run.textNorm().slice(-240));
    const statusNodes = [];
    const walkLegend = (e) => {
      const n = nodeOf(e);
      if (n.calls.some((c) => c[0] === "role" && c[1] === "status")) statusNodes.push({ text: norm(textOf(e)), label: n.calls.find((c) => c[0] === "accessibility_label")?.[1] ?? null });
      for (const c of n.children) if (typeof c !== "string") walkLegend(c);
    };
    walkLegend(run.byId("fleet-legend"));
    run.expect("capture status row exposes role=status and an accessibility label with its full text",
      statusNodes.some((s) => s.text.includes("Poll failed · retrying") && String(s.label).includes("Poll failed · retrying")), statusNodes);

    host.clearHcHook("ls");
    let fired = 0;
    await run.act("fireTimer", { ms: 10000 }, async () => {
      fired = await host.fireTimers(10000);
      await run.render();
    });
    const poll = run.current.actions.at(-1);
    run.expect("one 10s timer fired", fired === 1, fired);
    run.expect(
      "timer poll makes one hc ls call",
      JSON.stringify(poll.delta.hcCalls) === JSON.stringify([["ls", "--all", "--json"]]),
      poll.delta.hcCalls,
    );
    run.expect("timer poll notifies the view", poll.notify >= 1, { notify: poll.notify });
    run.expect("recovered poll brings finished t8 into extra", run.fleet.extra.some((t) => t.address === "t8"), run.fleet.extra);
    run.expect("recovered poll clears the poll failed status", !run.hasText("Poll failed · retrying"), run.textNorm().slice(-240));
    run.expect("older card still hidden until f", !run.byId("card-t8"));

    host.setHcHook("ls", () => ({ code: 1, stdout: "", stderr: "core busy" }));
    await run.act("fireTimer", { ms: 10000 }, async () => {
      fired = await host.fireTimers(10000);
      await run.render();
    });
    run.expect("failed poll after success fires one 10s timer", fired === 1, fired);
    run.expect("failed poll after a success retains last-known finished extras", run.fleet.extra.some((t) => t.address === "t8"), run.fleet.extra);
    run.expect("failed poll after a success shows poll failed status and not the neutral empty legend", run.hasText("Poll failed · retrying") && !run.hasText("No messages seen yet"), run.textNorm().slice(-240));
    run.expect("older card still hidden while poll is degraded", !run.byId("card-t8"));
    host.clearHcHook("ls");
    await run.act("fireTimer", { ms: 10000 }, async () => {
      fired = await host.fireTimers(10000);
      await run.render();
    });
    run.expect("second recovery clears poll failed and keeps finished extras", fired === 1 && !run.hasText("Poll failed · retrying") && run.fleet.extra.some((t) => t.address === "t8"), { fired, text: run.textNorm().slice(-240), extra: run.fleet.extra });

    await run.key("f");
    const toggle = run.current.actions.at(-1);
    run.expect(
      "f restores the older finished card t8",
      Boolean(run.byId("card-t8")) && norm(textOf(run.byId("card-t8"))).includes("Old runner"),
      run.byId("card-t8") ? textOf(run.byId("card-t8")) : null,
    );
    run.expect("f persists finished=true", run.storageData.finished === "true", run.storageData.finished);
    run.expect("footer shows Finished checked", toggleIs(run, "finished", true), run.textNorm().slice(-200));
    run.expect(
      "f action changes the finished storage flag (plus history for newly shown t8)",
      Boolean(toggle.delta.storageChanges.finished)
        && Object.keys(toggle.delta.storageChanges).every((k) => k === "finished" || k === "history"),
      Object.keys(toggle.delta.storageChanges),
    );
    await run.key("f");
    run.expect("second f hides the older card", !run.byId("card-t8"));
    run.expect("second f unchecks Finished and persists false", toggleIs(run, "finished", false) && run.storageData.finished === "false", run.storageData.finished);
  });

  run.storage.api.clear();
  await run.step("a live agent ending shows a recent ended card with details and disabled actions, then expires", async () => {
    host.clearHcHook();
    const base = host.clock.set(BASE_TIME + 1_000_000);
    await run.startFresh(fixtures.liveUpdates());
    run.expect("t2 is live before ending", Boolean(run.byId("card-t2")));
    run.expect("no ended timestamp before ending", !Object.prototype.hasOwnProperty.call(jsonStore(run.storageData.ended), "t2"), run.storageData.ended);

    const endedAt = base + 5000;
    host.clock.set(endedAt);
    await run.act("liveEnded", { terminal: "t2" }, async () => {
      host.state.terminals = host.state.terminals.filter((t) => t.address !== "t2");
      host.state.finished = [
        ...host.state.finished,
        fixtures.finishedSummary("t2", { parent: "t1", agent: "pi", title: "Sub-agent worker", reason: "exited", exit_code: 0 }),
      ];
      const fired = await host.fireTimers(10000);
      if (fired !== 1) throw new Error(`expected one 10s poll timer, got ${fired}`);
      await run.render();
    });
    const endedAction = run.current.actions.at(-1);
    run.expect("ending polls the finished list", endedAction.delta.hcCalls.some((a) => a[0] === "ls"), endedAction.delta.hcCalls);
    const endedAfter = jsonStore(endedAction.delta.storageChanges.ended?.after);
    run.expect("ending is stamped in the stored ended map", endedAfter.t2 === endedAt, endedAfter);
    run.expect("recent ended card t2 stays visible", Boolean(run.byId("card-t2")));
    run.expect(
      "ended card carries its Exited reason tag",
      norm(textOf(run.byId("card-t2"))).includes("Exited"),
      run.byId("card-t2") ? textOf(run.byId("card-t2")) : null,
    );
    run.expect("header counts one ended agent", run.hasText("1 ended"), run.textNorm().slice(0, 200));

    await run.clickCard("card-t2");
    const openAction = run.current.actions.at(-1);
    run.expect(
      "opening an ended card dispatches no host command or close",
      openAction.delta.runs.length === 0 && openAction.delta.closed.length === 0,
      { runs: openAction.delta.runs, closed: openAction.delta.closed },
    );
    const dossier = run.byId("card-dossier-t2");
    run.expect("ended dossier card-dossier-t2 is open", Boolean(dossier) && run.isOpen("t2"));
    const dt = norm(textOf(dossier));
    run.expect("ended dossier shows ended state", dt.includes("Ended"), dt);
    run.expect("ended dossier shows reason and exit code", dt.includes("exited · exit 0"), dt);

    for (const id of ["act-focus-t2", "act-peek-t2"]) {
      const b = run.byId(id);
      run.expect(`${id} exists on the ended dossier`, Boolean(b));
      run.expect(`${id} has no click handler`, b ? clickHandlers(b).length === 0 : false, b ? clickHandlers(b).map((h) => h.event) : null);
      run.expect(`${id} explains the disabled ended state with a tooltip and drops active shortcut glyphs`,
        Boolean(b) && nodeOf(b).tooltip === "Agent ended (not live)" && !/[↵␣⇧]/.test(norm(textOf(b))),
        b ? { tip: nodeOf(b).tooltip, text: norm(textOf(b)) } : null);
      let error = null;
      try { await run.click(id); } catch (e) { error = String(e?.message ?? e); }
      run.expect(`${id} click is refused as disabled`, Boolean(error && /no click handler/.test(error)), error);
    }
    run.expect("ended dossier has no keep or pin action", !run.byId("act-keep-t2") && !run.byId("act-pin-t2"));

    await run.click("open-head-t2");
    const headAction = run.current.actions.at(-1);
    run.expect(
      "header click clears ended dossier without host effect",
      !run.isOpen("t2") && headAction.delta.runs.length === 0 && headAction.delta.closed.length === 0,
      { open: run.isOpen("t2"), runs: headAction.delta.runs, closed: headAction.delta.closed },
    );

    const keepMs = 15 * 60000;
    host.clock.advance(keepMs + 1);
    await run.act("advanceClock", { ms: keepMs + 1 }, async () => { await run.render(); });
    run.expect("recent ended card expires after 15 minutes", !run.byId("card-t2"));
    run.expect(
      "ended timestamp is kept until the daily sweep",
      Object.prototype.hasOwnProperty.call(jsonStore(run.storageData.ended), "t2"),
      run.storageData.ended,
    );

    await run.key("f");
    run.expect(
      "f restores both expired t2 and older t8",
      Boolean(run.byId("card-t2")) && Boolean(run.byId("card-t8")),
      { t2: Boolean(run.byId("card-t2")), t8: Boolean(run.byId("card-t8")) },
    );
    run.expect("f checks Finished and stores the flag", toggleIs(run, "finished", true) && run.storageData.finished === "true");
    await run.key("f");
    run.expect("f off hides both ended cards again", !run.byId("card-t2") && !run.byId("card-t8"));

    const day = 24 * 3600000;
    host.clock.advance(day);
    await run.act("advanceClock", { ms: day }, async () => { await run.render(); });
    run.expect(
      "ended timestamp is swept after a day",
      !Object.prototype.hasOwnProperty.call(jsonStore(run.storageData.ended), "t2"),
      run.storageData.ended,
    );
  });

  run.storage.api.clear();
  await run.step("a delayed hc read leaves the edge hidden until its response resolves", async () => {
    host.clearHcHook();
    host.clock.set(BASE_TIME + 2_000_000);
    const pending = [];
    host.setHcHook("read", (args) => new Promise((resolve, reject) => {
      pending.push({ address: args[1], resolve, reject });
    }));
    await run.startFresh(fixtures.liveUpdates());
    const start = run.current.actions.find((a) => a.action === "startFresh");
    const reads = start.delta.hcCalls.filter((a) => a[0] === "read");
    run.expect("start issues read requests for all live agents", reads.length === 3, reads);
    run.expect("all reads remain pending before resolution", pending.length === 3, pending.map((p) => p.address));
    run.expect("no message edge before the delayed response", !run.byId("edge-t2-t1") && !run.byId("edge-t1-t2"));
    run.expect("no stored message log before the delayed response", run.storageData.log === undefined, run.storageData.log);
    run.expect("pending delayed read shows a scanning cue instead of the neutral empty legend", run.hasText("Scanning messages") && !run.hasText("No messages seen yet"), run.textNorm().slice(-240));

    await run.act("resolveRead", { address: "t1" }, async () => {
      const idx = pending.findIndex((p) => p.address === "t1");
      if (idx < 0) throw new Error("no pending read for t1");
      const p = pending.splice(idx, 1)[0];
      p.resolve({ code: 0, stdout: "\n<hc from=\"t2 Claude Code\">Delayed hello</hc>\n", stderr: "" });
      await run.render();
    });
    const resolved = run.current.actions.at(-1);
    run.expect("resolved delayed read notifies a follow-up render", resolved.notify >= 1, { notify: resolved.notify });
    const edge = run.byId("edge-t2-t1") ?? run.byId("edge-t1-t2");
    run.expect("message edge appears only after the delayed response", Boolean(edge));
    if (edge) {
      run.expect("delayed message tooltip carries its text", edge.__node().tooltip.includes("Delayed hello"), edge.__node().tooltip);
    }
    const logChange = resolved.delta.storageChanges.log;
    run.expect("resolved read writes the message log to storage", Boolean(logChange), Object.keys(resolved.delta.storageChanges));
    const stored = Array.isArray(jsonStore(run.storageData.log)) ? jsonStore(run.storageData.log) : [];
    run.expect(
      "stored log contains the delayed message",
      stored.some((m) => m.text === "Delayed hello" && m.from === "t2" && m.to === "t1"),
      stored,
    );

    for (const p of pending.splice(0)) p.resolve({ code: 0, stdout: "", stderr: "" });
    await run.render();
    run.expect("draining pending reads clears the scanning cue", !run.hasText("Scanning messages") && !run.hasText("Message capture failed · retrying"), run.textNorm().slice(-240));
    host.clearHcHook();
  });

  run.storage.api.clear();
  await run.step("failed read reports degraded status, retries with bounded backoff and recovers the same turn", async () => {
    host.clearHcHook();
    host.clock.set(BASE_TIME + 2_500_000);
    const f = fixtures.overview();
    f.screens = { t2: '\n<hc from="t1 Claude Code">Retry hello</hc>\n' };
    f.terminals = f.terminals.map((t) => (t.address === "t2" ? { ...t, turn: 2 } : t));
    let t2Attempts = 0;
    host.setHcHook("read", (args) => {
      if (args[1] === "t2") {
        t2Attempts++;
        if (t2Attempts <= 2) return { code: 1, stdout: "", stderr: "busy" };
      }
      return { code: 0, stdout: f.screens[args[1]] ?? "", stderr: "" };
    });
    await run.startFresh(f);
    await run.resize(1100, 700);
    run.expect("failed read reports message capture failed and not the neutral empty legend", run.hasText("Message capture failed · retrying") && !run.hasText("No messages seen yet"), run.textNorm().slice(-240));
    run.expect("failed read did not draw the message edge", !run.byId("edge-t1-t2") && !run.byId("edge-t2-t1"), run.view().ids);
    const countT2 = () => host.state.hcCalls.filter((a) => a[0] === "read" && a[1] === "t2").length;
    run.expect("first t2 read failed once", countT2() === 1, host.state.hcCalls.filter((a) => a[0] === "read"));
    await run.act("renderBeforeBackoff", {}, async () => { await run.render(); });
    run.expect("a render before the backoff does not hammer hc read", countT2() === 1, countT2());
    host.clock.advance(1000);
    await run.act("fireRetryTimer1", { ms: 1000 }, async () => { await host.fireTimers(1000); await run.render(); });
    run.expect("first bounded-backoff retry issues the second t2 read and fails", countT2() === 2 && t2Attempts === 2, { count: countT2(), t2Attempts });
    run.expect("still degraded after the second failure", run.hasText("Message capture failed · retrying"), run.textNorm().slice(-240));
    host.clock.advance(1000);
    await run.act("fireRetryTimer2", { ms: 1000 }, async () => { await host.fireTimers(1000); await run.render(); });
    run.expect("second failure backs off instead of retrying every second", countT2() === 2, { count: countT2(), t2Attempts });
    host.clock.advance(1000);
    await run.act("fireRetryTimer3", { ms: 1000 }, async () => { await host.fireTimers(1000); await run.render(); });
    run.expect("third timer retry succeeds without a turn advance", countT2() === 3 && t2Attempts === 3, { count: countT2(), t2Attempts });
    run.expect("recovered read draws the message edge and stores the log", Boolean(run.byId("edge-t1-t2") || run.byId("edge-t2-t1")) && String(run.storageData.log ?? "").includes("Retry hello"), { ids: run.view().ids, log: run.storageData.log });
    run.expect("recovered read clears the failure status", !run.hasText("Message capture failed · retrying") && !run.hasText("No messages seen yet"), run.textNorm().slice(-240));
    run.expect("the failed read recovered on the same turn value", run.fleet.turns.t2 === 2, run.fleet.turns);
    host.clearHcHook();
  });

  run.storage.api.clear();
  await run.step("screen reads run three at a time and drain the queued agents", async () => {
    host.clearHcHook();
    host.clock.set(BASE_TIME + 3_000_000);
    let active = 0;
    let maxActive = 0;
    const pending = [];
    host.setHcHook("read", (args) => {
      active++;
      maxActive = Math.max(maxActive, active);
      return new Promise((resolve, reject) => {
        pending.push({
          address: args[1],
          resolve: (r) => { active--; resolve(r); },
          reject: (e) => { active--; reject(e); },
        });
      });
    });
    await run.startFresh(fixtures.wide());
    const start = run.current.actions.find((a) => a.action === "startFresh");
    const reads = start.delta.hcCalls.filter((a) => a[0] === "read");
    run.expect("start issues exactly three concurrent reads", reads.length === 3, reads);
    run.expect(
      "first three queued agents are read in order",
      JSON.stringify(reads.map((a) => a[1])) === JSON.stringify(["t10", "t11", "t12"]),
      reads,
    );
    run.expect(
      "three reads are active with the rest waiting",
      active === 3 && pending.length === 3 && maxActive === 3,
      { active, pending: pending.length, maxActive },
    );

    await run.act("resolveRead", { address: "t10" }, async () => {
      const idx = pending.findIndex((p) => p.address === "t10");
      if (idx < 0) throw new Error("no pending read for t10");
      const p = pending.splice(idx, 1)[0];
      p.resolve({ code: 0, stdout: "", stderr: "" });
      await run.render();
    });
    let allReads = host.state.hcCalls.filter((a) => a[0] === "read");
    run.expect(
      "completing a read starts the next queued agent t13",
      allReads.length === 4 && allReads[3][1] === "t13",
      allReads,
    );
    run.expect("concurrency stays at three after refill", active === 3 && maxActive === 3, { active, maxActive });

    while (pending.length) {
      const p = pending.splice(0, 1)[0];
      await run.act("resolveRead", { address: p.address }, async () => {
        p.resolve({ code: 0, stdout: "", stderr: "" });
        await run.render();
      });
    }
    await run.render();
    allReads = host.state.hcCalls.filter((a) => a[0] === "read");
    const addresses = allReads.map((a) => a[1]);
    run.expect(
      "every live agent is read exactly once",
      JSON.stringify(addresses) === JSON.stringify(["t10", "t11", "t12", "t13", "t14", "t15"]),
      addresses,
    );
    run.expect("max concurrent reads stayed at three", maxActive === 3, maxActive);
    host.clearHcHook();
  });

  run.storage.api.clear();
  await run.step("activity spark changes with status and elapsed time", async () => {
    host.clearHcHook();
    const base = host.clock.set(BASE_TIME + 4_000_000);
    await run.startFresh(fixtures.liveUpdates());
    const initialRuns = sparkRuns(run.byId("card-t1"));
    const initialText = initialRuns.map((r) => r.text).join("");
    run.expect("busy cells use working ink", initialRuns.some((r) => r.color === run.fleet.tokens.working), initialRuns);
    const idle = find(run.byId("card-summary-t3"), (_e, n) => n.styles.h === 2 && n.styles.bg === run.fleet.tokens.border);
    run.expect("known idle time has a quiet two-pixel floor", Boolean(idle) && nodeOf(idle).calls.some(([k]) => k === "w_full"), idle?.__node().styles);
    const hist0 = jsonStore(run.storageData.history);
    run.expect("initial card spark renders braille cells", /[\u2800-\u28ff]/.test(initialText), initialText);
    run.expect(
      "initial history records working dated by status_ms",
      Array.isArray(hist0.t1) && hist0.t1.length === 1 && hist0.t1[0][0] === base - 120000 && hist0.t1[0][1] === "working",
      hist0.t1,
    );

    const blockedAt = host.clock.now() + 5 * 60000;
    host.clock.set(blockedAt);
    await run.act("statusChange", { address: "t1", status: "blocked" }, async () => {
      const term = host.state.terminals.find((t) => t.address === "t1");
      if (!term) throw new Error("fixture missing t1");
      term.status = "blocked";
      term.status_ms = blockedAt;
      term.report = { ...term.report, state: "blocked" };
      await run.render();
    });
    const statusAction = run.current.actions.at(-1);
    const histChange = jsonStore(statusAction.delta.storageChanges.history?.after);
    const hist1 = histChange.t1 ?? [];
    run.expect(
      "status change appends a blocked span at the current clock",
      hist1.length === 2 && hist1[1][0] === blockedAt && hist1[1][1] === "blocked",
      hist1,
    );
    const afterStatusText = sparkText(run.byId("card-t1"));
    run.expect("spark changes when time advances and status changes", afterStatusText !== initialText, { initialText, afterStatusText });

    host.clock.advance(5 * 60000);
    await run.act("advanceClock", { ms: 5 * 60000 }, async () => { await run.render(); });
    const afterTime = sparkRuns(run.byId("card-t1"));
    const afterTimeText = afterTime.map((r) => r.text).join("");
    run.expect("spark changes again after blocked time elapses", afterTimeText !== afterStatusText, { afterStatusText, afterTimeText });
    run.expect(
      "spark draws blocked time in the blocked color",
      afterTime.some((r) => r.color === run.fleet.tokens.blocked),
      afterTime,
    );
    const histAfter = jsonStore(run.storageData.history);
    run.expect(
      "history keeps the same spans without rewriting unchanged state",
      JSON.stringify(histAfter.t1) === JSON.stringify(hist1),
      histAfter.t1,
    );
  });
}
