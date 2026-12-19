import { overview, empty } from "../fixtures.mjs";
import { childrenOf, nodeOf, textOf } from "../element.mjs";
import { urgentFixture } from "./filterAndNavigation.mjs";
import { commit } from "./navigation.mjs";

export async function freshness(r) {
  await r.step("mixed history and strict 30 minute boundary", async () => {
    await r.startFresh(overview());
    const now = Date.now();
    const log = Array.from({ length: 11 }, (_, i) => {
      const note = i === 0 || i === 10;
      return { id: "m" + i, from: note ? null : "t1", about: note ? "t1" : null, to: "t2",
        text: "row " + i, kind: note ? "note" : "message", at: now - 1800000 + i - 8 };
    });
    r.storage.api.setItem("log", JSON.stringify(log));
    await r.startWith(overview());
    await r.resize(1400, 900);
    const header = textOf(r.byId("fleet-header")).replace(/\s/g, "").toLowerCase();
    const msgsTip = r.byId("header-msgs")?.__node().tooltip ?? "";
    r.expect("only one message first seen inside 30m", header.includes("01msgs30m") && !header.includes("02msgs") && msgsTip === "1 message first seen in the last 30m", { header, msgsTip });
    await r.resize(620, 320);
    const overflow = r.byId("header-overflow").__node();
    r.expect("overflow explains timing", overflow.tooltip.includes("MSGS 01 first seen") &&
      overflow.calls.some(c => c[0] === "accessibility_label" && c[1] === overflow.tooltip), overflow.tooltip);
    await r.clickCard("card-t2");
    const text = textOf(r.byId("open-messages-t2")).replace(/\s/g, "").toLowerCase();
    r.expect("counts include older note outside eight rows", text.includes("9messages") && text.includes("2notes")
      && text.includes("latest8of11") && !r.byId("msg-t2-m2") && r.byId("msg-t2-m3"), text);
  });
}

export async function steady(r) {
  await r.step("steady urgency marks", async () => {
    await r.startFresh(urgentFixture(overview));
    await r.resize(1400, 900);
    const pulse = n => n.calls.some(c => c[0] === "loop" && c[1] === "opacity");
    for (const dim of [false, true]) {
      if (dim) await commit(r, "mapping");
      for (const [id,state] of [["t2","blocked"], ["t3","error"]]) {
        let mark;
        const walk = (el, path) => {
          const n = nodeOf(el);
          if (n.tag === "svg" && n.calls.some(c => c[0] === "src" && c[1].endsWith("status-" + state + ".svg"))) mark = [...path, n];
          for (const child of childrenOf(el)) walk(child, [...path,n]);
        };
        walk(r.byId("card-" + id), []);
        r.expect("no pulse on " + state + " or ancestors", mark && !mark.some(pulse)
          && mark.at(-1).styles.text_color === (dim ? r.fleet.tokens.dim : r.fleet.tokens.blocked), mark?.at(-1).calls);
        r.expect("separate pulsing ring", mark.at(-2).children.some(e => typeof e !== "string"
          && nodeOf(e).tag !== "svg" && nodeOf(e).styles.border === 1 && pulse(nodeOf(e))));
      }
    }
  });
}

export async function start(r) {
  await r.step("empty at 400", async () => {
    await r.startFresh(empty());
    await r.resize(400, 300);
    r.expect("concrete start instruction", r.hasText("hc run --bg claude") && !r.hasText("They show up here"));
    await r.click("fleet-help");
    r.expect("Help opens", r.byId("fleet-help-overlay"));
    await r.click("fleet-help-close");
    await r.wheel(-100, 0);
    await r.click("fleet-home");
    r.expect("Home resets", !r.storageData.pan && !r.byId("fleet-help-overlay"));
  });
}
