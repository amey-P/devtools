import { viewIs } from "../chrome.mjs";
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
    run.expect("empty fleet mode control is a no-op with Overview and Auto", run.fleet.mode === "auto" && run.storageData.mode === undefined && viewIs(run, "Overview", "Auto") && !run.hasText("Pinned"), { mode: run.fleet.mode, stored: run.storageData.mode ?? null, footer: run.textNorm().slice(-120) });
    await run.key("z");
    run.expect("empty fleet z is a no-op with Overview and Auto", run.fleet.mode === "auto" && run.storageData.mode === undefined && viewIs(run, "Overview", "Auto"));
    const next = run.byId("fleet-next");
    run.expect("empty fleet-next is disabled with no-urgent tooltip and no click handler", Boolean(next) && next.__node().calls.some((c) => c[0] === "disabled" && c[1] === true) && !next.__node().handlers.some((h) => h.event === "click") && /No blocked or errored agents/.test(String(next.__node().tooltip)), next ? { tip: next.__node().tooltip, calls: next.__node().calls } : null);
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
      Boolean(webLabel) && typeof webLabelText === "string" && webLabelText.startsWith("web ") && webLabelText.endsWith("main") && !/[\u25b2\u25cb\u25b8\u25c2\u2387]/.test(webLabelText),
      webLabelText,
    );
    run.expect(
      "area branch and blocked marks are SVG icons, not text glyphs",
      Boolean(webLabel) && Boolean(find(webLabel, (_e, n) => n.calls.some((c) => c[0] === "src" && String(c[1]).includes("branch.svg"))))
        && Boolean(find(webLabel, (_e, n) => n.calls.some((c) => c[0] === "src" && String(c[1]).includes("status-blocked.svg")))),
      webLabel ? webLabel.__node().calls : null,
    );
    run.expect("header says Fleet", run.hasText("Fleet"));
    run.expect("header live count 3", run.hasText("3 live"), run.textNorm().slice(0, 200));
    run.expect("header blocked count 1", run.hasText("1 blocked"));
    run.expect("header headless count 1", run.hasText("1 headless"));
    run.expect("headless tag on child", Boolean(find(run.byId("card-summary-t2"), (_e,n) => n.tooltip === "More tags: Headless" && textOf(_e) === "+1 more")));
    run.expect("model tag", run.hasText("opus"));
    run.expect("parent arrow path painted", run.host.paintPaths.some((p) => p.path.kind === "stroke" && p.path.ops.some((op) => op[0] === "cubic" && op[1] !== undefined)));
    const note = find(run.byId("fleet-legend"), (_e, n) => n.calls.some(([k,v]) => k === "role" && v === "note"));
    const label = "Empty spaces: scratch";
    run.expect("empty spaces appear in the info bar with accessible full text",
      Boolean(note) && norm(textOf(note)) === label && note.__node().tooltip === label
        && note.__node().calls.some(([k,v]) => k === "accessibility_label" && v === label)
        && Boolean(find(note, (_e,n) => n.calls.some(([k]) => k === "truncate"))), note?.__node().calls);
  });

  await run.step("full-hour folded card footer and long remote addresses fit card content", async () => {
    const { makeTerm } = await import("../fixtures.mjs");
    const { childrenOf, nodeOf } = await import("../element.mjs");
    const est = (text, size = 11, k = 0.62) => { let w = 0; for (const ch of String(text)) w += (ch === "\u200a" ? 0.17 : ch === " " ? 0.34 : k) * size; return w; };
    const callsOf = (el) => (nodeOf(el).calls ?? []).map((c) => String(c[0]));
    const footerAudit = (addr) => {
      const summary = run.byId(`card-summary-${addr}`);
      if (!summary) return null;
      const inner = childrenOf(summary)[0];
      const footer = childrenOf(inner).at(-1);
      const fk = childrenOf(footer);
      const gap = nodeOf(footer).styles.gap ?? 6;
      const contentW = (nodeOf(summary).styles.w ?? 248) - 24 - 2;
      let fixed = 0;
      const items = [];
      for (const k of fk) {
        const kn = nodeOf(k); const t = textOf(k);
        if (!t) continue;
        const natural = est(t, kn.styles.text_size ?? 13);
        if (kn.styles.px || kn.styles.border) { const w = (kn.styles.px ?? 0) * 2 + (kn.styles.border ?? 0) * 2 + natural; fixed += w; items.push({ text: norm(t), w, boxed: true }); }
        else if ((kn.calls ?? []).some((c) => c[0] === "flex_1")) items.push({ text: norm(t), flex: true });
        else { const cap = Number.isFinite(kn.styles.max_w) ? kn.styles.max_w : Infinity; const w = Math.min(natural, cap); fixed += w; items.push({ text: norm(t), w, truncate: callsOf(k).includes("truncate"), tooltip: kn.tooltip ?? null, spark: callsOf(k).includes("font_family") ? kn.texts.length : undefined }); }
      }
      const gaps = gap * Math.max(0, fk.length - 1);
      return { contentW, total: +(fixed + gaps).toFixed(1), overflow: +(fixed + gaps - contentW).toFixed(1), minW0: nodeOf(footer).styles.min_w === 0 || callsOf(footer).includes("min_w"), overflowHidden: callsOf(footer).includes("overflow_hidden"), sparkCells: [...textOf(childrenOf(footer)[0])].filter((ch) => ch !== " ").length, status: items.find((x) => /Working|Idle|Blocked|Unknown/.test(x.text || "")) };
    };
    const now = Date.now();
    const full = (await import("../fixtures.mjs")).overview();
    full.terminals = full.terminals.map((t) => (t.address === "t1" || t.address === "t2") ? { ...t, status_ms: now - 3650000, created_ms: now - 4000000 } : t);
    await run.startFresh(full);
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    await run.key("space");
    await run.key("escape");
    const folded = footerAudit("t1");
    await run.clickCard("card-t1");
    await run.key("space");
    await run.key("escape");
    const unfolded = footerAudit("t1");
    run.expect("full-hour folded card footer fits 222px content with a responsive spark, min_w0/overflow_hidden and tooltipped status",
      Boolean(folded) && folded.overflow <= 0.5 && folded.sparkCells >= 6 && folded.sparkCells < 16 && folded.minW0 && folded.overflowHidden &&  Boolean(folded.status?.tooltip),
      { folded });
    run.expect("full-hour unfolded card footer fits 222px content with 16 spark cells and min_w0/overflow_hidden",
      Boolean(unfolded) && unfolded.overflow <= 0.5 && unfolded.sparkCells === 16 && unfolded.minW0 && unfolded.overflowHidden,
      { unfolded });

    const CLAUDE = { key: "claude", name: "Claude Code", icon: "icons/claude.svg", tint: false, agent: true, shell: false };
    const PI = { key: "pi", name: "pi", icon: "icons/pi.svg", tint: false, agent: true, shell: false };
    const M1 = "buildbox-remote-arm64";
    const M2 = "infrastructure-and-platform-operations-node";
    const longRemote = {
      terminals: [
        makeTerm("t1", { now, status: "working", program: CLAUDE, title: "Local lead", labels: { "herdr.space": "s1", "herdr.tab": "tab1" } }),
        makeTerm(`${M1}/t9`, { now, status: "idle", program: PI, title: "Remote build worker", labels: { "herdr.space": `${M1}/s1`, "herdr.tab": `${M1}/tab1` } }),
        makeTerm(`${M2}/t8`, { now, status: "blocked", kind: "permission", program: PI, title: "Remote platform worker", labels: { "herdr.space": `${M2}/s1`, "herdr.tab": `${M2}/tab1` } }),
      ],
      agents: [
        { address: "t1", space: "s1", tab: "tab1", pane: "p1", focused: true },
        { address: `${M1}/t9`, space: `${M1}/s1`, tab: `${M1}/tab1`, pane: "p2" },
        { address: `${M2}/t8`, space: `${M2}/s1`, tab: `${M2}/tab1`, pane: "p3" },
      ],
      spaces: [
        { id: "s1", name: "web", machine: null, branch: "main", active: true, tabs: [{ id: "tab1", name: "1", index: 1 }] },
        { id: `${M1}/s1`, name: "web", machine: M1, branch: "remote-main", tabs: [{ id: `${M1}/tab1`, name: "1", index: 1 }] },
        { id: `${M2}/s1`, name: "web", machine: M2, branch: "remote-main", tabs: [{ id: `${M2}/tab1`, name: "1", index: 1 }] },
      ],
      machines: [{ name: null, layout: "ready" }, { name: M1, layout: "ready" }, { name: M2, layout: "loading" }],
      screens: {},
    };
    await run.startFresh(longRemote);
    await run.resize(1100, 700);
    const headerAudit = (addr) => {
      const summary = run.byId(`card-summary-${addr}`);
      const inner = childrenOf(summary)[0];
      const row = childrenOf(inner)[0];
      const rk = childrenOf(row);
      const gap = nodeOf(row).styles.gap ?? 6;
      const contentW = (nodeOf(summary).styles.w ?? 248) - 24 - 2;
      let fixed = 0;
      const items = [];
      for (const k of rk) {
        const kn = nodeOf(k); const t = textOf(k);
        if (t) {
          const natural = est(t, kn.styles.text_size ?? 13);
          const cap = Number.isFinite(kn.styles.max_w) ? kn.styles.max_w : Infinity;
          const eff = Math.min(natural, cap);
          const flex1 = (kn.calls ?? []).some((c) => c[0] === "flex_1");
          if (!flex1) fixed += eff;
          items.push({ text: norm(t).slice(0, 40), eff, flex1, max_w: kn.styles.max_w ?? null, truncate: callsOf(k).includes("truncate"), tooltip: kn.tooltip ?? null });
        } else if (kn.styles.w) fixed += kn.styles.w;
        else fixed += kn.tag === "image" ? (kn.styles.w ?? 13) : (kn.styles.w ?? 12);
      }
      const gaps = gap * Math.max(0, rk.length - 1);
      return { contentW, overflow: +(fixed + gaps - contentW).toFixed(1), nameResidual: +(contentW - fixed - gaps).toFixed(1), minW0: nodeOf(row).styles.min_w === 0 || callsOf(row).includes("min_w"), overflowHidden: callsOf(row).includes("overflow_hidden"), items };
    };
    for (const [addr, label] of [[M1 + "/t9", "24-char machine address"], [M2 + "/t8", "42-char machine address"]]) {
      const hd = headerAudit(addr);
      const addrItem = hd.items.find((x) => !x.flex1 && Number.isFinite(x.max_w));
      run.expect(`${label} keeps >=48px name, fits card content and truncates qualified address with full tooltip`,
        hd.overflow <= 0 && hd.nameResidual >= 48 && hd.minW0 && hd.overflowHidden && Boolean(addrItem) && Number.isFinite(addrItem.max_w) && addrItem.max_w <= 128 && addrItem.truncate && Boolean(addrItem.tooltip),
        { addr, hd });
    }
    // Restore the overview fixture precondition for the following resize step.
    await run.startFresh((await import("../fixtures.mjs")).overview());
    await run.resize(1100, 700);
  });

  await run.step("a small window switches to one space with a rail and growing back restores the overview", async () => {
    await run.resize(520, 300);
    run.expect("space rail visible", Boolean(run.byId("fleet-rail")));
    run.expect("rail row for web", Boolean(run.byId("rail-space:s1")));
    run.expect("footer says space", viewIs(run, "Space", "Auto"));
    run.expect("both spaces present in rail", Boolean(run.byId("rail-space:s2")));

    await run.resize(1100, 700);
    const back = run.current.actions.filter((a) => a.action === "resize").at(-1)?.delta;
    run.expect("resize back removes the rail", !run.byId("fleet-rail"));
    run.expect("area labels return after resize back", Boolean(run.byId("area-space:s1")) && Boolean(run.byId("area-space:s2")));
    run.expect("cards return after resize back", Boolean(run.byId("card-t1")) && Boolean(run.byId("card-t2")) && Boolean(run.byId("card-t3")));
    run.expect("footer shows overview auto after resize back", viewIs(run, "Overview", "Auto"));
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
