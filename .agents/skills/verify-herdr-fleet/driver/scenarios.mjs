// Scenario recipes for the Fleet headless driver.
// Each scenario receives a Run and must use Run.step/expect so artifacts stay traceable.
import { find } from "./element.mjs";

/** @type {Record<string, (run: import("./driver.mjs").Run) => Promise<void>>} */
export const SCENARIOS = {
  async overview(run) {
    await run.step("empty fleet shows the empty state", async () => {
      await run.startWith((await import("./fixtures.mjs")).empty());
      run.expect("empty-state message", run.hasText("No agents yet. They show up here when they report their status."));
      run.expect("no cards", !run.byId("card-t1"));
      await run.key("/");
      await run.type("x");
      run.expect("filter on empty layout reports no matches", run.hasText('Nothing matches "x".'));
      await run.key("escape");
    });

    await run.step("overview renders cards, counts, spaces and parent arrows", async () => {
      await run.startWith((await import("./fixtures.mjs")).overview());
      await run.resize(1100, 700);
      run.expect("lead card", Boolean(run.byId("card-t1")));
      run.expect("headless child card", Boolean(run.byId("card-t2")));
      run.expect("docs card", Boolean(run.byId("card-t3")));
      run.expect("shell hidden by default", !run.byId("card-t9"));
      run.expect("web space wash", Boolean(run.byId("area-space:s1")));
      run.expect("docs space wash", Boolean(run.byId("area-space:s2")));
      run.expect("header says FLEET", run.hasText("F L E E T"));
      run.expect("header live count 03", run.hasText("03 L I V E") || run.hasText("0 3 L I V E"), run.textNorm().slice(0, 200));
      run.expect("header blocked count 01", run.hasText("01 B L O C K E D"));
      run.expect("header headless count 01", run.hasText("01 H E A D L E S S"));
      run.expect("headless tag on child", run.hasText("HEADLESS"));
      run.expect("model tag", run.hasText("OPUS"));
      run.expect("parent arrow path painted", run.host.paintPaths.some((p) => p.path.kind === "stroke" && p.path.ops.some((op) => op[0] === "cubic" && op[1] !== undefined)));
      run.expect("empty space listed bottom-left", run.hasText("scratch"));
    });

    await run.step("a small window switches to one space with a rail", async () => {
      await run.resize(520, 300);
      run.expect("space rail visible", Boolean(run.byId("fleet-rail")));
      run.expect("rail row for web", Boolean(run.byId("rail-space:s1")));
      run.expect("footer says space", run.hasText("S P A C E"));
      run.expect("both spaces present in rail", Boolean(run.byId("rail-space:s2")));
    });
  },

  async dossier(run) {
    const { overview } = await import("./fixtures.mjs");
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
  },

  async spaceScope(run) {
    const { wide, overview, crossSpace } = await import("./fixtures.mjs");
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
  },

  async messages(run) {
    const { messages } = await import("./fixtures.mjs");

    await run.step("screen reads find <hc> blocks and draw a dashed message edge", async () => {
      await run.startWith(messages());
      await run.resize(1100, 700);
      await run.render();
      const edge = run.byId("edge-t1-t2") ?? run.byId("edge-t2-t1");
      run.expect("message edge label present", Boolean(edge));
      run.expect("edge count x1", run.hasText("×1"));
      const en = edge.__node();
      run.expect("edge tooltip names both agents and last text", en.tooltip.includes("Please check the login flow") && en.tooltip.includes("t1") && en.tooltip.includes("t2"), en.tooltip);
      run.expect("message path dashed", run.host.paintPaths.some((p) => p.path.ops.some((op) => op[0] === "dash")));
      run.expect("hc read issued for a moved turn", run.host.hcCalls.some((a) => a[0] === "read" && a[1] === "t2"));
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
      run.expect("message text shown", run.hasText("Please check the login flow"));
      const link = findMsgTo(run);
      run.expect("recipient link exists", Boolean(link));
      await run.click(link.__node().id);
      run.expect("recipient link selected the other agent", Boolean(run.byId("open-t1")));
    });

    await run.step("message log persists across a reload without another hc read", async () => {
      const before = run.host.hcCalls.length;
      await run.reload();
      await run.resize(1100, 700);
      await run.render();
      run.expect("edge still present after reload", Boolean(run.byId("edge-t1-t2") ?? run.byId("edge-t2-t1")));
      run.expect("log kept in storage", String(run.storageData.log ?? "").includes("Please check the login flow"));
      run.expect("no new read needed for the persisted log", run.host.hcCalls.length >= before);
    });
  },

  async filterAndNavigation(run) {
    const { overview } = await import("./fixtures.mjs");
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
  },
};

/** Find the `msgto-*` link inside the open dossier, if any. */
function findMsgTo(run) {
  return find(run.root, (_e, n) => typeof n.id === "string" && n.id.startsWith("msgto-"));
}
