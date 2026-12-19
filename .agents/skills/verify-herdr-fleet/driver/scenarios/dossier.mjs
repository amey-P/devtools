// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
import { childrenOf, find, findHandler, nodeOf, textOf } from "../element.mjs";

const EPS = 1e-4;

function lastAction(run) {
  const entry = run.actions[run.actions.length - 1];
  if (!entry || !entry.delta) throw new Error("no action delta recorded for assertion");
  return entry;
}

function hasClickHandler(run, id) {
  const node = run.byId(id);
  return Boolean(node && findHandler(node, "click"));
}

function expectNoRunsOrClose(run, label) {
  const { delta } = lastAction(run);
  run.expect(`${label}: no host runs`, delta.runs.length === 0, delta.runs);
  run.expect(`${label}: no closeOverlay`, delta.closed.length === 0, delta.closed);
  return delta;
}

function expectExactRuns(run, label, expected, { noClose = true } = {}) {
  const { delta } = lastAction(run);
  run.expect(`${label}: exact runs`, JSON.stringify(delta.runs) === JSON.stringify(expected), delta.runs);
  if (noClose) run.expect(`${label}: no closeOverlay`, delta.closed.length === 0, delta.closed);
  return delta;
}

function expectCloseOnceFleet(run, label) {
  const { delta } = lastAction(run);
  run.expect(`${label}: exactly one closeOverlay`, delta.closed.length === 1, delta.closed);
  run.expect(`${label}: close overlay id is fleet`, delta.closedIds.length === 1 && delta.closedIds[0] === "fleet" && delta.closed[0]?.id === "fleet", delta.closed);
  return delta;
}

function norm(s) {
  return String(s ?? "").replace(/[\s\u2000-\u200a\u202f\u205f\u3000]+/g, " ").trim();
}

function normText(el) {
  if (!el) return "";
  return norm(textOf(el));
}

function plainText(s) {
  return String(s ?? "").replace(/[\s\u2000-\u200a\u202f\u205f\u3000]+/g, "");
}

function callArgs(n, name) {
  return (n?.calls ?? []).filter((c) => String(c[0]) === name).map((c) => c.slice(1));
}

function hasFocusCall(n) {
  const calls = callArgs(n, "focus");
  return calls.length > 0 && typeof calls[calls.length - 1][0] === "function";
}

function nodesWithAncestors(root) {
  const out = [];
  const walk = (e, ancestors) => {
    const n = nodeOf(e);
    out.push({ n, e, ancestors });
    for (const c of n.children) if (typeof c !== "string") walk(c, [...ancestors, n]);
  };
  walk(root, []);
  return out;
}

function findActionRow(run, cardId) {
  const acts = idsWithPrefix(run, "act-").filter((id) => id.endsWith(`-${cardId}`));
  if (!acts.length) return null;
  const found = nodesWithAncestors(run.root).find(({ n }) => n.children.some((c) => typeof c !== "string" && nodeOf(c).id === acts[0]));
  return found ? found.n : null;
}

function lastCall(n, name) {
  const list = (n.calls ?? []).filter((c) => c[0] === name);
  return list.length ? list[list.length - 1][1] : undefined;
}

function estMonoW(text, size = 11) {
  let w = 0;
  for (const ch of String(text)) w += (ch === "\u200a" ? 0.17 : ch === " " ? 0.34 : 0.62) * size;
  return w;
}

/** Structural height budget for an open dossier at narrow scoped widths. */
function narrowDossierMetrics(run, id) {
  const dor = run.byId(`card-dossier-${id}`)?.__node();
  if (!dor) return null;
  const kids = childrenOf(run.byId(`card-dossier-${id}`)).map((c) => nodeOf(c));
  const header = kids[0];
  const actionRow = kids[kids.length - 1];
  const pad = lastCall(dor, "p") ?? 14;
  const gap = dor.styles.gap ?? 5;
  const headerH = 24 + (header?.styles.pb ?? 9) + (lastCall(header ?? {}, "mb") ?? 4) + 1;
  const rowGap = actionRow?.styles.gap ?? 6;
  const pt = actionRow?.styles.pt ?? 10;
  const contentW = (dor.styles.w ?? 0) - pad * 2 - 2;
  const acts = actionRow ? actionRow.children.filter((c) => typeof c !== "string").map((c) => nodeOf(c)) : [];
  const actW = (a) => {
    const text = (a.texts ?? []).join("");
    const size = a.styles.text_size ?? 11;
    const icon = a.children.some((c) => typeof c !== "string" && nodeOf(c).tag === "svg") ? 11 : 0;
    const txt = text ? estMonoW(text, size) : 0;
    const g = a.styles.gap ?? 0;
    const raw = (a.styles.px ?? 0) * 2 + (a.styles.border ?? 0) * 2 + icon + (icon && txt ? g : 0) + txt;
    return Math.max(a.styles.min_w ?? 0, raw);
  };
  let rows = 0;
  let used = 0;
  for (const a of acts) {
    const w = actW(a);
    if (used > 0 && used + rowGap + w > contentW + 0.5) { rows++; used = w; }
    else used += (used > 0 ? rowGap : 0) + w;
  }
  if (used > 0) rows++;
  const btnH = acts.length ? Math.max(...acts.map((a) => a.styles.h ?? 26)) : 0;
  const actionH = rows > 0 ? rows * btnH + (rows - 1) * rowGap + pt : 0;
  const minContent = pad * 2 + gap * 2 + headerH + actionH;
  const bodyH = (dor.styles.max_h ?? 0) - minContent;
  return { w: dor.styles.w, cap: dor.styles.max_h, pad, gap, headerH, actionH, rows, btnH, minContent, bodyH, contentW, acts: acts.map((a) => ({ id: a.id, w: actW(a), h: a.styles.h, text: (a.texts ?? []).join("") })) };
}

/** Stacked message row metrics at dossier widths <= 240. */
function stackedMessageMetrics(run, id) {
  const dor = run.byId(`card-dossier-${id}`)?.__node();
  if (!dor) return null;
  const pad = lastCall(dor, "p") ?? 14;
  const contentW = (dor.styles.w ?? 0) - pad * 2 - 2;
  const rows = idsWithPrefix(run, `msg-${id}-`).map((rid) => {
    const el = run.byId(rid);
    const n = nodeOf(el);
    const kids = childrenOf(el).map((c) => nodeOf(c));
    const topKids = kids[0] ? kids[0].children.filter((c) => typeof c !== "string").map((c) => nodeOf(c)) : [];
    const to = topKids[1] ?? null;
    return {
      id: n.id,
      vertical: kids.length === 2 && kids[0]?.styles.gap !== undefined && (kids[0].children ?? []).length === 2,
      topKids: topKids.length,
      toMinH: to?.styles.min_h ?? null,
      toTooltip: to ? null : null,
      bodyFixed: kids[1]?.styles.w ?? null,
      bodyText: (kids[1]?.texts ?? []).join(""),
      contentW,
    };
  });
  return { contentW, rows };
}

function storedArray(run, key) {
  const raw = run.storageData[key];
  if (Array.isArray(raw)) return raw;
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function idsWithPrefix(run, prefix) {
  const out = [];
  const walk = (e) => {
    const n = nodeOf(e);
    if (typeof n.id === "string" && n.id.startsWith(prefix)) out.push(n.id);
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(run.root);
  return out.sort();
}

function visibleCardIds(run) {
  const out = [];
  const walk = (e) => {
    const n = nodeOf(e);
    if (typeof n.id === "string" && n.id.startsWith("card-summary-") && n.styles.opacity === 1) out.push("card-" + n.id.slice("card-summary-".length));
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(run.root);
  return out.sort();
}

function expectVisibleCards(run, expected, label) {
  const actual = visibleCardIds(run);
  const want = [...expected].sort();
  run.expect(
    `${label}: visible cards are ${want.join(", ") || "none"}`,
    actual.length === want.length && actual.every((id, i) => id === want[i]),
    { actual, expected: want },
  );
}

function cardRect(run, id) {
  const el = run.byId(id);
  if (!el) throw new Error(`no rendered #${id}`);
  const n = nodeOf(el);
  const { left, top, w, h } = n.styles;
  if (![left, top, w, h].every((v) => typeof v === "number")) {
    throw new Error(`#${id} has no numeric rect: ${JSON.stringify(n.styles)}`);
  }
  return { x: left, y: top, w, h };
}

function stubChip(run, id) {
  const el = run.byId(id);
  if (!el) throw new Error(`no rendered #${id}`);
  const { left, top, h } = nodeOf(el).styles;
  if (typeof left !== "number" || typeof top !== "number" || typeof h !== "number") throw new Error(`#${id} has no chip position or height`);
  return { x: left - 4, y: top + h / 2 };
}

function railRowInfo(run, spaceId) {
  const row = run.byId(`rail-${spaceId}`);
  if (!row) return null;
  const kids = childrenOf(row);
  const header = kids.find((c) => childrenOf(c).length >= 3) ?? kids[0];
  const headerKids = childrenOf(header);
  const name = headerKids.find((c) => nodeOf(c).styles.font_weight !== undefined);
  // Count order is name -> total -> blocked icon/count, so blocked (when present) is last.
  const count = headerKids.length >= 5 ? headerKids[headerKids.length - 2] : headerKids[headerKids.length - 1];
  const blocked = headerKids.length >= 5 ? headerKids[headerKids.length - 1] : null;
  const branch = kids.find((c) => c !== header && norm(textOf(c)).length > 0);
  const n = nodeOf(row);
  const labelCall = (n.calls ?? []).find((c) => c[0] === "accessibility_label");
  return {
    selected: name ? nodeOf(name).styles.font_weight === 700 && (n.styles.bg ?? null) !== null : false,
    marker: null,
    name: name ? norm(textOf(name)) : null,
    weight: name ? nodeOf(name).styles.font_weight : null,
    count: count ? norm(textOf(count)) : null,
    blocked: blocked ? norm(textOf(blocked)) : null,
    branch: branch ? norm(textOf(branch)) : null,
    bg: n.styles.bg ?? null,
    tooltip: n.tooltip ?? null,
    a11yLabel: labelCall ? norm(String(labelCall[1])) : null,
  };
}

function expectRailRow(run, spaceId, expected, label) {
  const row = railRowInfo(run, spaceId);
  run.expect(`${label}: rail row rail-${spaceId} present`, Boolean(row), row);
  if (!row) return;
  const wantSelected = Boolean(expected.selected);
  run.expect(
    `${label}: rail row rail-${spaceId} selected state is ${wantSelected}`,
    row.selected === wantSelected
      && row.weight === (wantSelected ? 700 : 400)
      && (wantSelected ? row.bg !== null : row.bg === null),
    { actual: row, expected: { selected: wantSelected } },
  );
  for (const key of ["name", "count", "blocked", "branch", "tooltip", "a11yLabel"]) {
    if (!Object.prototype.hasOwnProperty.call(expected, key)) continue;
    run.expect(
      `${label}: rail row rail-${spaceId} ${key} is ${JSON.stringify(expected[key])}`,
      row[key] === expected[key],
      { actual: row[key], expected: expected[key], row },
    );
  }
}

function numEq(a, b) {
  return typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= EPS;
}

function ptEq(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length >= 2 && b.length >= 2 && numEq(a[0], b[0]) && numEq(a[1], b[1]);
}

function currentPaint(run, label) {
  const entry = lastAction(run);
  const paint = entry.delta.paint;
  run.expect(`${label}: paint evidence is the latest rendered frame`, paint.frame === run.host.paintFrame, { paintFrame: paint.frame, hostFrame: run.host.paintFrame });
  return paint;
}

/** Split stroke paths into move-to subpaths, keeping each path's dash pattern and width. */
function strokeSubpaths(paint) {
  const out = [];
  for (const p of paint.paths) {
    if (p.kind !== "stroke") continue;
    const dashOp = p.ops.find((op) => op[0] === "dash");
    const dash = dashOp ? dashOp[1] : null;
    let cur = null;
    for (const op of p.ops) {
      if (op[0] === "dash") continue;
      if (op[0] === "move") {
        cur = { start: [op[1], op[2]], ops: [], dash, width: p.width, color: p.color };
        out.push(cur);
      } else if (cur) {
        cur.ops.push(op);
      }
    }
  }
  return out;
}

function subpathEnd(sp) {
  for (let i = sp.ops.length - 1; i >= 0; i--) {
    const op = sp.ops[i];
    // Fleet calls gpui-kit's cubic_bezier_to(end x, end y, control1 x, control1 y, control2 x, control2 y).
    if (op[0] === "line" || op[0] === "cubic") return [op[1], op[2]];
  }
  return sp.start;
}

function fillPolygons(paint) {
  const out = [];
  for (const p of paint.paths) {
    if (p.kind !== "fill") continue;
    for (const op of p.ops) if (op[0] === "polygon") out.push({ points: op[1], close: op[2] });
  }
  return out;
}

function arrowheadTriangle(tip, from, size = 6) {
  const dx = tip[0] - from[0], dy = tip[1] - from[1], len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  return [
    [tip[0], tip[1]],
    [tip[0] - ux * size - uy * size / 2, tip[1] - uy * size + ux * size / 2],
    [tip[0] - ux * size + uy * size / 2, tip[1] - uy * size - ux * size / 2],
  ];
}

function expectPolygonTriangle(run, polygons, tip, expected, label) {
  const matches = polygons.filter((p) => ptEq(p.points[0], tip));
  run.expect(
    `${label}: exactly one arrowhead tip at (${tip[0]}, ${tip[1]})`,
    matches.length === 1,
    { tip, polygons: polygons.map((p) => p.points) },
  );
  if (matches.length !== 1) return;
  const actual = matches[0].points;
  run.expect(
    `${label}: arrowhead polygon matches tip and direction`,
    matches[0].close === true && actual.length === 3 && actual.every((pt, i) => ptEq(pt, expected[i])),
    { actual, expected },
  );
}

function expectStubGeometry(run, paint, { stubId, localCardId, outbound, label }) {
  const chipEl = run.byId(stubId);
  run.expect(`${label}: stub chip height >= 24`, Boolean(chipEl) && nodeOf(chipEl).styles.h >= 24, chipEl ? nodeOf(chipEl).styles : null);
  const chip = stubChip(run, stubId);
  const local = cardRect(run, localCardId);
  const localRight = [local.x + local.w, local.y + local.h / 2];
  const sps = strokeSubpaths(paint).filter((sp) => sp.dash !== null && ptEq(sp.start, localRight) && ptEq(subpathEnd(sp), [chip.x, chip.y]));
  run.expect(
    `${label}: one dashed stub curve from ${localCardId} to chip ${stubId}`,
    sps.length === 1,
    { count: sps.length, expectedStart: localRight, expectedEnd: [chip.x, chip.y], subpaths: strokeSubpaths(paint).map((sp) => ({ start: sp.start, end: subpathEnd(sp), dash: sp.dash })) },
  );
  if (sps.length !== 1) return;
  const sp = sps[0];
  run.expect(`${label}: stub dash pattern is [4,3]`, JSON.stringify(sp.dash) === JSON.stringify([4, 3]), sp.dash);
  run.expect(`${label}: stub curve is one cubic`, sp.ops.length === 1 && sp.ops[0][0] === "cubic", sp.ops);
  if (sp.ops.length !== 1 || sp.ops[0][0] !== "cubic") return;
  const op = sp.ops[0];
  const end = [op[1], op[2]], c1 = [op[3], op[4]], c2 = [op[5], op[6]];
  run.expect(`${label}: stub cubic ends at its chip center`, ptEq(end, [chip.x, chip.y]), { end, chip });
  const tip = outbound ? end : sp.start;
  const from = outbound ? c2 : c1;
  expectPolygonTriangle(
    run,
    fillPolygons(paint),
    tip,
    arrowheadTriangle(tip, from),
    `${label} (${outbound ? "outbound" : "inbound"})`,
  );
}

function expectParentCurveGeometry(run, paint, { parentCardId, childCardId, label }) {
  const a = cardRect(run, parentCardId);
  const b = cardRect(run, childCardId);
  const start = [a.x + a.w / 2, a.y + a.h];
  const end = [b.x + b.w / 2, b.y];
  const matches = strokeSubpaths(paint).filter((sp) => sp.dash === null && sp.ops.length === 1 && sp.ops[0][0] === "cubic" && ptEq(sp.start, start) && ptEq(subpathEnd(sp), end));
  run.expect(
    `${label}: one solid parent curve from ${parentCardId} bottom center to ${childCardId} top center`,
    matches.length === 1,
    { expectedStart: start, expectedEnd: end, subpaths: strokeSubpaths(paint).map((sp) => ({ start: sp.start, end: subpathEnd(sp), dash: sp.dash, ops: sp.ops })) },
  );
  if (matches.length !== 1) return;
  const sp = matches[0];
  run.expect(`${label}: parent stroke width is 1.25`, numEq(sp.width, 1.25), sp.width);
  const op = sp.ops[0];
  const c1 = [op[3], op[4]], c2 = [op[5], op[6]];
  const k = Math.max(16, Math.abs(end[1] - start[1]) / 2);
  const expectedC1 = [start[0], start[1] + k];
  const expectedC2 = [end[0], end[1] - k];
  run.expect(
    `${label}: parent cubic control points match the curve`,
    ptEq(c1, expectedC1) && ptEq(c2, expectedC2),
    { actual: { c1, c2 }, expected: { c1: expectedC1, c2: expectedC2 } },
  );
  expectPolygonTriangle(run, fillPolygons(paint), end, arrowheadTriangle(end, c2), label);
}

function expectWrappedFanGeometry(run, paint, { parentCardId, childCardIds, label }) {
  const parent = cardRect(run, parentCardId);
  const start = [parent.x + parent.w / 2, parent.y + parent.h];
  const bendY = start[1] + 18;
  const lineSubpaths = strokeSubpaths(paint).filter((sp) => sp.dash === null && sp.ops.some((op) => op[0] === "line"));
  run.expect(
    `${label}: one wrapped elbow per child`,
    lineSubpaths.length === childCardIds.length,
    { actual: lineSubpaths.length, expected: childCardIds.length, subpaths: lineSubpaths.map((sp) => ({ start: sp.start, end: subpathEnd(sp), ops: sp.ops })) },
  );
  const rows = [];
  for (const id of childCardIds) {
    const b = cardRect(run, id);
    const end = [b.x, b.y + b.h / 2];
    const matches = lineSubpaths.filter((sp) => ptEq(sp.start, start) && ptEq(subpathEnd(sp), end));
    run.expect(
      `${label}: wrapped elbow for ${id} starts at parent bottom center and ends at child left center`,
      matches.length === 1,
      { id, expectedStart: start, expectedEnd: end },
    );
    if (matches.length !== 1) continue;
    const sp = matches[0];
    run.expect(`${label}: wrapped elbow for ${id} has no dash`, sp.dash === null, sp.dash);
    run.expect(`${label}: wrapped elbow stroke for ${id} width is 1.25`, numEq(sp.width, 1.25), sp.width);
    const trunk = end[0] - 14;
    const expectedOps = [
      ["line", start[0], bendY],
      ["line", trunk, bendY],
      ["line", trunk, end[1]],
      ["line", end[0], end[1]],
    ];
    run.expect(
      `${label}: wrapped elbow for ${id} has exact down/over/down/right coordinates`,
      sp.ops.length === 4 && sp.ops.every((op, i) => op[0] === "line" && numEq(op[1], expectedOps[i][1]) && numEq(op[2], expectedOps[i][2])),
      { id, actual: sp.ops, expected: expectedOps },
    );
    rows.push({ id, trunk, childX: b.x, start, end });
  }
  const polygons = fillPolygons(paint);
  run.expect(
    `${label}: one wrapped arrowhead polygon per child`,
    polygons.length === childCardIds.length,
    { actual: polygons.length, expected: childCardIds.length },
  );
  for (const id of childCardIds) {
    const b = cardRect(run, id);
    const tip = [b.x, b.y + b.h / 2];
    const expected = [[tip[0], tip[1]], [tip[0] - 6, tip[1] - 3], [tip[0] - 6, tip[1] + 3]];
    const matches = polygons.filter((p) => ptEq(p.points[0], tip));
    run.expect(
      `${label}: wrapped arrowhead for ${id} is a closed left-pointing triangle`,
      matches.length === 1 && matches[0].close === true && matches[0].points.length === 3 && matches[0].points.every((pt, i) => ptEq(pt, expected[i])),
      { id, actual: matches.map((p) => p.points), expected },
    );
  }
  return rows;
}

export async function dossier(run) {
  const { overview, dossierFields, remoteUnplaced, denseFan, crossSpace, messages } = await import("../fixtures.mjs");
  await run.startFresh(overview());
  await run.resize(1200, 800);

  await run.step("clicking a card opens its dossier in place", async () => {
    await run.clickCard("card-t1");
    expectNoRunsOrClose(run, "opening a card");
    run.expect("open card for t1", run.isOpen("t1"));
    run.expect("working state", run.hasText("W O R K I N G"));
    const t1OpenText = normText(run.byId("card-dossier-t1"));
    run.expect("agent line has model and effort", t1OpenText.includes("M O D E L opus") && t1OpenText.includes("E F F O R T high"), t1OpenText);
    run.expect("task from argv", run.hasText("Implement the verification skill carefully"));
    run.expect("cwd tilde-shortened", run.hasText("~/app"));
    run.expect("child link present", Boolean(run.byId("go-t1-t2")));
    run.expect("focus button", Boolean(run.byId("act-focus-t1")));
    run.expect("peek button", Boolean(run.byId("act-peek-t1")));
    run.expect("pin button for a pane agent", Boolean(run.byId("act-pin-t1")));
    run.expect("unpinned pin button says pin ⇧p", plainText(textOf(run.byId("act-pin-t1"))) === "PIN⇧P", textOf(run.byId("act-pin-t1")));
    run.expect("fold button for an agent with children", Boolean(run.byId("act-fold-t1")));
    run.expect("no keep button for a pane agent", !run.byId("act-keep-t1"));
    run.expect("dossier header closes it back", Boolean(run.byId("open-head-t1")));
    run.expect("enabled dossier controls have click handlers",
      hasClickHandler(run, "open-head-t1")
      && hasClickHandler(run, "go-t1-t2")
      && hasClickHandler(run, "act-focus-t1")
      && hasClickHandler(run, "act-peek-t1")
      && hasClickHandler(run, "act-pin-t1")
      && hasClickHandler(run, "act-fold-t1"),
      ["open-head-t1", "go-t1-t2", "act-focus-t1", "act-peek-t1", "act-pin-t1", "act-fold-t1"].map((id) => [id, hasClickHandler(run, id)]));
  });

  await run.step("dossier header closes the card without closing Fleet and reopens", async () => {
    await run.click("open-head-t1");
    expectNoRunsOrClose(run, "header close");
    run.expect("dossier closed", !run.isOpen("t1"));
    await run.clickCard("card-t1");
    run.expect("dossier reopened", run.isOpen("t1"));
    expectNoRunsOrClose(run, "reopening a card");
  });

  await run.step("Esc ladder clears selection with no close, then closes Fleet once with overlay fleet", async () => {
    await run.key("escape");
    const firstEsc = expectNoRunsOrClose(run, "first Esc");
    run.expect("first Esc cleared selection", !run.isOpen("t1"));
    run.expect("first Esc delta records zero closeOverlay", firstEsc.closed.length === 0, firstEsc.closed);
    const closedTile = run.byId("card-t1");
    run.expect("after Esc closed card-t1 returns to button role with aria_selected false",
      Boolean(closedTile) && callArgs(nodeOf(closedTile), "role").some((a) => a[0] === "button")
        && !callArgs(nodeOf(closedTile), "role").some((a) => a[0] === "group")
        && callArgs(nodeOf(closedTile), "aria_selected").some((a) => a[0] === false),
      closedTile ? nodeOf(closedTile).calls : null);
    run.expect("closed card-t1 exposes a click activation handler for the keyboard/AT path",
      Boolean(closedTile) && Boolean(findHandler(closedTile, "click")),
      closedTile ? nodeOf(closedTile).handlers.map((h) => h.event) : null);
    const staleControls = ["open-head-t1", "open-close-t1", "act-focus-t1", "act-peek-t1", "act-pin-t1", "act-fold-t1"].map((id) => {
      const el = run.byId(id);
      if (!el) return { id, present: false };
      const n = nodeOf(el);
      return {
        id,
        present: true,
        opacity: run.byId("card-dossier-t1")?.__node().styles.opacity ?? null,
        role: callArgs(n, "role").at(-1)?.[0] ?? null,
        label: callArgs(n, "accessibility_label").at(-1)?.[0] ?? null,
        tab: callArgs(n, "tab_stop").some((a) => a[0] === true),
        click: Boolean(findHandler(el, "click")),
        disabled: callArgs(n, "disabled").at(-1)?.[0] ?? null,
      };
    });
    run.expect("after Esc the opacity-0 dossier leaves no stale enabled button semantics/labels/tab stops/handlers",
      staleControls.every((c) => !c.present || (c.opacity === 0 && c.role !== "button" && c.label === null && !c.tab && !c.click && c.disabled === true)),
      staleControls);
    await run.key("escape");
    const secondEsc = expectCloseOnceFleet(run, "second Esc");
    run.expect("second Esc dispatches no host runs", secondEsc.runs.length === 0, secondEsc.runs);
    await run.startFresh(overview());
    await run.resize(1200, 800);
    run.expect("Fleet reopened after Esc close", Boolean(run.byId("fleet")) && !run.isOpen("t1"));
  });

  await run.step("child link and parent backlink navigate, and keep updates post-keep pane state", async () => {
    await run.clickCard("card-t1");
    run.expect("lead dossier open", run.isOpen("t1"));
    await run.click("go-t1-t2");
    expectNoRunsOrClose(run, "child link");
    run.expect("child dossier open", run.isOpen("t2"));
    run.expect("parent field names t1 and its working state", run.hasText("t1 Claude Code working"));
    run.expect("parent backlink present", Boolean(run.byId("go-t2-t1")));
    run.expect("parent backlink has click handler", hasClickHandler(run, "go-t2-t1"));
    await run.click("go-t2-t1");
    expectNoRunsOrClose(run, "parent backlink");
    run.expect("parent backlink opens parent dossier", run.isOpen("t1") && !run.isOpen("t2"));
    await run.click("go-t1-t2");
    expectNoRunsOrClose(run, "return to child");
    run.expect("child dossier open again", run.isOpen("t2"));
    run.expect("headless dossier shows headless session", normText(run.byId("card-dossier-t2")).includes("headless"), normText(run.byId("card-dossier-t2")));
    run.expect("keep button for headless agent", Boolean(run.byId("act-keep-t2")));
    run.expect("no pin button for headless agent", !run.byId("act-pin-t2"));
    run.expect("keep control has click handler", hasClickHandler(run, "act-keep-t2"));
    await run.click("act-keep-t2");
    expectExactRuns(run, "keep", [{ cmd: "terminal.keep", args: { terminal: "t2" } }]);

    const keepIndex = run.current.actions.length;
    await run.act("hostApplyKeepPane", { terminal: "t2" }, async () => {
      run.host.agents.push({ address: "t2", space: "s1", tab: "tab1", pane: "p2" });
      await run.render();
    });
    const applied = run.current.actions[keepIndex].delta;
    run.expect("host applying keep changes fixture agents only",
      Boolean(applied.fixtureChanges.agents)
      && applied.fixtureChanges.agents.before.length === 2
      && applied.fixtureChanges.agents.after.length === 3
      && applied.runs.length === 0
      && applied.closed.length === 0,
      { fixtureChanges: Object.keys(applied.fixtureChanges), runs: applied.runs, closed: applied.closed, agents: applied.fixtureChanges.agents });
    run.expect("kept agent dossier stays open", run.isOpen("t2"));
    run.expect("post-keep dossier has no keep button", !run.byId("act-keep-t2"));
    run.expect("post-keep dossier gains pin button with click handler", Boolean(run.byId("act-pin-t2")) && hasClickHandler(run, "act-pin-t2"));
    run.expect("post-keep dossier shows pane session and task flags without headless",
      normText(run.byId("card-dossier-t2")).includes("S E S S I O N pane")
      && normText(run.byId("card-dossier-t2")).includes("TASK SENT")
      && !normText(run.byId("card-dossier-t2")).includes("headless"),
      normText(run.byId("card-dossier-t2")));
    run.expect("post-keep header has no headless count", !run.hasText("H E A D L E S S") && run.hasText("03 L I V E"), run.textNorm().slice(0, 240));
  });

  await run.step("peek and pin dispatch exact host commands without closing Fleet", async () => {
    await run.clickCard("card-t1");
    run.expect("lead dossier open for peek and pin", run.isOpen("t1"));
    await run.click("act-peek-t1");
    expectExactRuns(run, "peek", [{ cmd: "terminal.peek", args: { terminal: "t1" } }]);
    await run.click("act-pin-t1");
    expectExactRuns(run, "pin", [{ cmd: "terminal.pin", args: { terminal: "t1", pinned: true } }]);
    await run.key("p", { shift: true });
    expectExactRuns(run, "Shift-P pin", [{ cmd: "terminal.pin", args: { terminal: "t1", pinned: true } }]);
    run.expect("Shift-P keeps the dossier open", run.isOpen("t1"));
  });

  await run.step("focus dispatches exactly one agent.focus and one new Fleet close, then reopens", async () => {
    run.expect("lead dossier open for focus", run.isOpen("t1"));
    run.expect("focus control has click handler", hasClickHandler(run, "act-focus-t1"));
    await run.click("act-focus-t1");
    const focus = expectExactRuns(run, "focus", [{ cmd: "agent.focus", args: { terminal: "t1" } }], { noClose: false });
    const focusClose = expectCloseOnceFleet(run, "focus");
    run.expect("focus delta has one new close (not a repeated cumulative count)",
      focus.reset === false && focus.closed.length === 1 && focusClose.closedIds.length === 1,
      { reset: focus.reset, closed: focus.closed, closedIds: focus.closedIds });
    await run.startFresh(overview());
    await run.resize(1200, 800);
    run.expect("Fleet reopened after focus close", Boolean(run.byId("fleet")) && !run.isOpen("t1"));
  });

  await run.step("a pinned agent shows unpin and dispatches terminal.pin with pinned false", async () => {
    const pinIndex = run.current.actions.length;
    await run.act("hostPinState", { terminal: "t1", pinned: true }, async () => {
      const agent = run.host.agents.find((a) => a.address === "t1");
      if (!agent) throw new Error("fixture missing t1 agent");
      agent.pinned = true;
      await run.render();
    });
    const pinned = run.current.actions[pinIndex].delta;
    run.expect("host pinned flag change is recorded in fixture agents",
      Boolean(pinned.fixtureChanges.agents) && pinned.runs.length === 0 && pinned.closed.length === 0,
      { fixtureChanges: Object.keys(pinned.fixtureChanges), runs: pinned.runs, closed: pinned.closed });
    await run.clickCard("card-t1");
    run.expect("pinned dossier open", run.isOpen("t1"));
    run.expect("dossier flags include PINNED", run.hasText("PINNED"));
    const pinBtn = run.byId("act-pin-t1");
    run.expect("pinned action button says unpin ⇧p", Boolean(pinBtn) && plainText(textOf(pinBtn)) === "UNPIN⇧P", pinBtn ? textOf(pinBtn) : null);
    await run.click("act-pin-t1");
    expectExactRuns(run, "unpin", [{ cmd: "terminal.pin", args: { terminal: "t1", pinned: false } }]);
    await run.key("p", { shift: true });
    expectExactRuns(run, "Shift-P unpin", [{ cmd: "terminal.pin", args: { terminal: "t1", pinned: false } }]);
    run.expect("Shift-P unpin keeps the dossier open", run.isOpen("t1"));
  });

  await run.step("fold writes storage and persists across a cold reopen", async () => {
    await run.startFresh(overview());
    await run.resize(1200, 800);
    await run.clickCard("card-t1");
    run.expect("fold control has click handler", hasClickHandler(run, "act-fold-t1"));
    await run.click("act-fold-t1");
    const fold = expectNoRunsOrClose(run, "fold");
    const foldAfter = typeof fold.storageChanges.folded?.after === "string" ? JSON.parse(fold.storageChanges.folded.after) : null;
    run.expect("fold action changes folded storage", Array.isArray(foldAfter) && foldAfter.includes("t1"), fold.storageChanges);
    const stored = run.storageData;
    run.expect("folded t1 written to storage", stored.folded?.includes("t1"), stored.folded);
    run.expect("child card hidden while folded", !run.byId("card-t2"));
    await run.coldReopen();
    const reopened = lastAction(run).delta;
    run.expect("cold reopen replaced host logs", reopened.reset === true, reopened.reset);
    await run.resize(1200, 800);
    run.expect("still folded after cold reopen", !run.byId("card-t2"));
    run.expect("fold persisted marker on parent card", run.hasText("+1"));
    run.expect("storage still holds folded t1 after cold reopen", storedArray(run, "folded")?.includes("t1"), run.storageData.folded);
  });

  // Deliberately carries folded t1 storage from the previous fold step and its cold reopen (no fresh start);
  // the precondition assertion below checks that carried folded state before unfolding.
  await run.step("unfold restores the child, clears stored folded and persists across a cold reopen", async () => {
    run.expect("precondition: folded t1 hides child after cold reopen", !run.byId("card-t2") && storedArray(run, "folded")?.includes("t1"), run.storageData.folded);
    await run.clickCard("card-t1");
    const before = run.byId("act-fold-t1");
    run.expect("fold control says unfold for folded t1", Boolean(before) && plainText(textOf(before)) === "UNFOLD␣", before ? textOf(before) : null);
    await run.click("act-fold-t1");
    const unfold = expectNoRunsOrClose(run, "unfold");
    const after = typeof unfold.storageChanges.folded?.after === "string" ? JSON.parse(unfold.storageChanges.folded.after) : null;
    run.expect("unfold clears folded storage delta", Array.isArray(after) && !after.includes("t1"), { after, storageChanges: unfold.storageChanges });
    run.expect("storageData folded no longer includes t1", !(storedArray(run, "folded") ?? []).includes("t1"), run.storageData.folded);
    run.expect("child card visible after unfold", Boolean(run.byId("card-t2")));
    const afterBtn = run.byId("act-fold-t1");
    run.expect("fold control says fold again after unfold", Boolean(afterBtn) && plainText(textOf(afterBtn)) === "FOLD␣", afterBtn ? textOf(afterBtn) : null);
    await run.coldReopen();
    await run.resize(1200, 800);
    run.expect("cold reopen keeps the agent unfolded", Boolean(run.byId("card-t2")));
    run.expect("cold reopen keeps folded storage without t1", !(storedArray(run, "folded") ?? []).includes("t1"), run.storageData.folded);
  });

  // Clear carried folded storage so this independent fresh-start step begins empty; startFresh clears again.
  run.storage.api.clear();
  await run.step("dossier shows progress, permission mode, permission tag and ended details", async () => {
    await run.startFresh(dossierFields());
    await run.resize(1200, 800);
    await run.clickCard("card-t1");
    run.expect("progress fixture dossier open", run.isOpen("t1"));
    const t1Text = normText(run.byId("card-dossier-t1"));
    const meter63 = `${"⣿".repeat(8)}${"⣀".repeat(4)}`;
    run.expect("progress field label shown", t1Text.includes("P R O G R E S S"), t1Text);
    run.expect("progress meter and percentage shown", t1Text.includes(meter63) && t1Text.includes("63%"), { meter63, text: t1Text });
    run.expect("agent line shows permission mode", t1Text.includes("M O D E L opus") && t1Text.includes("E F F O R T high") && t1Text.includes("P E R M I S S I O N acceptEdits"), t1Text);
    await run.click("go-t1-t2");
    expectNoRunsOrClose(run, "child link for permission tag");
    const t2Text = normText(run.byId("card-dossier-t2"));
    run.expect("blocked permission child shows permission reason", t2Text.includes("permission"), t2Text);
    const alertT2 = normText(run.byId("open-alert-t2"));
    const headT2 = normText(run.byId("open-head-t2"));
    run.expect("blocked alert row does not repeat the header state word when a reason is present", alertT2.includes("permission") && !alertT2.includes("B L O C K E D") && headT2.includes("B L O C K E D"), { alertT2, headT2 });
    await run.click("open-head-t2");
    await run.key("f");
    run.expect("f shows finished t4 card", Boolean(run.byId("card-t4")));
    await run.clickCard("card-t4");
    const t4Text = normText(run.byId("card-dossier-t4"));
    run.expect("ended dossier shows ended state and killed reason", t4Text.includes("E N D E D") && t4Text.includes("killed · exit 137"), t4Text);
    run.expect("ended dossier shows reason and exit code", t4Text.includes("killed · exit 137"), t4Text);
    run.expect("ended dossier disables focus/peek and omits keep/pin",
      !hasClickHandler(run, "act-focus-t4")
      && !hasClickHandler(run, "act-peek-t4")
      && !run.byId("act-keep-t4")
      && !run.byId("act-pin-t4"),
      { focus: hasClickHandler(run, "act-focus-t4"), peek: hasClickHandler(run, "act-peek-t4"), keep: Boolean(run.byId("act-keep-t4")), pin: Boolean(run.byId("act-pin-t4")) });
    run.expect("ended focus/peek controls expose disabled button semantics without tab stops",
      ["act-focus-t4", "act-peek-t4"].every((id) => {
        const b = run.byId(id);
        const calls = b ? b.__node().calls : [];
        return Boolean(b) && calls.some((c) => c[0] === "disabled" && c[1] === true)
          && calls.some((c) => c[0] === "role" && c[1] === "button")
          && calls.some((c) => c[0] === "accessibility_label") && !calls.some((c) => c[0] === "tab_stop");
      }),
      ["act-focus-t4", "act-peek-t4"].map((id) => ({ id, calls: run.byId(id)?.__node().calls ?? null })));
    run.expect("disabled ended actions explain why with a tooltip and drop active shortcut glyphs",
      ["act-focus-t4", "act-peek-t4"].every((id) => {
        const b = run.byId(id);
        if (!b) return false;
        const text = plainText(textOf(b));
        const label = (callArgs(b.__node(), "accessibility_label")[0]?.[0] ?? "");
        return b.__node().tooltip === "agent ended (not live)" && !/[↵␣⇧]/.test(text) && !/[↵␣⇧]/.test(label)
          && (id === "act-focus-t4" ? text === "FOCUS" : text === "PEEK");
      }),
      ["act-focus-t4", "act-peek-t4"].map((id) => ({ id, text: run.byId(id) ? plainText(textOf(run.byId(id))) : null, tip: run.byId(id)?.__node().tooltip ?? null, calls: run.byId(id)?.__node().calls ?? null })));
  });

  // Clear carried finished storage so this independent fresh-start step begins empty; startFresh clears again.
  run.storage.api.clear();
  await run.step("remote/unplaced topology shows qualified ids, exact membership/counts and inbound/outbound stub geometry", async () => {
    await run.startFresh(remoteUnplaced());
    await run.resize(1400, 900);
    run.expect("overview shows local and remote space and unplaced areas",
      Boolean(run.byId("area-space:s1"))
      && Boolean(run.byId("area-space:s2"))
      && Boolean(run.byId("area-space:?:"))
      && Boolean(run.byId("area-space:pi/s9"))
      && Boolean(run.byId("area-space:?:pi")),
      {
        s1: Boolean(run.byId("area-space:s1")),
        s2: Boolean(run.byId("area-space:s2")),
        localUnplaced: Boolean(run.byId("area-space:?:")),
        remoteSpace: Boolean(run.byId("area-space:pi/s9")),
        remoteUnplaced: Boolean(run.byId("area-space:?:pi")),
      });
    expectVisibleCards(run, ["card-pi/t5", "card-pi/t7", "card-pi/t8", "card-t1", "card-t3", "card-t5"], "remote/unplaced overview");
    run.expect("header counts six live, one blocked, two working, three headless",
      run.hasText("06 L I V E")
      && run.hasText("1 needs input · 0 errors") && !run.hasText("01 B L O C K E D")
      && run.hasText("02 W O R K I N G")
      && run.hasText("03 H E A D L E S S"),
      run.textNorm().slice(0, 260));
    run.expect("local web area label shows exact count and branch", normText(run.byId("area-space:s1")) === "W E B 1 main", normText(run.byId("area-space:s1")));
    run.expect("docs area label shows exact count and branch", normText(run.byId("area-space:s2")) === "D O C S 1 docs", normText(run.byId("area-space:s2")));
    run.expect("local unplaced area label shows exact count", normText(run.byId("area-space:?:")) === "U N P L A C E D 1", normText(run.byId("area-space:?:")));
    run.expect("remote box area label shows pi prefix, count, blocked and branch", normText(run.byId("area-space:pi/s9")) === "P I · B O X 2 1 remote-main", normText(run.byId("area-space:pi/s9")));
    run.expect("remote unplaced area label shows pi prefix and count", normText(run.byId("area-space:?:pi")) === "P I · U N P L A C E D 1", normText(run.byId("area-space:?:pi")));

    await run.resize(640, 360);
    run.expect("small window scopes and shows the rail", Boolean(run.byId("fleet-rail")) && !run.byId("area-space:s1"));
    expectRailRow(run, "space:pi/s9", { selected: true, name: "pi · box", count: "2", blocked: "1", branch: "remote-main", tooltip: "pi · box / remote-main", a11yLabel: "space pi · box, 2 agents, 1 needs input · 0 errors" }, "auto scope chooses blocked remote box");
    expectVisibleCards(run, ["card-pi/t7", "card-pi/t8"], "auto scope remote box membership");

    await run.click("rail-space:s1");
    expectNoRunsOrClose(run, "rail click web");
    expectRailRow(run, "space:s1", { selected: true, name: "web", count: "1", branch: "main", tooltip: "web / main", a11yLabel: "space web, 1 agent" }, "web rail selection");
    expectRailRow(run, "space:pi/s9", { selected: false, name: "pi · box", count: "2", blocked: "1", branch: "remote-main", tooltip: "pi · box / remote-main", a11yLabel: "space pi · box, 2 agents, 1 needs input · 0 errors" }, "web rail selection (remote box unselected)");
    expectVisibleCards(run, ["card-t1"], "web membership");
    const outStub = run.byId("stub-t1-t3");
    const inStub = run.byId("stub-t1-pi/t7");
    run.expect("web has outbound stub t1->t3 and inbound remote stub pi/t7->t1", Boolean(outStub) && Boolean(inStub), { out: Boolean(outStub), inbound: Boolean(inStub) });
    run.expect("outbound stub tooltip names t1->t3 and message", outStub?.__node().tooltip === "t1 → t3 · 1 · last: Local handoff", outStub?.__node().tooltip ?? null);
    run.expect("outbound stub chip shows far id, docs space and count", normText(outStub).includes("t3") && normText(outStub).includes("D O C S") && normText(outStub).includes("×1"), normText(outStub));
    run.expect("inbound stub tooltip names qualified pi/t7->t1 and message", inStub?.__node().tooltip === "pi/t7 → t1 · 1 · last: Remote hello", inStub?.__node().tooltip ?? null);
    run.expect("inbound stub chip shows qualified far id, remote box space and count", normText(inStub).includes("pi/t7") && normText(inStub).includes("P I · B O X") && normText(inStub).includes("×1"), normText(inStub));
    const webPaint = currentPaint(run, "web stubs");
    const webDashed = strokeSubpaths(webPaint).filter((sp) => sp.dash !== null);
    run.expect("web has exactly two dashed stub curves", webDashed.length === 2, webDashed.map((sp) => ({ start: sp.start, end: subpathEnd(sp), dash: sp.dash })));
    expectStubGeometry(run, webPaint, { stubId: "stub-t1-t3", localCardId: "card-t1", outbound: true, label: "web outbound stub" });
    expectStubGeometry(run, webPaint, { stubId: "stub-t1-pi/t7", localCardId: "card-t1", outbound: false, label: "web inbound stub" });

    await run.click("rail-space:s2");
    expectRailRow(run, "space:s2", { selected: true, name: "docs", count: "1", branch: "docs" }, "docs rail selection");
    expectVisibleCards(run, ["card-t3"], "docs membership");
    const docsStub = run.byId("stub-t3-t1");
    run.expect("docs has inbound stub t3<-t1", Boolean(docsStub) && docsStub.__node().tooltip === "t1 → t3 · 1 · last: Local handoff", docsStub?.__node().tooltip ?? null);
    const docsPaint = currentPaint(run, "docs stub");
    run.expect("docs has exactly one dashed stub curve", strokeSubpaths(docsPaint).filter((sp) => sp.dash !== null).length === 1, strokeSubpaths(docsPaint).map((sp) => ({ start: sp.start, end: subpathEnd(sp), dash: sp.dash })));
    expectStubGeometry(run, docsPaint, { stubId: "stub-t3-t1", localCardId: "card-t3", outbound: false, label: "docs inbound stub" });

    await run.click("rail-space:?:");
    expectRailRow(run, "space:?:", { selected: true, name: "unplaced", count: "1" }, "local unplaced rail selection");
    expectVisibleCards(run, ["card-t5"], "local unplaced membership");
    run.expect("local unplaced space has no stubs", idsWithPrefix(run, "stub-").length === 0 && strokeSubpaths(currentPaint(run, "local unplaced")).every((sp) => sp.dash === null), idsWithPrefix(run, "stub-"));

    await run.click("rail-space:pi/s9");
    expectRailRow(run, "space:pi/s9", { selected: true, name: "pi · box", count: "2", blocked: "1", branch: "remote-main", tooltip: "pi · box / remote-main", a11yLabel: "space pi · box, 2 agents, 1 needs input · 0 errors" }, "remote box rail selection");
    run.expect("rail row text orders name -> total count -> blocked -> branch", normText(run.byId("rail-space:pi/s9")) === "pi · box 2 1 remote-main", normText(run.byId("rail-space:pi/s9")));
    expectVisibleCards(run, ["card-pi/t7", "card-pi/t8"], "remote box membership");
    const remoteIn = run.byId("stub-pi/t7-pi/t5");
    const remoteBoxOut = run.byId("stub-pi/t7-t1");
    run.expect("remote box has inbound qualified stub pi/t5->pi/t7", Boolean(remoteIn) && remoteIn.__node().tooltip === "pi/t5 → pi/t7 · 1 · last: From unplaced", remoteIn?.__node().tooltip ?? null);
    run.expect("remote box has outbound qualified stub pi/t7->t1", Boolean(remoteBoxOut) && remoteBoxOut.__node().tooltip === "pi/t7 → t1 · 1 · last: Remote hello", remoteBoxOut?.__node().tooltip ?? null);
    run.expect("remote inbound chip shows qualified far id, remote unplaced label and count",
      normText(remoteIn).includes("pi/t5") && normText(remoteIn).includes("P I · U N P L A C E D") && normText(remoteIn).includes("×1"),
      normText(remoteIn));
    run.expect("remote outbound chip shows far t1, web label and count",
      normText(remoteBoxOut).includes("t1") && normText(remoteBoxOut).includes("W E B") && normText(remoteBoxOut).includes("×1"),
      normText(remoteBoxOut));
    const boxPaint = currentPaint(run, "remote box geometry");
    expectParentCurveGeometry(run, boxPaint, { parentCardId: "card-pi/t7", childCardId: "card-pi/t8", label: "remote parent arrow" });
    const boxDashed = strokeSubpaths(boxPaint).filter((sp) => sp.dash !== null);
    run.expect("remote box has exactly two dashed stub curves", boxDashed.length === 2, boxDashed.map((sp) => ({ start: sp.start, end: subpathEnd(sp), dash: sp.dash })));
    expectStubGeometry(run, boxPaint, { stubId: "stub-pi/t7-pi/t5", localCardId: "card-pi/t7", outbound: false, label: "remote box inbound stub" });
    expectStubGeometry(run, boxPaint, { stubId: "stub-pi/t7-t1", localCardId: "card-pi/t7", outbound: true, label: "remote box outbound stub" });

    await run.clickCard("card-pi/t8");
    expectNoRunsOrClose(run, "open remote child dossier");
    run.expect("qualified child dossier open-pi/t8", run.isOpen("pi/t8"));
    run.expect("qualified parent backlink id is go-pi/t8-pi/t7", Boolean(run.byId("go-pi/t8-pi/t7")) && hasClickHandler(run, "go-pi/t8-pi/t7"));
    run.expect("qualified parent field names pi/t7 and its working state", run.hasText("pi/t7 Claude Code working"));
    await run.click("go-pi/t8-pi/t7");
    expectNoRunsOrClose(run, "qualified parent backlink");
    run.expect("qualified parent link opens open-pi/t7", run.isOpen("pi/t7") && !run.isOpen("pi/t8"));
    run.expect("qualified child link id is go-pi/t7-pi/t8", Boolean(run.byId("go-pi/t7-pi/t8")) && hasClickHandler(run, "go-pi/t7-pi/t8"));

    await run.click("rail-space:?:pi");
    expectRailRow(run, "space:?:pi", { selected: true, name: "pi · unplaced", count: "1", a11yLabel: "space pi · unplaced, 1 agent" }, "remote unplaced rail selection");
    expectVisibleCards(run, ["card-pi/t5"], "remote unplaced membership");
    const remoteOut = run.byId("stub-pi/t5-pi/t7");
    run.expect("remote unplaced has outbound qualified stub pi/t5->pi/t7", Boolean(remoteOut) && remoteOut.__node().tooltip === "pi/t5 → pi/t7 · 1 · last: From unplaced", remoteOut?.__node().tooltip ?? null);
    const remoteOutPaint = currentPaint(run, "remote unplaced stub");
    run.expect("remote unplaced has exactly one dashed stub curve", strokeSubpaths(remoteOutPaint).filter((sp) => sp.dash !== null).length === 1, strokeSubpaths(remoteOutPaint).map((sp) => ({ start: sp.start, end: subpathEnd(sp), dash: sp.dash })));
    expectStubGeometry(run, remoteOutPaint, { stubId: "stub-pi/t5-pi/t7", localCardId: "card-pi/t5", outbound: true, label: "remote unplaced outbound stub" });

    await run.click("rail-space:s1");
    expectVisibleCards(run, ["card-t1"], "web before remote stub jump");
    await run.click("stub-t1-pi/t7");
    expectNoRunsOrClose(run, "remote stub chip jump");
    run.expect("remote stub jump selects qualified far agent pi/t7", run.isOpen("pi/t7"));
    expectRailRow(run, "space:pi/s9", { selected: true, name: "pi · box", count: "2", blocked: "1", branch: "remote-main", tooltip: "pi · box / remote-main", a11yLabel: "space pi · box, 2 agents, 1 needs input · 0 errors" }, "after remote stub jump");
    expectVisibleCards(run, ["card-pi/t8"], "after remote stub jump (pi/t7 open, pi/t8 card)");
    run.expect("remote stub jump persists chosen space", run.storageData.space === JSON.stringify("space:pi/s9"), run.storageData.space);
  });

  // Clear carried log/space storage for the dossier close, keyboard pin, responsive and link steps.
  run.storage.api.clear();
  await run.step("visible close control, header double-click stop, roles, targets and truncation tooltips", async () => {
    const hasCall = (el, name, val) => Boolean(el) && nodeOf(el).calls.some((c) => c[0] === name && (val === undefined || c[1] === val));
    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    const close = run.byId("open-close-t1");
    run.expect("visible dossier close control open-close-t1 exists", Boolean(close) && close.__node().tooltip === "close dossier (esc)", close ? close.__node().tooltip : null);
    run.expect("close control shows the close icon and 24px target", Boolean(close) && close.__node().styles.w >= 24 && close.__node().styles.h >= 24 && Boolean(find(close, (_e, n) => n.calls.some((c) => c[0] === "src" && String(c[1]).includes("close.svg")))), close ? close.__node().styles : null);
    run.expect("close control exposes button role, label and tab stop", Boolean(close) && hasCall(close, "role", "button") && hasCall(close, "accessibility_label") && hasCall(close, "tab_stop", true), close ? close.__node().calls : null);
    const head = run.byId("open-head-t1");
    run.expect("open-head has left mouse_down stop, tooltip, button semantics, focus ring and tab stop", Boolean(head) && Boolean(findHandler(head, "mouse_down", "left")) && head.__node().tooltip === "close dossier (esc)" && hasCall(head, "role", "button") && hasCall(head, "accessibility_label") && hasCall(head, "tab_stop", true) && hasFocusCall(nodeOf(head)), head ? { tip: head.__node().tooltip, handlers: head.__node().handlers.map((h) => h.event), calls: head.__node().calls.map((c) => [String(c[0]), typeof c[1] === "function" ? "fn" : c[1]]) } : null);
    await run.mouseDown("open-head-t1", { clickCount: 2 });
    await run.mouseUp();
    expectNoRunsOrClose(run, "header double-click press/release");
    run.expect("header double-click does not focus or close Fleet", run.isOpen("t1") && run.fleet.sel === "t1", { sel: run.fleet.sel, open: run.isOpen("t1"), runs: lastAction(run).delta.runs, closed: lastAction(run).delta.closed });
    await run.click("open-close-t1");
    expectNoRunsOrClose(run, "close control");
    run.expect("close control closes only the dossier", !run.isOpen("t1") && run.fleet.sel === null, { sel: run.fleet.sel, open: run.isOpen("t1") });
    await run.clickCard("card-t1");
    const card = run.byId("card-t1");
    run.expect("selected open card is a non-button group with label, aria_selected, focus ring/tab stop and a drawable tile border width", Boolean(card) && hasCall(card, "role", "group") && !hasCall(card, "role", "button") && hasCall(card, "accessibility_label") && hasCall(card, "aria_selected", true) && hasCall(card, "tab_stop", true) && hasFocusCall(nodeOf(card)) && nodeOf(card).styles.border >= 1, card ? { styles: nodeOf(card).styles, calls: card.__node().calls.map((c) => [String(c[0]), typeof c[1] === "function" ? "fn" : c[1]]) } : null);
    const nested = nodesWithAncestors(run.root).filter(({ n }) => (callArgs(n, "role")[0]?.[0] === "button" || (n.handlers ?? []).some((h) => h.event === "click") || callArgs(n, "tab_stop")[0]?.[0] === true) && callArgs(n, "role")[0]?.[0] !== undefined)
      .filter(({ n, ancestors }) => ancestors.some((a) => callArgs(a, "role")[0]?.[0] === "button"));
    run.expect("no interactive control has a role=button ancestor", nested.length === 0, nested.map(({ n }) => n.id ?? (n.texts ?? []).join("")));
    const closeInsideHead = Boolean(find(run.byId("open-head-t1"), (_e, n) => n.id === "open-close-t1"));
    run.expect("open-close-t1 is a sibling outside open-head-t1 so the header button owns no nested close button", Boolean(run.byId("open-close-t1")) && !closeInsideHead, { closeInsideHead });
    const siblingCard = run.byId("card-t2");
    const sibNode = siblingCard ? nodeOf(siblingCard) : null;
    run.expect("unselected card exposes button role, aria_selected false, focus ring, tab stop and a declared border width",
      Boolean(siblingCard) && hasCall(siblingCard, "role", "button") && hasCall(siblingCard, "accessibility_label") && hasCall(siblingCard, "aria_selected", false)
        && hasCall(siblingCard, "tab_stop", true) && hasFocusCall(sibNode) && sibNode.styles.border >= 1,
      siblingCard ? { styles: sibNode.styles, calls: sibNode.calls.map((c) => [String(c[0]), typeof c[1] === "function" ? "fn" : c[1]]) } : null);
    const sibSummary = run.byId("card-summary-t2")?.__node().styles;
    run.expect("card summary is inset inside the tile border so the focused tile ring is not covered by the opaque summary",
      Boolean(sibSummary) && sibSummary.left >= 1 && sibSummary.top >= 1 && sibSummary.w <= sibNode.styles.w - 2 && sibSummary.h <= sibNode.styles.h - 2,
      { summary: sibSummary, tile: sibNode.styles });
    const go = run.byId("go-t1-t2");
    run.expect("dossier link has role/label/tab and min height 24", hasCall(go, "role", "button") && hasCall(go, "accessibility_label") && hasCall(go, "tab_stop", true) && nodeOf(go).styles.min_h >= 24, go ? { styles: nodeOf(go).styles, calls: go.__node().calls } : null);
    for (const id of ["act-focus-t1", "act-peek-t1", "act-pin-t1", "act-fold-t1"]) {
      const el = run.byId(id);
      run.expect(`${id} height is at least 24`, Boolean(el) && nodeOf(el).styles.h >= 24 && nodeOf(el).styles.min_h >= 24, el ? nodeOf(el).styles : null);
      run.expect(`${id} exposes button role, accessible label and tab stop`, Boolean(el) && hasCall(el, "role", "button") && hasCall(el, "accessibility_label") && hasCall(el, "tab_stop", true), el ? el.__node().calls : null);
    }

    const longName = "Very Long Agent Name That Truncates Everywhere";
    const longLine = "A very long current status line that will certainly truncate inside a card";
    const longTemplate = "extremely-long-template-identifier-that-truncates";
    const longBranch = "feature/an-extremely-long-branch-name-for-tooltips";
    const f = overview();
    f.spaces = f.spaces.map((s) => (s.id === "s1" ? { ...s, branch: longBranch } : s));
    f.terminals = f.terminals.map((t) => (t.address === "t1"
      ? { ...t, name: longName, template: longTemplate, report: { ...t.report, msg: longLine }, title: longLine }
      : t));
    await run.startFresh(f);
    await run.resize(1100, 700);
    const titleEl = find(run.byId("card-summary-t1"), (_e, n) => n.styles.text_size === 14);
    const lineEl = find(run.byId("card-summary-t1"), (_e, n) => n.styles.text_size === 13);
    const templateTag = find(run.byId("card-summary-t1"), (_e, n) => n.tooltip === longTemplate);
    run.expect("card title tooltip carries the full name", Boolean(titleEl) && titleEl.__node().tooltip === longName, titleEl ? titleEl.__node().tooltip : null);
    run.expect("card now line tooltip carries the full text", Boolean(lineEl) && lineEl.__node().tooltip === longLine, lineEl ? lineEl.__node().tooltip : null);
    run.expect("card template tag tooltip carries the full template", Boolean(templateTag), run.byId("card-summary-t1") ? run.byId("card-summary-t1").__node().calls : null);
    run.expect("area branch tooltip carries the full branch", Boolean(find(run.byId("area-space:s1"), (_e, n) => n.tooltip === longBranch)), run.byId("area-space:s1") ? run.byId("area-space:s1").__node().calls : null);
    await run.clickCard("card-t1");
    const headName = find(run.byId("open-head-t1"), (_e, n) => n.styles.text_size === 16);
    run.expect("dossier header name tooltip carries the full name", Boolean(headName) && headName.__node().tooltip === longName, headName ? headName.__node().tooltip : null);
  });

  run.storage.api.clear();
  await run.step("absent message recipient links are disabled while present links keep working", async () => {
    const f = overview();
    f.screens = { t1: '\n<hc from="t99 ghost">Hello from an absent agent</hc>\n' };
    await run.startFresh(f);
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    const to = find(run.root, (_e, n) => typeof n.id === "string" && n.id.startsWith("msgto-t1-"));
    run.expect("absent message recipient link is rendered", Boolean(to), run.view().ids);
    run.expect("absent link has no click handler or pointer cursor", Boolean(to) && !findHandler(to, "click") && !to.__node().calls.some((c) => c[0] === "cursor_pointer"), to ? { handlers: to.__node().handlers, calls: to.__node().calls } : null);
    run.expect("absent link is marked disabled with button role and label", Boolean(to) && to.__node().calls.some((c) => c[0] === "disabled" && c[1] === true) && to.__node().calls.some((c) => c[0] === "role" && c[1] === "button") && to.__node().calls.some((c) => c[0] === "accessibility_label"), to ? to.__node().calls : null);
    run.expect("absent link tooltip explains it is not in the fleet", Boolean(to) && String(to.__node().tooltip).includes("not in this fleet"), to ? to.__node().tooltip : null);
    let error = null;
    try { await run.click(to.__node().id); } catch (e) { error = String(e?.message ?? e); }
    run.expect("clicking the absent link is refused as disabled", Boolean(error && /no click handler/.test(error)), error);
    const present = overview();
    present.screens = { t2: '\n<hc from="t1 Claude Code">Present link</hc>\n' };
    await run.startFresh(present);
    await run.resize(1100, 700);
    await run.clickCard("card-t2");
    const presentLink = find(run.root, (_e, n) => typeof n.id === "string" && n.id.startsWith("msgto-t2-"));
    run.expect("present recipient link keeps its click handler", Boolean(presentLink) && Boolean(findHandler(presentLink, "click")), presentLink ? presentLink.__node().handlers.map((h) => h.event) : run.view().ids);
    run.expect("present recipient link has 24px target, button role, label and tab stop",
      Boolean(presentLink) && nodeOf(presentLink).styles.min_h >= 24
        && presentLink.__node().calls.some((c) => c[0] === "role" && c[1] === "button")
        && presentLink.__node().calls.some((c) => c[0] === "accessibility_label")
        && presentLink.__node().calls.some((c) => c[0] === "tab_stop" && c[1] === true),
      presentLink ? { styles: nodeOf(presentLink).styles, calls: presentLink.__node().calls } : null);
  });

  run.storage.api.clear();
  await run.step("dossier width fits small scoped canvases and stays 460 at normal size", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    const dossierNode = () => run.byId("card-dossier-t1")?.__node();
    run.expect("normal viewport keeps a 460px dossier", dossierNode()?.styles.w === 460, dossierNode()?.styles);
    for (const [w, h] of [[620, 320], [520, 300], [420, 300], [400, 300]]) {
      await run.resize(w, h);
      const canvasW = run.byId("fleet-rail") ? w - 184 : w;
      const plane = run.byId("fleet-canvas").__node().children.find((c) => typeof c !== "string").__node();
      const card = run.byId("card-t1")?.__node();
      const dossier = dossierNode();
      run.expect(`at ${w}x${h} the dossier renders`, Boolean(card) && Boolean(dossier), run.view().ids);
      run.expect(`at ${w}x${h} the dossier width fits the scoped canvas with padding`, Boolean(dossier) && dossier.styles.w <= canvasW - 24 + 1e-6, { canvasW, dossier: dossier?.styles });
      run.expect(`at ${w}x${h} the dossier uses the full available width capped at 460`, Boolean(dossier) && dossier.styles.w === Math.min(460, canvasW - 24), { canvasW, w: dossier?.styles.w });
      run.expect(`at ${w}x${h} the dossier screen bounds sit inside the canvas`, Boolean(card) && plane.styles.left + card.styles.left >= 0 && plane.styles.left + card.styles.left + card.styles.w <= canvasW + 1e-6, { plane: { x: plane.styles.left, y: plane.styles.top }, card: card?.styles, canvasW });
      const legendH = run.byId("fleet-legend")?.__node()?.styles.h ?? 24;
      run.expect(`at ${w}x${h} the dossier height is capped below the flow legend row and its body scrolls`, Boolean(dossier) && dossier.styles.max_h <= h - 38 - 26 - legendH - 16 + 1e-6, { max_h: dossier?.styles.max_h, h, legendH });
      const body = run.byId("open-body-t1");
      run.expect(`at ${w}x${h} the dossier body is the vertical scroll container and stops wheel propagation`,
        Boolean(body) && nodeOf(body).calls.some((c) => c[0] === "overflow_y_scrollbar")
          && nodeOf(body).handlers.some((h) => h.event === "scroll_wheel")
          && Boolean(run.byId("open-close-t1")),
        body ? { calls: nodeOf(body).calls, handlers: nodeOf(body).handlers.map((h) => h.event) } : null);
      const row = findActionRow(run, "t1");
      run.expect(`at ${w}x${h} the action row wraps inside the dossier with min_w(0)`,
        Boolean(row) && row.calls.some((c) => c[0] === "flex_wrap") && row.styles.min_w === 0 && nodeOf(run.byId("card-dossier-t1")).styles.w <= Math.min(460, canvasW - 24) + 1e-6,
        row ? { calls: row.calls.map((c) => String(c[0])), styles: row.styles } : null);
      const closeEl = run.byId("open-close-t1");
      run.expect(`at ${w}x${h} close control stays a 24x24 target`, Boolean(closeEl) && nodeOf(closeEl).styles.w >= 24 && nodeOf(closeEl).styles.h >= 24, closeEl ? nodeOf(closeEl).styles : null);
      const legendEl = run.byId("fleet-legend");
      const canvasH = h - 38 - 26 - legendH;
      const dossierScreen = card ? { left: plane.styles.left + card.styles.left, top: plane.styles.top + card.styles.top, right: plane.styles.left + card.styles.left + (dossier?.styles.w ?? 0), bottom: plane.styles.top + card.styles.top + (dossier?.styles.max_h ?? 0) } : null;
      run.expect(`at ${w}x${h} dossier clears the flow legend row and canvas bottom with action buttons inside the capped box`,
        Boolean(legendEl) && !find(run.byId("fleet-canvas"), (_e, n) => n.id === "fleet-legend")
          && Boolean(dossierScreen) && dossierScreen.bottom <= canvasH + 1e-6
          && ["act-focus-t1", "act-peek-t1", "act-pin-t1", "act-fold-t1"].every((id) => Boolean(run.byId(id))),
        { canvasH, dossierScreen, max_h: dossier?.styles.max_h, legendH });
      if (dossier.styles.w <= 320 || dossier.styles.max_h < 200) {
        const head = run.byId("open-head-t1");
        const headNode = head?.__node();
        const innerW = (dossier?.styles.w ?? 0) - 28;
        const headKids = headNode ? headNode.children.filter((c) => typeof c !== "string").map((c) => nodeOf(c)) : [];
        const nameNode = headKids.find((k) => k.styles.text_size === 16);
        const gap = headNode?.styles.gap ?? 8;
        const fixed = headKids.filter((k) => k !== nameNode).reduce((sum, k) => {
          if (k.styles.w) return sum + k.styles.w;
          const text = (k.texts ?? []).join("");
          if (text) return sum + [...text].reduce((wsum, ch) => wsum + (ch === "\u200a" ? 0.16 : ch === " " ? 0.32 : 0.6) * (k.styles.text_size ?? 12), 0);
          return sum;
        }, 0) + gap * Math.max(0, headKids.length - 1);
        run.expect(`at ${w}x${h} compact dossier header hides program icon and short id so the name keeps usable width`,
          Boolean(headNode) && Boolean(nameNode) && nameNode.calls.some((c) => c[0] === "flex_1") && nameNode.calls.some((c) => c[0] === "min_w" && c[1] === 0)
            && headKids.some((k) => (k.texts ?? []).join("") === "Claude Code")
            && !headKids.some((k) => (k.texts ?? []).join("") === "t1")
            && !headKids.some((k) => k.tag === "image")
            && innerW - fixed >= 48,
          { innerW, fixed, remaining: innerW - fixed, kids: headKids.map((k) => ({ tag: k.tag, text: (k.texts ?? []).join(""), styles: k.styles })) });
      }
    }
    await run.resize(520, 300);
    await run.click("open-close-t1");
    expectNoRunsOrClose(run, "scoped 520 close control");
    run.expect("visible close control closes the dossier at 520x300 without closing Fleet", !run.isOpen("t1") && run.fleet.sel === null, { sel: run.fleet.sel, open: run.isOpen("t1") });
  });

  // Narrow dossier checks: 4-button action row at 520, headless t2 at 420, message rows at 420/520.
  run.storage.api.clear();
  await run.step("narrow dossier actions wrap and message rows adapt fixed widths at 520/420", async () => {
    await run.startFresh(crossSpace());
    await run.resize(520, 300);
    await run.clickCard("card-t1");
    const row520 = findActionRow(run, "t1");
    const buttons = ["act-focus-t1", "act-peek-t1", "act-pin-t1", "act-fold-t1"].map((id) => run.byId(id));
    run.expect("at 520 the 4-button crossSpace action row wraps with min_w(0) and all four buttons render",
      Boolean(row520) && row520.calls.some((c) => c[0] === "flex_wrap") && row520.styles.min_w === 0 && buttons.every(Boolean) && buttons.length === 4,
      row520 ? { calls: row520.calls.map((c) => String(c[0])), styles: row520.styles, buttons: buttons.map((b) => b?.__node().id ?? null) } : null);

    await run.startFresh(overview());
    await run.resize(420, 300);
    await run.clickCard("card-t1");
    await run.click("go-t1-t2");
    const row420 = findActionRow(run, "t2");
    run.expect("at 420 headless t2 has focus/peek/give-pane in a wrapping min_w(0) action row",
      Boolean(row420) && row420.calls.some((c) => c[0] === "flex_wrap") && row420.styles.min_w === 0
        && Boolean(run.byId("act-focus-t2")) && Boolean(run.byId("act-peek-t2")) && Boolean(run.byId("act-keep-t2")),
      row420 ? { calls: row420.calls.map((c) => String(c[0])), styles: row420.styles } : null);

    await run.startFresh(messages());
    for (const [w, h] of [[520, 300], [420, 300], [400, 300], [260, 300]]) {
      await run.resize(w, h);
      await run.clickCard("card-t2");
      const dossier = nodeOf(run.byId("card-dossier-t2"));
      const innerW = (dossier.styles?.w ?? 0) - 28;
      const rows = idsWithPrefix(run, "msg-t2-").map((id) => run.byId(id).__node());
      if (dossier.styles?.w <= 240) {
        // Cycle-4 V-C4-05: narrow scoped message rows stack vertically so the body gets the full column.
        const stacked = stackedMessageMetrics(run, "t2");
        run.expect(`at ${w}x${h} narrow dossier stacks message rows with full-width body text and 24px recipient targets`,
          Boolean(stacked) && stacked.contentW >= 100 && stacked.rows.length > 0 && stacked.rows.every((r) => r.vertical && r.topKids === 2 && r.toMinH >= 24 && r.bodyFixed === null),
          { dossierW: dossier.styles?.w, stacked });
      } else {
        const narrow = (dossier.styles?.w ?? 0) - 28 <= 292;
        run.expect(`at ${w}x${h} dossier message rows use compact fixed widths leaving positive width for the body`,
          rows.length > 0 && rows.every((r) => {
            const kids = r.children.filter((c) => typeof c !== "string").map((c) => nodeOf(c));
            const time = kids[0], to = kids[1], body = kids[2];
            const fixed = (time?.styles.w ?? 0) + (to?.styles.w ?? 0) + (r.styles.gap ?? 8) * 2;
            return time?.styles.w === (narrow ? 56 : 68) && to?.styles.w === (narrow ? 84 : 110)
              && body && body.styles.min_w === 0 && body.calls.some((c) => c[0] === "flex_1" || c[1] === 1 || c[0] === "flex_1")
              && innerW - fixed > 0;
          }),
          { dossierW: dossier.styles?.w, innerW, rows: rows.map((r) => ({ id: r.id, gap: r.styles.gap, kids: r.children.filter((c) => typeof c !== "string").map((c) => ({ text: (nodeOf(c).texts ?? []).join(""), w: nodeOf(c).styles.w, min_w: nodeOf(c).styles.min_w, calls: nodeOf(c).calls.map((x) => String(x[0])) })) })) });
      }
      await run.key("escape");
      if (run.isOpen("t2")) await run.key("escape");
    }

    // Cycle-4 V-C4-04: 400/420 scoped dossiers with 4 or 3 actions keep actions in <=2 rows and body >=40px.
    for (const [w, h] of [[400, 300], [420, 300]]) {
      for (const [name, fx, cardId] of [["overview t1", overview(), "card-t1"], ["crossSpace t1", crossSpace(), "card-t1"], ["messages t2", messages(), "card-t2"]]) {
        await run.startFresh(fx);
        await run.resize(w, h);
        await run.clickCard(cardId);
        const id = cardId.slice(5);
        const m = narrowDossierMetrics(run, id);
        run.expect(`${name} at ${w}x${h} compact actions wrap to <=2 rows with body >=40px and all buttons inside the cap`,
          Boolean(m) && m.rows >= 1 && m.rows <= 2 && m.bodyH >= 40 && m.minContent <= m.cap + 1e-6 && m.acts.length >= 3 && m.acts.every((a) => a.h >= 24),
          m);
      }
    }
  });

  // Clear carried log/space storage so this independent fresh-start step begins empty; startFresh clears again.
  run.storage.api.clear();
  await run.step("dossier body rows, truncation heading and PERMISSION label fit at 400/420/520/620/1100", async () => {
    const est = (text, size = 11, k = 0.62) => { let w = 0; for (const ch of String(text)) w += (ch === "\u200a" ? 0.17 : ch === " " ? 0.34 : k) * size; return w; };
    const callsOf = (el) => (nodeOf(el).calls ?? []).map((c) => String(c[0]));
    const rawOf = (el) => { const out = []; const walk = (e) => { const n = nodeOf(e); for (const t of n.texts) out.push(t); for (const c of n.children) if (typeof c !== "string") walk(c); }; walk(el); return out.join(""); };
    const audit = (addr) => {
      const dEl = run.byId(`card-dossier-${addr}`);
      const dn = dEl ? nodeOf(dEl) : null;
      if (!dn) return null;
      const pad = lastCall(dn, "p") ?? 14;
      const contentW = dn.styles.w - pad * 2 - 2;
      const out = { dossierW: dn.styles.w, contentW, rows: {}, labels: [] };
      const activity = run.byId(`open-activity-${addr}`);
      if (activity) {
        const ak = childrenOf(activity);
        const labelText = ak[0] ? rawOf(ak[0]) : "";
        const sparkText = ak[1] ? rawOf(ak[1]) : "";
        const gap = nodeOf(activity).styles.gap ?? 8;
        const total = est(labelText, nodeOf(ak[0]).styles.text_size ?? 11) + gap + est(sparkText, nodeOf(ak[1]).styles.text_size ?? 12);
        out.rows.activity = { sparkChars: [...sparkText].length, totalW: +total.toFixed(1), contentW, fits: total <= contentW + 0.5, constrained: nodeOf(activity).styles.min_w === 0 || callsOf(activity).includes("min_w") };
      }
      const progress = run.byId(`open-progress-${addr}`);
      if (progress) {
        const pk = childrenOf(progress);
        const label = pk[0], inner = pk[1];
        const ik = inner ? childrenOf(inner) : [];
        const total = (nodeOf(label).styles.w ?? 72) + (nodeOf(progress).styles.gap ?? 10) + est(rawOf(ik[0]), nodeOf(ik[0]).styles.text_size ?? 13)
          + (ik.length > 1 ? (nodeOf(inner).styles.gap ?? 8) : 0) + est(rawOf(ik[1]), nodeOf(ik[1]).styles.text_size ?? 13);
        out.rows.progress = { meterChars: [...rawOf(ik[0])].length, totalW: +total.toFixed(1), contentW, fits: total <= contentW + 0.5 };
      }
      const msgs = run.byId(`open-messages-${addr}`);
      if (msgs) {
        const heading = childrenOf(msgs)[0];
        const textEls = heading ? childrenOf(heading).filter((k) => rawOf(k)) : [];
        const gap = heading ? (nodeOf(heading).styles.gap ?? 8) : 8;
        const widths = textEls.map((k) => est(rawOf(k), nodeOf(k).styles.text_size ?? 11));
        const total = widths.reduce((s, x) => s + x, 0) + Math.max(0, textEls.length - 1) * gap;
        out.rows.messagesHeading = { texts: textEls.map((k) => norm(rawOf(k))), totalW: +total.toFixed(1), contentW, fits: total <= contentW + 0.5, tooltips: textEls.map((k) => nodeOf(k).tooltip ?? null) };
      }
      const sys = run.byId(`open-system-${addr}`);
      if (sys) {
        const walk = (e) => {
          const n = nodeOf(e);
          if (typeof n.styles.w === "number" && rawOf(e) && childrenOf(e).some((c) => callsOf(c).includes("truncate"))) {
            const inner = childrenOf(e).find((c) => rawOf(c));
            const raw = rawOf(inner ?? e);
            const estW = est(raw, nodeOf(inner ?? e).styles.text_size ?? 11);
            out.labels.push({ text: norm(raw), w: n.styles.w, estW: +estW.toFixed(1), fits: estW <= n.styles.w + 0.1, constrained: callsOf(e).includes("overflow_hidden") && Boolean(n.tooltip) && Boolean(inner && callsOf(inner).includes("truncate")) });
          }
          for (const c of n.children) if (typeof c !== "string") walk(c);
        };
        walk(sys);
      }
      return out;
    };
    for (const [name, fx, addr, scopedScale] of [
      ["overview full-hour", null, "t1", true],
      ["dossierFields", dossierFields(), "t1", true],
      ["messages10", (() => { const f = overview(); let screen = ""; for (let i = 0; i < 10; i++) screen += `\n<hc from="t1 Claude Code">Message number ${i}</hc>\n`; f.screens = { t1: "\n<hc>t2 pi is blocked (permission). See: hc read t2</hc>\n", t2: screen }; f.terminals = f.terminals.map((t) => (t.address === "t2" ? { ...t, turn: 2 } : t)); return f; })(), "t2", true],
    ]) {
      for (const w of [400, 420, 520, 620, 1100]) {
        await run.startFresh(overview());
        if (name === "overview full-hour") {
          run.storage.api.setItem("history", JSON.stringify({ t1: [[Date.now() - 3600000, "working"]] }));
          await run.startWith(overview());
        } else await run.startFresh(fx);
        await run.resize(w, w < 500 ? 300 : w < 700 ? 320 : 700);
        if (!run.byId(`card-${addr}`)) continue;
        await run.clickCard(`card-${addr}`);
        const a = audit(addr);
        if (a.rows.activity) run.expect(`${name} at ${w}: activity row fits dossier content`, a.rows.activity.fits && a.rows.activity.constrained && a.rows.activity.sparkChars > 0, a.rows.activity);
        if (a.rows.progress) run.expect(`${name} at ${w}: progress row fits 400/420/520/620/1100 content`, a.rows.progress.fits && a.rows.progress.meterChars >= 4 && a.rows.progress.meterChars <= 12, a.rows.progress);
        if (a.rows.messagesHeading) run.expect(`${name} at ${w}: message heading with truncation label fits content`, a.rows.messagesHeading.fits, a.rows.messagesHeading);
        if (name === "dossierFields") {
          const perm = a.labels.find((l) => l.text.includes("P E R M I S S I O N"));
          run.expect(`dossierFields at ${w}: PERMISSION label cell fits or truncates with tooltip without overlap`, Boolean(perm) && (perm.fits || perm.constrained) && perm.w <= a.contentW, { perm, contentW: a.contentW });
          run.expect(`dossierFields at ${w}: all kv labels fit or are constrained with tooltip inside content`, a.labels.every((l) => (l.fits || l.constrained) && l.w <= a.contentW), a.labels);
        }
        await run.key("escape");
      }
    }
    // Long dossier flag tags shrink/truncate inside the dossier content width with the full flag tooltip.
    const longReason = "waiting on a very long permission approval description that will not fit in the dossier content width";
    const fullFlag = `task not sent: ${longReason}`;
    const flagFx = overview();
    flagFx.terminals = flagFx.terminals.map((t) => (t.address === "t1" ? { ...t, first_message: { sent: false, reason: longReason } } : t));
    await run.startFresh(flagFx);
    await run.resize(400, 300);
    await run.clickCard("card-t1");
    const sysEl = run.byId("open-system-t1");
    const dorEl = run.byId("card-dossier-t1");
    const dPad = lastCall(nodeOf(dorEl), "p") ?? 14;
    const contentW = nodeOf(dorEl).styles.w - dPad * 2 - 2;
    const flagTags = [];
    const collectFlags = (e) => {
      const n = nodeOf(e);
      if (n.tooltip === fullFlag) {
        flagTags.push({
          text: norm(rawOf(e)), maxW: n.styles.max_w ?? null,
          shrink: (n.calls ?? []).some((c) => c[0] === "flex_shrink"),
          truncate: childrenOf(e).some((c) => (nodeOf(c).calls ?? []).some((cc) => cc[0] === "truncate")),
          tooltip: n.tooltip,
        });
      }
      for (const c of n.children) if (typeof c !== "string") collectFlags(c);
    };
    if (sysEl) collectFlags(sysEl);
    const flagTag = flagTags[0];
    run.expect("long dossier flag tag shrinks/truncates to content width with full flag tooltip",
      Boolean(flagTag) && flagTag.shrink && flagTag.truncate && Number.isFinite(flagTag.maxW) && flagTag.maxW <= contentW
        && String(flagTag.tooltip) === fullFlag && flagTag.text.endsWith("…"),
      { contentW, flagTags });
    await run.key("escape");
  });

  await run.step("three stacked capture statuses keep compact legend <=44px and dossier body >=40px at 400/420 (>0 at 520)", async () => {
    const { setHcHook, clearHcHook } = await import("../fakes/herdr.mjs");
    const rawOf = (el) => { const out = []; const walk = (e) => { const n = nodeOf(e); for (const t of n.texts) out.push(t); for (const c of n.children) if (typeof c !== "string") walk(c); }; walk(el); return out.join(""); };
    const makeStatuses = () => {
      let resolveT1;
      setHcHook("ls", () => ({ code: 1, stdout: "", stderr: "down" }));
      setHcHook("read", (args) => {
        if (args[1] === "t1") return new Promise((resolve) => { resolveT1 = resolve; });
        if (args[1] === "t2") return { code: 1, stdout: "", stderr: "fail" };
        return { code: 0, stdout: "", stderr: "" };
      });
      return () => { resolveT1?.({ code: 0, stdout: "", stderr: "" }); clearHcHook("ls"); clearHcHook("read"); };
    };
    for (const [w, h] of [[400, 300], [420, 300], [520, 300]]) {
      for (const [name, fx, cardId] of [["crossSpace t1", crossSpace(), "card-t1"], ["overview t1", overview(), "card-t1"], ["messages t2", messages(), "card-t2"]]) {
        const cleanup = makeStatuses();
        await run.startFresh(fx);
        await run.resize(w, h);
        await run.clickCard(cardId);
        const id = cardId.slice(5);
        const m = narrowDossierMetrics(run, id);
        const legend = run.byId("fleet-legend");
        const legendH = nodeOf(legend).styles.h;
        const statuses = [];
        const walk = (e) => {
          const n = nodeOf(e);
          if ((n.calls ?? []).some((c) => c[0] === "role" && c[1] === "status")) {
            statuses.push({ text: norm(rawOf(e)), label: String(callArgs(n, "accessibility_label")[0]?.[0] ?? ""), tooltip: String(n.tooltip ?? "") });
          }
          for (const c of n.children) if (typeof c !== "string") walk(c);
        };
        walk(legend);
        const summary = statuses.find((s) => [s.text, s.label, s.tooltip].some((v) => v.includes("Finished list unavailable · retrying")) && [s.text, s.label, s.tooltip].some((v) => v.includes("message capture failed · retrying")) && [s.text, s.label, s.tooltip].some((v) => v.includes("scanning messages")));
        const dor = nodeOf(run.byId(`card-dossier-${id}`));
        const canvasH = h - 38 - 26 - legendH;
        const actionsInside = m && m.acts.every((a) => Boolean(run.byId(a.id)));
        run.expect(`${name} at ${w}x${h} with 3 statuses: legend <=44px, combined status has role/label/tooltip, body >=40px (or >0 at 520), actions inside cap/canvas and no legend overlap`,
          legendH <= 44.01 && Boolean(summary) && Boolean(m) && m.minContent <= m.cap + 0.5 && (w === 520 ? m.bodyH > 0 : m.bodyH >= 40) && dor.styles.max_h <= canvasH - 16 + 1e-6 && actionsInside,
          { legendH, statuses, summary: Boolean(summary), metrics: m, maxH: dor.styles.max_h, canvasH });
        if (w === 520) {
          const focusEl = run.byId(`act-focus-${id}`);
          run.expect("520 dossier uses compact actions under stacked statuses", Boolean(focusEl) && plainText(textOf(focusEl)) === "FOCUS", focusEl ? plainText(textOf(focusEl)) : null);
        }
        cleanup();
        await run.key("escape");
      }
    }
  });

  // Clear carried log/space storage so this independent fresh-start step begins empty; startFresh clears again.
  run.storage.api.clear();
  await run.step("dense fan wraps parent arrows into three trunked columns with exact geometry and counts", async () => {
    await run.startFresh(denseFan());
    await run.resize(1400, 900);
    run.expect("dense fan overview shows web with no rail and no docs area", !run.byId("fleet-rail") && Boolean(run.byId("area-space:s1")) && !run.byId("area-space:s2"));
    expectVisibleCards(run, ["card-k0", "card-k1", "card-k2", "card-k3", "card-k4", "card-k5", "card-k6", "card-k7", "card-k8", "card-p"], "dense fan overview");
    run.expect("dense fan header counts ten live, three blocked, one working, nine headless",
      run.hasText("10 L I V E")
      && run.hasText("3 needs input · 0 errors") && !run.hasText("03 B L O C K E D")
      && run.hasText("01 W O R K I N G")
      && run.hasText("09 H E A D L E S S"),
      run.textNorm().slice(0, 260));
    run.expect("web area label shows exact dense fan count and blocked count", normText(run.byId("area-space:s1")) === "W E B 10 3 main", normText(run.byId("area-space:s1")));
    const paint = currentPaint(run, "dense fan");
    const childIds = Array.from({ length: 9 }, (_, i) => `card-k${i}`);
    const rows = expectWrappedFanGeometry(run, paint, { parentCardId: "card-p", childCardIds: childIds, label: "dense fan" });
    const trunks = [...new Set(rows.map((r) => r.trunk))];
    const childXs = [...new Set(rows.map((r) => r.childX))];
    run.expect("wrapped fan uses three trunks for three columns", trunks.length === 3 && childXs.length === 3, { trunks, childXs });
    run.expect("each wrapped column holds three children",
      trunks.every((trunk) => rows.filter((r) => r.trunk === trunk).length === 3)
      && childXs.every((x) => rows.filter((r) => r.childX === x).length === 3),
      rows.map((r) => ({ id: r.id, trunk: r.trunk, childX: r.childX })));
    run.expect("dense fan has no dashed paths without messages", !paint.paths.some((p) => p.ops.some((op) => op[0] === "dash")), paint.paths.map((p) => ({ kind: p.kind, width: p.width, dash: p.ops.filter((op) => op[0] === "dash") })));
  });
}
