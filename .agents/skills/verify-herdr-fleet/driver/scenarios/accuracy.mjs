import { crossSpace, overview } from "../fixtures.mjs";
import { textOf } from "../element.mjs";
import { urgentFixture } from "./filterAndNavigation.mjs";

export const label = el => el.__node().calls.find(c => c[0] === "accessibility_label")?.[1] ?? "";
const plain = el => textOf(el).replace(/\s/g, "").toLowerCase();

export async function accuracy(r) {
  for (const blocked of [1, 0]) await r.step("separate urgency counts " + blocked, async () => {
    const f = urgentFixture(overview);
    if (!blocked) f.terminals[1].status = f.terminals[1].report.state = "idle";
    await r.startFresh(f);
    await r.resize(1100, 700);
    const header = plain(r.byId("fleet-header"));
    r.expect("split input and error", header.includes(blocked + "needsinput") && header.includes("1error") && !header.includes("02blocked"), header);
    await r.resize(620, 320);
    const docs = label(r.byId("rail-space:s2"));
    r.expect("Docs has one error, no input", docs.includes("1 error") && !docs.includes("1 needs input"), docs);
    if (blocked) {
      await r.clickCard("card-t1");
      await r.key("space");
      r.expect("folded counts retained", label(r.byId("rail-space:s1")).includes("1 needs input"));
      await r.click("rail-space:s2");
    }
    r.expect("error heading and priority", r.fleet.space === "space:s2" && label(r.byId("space-heading")).includes("1 error"));
  });
}

export async function authorship(r) {
  const a = '<hc from="t1 lead">first</hc>', b = '<hc from="t2 child">second</hc>';
  for (const [screens, sender, count] of [
    [{ t4: a + "\n" + b }, "t2", 2],
    [{ t2: '<hc from="t4 pi">reverse</hc>' }, "t4", 1],
    [{ t4: [a, b, a.replace("first", "third")].join("\n") }, "t1", 3],
    [{ t4: a + "\n<hc>t2 worker is blocked</hc>" }, "hc about t2", 2],
  ]) await r.step("latest from " + sender, async () => {
    await r.startFresh({ ...crossSpace(), screens });
    await r.resize(620, 320);
    await r.clickCard("card-t1");
    await r.key("space");
    const chip = r.byId("stub-t1-t4");
    const prefix = `t1 group ↔ t4 · ${count}, last from ${sender}:`;
    r.expect("authorship in text, tooltip and label", chip && textOf(chip).includes(sender)
      && chip.__node().tooltip.startsWith(prefix) && label(chip).startsWith(prefix), chip?.__node().tooltip);
    await r.click("stub-t1-t4");
    r.expect("far destination", r.isOpen("t4"));
  });
}

export async function unknown(r) {
  await r.step("live shell", async () => {
    await r.startFresh(overview());
    await r.resize(1100, 700);
    await r.key("s");
    const card = r.byId("card-t9");
    r.expect("live label unknown, never ended", label(card).includes("unknown") && !label(card).includes("ended"), [label(card), textOf(card)]);
    r.expect("summary unknown", plain(r.byId("card-summary-t9")).includes("unknown"));
    await r.clickCard("card-t9");
    r.expect("dossier unknown", plain(r.byId("card-dossier-t9")).includes("unknown"));
  });
}
