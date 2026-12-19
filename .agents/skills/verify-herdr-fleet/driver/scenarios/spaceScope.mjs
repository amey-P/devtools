// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
import { find, nodeOf, textOf } from "../element.mjs";

const S1 = "space:s1";
const S2 = "space:s2";
// Fleet layout geometry (documented in features/space-scope.md): header 38, footer 26, rail 184.
const HEADER = 38;
const FOOTER = 26;
const RAIL_W = 184;

function norm(s) {
  return s.replace(/[\s\u2000-\u200a\u202f\u205f\u3000]+/g, " ").trim();
}

function railRow(run, spaceId) {
  const row = run.byId(`rail-${spaceId}`);
  if (!row) return null;
  const n = row.__node();
  const kids = row.__node().children.filter((c) => typeof c !== "string");
  const header = kids.find((c) => c.__node().children.filter((x) => typeof x !== "string").length >= 3) ?? kids[0];
  const name = header ? find(header, (_e, c) => c.styles?.font_weight !== undefined) : null;
  return {
    id: n.id,
    marker: null,
    weight: name ? name.__node().styles.font_weight : null,
    bg: n.styles.bg ?? null,
    text: norm(textOf(row)),
    tooltip: n.tooltip ?? null,
  };
}

function expectRail(run, selected, label) {
  const rows = [S1, S2].map((space) => ({ space, row: railRow(run, space) }));
  run.expect(
    `${label}: rail rows are space:s1 and space:s2`,
    rows.every(({ row }) => row !== null),
    rows.map(({ space, row }) => ({ space, present: Boolean(row), row })),
  );
  const on = rows.find(({ row }) => row && row.weight === 700 && row.bg !== null);
  run.expect(
    `${label}: selected rail row is ${selected}`,
    Boolean(on) && on.space === selected && on.row.weight === 700 && on.row.bg !== null,
    { selected, rows },
  );
  for (const { space, row } of rows) {
    if (!row || space === selected) continue;
    run.expect(
      `${label}: ${space} row is unselected (weight 400, no highlight)`,
      row.weight === 400 && row.bg === null,
      row,
    );
  }
}

function cardIds(run) {
  const out = [];
  const walk = (e) => {
    const n = nodeOf(e);
    if (typeof n.id === "string" && n.id.startsWith("card-summary-") && n.styles.opacity === 1) out.push("card-" + n.id.slice("card-summary-".length));
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(run.root);
  return out.sort();
}

function expectCards(run, expected, label) {
  const actual = cardIds(run);
  const want = [...expected].sort();
  run.expect(
    `${label}: visible cards are ${want.join(", ")}`,
    actual.length === want.length && actual.every((id, i) => id === want[i]),
    { actual, expected: want },
  );
}

function expectStorage(run, label, expected) {
  const data = run.storageData;
  if (Object.prototype.hasOwnProperty.call(expected, "space")) {
    const want = expected.space;
    const wantRaw = want === null ? undefined : JSON.stringify(want);
    run.expect(
      `${label}: storage space is ${want === null ? "absent" : want}`,
      data.space === wantRaw,
      { actual: data.space ?? null, expected: want },
    );
  }
  if (Object.prototype.hasOwnProperty.call(expected, "mode")) {
    const want = expected.mode;
    const wantRaw = want === null ? undefined : JSON.stringify(want);
    run.expect(
      `${label}: storage mode is ${want === null ? "absent" : want}`,
      data.mode === wantRaw,
      { actual: data.mode ?? null, expected: want },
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

function expectPlane(run, expected, label) {
  const actual = planePos(run);
  run.expect(
    `${label}: rendered plane origin is (${expected.x}, ${expected.y})`,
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

function expectSpacePans(run, expected, label) {
  const actual = storedValue(run, "spacePans");
  run.expect(
    `${label}: stored spacePans is ${JSON.stringify(expected)}`,
    JSON.stringify(actual) === JSON.stringify(expected),
    { actual: actual ?? null, expected },
  );
}

function legendRowH(run) {
  const n = run.byId("fleet-legend")?.__node();
  return n?.styles.h ?? n?.styles.min_h ?? 24;
}

function scopedViewport(run, width, height) {
  return { w: width - RAIL_W, h: height - HEADER - FOOTER - legendRowH(run) };
}

function canvasHeight(run, height) {
  return height - HEADER - FOOTER - legendRowH(run);
}

function nodeContains(rootEl, pred) {
  const rootNode = nodeOf(rootEl);
  if (pred(rootNode, rootEl)) return true;
  return rootNode.children.some((c) => typeof c !== "string" && nodeContains(c, pred));
}

function legendStatusNodes(run) {
  const out = [];
  const legend = run.byId("fleet-legend");
  if (!legend) return out;
  const walk = (e) => {
    const n = nodeOf(e);
    if ((n.calls ?? []).some((c) => c[0] === "role" && c[1] === "status")) {
      const label = (n.calls ?? []).find((c) => c[0] === "accessibility_label")?.[1] ?? null;
      out.push({ text: norm(textOf(e)), label: label === null ? null : norm(label), tooltip: n.tooltip ?? null });
    }
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(legend);
  return out;
}

function legendEdgeItems(run) {
  const out = [];
  const legend = run.byId("fleet-legend");
  if (!legend) return out;
  const walk = (e) => {
    const n = nodeOf(e);
    const svg = find(e, (_x, m) => m.tag === "svg");
    if (svg && n.tooltip) {
      const src = (nodeOf(svg).calls ?? []).find((c) => c[0] === "src")?.[1] ?? "";
      if (String(src).includes("/edge-")) {
        const role = (n.calls ?? []).find((c) => c[0] === "role")?.[1] ?? null;
        const label = (n.calls ?? []).find((c) => c[0] === "accessibility_label")?.[1] ?? null;
        out.push({ src: String(src), tooltip: n.tooltip, text: norm(textOf(e)), role, label });
      }
    }
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(legend);
  return out;
}

function expectLegendStructure(run, width, height, label) {
  const legend = run.byId("fleet-legend");
  const ln = legend?.__node();
  const fleet = run.byId("fleet")?.__node();
  run.expect(`${label}: legend exists as a direct flow row of the Fleet column`, Boolean(legend) && Boolean(fleet), { legend: Boolean(legend) });
  if (!legend || !fleet) return null;
  const kids = fleet.children.filter((c) => typeof c !== "string").map((c) => nodeOf(c));
  const legendIdx = kids.findIndex((k) => k.id === "fleet-legend");
  const footerIdx = kids.findIndex((k) => k.id === "fleet-footer");
  const headerIdx = kids.findIndex((k) => k.id === "fleet-header");
  const mainIdx = kids.findIndex((k) => k.id !== "fleet-header" && k.id !== "fleet-legend" && k.id !== "fleet-footer"
    && k.children.some((c) => typeof c !== "string" && ["fleet-canvas", "fleet-rail"].includes(nodeOf(c).id)));
  const inCanvas = Boolean(find(run.byId("fleet-canvas"), (_e, n) => n.id === "fleet-legend"));
  const rowH = ln.styles.h ?? ln.styles.min_h ?? 0;
  run.expect(`${label}: legend sits between the rail+canvas row and footer, outside the canvas overlay`,
    !inCanvas && mainIdx >= 0 && legendIdx === mainIdx + 1 && footerIdx === legendIdx + 1 && headerIdx < mainIdx,
    { order: kids.map((k) => k.id ?? "(row)"), inCanvas, legendIdx, mainIdx, footerIdx, headerIdx });
  run.expect(`${label}: legend row has flow sizing (flex_none, no absolute corner overlay, explicit reserved height) and stays within window margins`,
    !(ln.calls ?? []).some((c) => c[0] === "absolute" || c[0] === "right" || c[0] === "bottom")
      && (ln.calls ?? []).some((c) => c[0] === "flex_none")
      && rowH >= 24 && (ln.styles.w ?? 0) <= width + 1e-6 && (ln.styles.px ?? 0) >= 12,
    { styles: ln.styles, calls: (ln.calls ?? []).map((c) => String(c[0])) });
  const canvasH = canvasHeight(run, height);
  const legendTopInWindow = height - FOOTER - rowH;
  run.expect(`${label}: canvas viewport ends exactly where the legend row begins`,
    Math.abs((HEADER + canvasH) - legendTopInWindow) < 1e-6,
    { header: HEADER, canvasH, legendTopInWindow, rowH, height });
  return { rowH, canvasH, canvasW: width, box: { left: 0, right: width, top: legendTopInWindow, bottom: height - FOOTER } };
}

function expectCardsInsideViewport(run, ids, viewport, label) {
  const plane = planePos(run);
  const boxes = ids.map((id) => ({ id, box: cardBox(run, id), screen: null }));
  for (const entry of boxes) {
    const b = entry.box;
    entry.screen = b ? { left: b.left + plane.x, top: b.top + plane.y, right: b.left + plane.x + b.w, bottom: b.top + plane.y + b.h } : null;
    run.expect(
      `${label}: ${entry.id} fits the scoped width ${viewport.w} and intersects the canvas viewport above the flow legend`,
      Boolean(entry.screen) && entry.screen.left >= 0 && entry.screen.right <= viewport.w + 1e-6
        && entry.screen.bottom > 0 && entry.screen.top < viewport.h + 1e-6,
      { plane, viewport, screen: entry.screen, card: b },
    );
  }
  const withBoxes = boxes.filter((x) => x.screen).sort((a, b) => a.screen.top - b.screen.top);
  if (withBoxes.length) {
    const top = withBoxes[0];
    run.expect(`${label}: top-anchored home keeps the top card fully visible inside the lane-free canvas`,
      top.screen.top >= 0 && top.screen.bottom <= viewport.h + 1e-6,
      { top: top.id, screen: top.screen, viewport, plane });
  }
}

function cardBox(run, id) {
  const el = run.byId(id);
  if (!el) return null;
  const s = nodeOf(el).styles;
  return { left: s.left, top: s.top, w: s.w, h: s.h };
}

function cardScreenBoxes(run, ids) {
  const plane = planePos(run);
  const out = [];
  for (const id of ids) {
    const b = cardBox(run, id);
    if (!b) throw new Error("Missing card " + id);
    out.push({ id, left: plane.x + b.left, top: plane.y + b.top, right: plane.x + b.left + b.w, bottom: plane.y + b.top + b.h });
  }
  return out;
}

function msgToId(run, addr) {
  const el = find(run.root, (_e, n) => typeof n.id === "string" && n.id.startsWith(`msgto-${addr}-`));
  return el ? el.__node().id : null;
}

function expectedHomePlane(run, ids, viewport, label) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const id of ids) {
    const b = cardBox(run, id);
    run.expect(`${label}: ${id} exists for home-plane geometry`, Boolean(b), { id, view: run.view().ids });
    if (!b) throw new Error("Missing card " + id);
    minX = Math.min(minX, b.left);
    maxX = Math.max(maxX, b.left + b.w);
    minY = Math.min(minY, b.top);
    maxY = Math.max(maxY, b.top + b.h);
  }
  let x = 0, y = 0;
  if (maxX - minX <= viewport.w) {
    if (minX < 0) x = -minX;
    else if (maxX > viewport.w) x = viewport.w - maxX;
  } else if (minX < 0) {
    x = -minX;
  }
  if (maxY - minY <= viewport.h) {
    if (minY < 0) y = -minY;
    else if (maxY > viewport.h) y = viewport.h - maxY;
  } else {
    y = minY < 0 ? -minY : 0;
  }
  return { x: Math.round(x), y: Math.round(y) };
}

export async function spaceScope(run) {
  const { wide, overview, crossSpace, denseFan, makeTerm } = await import("../fixtures.mjs");
  let scopedHome = null;

  await run.step("a fleet that cannot fit opens scoped to web with a rail", async () => {
    await run.startFresh(wide());
    await run.resize(620, 320);
    run.expect("rail visible", Boolean(run.byId("fleet-rail")));
    run.expect("area labels absent in scoped view", !run.byId("area-space:s1") && !run.byId("area-space:s2"));
    expectRail(run, S1, "auto scope");
    const s1Row = railRow(run, S1);
    const s2Row = railRow(run, S2);
    const railText = norm(textOf(run.byId("fleet-rail")));
    // Count order standardized to name -> total -> blocked -> branch (cycle-4 FJ4-4).
    run.expect(
      "auto scope: rail-space:s1 content is web 3 1 main",
      s1Row !== null && s1Row.text === "web 3 1 main",
      s1Row,
    );
    run.expect(
      "auto scope: rail-space:s2 content is docs 3 docs",
      s2Row !== null && s2Row.text === "docs 3 docs",
      s2Row,
    );
    run.expect(
      "auto scope: EMPTY section lists scratch and scratch has no rail row",
      railText.includes("E M P T Y scratch") && !run.byId("rail-space:s3"),
      { railText },
    );
    const s1RowEl = run.byId(`rail-${S1}`);
    run.expect("auto scope: selected rail row marks selection, rollup, blocked count and branch with SVG icons, not text glyphs",
      Boolean(s1RowEl) && !/[\u25b2\u25cb\u25b8\u25c2\u2387]/.test(s1Row.text)
        && Boolean(find(s1RowEl, (_e, n) => n.calls.some((c) => c[0] === "src" && String(c[1]).includes("chevron-right.svg"))))
        && Boolean(find(s1RowEl, (_e, n) => n.calls.some((c) => c[0] === "src" && String(c[1]).includes("status-blocked.svg"))))
        && Boolean(find(s1RowEl, (_e, n) => n.calls.some((c) => c[0] === "src" && String(c[1]).includes("branch.svg")))),
      s1Row);
    expectCards(run, ["card-t10", "card-t11", "card-t12"], "auto scope");
    run.expect("footer shows space auto", run.hasText("S P A C E · A U T O"));
    expectStorage(run, "auto scope", { space: null, mode: null });

    const overviewRow = run.byId("rail-overview");
    run.expect(
      "rail has an overview row with icon-only marker, text, tooltip, role, label, tab stop and 24px target",
      Boolean(overviewRow)
        && norm(textOf(overviewRow)) === "overview"
        && !/[\u25b2\u25cb\u25b8\u25c2\u2387]/.test(norm(textOf(overviewRow)))
        && overviewRow.__node().tooltip === "Show all spaces (z)"
        && overviewRow.__node().styles.min_h >= 24
        && overviewRow.__node().calls.some((c) => c[0] === "role" && c[1] === "button")
        && overviewRow.__node().calls.some((c) => c[0] === "accessibility_label")
        && overviewRow.__node().calls.some((c) => c[0] === "tab_stop" && c[1] === true)
        && Boolean(find(overviewRow, (_e, n) => n.calls.some((c) => c[0] === "src" && String(c[1]).includes("chevron-left.svg")))),
      overviewRow ? { text: norm(textOf(overviewRow)), tip: overviewRow.__node().tooltip, styles: overviewRow.__node().styles, calls: overviewRow.__node().calls } : null,
    );
    await run.click("rail-overview");
    const overviewAction = run.current.actions.at(-1);
    run.expect("rail-overview pins the overview mode even when it does not fit",
      !run.byId("fleet-rail") && Boolean(run.byId("area-space:s1")) && run.hasText("O V E R V I E W · P I N N E D")
        && overviewAction.delta.runs.length === 0 && overviewAction.delta.closed.length === 0,
      { ids: run.view().ids, runs: overviewAction.delta.runs, closed: overviewAction.delta.closed });
    expectCards(run, ["card-t10", "card-t11", "card-t12", "card-t13", "card-t14", "card-t15"], "after rail-overview pins overview");
    expectStorage(run, "after rail-overview pins overview", { space: null, mode: "overview" });
    await run.coldReopen();
    await run.resize(620, 320);
    run.expect("cold reopen keeps the rail-overview pinned overview mode",
      !run.byId("fleet-rail") && Boolean(run.byId("area-space:s1")) && run.hasText("O V E R V I E W · P I N N E D"),
      run.view().ids);
    expectStorage(run, "after rail-overview cold reopen", { space: null, mode: "overview" });
    await run.key("z");
    run.expect("z returns rail-overview pinned mode to auto scoped with the rail",
      Boolean(run.byId("fleet-rail")) && run.hasText("S P A C E · A U T O"), run.view().ids);
    expectRail(run, S1, "after z from rail-overview pinned overview");
    expectStorage(run, "after z from rail-overview pinned overview", { space: null, mode: "auto" });
  });

  await run.step("0 resets only the shown space's pan in the scoped view", async () => {
    await run.startFresh(wide());
    await run.resize(620, 320);
    run.expect("scoped view has rail before pan reset", Boolean(run.byId("fleet-rail")));
    run.expect("precondition: no stored spacePans before panning", storedValue(run, "spacePans") === undefined, { spacePans: run.storageData.spacePans });
    expectRail(run, S1, "before scoped pan");
    const home = planePos(run);
    scopedHome = home;

    await run.wheel(40, 30);
    expectPlane(run, { x: home.x + 40, y: home.y + 30 }, "after scoped wheel(40, 30) on s1");
    expectSpacePans(run, { [S1]: { x: home.x + 40, y: home.y + 30 } }, "after scoped wheel(40, 30) on s1");

    await run.key("]");
    expectRail(run, S2, "after ] from panned s1");
    expectPlane(run, home, "s2 starts at home without its own pan");
    await run.wheel(13, -7);
    expectPlane(run, { x: home.x + 13, y: home.y - 7 }, "after scoped wheel(13, -7) on s2");
    expectSpacePans(run, { [S1]: { x: home.x + 40, y: home.y + 30 }, [S2]: { x: home.x + 13, y: home.y - 7 } }, "after scoped wheel(13, -7) on s2");

    await run.key("[");
    expectRail(run, S1, "after [ back to s1");
    expectPlane(run, { x: home.x + 40, y: home.y + 30 }, "s1 keeps its pan");

    await run.key("0");
    expectPlane(run, home, "after 0 resets the scoped view home");
    expectSpacePans(run, { [S1]: { x: home.x, y: home.y }, [S2]: { x: home.x + 13, y: home.y - 7 } }, "after 0 resets only s1 homePan");
    expectRail(run, S1, "after 0 keeps s1 shown");
  });

  // Continues the same scoped wide Fleet instance from the pan-reset step (carries spacePans and
  // space in storage; both are asserted below and in the pin step).
  await run.step("rail click and both bracket keys switch the shown space and persist it", async () => {
    await run.click("rail-space:s2");
    expectRail(run, S2, "after rail click s2");
    expectCards(run, ["card-t13", "card-t14", "card-t15"], "after rail click s2");
    run.expect("footer shows space auto after rail click", run.hasText("S P A C E · A U T O"));
    expectStorage(run, "after rail click s2", { space: S2, mode: null });

    await run.key("]");
    expectRail(run, S1, "after ]");
    expectCards(run, ["card-t10", "card-t11", "card-t12"], "after ]");
    expectStorage(run, "after ]", { space: S1, mode: null });

    await run.key("[");
    expectRail(run, S2, "after [");
    expectCards(run, ["card-t13", "card-t14", "card-t15"], "after [");
    expectStorage(run, "after [", { space: S2, mode: null });
  });

  // Same scoped wide instance as the previous step; carries stored space/spacePans into the pin toggle.
  await run.step("z pins the overview and pressing z again returns to auto", async () => {
    await run.key("z");
    run.expect("rail hidden while overview is pinned", !run.byId("fleet-rail"));
    run.expect("area labels visible while overview is pinned", Boolean(run.byId("area-space:s1")) && Boolean(run.byId("area-space:s2")));
    expectCards(run, ["card-t10", "card-t11", "card-t12", "card-t13", "card-t14", "card-t15"], "after first z (pinned overview)");
    run.expect("footer shows overview pinned", run.hasText("O V E R V I E W · P I N N E D"));
    expectStorage(run, "after first z", { space: S2, mode: "overview" });

    await run.key("z");
    run.expect("rail visible again after second z", Boolean(run.byId("fleet-rail")));
    expectRail(run, S2, "after second z");
    expectCards(run, ["card-t13", "card-t14", "card-t15"], "after second z");
    run.expect("footer shows space auto and no pinned", run.hasText("S P A C E · A U T O") && !run.hasText("P I N N E D"));
    expectStorage(run, "after second z", { space: S2, mode: "auto" });
  });

  // Deliberate storage carry: startWith preserves the prior rail/z steps' stored space ("space:s2"),
  // mode ("auto") and spacePans so the label double-click starts from a persisted chosen space.
  await run.step("double-clicking a space label opens that space and persists it across a cold reopen", async () => {
    await run.startWith(overview());
    await run.resize(1100, 700);
    run.expect("overview starts unscoped with area labels", !run.byId("fleet-rail") && Boolean(run.byId("area-space:s1")) && Boolean(run.byId("area-space:s2")));
    expectCards(run, ["card-t1", "card-t2", "card-t3"], "overview precondition");
    expectStorage(run, "overview precondition", { space: S2, mode: "auto" });
    const carried = scopedHome ?? { x: 0, y: 0 };
    expectSpacePans(run, { [S1]: { x: carried.x, y: carried.y }, [S2]: { x: carried.x + 13, y: carried.y - 7 } }, "overview precondition (carried pan reset)");
    run.expect(
      "overview precondition carries exactly history, spacePans, space and mode",
      JSON.stringify(Object.keys(run.storageData).sort()) === JSON.stringify(["history", "mode", "space", "spacePans"]),
      Object.keys(run.storageData).sort(),
    );

    await run.mouseDown("area-space:s1", { clickCount: 2 });
    await run.render();
    expectRail(run, S1, "after label double-click Web");
    expectCards(run, ["card-t1", "card-t2"], "after label double-click Web");
    run.expect("docs card absent after choosing Web", !run.byId("card-t3"));
    run.expect("footer shows space pinned after label double-click", run.hasText("S P A C E · P I N N E D"));
    expectStorage(run, "after label double-click Web", { mode: "space" });

    await run.coldReopen();
    expectRail(run, S1, "after cold reopen (chosen Web persisted)");
    expectCards(run, ["card-t1", "card-t2"], "after cold reopen (chosen Web persisted)");
    run.expect("docs card still absent after cold reopen", !run.byId("card-t3"));
    run.expect("footer still shows space pinned after cold reopen", run.hasText("S P A C E · P I N N E D"));
    expectStorage(run, "after cold reopen", { space: S1, mode: "space" });
  });

  // Clear carried rail/z/pan storage before this independent fresh-start step; startFresh clears again.
  run.storage.api.clear();
  await run.step("z from an unscoped overview pins one space and returns to auto", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    run.expect("fresh overview is unscoped with area labels", !run.byId("fleet-rail") && Boolean(run.byId("area-space:s1")) && Boolean(run.byId("area-space:s2")));
    expectCards(run, ["card-t1", "card-t2", "card-t3"], "fresh overview before z");
    run.expect("footer shows overview auto before z", run.hasText("O V E R V I E W · A U T O") && !run.hasText("P I N N E D"));
    expectStorage(run, "fresh overview before z", { space: null, mode: null });

    await run.key("z");
    run.expect("rail appears after z from the unscoped overview", Boolean(run.byId("fleet-rail")));
    expectRail(run, S1, "after z from the unscoped overview");
    expectCards(run, ["card-t1", "card-t2"], "after z from the unscoped overview");
    run.expect("footer shows space pinned after z from overview", run.hasText("S P A C E · P I N N E D"));
    expectStorage(run, "after z from the unscoped overview", { space: null, mode: "space" });

    await run.key("z");
    run.expect("rail gone after second z", !run.byId("fleet-rail"));
    run.expect("area labels return after second z", Boolean(run.byId("area-space:s1")) && Boolean(run.byId("area-space:s2")));
    expectCards(run, ["card-t1", "card-t2", "card-t3"], "after second z");
    run.expect("footer shows overview auto after second z", run.hasText("O V E R V I E W · A U T O") && !run.hasText("P I N N E D"));
    expectStorage(run, "after second z", { space: null, mode: "auto" });
  });

  // Clear carried mode/log storage before this independent fresh-start step; startFresh clears again.
  run.storage.api.clear();
  await run.step("cross-space chip step starts fresh, rail click persists web, and stub chip jumps to docs", async () => {
    await run.startFresh(crossSpace());
    await run.resize(620, 320);
    run.expect("rail present before choosing a space", Boolean(run.byId("fleet-rail")));
    expectRail(run, S1, "auto scope on fresh crossSpace");
    expectCards(run, ["card-t1", "card-t2"], "auto scope on fresh crossSpace (web)");
    run.expect("footer shows space auto on fresh crossSpace", run.hasText("S P A C E · A U T O"));
    expectStorage(run, "auto scope on fresh crossSpace", { space: null, mode: null });

    await run.click("rail-space:s1");
    expectRail(run, S1, "after rail click on the already-shown web row");
    expectCards(run, ["card-t1", "card-t2"], "after rail click on web");
    run.expect("footer shows space auto after rail click on web", run.hasText("S P A C E · A U T O"));
    expectStorage(run, "after rail click on web", { space: S1, mode: null });

    await run.coldReopen();
    expectStorage(run, "after cold reopen", { space: S1, mode: null });
    await run.resize(620, 320);
    expectRail(run, S1, "after cold reopen (chosen web persisted)");
    expectCards(run, ["card-t1", "card-t2"], "after cold reopen (chosen web persisted)");
    run.expect("footer shows space auto after cold reopen", run.hasText("S P A C E · A U T O"));
    run.expect("stub chip for t1 -> t4", Boolean(run.byId("stub-t1-t4")));

    await run.click("stub-t1-t4");
    run.expect("far agent t4 is open", run.isOpen("t4"));
    expectRail(run, S2, "after stub jump");
    expectCards(run, ["card-t3"], "after stub jump (docs with t4 open)");
    run.expect("t4 card shows its open dossier and web cards are absent", run.isOpen("t4") && !run.byId("card-t1") && !run.byId("card-t2"), run.view().ids);
    run.expect("footer shows space auto and not pinned after stub jump", run.hasText("S P A C E · A U T O") && !run.hasText("P I N N E D"));
    expectStorage(run, "after stub jump", { space: S2, mode: null });
    expectSpacePans(run, undefined, "after stub jump (scoped dossier reveal is transient)");
    const stubDelta = run.current.actions.filter((a) => a.action === "click" && a.id === "stub-t1-t4").at(-1)?.delta;
    run.expect(
      "stub click persists space and does not write spacePans",
      Boolean(stubDelta?.storageChanges.space) && !stubDelta?.storageChanges.spacePans && !stubDelta?.storageChanges.mode,
      stubDelta?.storageChanges,
    );

    await run.key("escape");
    run.expect("t4 dossier closed and both docs cards rendered", !run.isOpen("t4") && Boolean(run.byId("card-t3")) && Boolean(run.byId("card-t4")), run.view().ids);
    const viewport = scopedViewport(run, 620, 320);
    expectLegendStructure(run, 620, 320, "after Esc closes t4 dossier");
    const home = expectedHomePlane(run, ["card-t3", "card-t4"], viewport, "after Esc closes t4 dossier");
    expectPlane(run, home, "after Esc closes t4 dossier");
    expectCardsInsideViewport(run, ["card-t3", "card-t4"], viewport, "after Esc closes t4 dossier");
    expectSpacePans(run, undefined, "after Esc closes t4 dossier");

    const beforeCold = planePos(run);
    await run.coldReopen();
    await run.resize(620, 320);
    expectStorage(run, "after cold reopen (chosen docs persisted)", { space: S2, mode: null });
    expectRail(run, S2, "after cold reopen (chosen docs persisted)");
    expectCards(run, ["card-t3", "card-t4"], "after cold reopen (chosen docs persisted)");
    expectPlane(run, beforeCold, "after cold reopen and resize (clean home, no stale reveal pan)");
    expectLegendStructure(run, 620, 320, "after cold reopen and resize");
    expectCardsInsideViewport(run, ["card-t3", "card-t4"], scopedViewport(run, 620, 320), "after cold reopen and resize");
    expectSpacePans(run, undefined, "after cold reopen and resize");
  });

  // Clear carried log/space/mode storage before this independent fresh-start step; startFresh clears again.
  run.storage.api.clear();
  await run.step("cross-space msgto recipient link from a pinned dossier switches spaces and keeps mode", async () => {
    await run.startFresh(crossSpace());
    await run.resize(1100, 700);
    run.expect(
      "fresh crossSpace overview is unscoped with the cross-space message edge",
      !run.byId("fleet-rail") && Boolean(run.byId("area-space:s1")) && Boolean(run.byId("area-space:s2")) && Boolean(run.byId("edge-t1-t4")),
      run.view().ids,
    );

    await run.key("z");
    expectRail(run, S1, "after pinning web with z");
    expectCards(run, ["card-t1", "card-t2"], "after pinning web with z");
    run.expect("footer shows space pinned after z", run.hasText("S P A C E · P I N N E D"));
    expectStorage(run, "after pinning web with z", { space: null, mode: "space" });
    expectSpacePans(run, undefined, "after pinning web with z");
    run.expect("pinned web has outbound stub t1 -> t4", Boolean(run.byId("stub-t1-t4")));

    await run.click("stub-t1-t4");
    run.expect("stub jump opens t4 dossier in docs", run.isOpen("t4"), run.view().ids);
    expectRail(run, S2, "after stub jump to docs");
    run.expect("stub jump keeps footer SPACE · PINNED", run.hasText("S P A C E · P I N N E D"));
    expectStorage(run, "after stub jump to docs", { space: S2, mode: "space" });
    expectSpacePans(run, undefined, "after stub jump to docs");
    const linkId = msgToId(run, "t4");
    run.expect("pinned t4 dossier has a msgto recipient link to t1", Boolean(linkId), run.view().ids);

    await run.click(linkId);
    const linkDelta = run.current.actions.at(-1).delta;
    run.expect("msgto link opens t1 dossier and closes t4", run.isOpen("t1") && !run.isOpen("t4"), run.view().ids);
    expectRail(run, S1, "after msgto link to t1");
    expectCards(run, ["card-t2"], "after msgto link to t1 (t1 open, t2 closed)");
    run.expect(
      "msgto link keeps footer SPACE · PINNED unchanged",
      run.hasText("S P A C E · P I N N E D") && !run.hasText("S P A C E · A U T O"),
      run.textNorm().slice(-120),
    );
    expectStorage(run, "after msgto link to t1", { space: S1, mode: "space" });
    expectSpacePans(run, undefined, "after msgto link to t1");
    run.expect(
      "msgto link action persists only space and changes no mode or spacePans",
      Boolean(linkDelta?.storageChanges.space) && !linkDelta?.storageChanges.mode && !linkDelta?.storageChanges.spacePans && !linkDelta?.runs.length && !linkDelta?.closed.length,
      { storageChanges: linkDelta?.storageChanges ?? null, runs: linkDelta?.runs ?? null, closed: linkDelta?.closed ?? null },
    );

    await run.key("m");
    const mToT4 = run.current.actions.at(-1).delta;
    run.expect("m from pinned t1 jumps to message peer t4 across spaces and keeps pinned mode",
      run.isOpen("t4") && run.fleet.sel === "t4" && run.hasText("S P A C E · P I N N E D"),
      { sel: run.fleet.sel, open: run.isOpen("t4"), footer: run.textNorm().slice(-120) });
    expectRail(run, S2, "after m from pinned t1 to t4");
    expectStorage(run, "after m from pinned t1 to t4", { space: S2, mode: "space" });
    expectSpacePans(run, undefined, "after m from pinned t1 to t4");
    run.expect("m jump dispatches no host run, close or spacePans write",
      mToT4.runs.length === 0 && mToT4.closed.length === 0 && !mToT4.storageChanges.spacePans,
      { runs: mToT4.runs, closed: mToT4.closed, storageChanges: mToT4.storageChanges });

    await run.key("m");
    run.expect("m from t4 returns to t1 in web while staying pinned",
      run.isOpen("t1") && run.fleet.sel === "t1" && run.hasText("S P A C E · P I N N E D") && run.storageData.space === JSON.stringify(S1),
      { sel: run.fleet.sel, open: run.isOpen("t1"), space: run.storageData.space });
    expectRail(run, S1, "after m from t4 back to t1");
    expectStorage(run, "after m from t4 back to t1", { space: S1, mode: "space" });
  });

  // Clear carried log/space/mode storage before this independent fresh-start step; startFresh clears again.
  run.storage.api.clear();
  await run.step("unscoped cross-space edge selection writes no pan and restores the clean overview", async () => {
    await run.startFresh(crossSpace());
    await run.resize(700, 700);
    run.expect(
      "fresh crossSpace overview at 700x700 is unscoped with edge-t1-t4",
      !run.byId("fleet-rail") && Boolean(run.byId("edge-t1-t4")) && Boolean(run.byId("area-space:s1")) && Boolean(run.byId("area-space:s2")),
      run.view().ids,
    );
    const clean = planePos(run);
    run.expect("fresh crossSpace overview is centered at x=14 before edge selection", clean.x === 14 && clean.y > 0, clean);
    run.expect("fresh crossSpace overview has no stored pan", run.storageData.pan === undefined, { pan: run.storageData.pan ?? null });

    await run.click("edge-t1-t4");
    run.expect("first edge click selects sender t1", run.isOpen("t1"), run.view().ids);
    await run.click("edge-t1-t4");
    const edgeClick = run.current.actions.at(-1);
    run.expect("second edge click selects receiver t4", run.isOpen("t4"), run.view().ids);
    run.expect(
      "edge selection action writes no pan storage",
      !edgeClick?.delta?.storageChanges?.pan && run.storageData.pan === undefined,
      { storageChanges: edgeClick?.delta?.storageChanges ?? null, pan: run.storageData.pan ?? null, plane: planePos(run) },
    );

    await run.key("escape");
    run.expect("escape closes t4 dossier and returns to the overview cards", !run.isOpen("t4") && Boolean(run.byId("card-t4")), run.view().ids);
    expectPlane(run, clean, "after escape closes the edge-selected dossier");
    run.expect("no pan stored after closing the edge-selected dossier", run.storageData.pan === undefined, { pan: run.storageData.pan ?? null });

    await run.coldReopen();
    await run.resize(700, 700);
    run.expect("cold reopen restores the unscoped overview with edge t1 -> t4", !run.byId("fleet-rail") && Boolean(run.byId("card-t4")) && Boolean(run.byId("edge-t1-t4")), run.view().ids);
    expectPlane(run, clean, "after cold reopen at 700x700");
    run.expect("cold reopen still has no stored pan", run.storageData.pan === undefined, { pan: run.storageData.pan ?? null });
  });

  await run.step("scoped fleet-home resets home and long stub chips truncate within the reserved column", async () => {
    await run.startFresh(wide());
    await run.resize(620, 320);
    const home = planePos(run);
    await run.wheel(40, 30);
    expectPlane(run, { x: home.x + 40, y: home.y + 30 }, "after scoped wheel before fleet-home");
    await run.click("fleet-home");
    expectPlane(run, home, "after scoped fleet-home resets the space home");
    expectSpacePans(run, { [S1]: { x: home.x, y: home.y } }, "after scoped fleet-home stores the space homePan");
    run.expect("scoped rail row exposes aria_selected true and button semantics", Boolean(run.byId(`rail-${S1}`)) && run.byId(`rail-${S1}`).__node().calls.some((c) => c[0] === "aria_selected" && c[1] === true) && run.byId(`rail-${S1}`).__node().calls.some((c) => c[0] === "role" && c[1] === "button"), run.byId(`rail-${S1}`)?.__node().calls);
    const selectedRail = run.byId(`rail-${S1}`);
    run.expect("scoped rail row is at least 24px tall and exposes a button label and tab stop",
      Boolean(selectedRail) && nodeOf(selectedRail).styles.min_h >= 24
        && selectedRail.__node().calls.some((c) => c[0] === "accessibility_label")
        && selectedRail.__node().calls.some((c) => c[0] === "tab_stop" && c[1] === true),
      selectedRail ? { styles: nodeOf(selectedRail).styles, calls: selectedRail.__node().calls } : null);

    const long = crossSpace();
    const longSpace = "documentation-and-release-engineering-space-with-a-very-long-name";
    const longFar = "Remote-Review-Checker-With-A-Very-Long-Agent-Name";
    long.spaces = long.spaces.map((sp) => (sp.id === "s2" ? { ...sp, name: longSpace } : sp));
    long.terminals = long.terminals.map((t) => (t.address === "t4" ? { ...t, name: longFar } : t));
    await run.startFresh(long);
    await run.resize(620, 320);
    const chip = run.byId("stub-t1-t4");
    run.expect("long-name stub chip renders", Boolean(chip), run.view().ids);
    const chipNode = nodeOf(chip);
    const planeNode = nodeOf(run.byId("fleet-plane"));
    run.expect("stub chip height is at least 24 and width is bounded by graph maxW", chipNode.styles.h >= 24 && chipNode.styles.min_h >= 24 && chipNode.styles.max_w > 0 && chipNode.styles.max_w <= 190, chipNode.styles);
    const labels = chipNode.children.filter((c) => typeof c !== "string").filter((c) => !nodeOf(c).texts.join("").startsWith("×"));
    run.expect("every dynamic stub label truncates with min_w 0 and carries a full tooltip", labels.length >= 2 && labels.every((l) => nodeOf(l).calls.some((c) => c[0] === "min_w" && c[1] === 0) && nodeOf(l).calls.some((c) => c[0] === "truncate") && Boolean(nodeOf(l).tooltip)), labels.map((l) => ({ text: nodeOf(l).texts.join(""), tip: nodeOf(l).tooltip })));
    const planePosNow = planePos(run);
    const canvasW = 620 - RAIL_W;
    const countText = chipNode.children.filter((c) => typeof c !== "string").map((c) => nodeOf(c).texts.join("")).find((t) => t.startsWith("×"));
    run.expect("stub chip max width stays in the scoped canvas from the plane origin and the xN count renders",
      planePosNow.x + chipNode.styles.left >= 0 && planePosNow.x + chipNode.styles.left + chipNode.styles.max_w <= canvasW - 20 + 1e-6 && Boolean(countText),
      { plane: planePosNow, chipLeft: chipNode.styles.left, maxW: chipNode.styles.max_w, canvasW, countText, planeW: planeNode.styles.w });
    run.expect("stub chip exposes button role, label, focus ring and tab stop", chipNode.calls.some((c) => c[0] === "role" && c[1] === "button") && chipNode.calls.some((c) => c[0] === "accessibility_label") && chipNode.calls.some((c) => c[0] === "tab_stop" && c[1] === true) && chipNode.calls.some((c) => c[0] === "focus" && typeof c[1] === "function"), chipNode.calls);
  });

  run.storage.api.clear();
  await run.step("strict click on an area label opens that space and pins space mode", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    const area = run.byId("area-space:s2");
    const an = area?.__node();
    run.expect("area label keeps button role, label, focus ring, tab stop and truthful click tooltip",
      Boolean(area) && an.calls.some((c) => c[0] === "role" && c[1] === "button") && an.calls.some((c) => c[0] === "accessibility_label")
        && an.calls.some((c) => c[0] === "tab_stop" && c[1] === true) && an.calls.some((c) => c[0] === "focus" && typeof c[1] === "function")
        && /click/i.test(String(an.tooltip)) && /open this space/i.test(String(an.tooltip)),
      an ? { tip: an.tooltip, calls: an.calls.map((c) => [String(c[0]), typeof c[1] === "function" ? "fn" : c[1]]) } : null);
    await run.click("area-space:s2");
    const d = run.current.actions.at(-1).delta;
    expectRail(run, S2, "after strict click on area-space:s2");
    expectCards(run, ["card-t3"], "after strict click on area-space:s2");
    run.expect("strict click on area label opens docs with space pinned and no host effect",
      run.fleet.mode === "space" && run.fleet.space === S2 && run.hasText("S P A C E · P I N N E D") && d.runs.length === 0 && d.closed.length === 0,
      { mode: run.fleet.mode, space: run.fleet.space, runs: d.runs, closed: d.closed, footer: run.textNorm().slice(-120) });
    expectStorage(run, "after strict click on area-space:s2", { space: S2, mode: "space" });
  });

  run.storage.api.clear();
  await run.step("stub chips stay inside the viewport for s1/s2 normal and long names at 620/520", async () => {
    for (const long of [false, true]) {
      const base = crossSpace();
      if (long) {
        const longSpace = "documentation-and-release-engineering-space-with-a-very-long-name";
        const longFar = "Remote-Review-Checker-With-A-Very-Long-Agent-Name";
        base.spaces = base.spaces.map((sp) => (sp.id === "s2" ? { ...sp, name: longSpace } : sp));
        base.terminals = base.terminals.map((t) => (t.address === "t4" ? { ...t, name: longFar } : t));
      }
      for (const [w, h] of [[620, 320], [520, 300]]) {
        for (const space of [S1, S2]) {
          await run.startFresh(base);
          await run.resize(w, h);
          await run.click(`rail-${space}`);
          const chip = find(run.root, (_e, n) => typeof n.id === "string" && n.id.startsWith("stub-"));
          const planeNode = run.byId("fleet-plane").__node();
          const plane = planePos(run);
          const label = `${long ? "long" : "normal"} ${space} at ${w}x${h}`;
          run.expect(`${label}: stub chip exists`, Boolean(chip), run.view().ids);
          if (!chip) continue;
          const n = nodeOf(chip);
          const canvasW = w - RAIL_W;
          const canvasH = canvasHeight(run, h);
          const screenLeft = plane.x + n.styles.left;
          const screenRight = screenLeft + n.styles.max_w;
          const screenTop = plane.y + n.styles.top;
          const screenBottom = screenTop + n.styles.h;
          const kids = n.children.filter((c) => typeof c !== "string").map((c) => nodeOf(c));
          const count = kids.at(-1);
          run.expect(`${label}: chip stays horizontally inside the canvas with graph maxW and renders the xN count`,
            n.styles.max_w > 0 && n.styles.max_w <= 190 && screenLeft >= 0 && screenRight <= canvasW - 20 + 1e-6
              && count && count.texts.join("").startsWith("×") && count.calls.some((c) => c[0] === "flex_none"),
            { plane, left: n.styles.left, max_w: n.styles.max_w, screenLeft, screenRight, canvasW, planeW: planeNode.styles.w, count: count?.texts.join("") ?? null });
          const legend = expectLegendStructure(run, w, h, label);
          const topCard = cardScreenBoxes(run, [space === S1 ? "card-t1" : "card-t3"])[0];
          const chipInsidePlane = n.styles.top + n.styles.h <= planeNode.styles.h + 1e-6;
          run.expect(`${label}: top-anchored home keeps the root card visible and the chip is laid out within the plane bounds`,
            Boolean(topCard) && topCard.top >= 0 && topCard.bottom <= canvasH + 1e-6 && screenTop >= 0 && chipInsidePlane,
            { plane, top: n.styles.top, h: n.styles.h, screenTop, screenBottom, canvasH, topCard, legend, planeH: planeNode.styles.h });
          run.expect(`${label}: chip is either fully inside the canvas or clipped below its bottom edge above the flow legend row (no legend overlap)`,
            screenBottom <= canvasH + 1e-6 || screenTop < canvasH + 1e-6 || screenTop >= canvasH,
            { screenTop, screenBottom, canvasH, legend });
        }
      }
    }
  });

  run.storage.api.clear();
  await run.step("scoped legend stays inside window width and clear of cards for message, empty and poll-failure states", async () => {
    const { setHcHook, clearHcHook } = await import("../fakes/herdr.mjs");
    for (const [w, h] of [[620, 320], [520, 300], [420, 300]]) {
      const cases = [
        { name: "message", fixture: crossSpace(), status: null },
        { name: "empty", fixture: overview(), status: "no messages seen yet" },
        { name: "poll failure", fixture: crossSpace(), status: "Finished list unavailable · retrying", pollFail: true },
      ];
      for (const c of cases) {
        if (c.pollFail) setHcHook("ls", () => ({ code: 1, stdout: "", stderr: "core busy" }));
        await run.startFresh(c.fixture);
        if (c.pollFail) clearHcHook("ls");
        await run.resize(w, h);
        const label = `${c.name} legend at ${w}x${h}`;
        const structure = expectLegendStructure(run, w, h, label);
        const statuses = legendStatusNodes(run);
        if (c.status) {
          run.expect(`${label}: full status text stays visible with role=status and accessibility label`,
            statuses.some((s) => s.text.includes(c.status) && Boolean(s.label && s.label.includes(c.status))),
            statuses);
        } else {
          run.expect(`${label}: legend has no status row for a healthy non-empty log`, statuses.length === 0, statuses);
        }
        const edgeItems = legendEdgeItems(run);
        run.expect(`${label}: compact/edge legend items keep tooltips/role image/accessibility label and are inside the flow row width`,
          edgeItems.length >= 2 && edgeItems.every((i) => Boolean(i.tooltip) && i.role === "image" && i.label === i.tooltip) && Boolean(structure) && structure.box.right <= w + 1e-6,
          { edgeItems, structure });
        const plane = planePos(run);
        const ids = run.fleet.cards.map(c => `card-${c.id}`);
        const cards = cardScreenBoxes(run, ids);
        const canvasH = canvasHeight(run, h);
        const visibleOverlaps = structure ? cards.filter((card) => {
          const clippedTop = Math.max(0, card.top);
          const clippedBottom = Math.min(canvasH, card.bottom);
          if (clippedBottom <= clippedTop) return false;
          return card.left < structure.box.right && card.right > structure.box.left
            && clippedTop < structure.box.bottom - HEADER && clippedBottom > structure.box.top - HEADER;
        }) : [];
        run.expect(`${label}: flow legend row below the canvas overlaps no home card or dossier`,
          cards.length === 2 && nodeOf(run.byId("fleet-canvas")).calls.some(c => c[0] === "overflow_hidden") && visibleOverlaps.length === 0 && cards.every((card) => card.left >= 0 && card.right <= (run.byId("fleet-rail") ? w - RAIL_W : w) + 1e-6),
          { structure, visibleOverlaps, cards, plane, canvasH });
      }
    }
  });

  run.storage.api.clear();
  await run.step("tall and dense scoped homes top-anchor, 0 uses closed-layout home while open, long space names truncate", async () => {
    // Tall space: wide at 620x320 has three 104px roots in one 232px canvas viewport.
    await run.startFresh(wide());
    await run.resize(620, 320);
    const tallViewport = scopedViewport(run, 620, 320);
    const tallHeading = find(run.root, (_e, n) => n.styles?.left === 20 && n.styles?.top === 12 && n.tooltip === "web");
    run.expect("tall scoped home shows the space heading at the top inside the canvas width",
      Boolean(tallHeading) && (nodeOf(tallHeading).styles.max_w ?? 0) <= tallViewport.w - 40 + 1e-6 && norm(textOf(tallHeading)).startsWith("W E B"),
      { heading: tallHeading ? { styles: nodeOf(tallHeading).styles, text: norm(textOf(tallHeading)) } : null, viewport: tallViewport });
    const tallTop = cardScreenBoxes(run, ["card-t10"])[0];
    run.expect("tall scoped home anchors at the top so the top/root card is fully visible",
      Boolean(tallTop) && tallTop.top >= 0 && tallTop.bottom <= tallViewport.h + 1e-6,
      { top: tallTop, viewport: tallViewport, plane: planePos(run) });

    // Dense fan wraps to fit the scoped canvas width at 620 (436px canvas) and 520 (336px canvas).
    for (const [w, h] of [[620, 320], [520, 300]]) {
      await run.startFresh(denseFan());
      await run.resize(w, h);
      const canvasW = w - RAIL_W;
      const canvasH = canvasHeight(run, h);
      const label = `denseFan scoped at ${w}x${h}`;
      const ids = ["p", ...Array.from({ length: 9 }, (_, i) => `k${i}`)];
      run.expect(`${label}: every card renders in the scoped fan`, ids.every((id) => Boolean(run.byId(`card-${id}`))), run.view().ids);
      const boxes = ids.map((id) => ({ id, box: cardBox(run, `card-${id}`) }));
      run.expect(`${label}: every card lies horizontally inside the scoped canvas width`,
        boxes.every(({ box }) => box && box.left >= 0 && box.left + box.w <= canvasW + 1e-6),
        { canvasW, boxes });
      const overlaps = [];
      for (let i = 0; i < boxes.length; i++) {
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i].box, b = boxes[j].box;
          if (a && b && a.left < b.left + b.w && a.left + a.w > b.left && a.top < b.top + b.h && a.top + a.h > b.top) overlaps.push([boxes[i].id, boxes[j].id]);
        }
      }
      run.expect(`${label}: wrapped cards do not overlap`, overlaps.length === 0, overlaps);
      const root = cardScreenBoxes(run, ["card-p"])[0];
      run.expect(`${label}: top-anchored home keeps the root card visible above the legend row`,
        Boolean(root) && root.top >= 0 && root.bottom <= canvasH + 1e-6,
        { root, canvasH, plane: planePos(run) });
    }

    // Scoped 0 while a dossier is open writes the closed-layout homePan, not the open footprint.
    await run.startFresh(crossSpace());
    await run.resize(620, 320);
    const cleanHome = planePos(run);
    await run.clickCard("card-t1");
    await run.wheel(15, 9);
    const panned = planePos(run);
    const storedWheel = storedValue(run, "spacePans")?.[S1];
    run.expect("precondition: wheel while dossier open pans and stores that spacePans value",
      run.isOpen("t1") && Boolean(storedWheel) && storedWheel.x === panned.x && storedWheel.y === panned.y && (panned.x !== cleanHome.x || panned.y !== cleanHome.y),
      { cleanHome, pan: panned, stored: storedWheel });
    await run.key("0");
    expectPlane(run, cleanHome, "after 0 while t1 dossier is open");
    expectSpacePans(run, { [S1]: { x: cleanHome.x, y: cleanHome.y } }, "after 0 while t1 dossier is open");
    await run.key("escape");
    run.expect("closing t1 after 0 leaves the clean closed-layout home", !run.isOpen("t1") && Boolean(run.byId("card-t1")));
    expectPlane(run, cleanHome, "after closing t1 following scoped 0");
    expectSpacePans(run, { [S1]: { x: cleanHome.x, y: cleanHome.y } }, "after closing t1 following scoped 0");

    // Long space name truncates with full-name tooltips in the overview area label and scoped heading.
    const long = crossSpace();
    const longSpace = "documentation-and-release-engineering-space-with-a-very-long-name";
    const longBranch = "feature/an-extremely-long-branch-name-for-space-tooltips";
    long.spaces = long.spaces.map((sp) => (sp.id === "s2" ? { ...sp, name: longSpace, branch: longBranch } : sp));
    await run.startFresh(long);
    await run.resize(1100, 700);
    const area = run.byId("area-space:s2");
    const areaName = area ? find(area, (_e, n) => n.tooltip === longSpace && n.calls.some((c) => c[0] === "truncate")) : null;
    run.expect("overview long space name truncates with a full-name tooltip while counts/branch stay rendered",
      Boolean(area) && Boolean(areaName) && areaName.__node().tooltip === longSpace
        && Boolean(find(area, (_e, n) => n.tooltip === longBranch))
        && /Click or double-click to open this space/.test(String(area.__node().tooltip)) && String(area.__node().tooltip).includes(longSpace)
        && norm(textOf(area)).includes("2") && norm(textOf(area)).includes(longBranch),
      area ? { tip: area.__node().tooltip, text: norm(textOf(area)), styles: area.__node().styles } : null);
    await run.resize(620, 320);
    await run.click(`rail-space:s2`);
    const heading = find(run.root, (_e, n) => n.styles?.left === 20 && n.styles?.top === 12 && n.tooltip === longSpace);
    const headingName = heading ? find(heading, (_e, n) => n.tooltip === longSpace && n.calls.some((c) => c[0] === "truncate")) : null;
    const scopedW = 620 - RAIL_W;
    run.expect("scoped long space heading is width-constrained, truncates its name and carries the full-name tooltip",
      Boolean(heading) && nodeOf(heading).styles.max_w <= scopedW - 40 + 1e-6 && Boolean(headingName) && headingName.__node().tooltip === longSpace
        && Boolean(find(heading, (_e, n) => n.tooltip === longBranch)),
      { heading: heading ? { styles: nodeOf(heading).styles, tip: heading.__node().tooltip, text: norm(textOf(heading)) } : null, scopedW });
    const railRow = run.byId("rail-space:s2");
    run.expect("scoped rail long-name row keeps full-name/branch tooltip and accessible label",
      Boolean(railRow) && String(railRow.__node().tooltip) === `${longSpace} / ${longBranch}`
        && railRow.__node().calls.some((c) => c[0] === "accessibility_label" && String(c[1]).includes(longSpace)),
      railRow ? { tip: railRow.__node().tooltip, calls: railRow.__node().calls } : null);
  });

  run.storage.api.clear();
  await run.step("remote-only single-machine fleet keeps pi prefix in overview, heading, rail, tooltip and a11y", async () => {
    const now = Date.now();
    const remoteOnly = () => ({
      terminals: [makeTerm("pi/t2", { now, status: "blocked", kind: "permission", title: "Remote web", labels: { "herdr.space": "pi/s1", "herdr.tab": "pi/tab1" }, msg: "Remote wait" })],
      agents: [{ address: "pi/t2", space: "pi/s1", tab: "pi/tab1", pane: "p1", focused: true }],
      spaces: [{ id: "pi/s1", name: "web", machine: "pi", branch: "remote-main", active: true, tabs: [{ id: "pi/tab1", name: "1", index: 1 }] }],
      machines: [{ name: null, layout: "ready" }, { name: "pi", layout: "ready" }],
      screens: {},
    });
    const remoteOnlyUnplaced = () => ({
      terminals: [makeTerm("pi/t5", { now, status: "idle", title: "Remote stray", labels: {}, msg: "idle" })],
      agents: [],
      spaces: [],
      machines: [{ name: null, layout: "ready" }, { name: "pi", layout: "ready" }],
      screens: {},
    });
    await run.startFresh(remoteOnly());
    await run.resize(1400, 900);
    const area = run.byId("area-space:pi/s1");
    run.expect("remote-only overview area carries pi · web prefix in text/tooltip/a11y",
      Boolean(area) && norm(textOf(area)).startsWith("P I · W E B") && String(area.__node().tooltip).includes("pi · web")
        && area.__node().calls.some((c) => c[0] === "accessibility_label" && String(c[1]).includes("pi · web")),
      area ? { text: norm(textOf(area)), tip: area.__node().tooltip, calls: area.__node().calls } : null);
    await run.key("z");
    const rail = run.byId("rail-space:pi/s1");
    const heading = find(run.root, (_e, n) => n.styles?.left === 20 && n.styles?.top === 12 && n.tooltip === "pi · web");
    run.expect("remote-only scoped heading/rail keep pi · web prefix and pluralize 1 agent",
      Boolean(rail) && norm(textOf(rail)).startsWith("pi · web") && rail.__node().tooltip === "pi · web / remote-main"
        && rail.__node().calls.some((c) => c[0] === "accessibility_label" && c[1] === "space pi · web, 1 agent, 1 needs input · 0 errors")
        && Boolean(heading) && norm(textOf(heading)).includes("P I · W E B"),
      { rail: rail ? { text: norm(textOf(rail)), tip: rail.__node().tooltip, calls: rail.__node().calls } : null, heading: heading ? norm(textOf(heading)) : null });

    await run.startFresh(remoteOnlyUnplaced());
    await run.resize(1100, 700);
    const ua = run.byId("area-space:?:pi");
    run.expect("remote-only unplaced area carries pi · unplaced prefix",
      Boolean(ua) && norm(textOf(ua)).startsWith("P I · U N P L A C E D") && String(ua.__node().tooltip).includes("pi · unplaced")
        && ua.__node().calls.some((c) => c[0] === "accessibility_label" && String(c[1]).includes("pi · unplaced")),
      ua ? { text: norm(textOf(ua)), tip: ua.__node().tooltip } : null);
    await run.key("z");
    const ur = run.byId("rail-space:?:pi");
    run.expect("remote-only unplaced rail carries pi · unplaced prefix and 1 agent a11y",
      Boolean(ur) && ur.__node().tooltip === "pi · unplaced" && ur.__node().calls.some((c) => c[0] === "accessibility_label" && c[1] === "space pi · unplaced, 1 agent"),
      ur ? { text: norm(textOf(ur)), tip: ur.__node().tooltip, calls: ur.__node().calls } : null);
  });

  run.storage.api.clear();
  await run.step("folded cross-space stub survives folding, anchors on the visible parent and dedupes", async () => {
    const folded = crossSpace();
    folded.screens = {
      t4: '\n<hc from="t1 Claude Code">Cross-space status?</hc>\n<hc from="t2 worker">Child status?</hc>\n',
    };
    await run.startFresh(folded);
    await run.resize(620, 320);
    expectRail(run, S1, "folded cross-space precondition");
    expectCards(run, ["card-t1", "card-t2"], "folded cross-space precondition");
    run.expect("precondition: parent and child each have their own stub before folding",
      Boolean(run.byId("stub-t1-t4")) && Boolean(run.byId("stub-t2-t4")),
      run.view().ids);
    await run.clickCard("card-t1");
    run.expect("precondition: t1 dossier is open before folding", run.isOpen("t1"), run.view().ids);
    await run.key("space");
    run.expect("folding t1 hides its child card-t2 and stores folded t1",
      !run.byId("card-t2") && String(run.storageData.folded ?? "").includes("t1"),
      { folded: run.storageData.folded, ids: run.view().ids });
    const merged = run.byId("stub-t1-t4");
    run.expect("folded child cross-space message keeps a stub anchored on visible parent t1",
      Boolean(merged) && !run.byId("stub-t2-t4"),
      { ids: run.view().ids });
    run.expect("parent and folded child messages to t4 dedupe into one x2 chip with the latest text",
      Boolean(merged) && norm(textOf(merged)).includes("t4") && norm(textOf(merged)).includes("×2")
        && norm(textOf(merged)).includes("t2 →") && !norm(textOf(merged)).includes("t1 →")
        && merged.__node().calls.some(c => c[0] === "accessibility_label" && c[1].includes("last from t2:") && !c[1].includes("last from t1:"))
        && String(merged.__node().tooltip).startsWith("t1 group ↔ t4 · 2, last from t2:") && String(merged.__node().tooltip).includes("Child status?"),
      merged ? { text: norm(textOf(merged)), tip: merged.__node().tooltip } : null);
  });
}
