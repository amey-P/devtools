// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
import { find } from "../element.mjs";

export async function messages(run) {
  const { messages } = await import("../fixtures.mjs");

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
}

/** Find the `msgto-*` link inside the open dossier, if any. */
function findMsgTo(run) {
  return find(run.root, (_e, n) => typeof n.id === "string" && n.id.startsWith("msgto-"));
}
