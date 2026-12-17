// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
import { find, textOf } from "../element.mjs";

function norm(s) {
  return String(s ?? "").replace(/[\s\u2000-\u200a\u202f\u205f\u3000]+/g, " ").trim();
}
export async function overview(run) {
  await run.step("empty fleet shows the empty state", async () => {
    await run.startFresh((await import("../fixtures.mjs")).empty());
    run.expect("empty-state message", run.hasText("No agents yet. They show up here when they report their status."));
    run.expect("no cards", !run.byId("card-t1"));
    await run.key("/");
    await run.type("x");
    run.expect("filter on empty layout reports no matches", run.hasText('Nothing matches "x".'));
    await run.key("escape");
    await run.click("fleet-mode");
    run.expect("empty fleet mode control is a no-op with OVERVIEW · AUTO", run.fleet.mode === "auto" && run.storageData.mode === undefined && run.hasText("O V E R V I E W · A U T O") && !run.hasText("P I N N E D"), { mode: run.fleet.mode, stored: run.storageData.mode ?? null, footer: run.textNorm().slice(-120) });
    await run.key("z");
    run.expect("empty fleet z is a no-op with OVERVIEW · AUTO", run.fleet.mode === "auto" && run.storageData.mode === undefined && run.hasText("O V E R V I E W · A U T O"));
    const next = run.byId("fleet-next");
    run.expect("empty fleet-next is disabled with no-urgent tooltip and no click handler", Boolean(next) && next.__node().calls.some((c) => c[0] === "disabled" && c[1] === true) && !next.__node().handlers.some((h) => h.event === "click") && /no blocked or errored agents/.test(String(next.__node().tooltip)), next ? { tip: next.__node().tooltip, calls: next.__node().calls } : null);
  });

  await run.step("overview renders cards, counts, spaces and parent arrows", async () => {
    await run.startFresh((await import("../fixtures.mjs")).overview());
    await run.resize(1100, 700);
    run.expect("lead card", Boolean(run.byId("card-t1")));
    run.expect("headless child card", Boolean(run.byId("card-t2")));
    run.expect("docs card", Boolean(run.byId("card-t3")));
    run.expect("shell hidden by default", !run.byId("card-t9"));
    run.expect("web space wash", Boolean(run.byId("area-space:s1")));
    run.expect("docs space wash", Boolean(run.byId("area-space:s2")));
    const webLabel = run.byId("area-space:s1");
    const webLabelText = webLabel ? norm(textOf(webLabel)) : null;
    run.expect(
      "web area label names the space, counts and branch without text glyph markers",
      Boolean(webLabel) && typeof webLabelText === "string" && webLabelText.startsWith("W E B ") && webLabelText.endsWith("main") && !/[\u25b2\u25cb\u25b8\u25c2\u2387]/.test(webLabelText),
      webLabelText,
    );
    run.expect(
      "area branch and blocked marks are SVG icons, not text glyphs",
      Boolean(webLabel) && Boolean(find(webLabel, (_e, n) => n.calls.some((c) => c[0] === "src" && String(c[1]).includes("branch.svg"))))
        && Boolean(find(webLabel, (_e, n) => n.calls.some((c) => c[0] === "src" && String(c[1]).includes("status-blocked.svg")))),
      webLabel ? webLabel.__node().calls : null,
    );
    run.expect("header says FLEET", run.hasText("F L E E T"));
    run.expect("header live count 03", run.hasText("03 L I V E") || run.hasText("0 3 L I V E"), run.textNorm().slice(0, 200));
    run.expect("header blocked count 01", run.hasText("01 B L O C K E D"));
    run.expect("header headless count 01", run.hasText("01 H E A D L E S S"));
    run.expect("headless tag on child", run.hasText("HEADLESS"));
    run.expect("model tag", run.hasText("OPUS"));
    run.expect("parent arrow path painted", run.host.paintPaths.some((p) => p.path.kind === "stroke" && p.path.ops.some((op) => op[0] === "cubic" && op[1] !== undefined)));
    const emptyTray = run.byId("empty-spaces");
    const emptyChip = run.byId("empty-space:space:s3");
    const trayNode = emptyTray?.__node();
    const chipNode = emptyChip?.__node();
    const trayText = emptyTray ? norm(textOf(emptyTray)) : null;
    run.expect(
      "empty space chip empty-space:space:s3 is present with text scratch in the empty tray",
      Boolean(emptyChip) && textOf(emptyChip) === "scratch" && Boolean(trayNode) && trayNode.children.includes(emptyChip) && trayText === "E M P T Y scratch",
      { chipPresent: Boolean(emptyChip), chipText: emptyChip ? textOf(emptyChip) : null, trayText: emptyTray ? trayText : null },
    );
    run.expect(
      "empty space tray sits bottom-left with chip styles",
      Boolean(trayNode) && trayNode.styles.left === 14 && trayNode.styles.bottom === 8 && trayNode.styles.gap === 8
        && Boolean(chipNode) && chipNode.styles.px === 7 && chipNode.styles.h === 18 && chipNode.styles.rounded === 9
        && chipNode.styles.border === 1 && chipNode.styles.text_size === 12
        && typeof chipNode.styles.bg === "string" && typeof chipNode.styles.border_color === "string" && typeof chipNode.styles.text_color === "string",
      { trayStyles: trayNode?.styles ?? null, chipStyles: chipNode?.styles ?? null },
    );
  });

  await run.step("a small window switches to one space with a rail and growing back restores the overview", async () => {
    await run.resize(520, 300);
    run.expect("space rail visible", Boolean(run.byId("fleet-rail")));
    run.expect("rail row for web", Boolean(run.byId("rail-space:s1")));
    run.expect("footer says space", run.hasText("S P A C E"));
    run.expect("both spaces present in rail", Boolean(run.byId("rail-space:s2")));

    await run.resize(1100, 700);
    const back = run.current.actions.filter((a) => a.action === "resize").at(-1)?.delta;
    run.expect("resize back removes the rail", !run.byId("fleet-rail"));
    run.expect("area labels return after resize back", Boolean(run.byId("area-space:s1")) && Boolean(run.byId("area-space:s2")));
    run.expect("cards return after resize back", Boolean(run.byId("card-t1")) && Boolean(run.byId("card-t2")) && Boolean(run.byId("card-t3")));
    run.expect("footer shows overview auto after resize back", run.hasText("O V E R V I E W · A U T O"));
    run.expect(
      "resize back writes no view storage",
      !("space" in run.storageData) && !("mode" in run.storageData) && !("spacePans" in run.storageData) && !("pan" in run.storageData),
      run.storageData,
    );
    run.expect(
      "resize-back action changes no view storage key",
      Object.keys(back?.storageChanges ?? {}).filter((k) => k !== "history").length === 0,
      back?.storageChanges,
    );
  });
}
