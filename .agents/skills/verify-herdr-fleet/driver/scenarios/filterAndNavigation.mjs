// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
import { childrenOf, el, find, findHandler, nodeOf, textOf } from "../element.mjs";


function parseHex(c) {
  if (typeof c !== "string" || !c.startsWith("#")) return null;
  const h = c.slice(1);
  if (h.length === 6) return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
  if (h.length === 8) return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: parseInt(h.slice(6, 8), 16) / 255 };
  if (h.length === 3) return { r: parseInt(h[0] + h[0], 16), g: parseInt(h[1] + h[1], 16), b: parseInt(h[2] + h[2], 16), a: 1 };
  return null;
}
function overColor(fg, bg) {
  return { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 };
}
function mixColor(a, b, t) {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t, a: 1 };
}
function luminance(c) {
  const f = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
}
function contrastRatio(a, b) {
  const l1 = luminance(a), l2 = luminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
function textAudit(root, baseHex) {
  const base = parseHex(baseHex) ?? { r: 0, g: 0, b: 0, a: 1 };
  const rootNode = nodeOf(root);
  const out = [];
  const walk = (e, parentBg, inheritedFg, inheritedOpacity) => {
    const n = nodeOf(e);
    let localBg = parentBg;
    if (n.styles.bg) {
      const c = parseHex(n.styles.bg);
      if (c) localBg = c.a >= 1 ? c : overColor(c, parentBg);
    }
    const fg = n.styles.text_color ? parseHex(n.styles.text_color) : inheritedFg;
    const parentOp = typeof inheritedOpacity === "number" ? inheritedOpacity : 1;
    const op = parentOp * (typeof n.styles.opacity === "number" ? Math.max(0, Math.min(1, n.styles.opacity)) : 1);
    const tx = [...(n.texts ?? [])].join("").trim();
    if (tx && fg) {
      const fgLine = overColor(fg, localBg);
      const effFg = op >= 1 ? fgLine : mixColor(base, fgLine, op);
      const effBg = op >= 1 ? localBg : mixColor(base, localBg, op);
      out.push({ text: tx.slice(0, 40), ratio: contrastRatio(effFg, effBg), opacity: op });
    }
    for (const c of n.children) if (typeof c !== "string") walk(c, localBg, fg ?? null, op);
  };
  walk(root, base, rootNode.styles.text_color ? parseHex(rootNode.styles.text_color) : null, 1);
  return {
    count: out.length,
    min: out.length ? Math.min(...out.map((o) => o.ratio)) : 0,
    lowOpacity: out.filter((o) => o.opacity < 1).length,
    fails: out.filter((o) => o.ratio < 4.5),
  };
}
function summaryInner(cardSummaryEl) {
  const card = cardSummaryEl ? nodeOf(cardSummaryEl) : null;
  const child = card ? card.children.find((c) => typeof c !== "string") : null;
  return child ? nodeOf(child) : null;
}

function imageNodes(el) {
  const out = [];
  const walk = (e) => {
    const n = nodeOf(e);
    if (n.tag === "image") out.push({ opacity: n.styles.opacity ?? null, src: (n.calls ?? []).find((c) => c[0] === "src")?.[1] ?? null });
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  if (el) walk(el);
  return out;
}

function estMonoW(s, size = 11, k = 0.62) {
  let w = 0;
  for (const ch of String(s)) w += (ch === "\u200a" ? 0.17 : ch === " " ? 0.34 : k) * size;
  return w;
}

function lastNodeCall(n, name) {
  const list = (n.calls ?? []).filter((c) => c[0] === name);
  return list.length ? list[list.length - 1][1] : undefined;
}

/** LIVE is shown, or folded into the +N overflow (its tooltip names it) when the header can't fit it natively. */
function liveShownOrFolded(run, text) {
  return text.includes("L I V E") || /\bLIVE \d\d\b/.test(String(run.byId("header-overflow")?.__node().tooltip ?? ""));
}

function headerFitCheck(run) {
  const hdr = run.byId("fleet-header");
  const leftEl = run.byId("fleet-header-left");
  const rightEl = childrenOf(hdr).find((k) => k !== leftEl) ?? childrenOf(hdr)[1];
  const hn = nodeOf(hdr);
  const gap = hn.styles.gap ?? 0;
  const px = hn.styles.px ?? 0;
  const leftItems = childrenOf(leftEl).map((k) => {
    const n = nodeOf(k);
    const t = textOf(k).trim();
    if (n.styles.w === 1 && !t) return { id: n.id ?? "divider", w: 1 };
    return { id: n.id ?? null, w: n.styles.w ?? estMonoW(t, n.styles.text_size ?? 12) + 2 * (n.styles.px ?? 0) };
  });
  const rightItems = childrenOf(rightEl).map((k) => {
    const n = nodeOf(k);
    const t = textOf(k).trim();
    if (n.styles.w) return n.styles.w;
    if (n.id && n.id.startsWith("machine-")) {
      const ck = childrenOf(k);
      const svg = ck.find((c) => nodeOf(c).tag === "svg");
      const nameEl = ck.find((c) => nodeOf(c).tag !== "svg");
      const txt = nameEl ? textOf(nameEl) : "";
      const full = estMonoW(txt, nameEl ? (nodeOf(nameEl).styles.text_size ?? 12) : 12);
      const cap = nameEl ? nodeOf(nameEl).styles.max_w : undefined;
      const nameW = Number.isFinite(cap) ? Math.min(full, cap) : full;
      const iconW = svg ? (nodeOf(svg).styles.size ?? 11) : 0;
      return iconW + (iconW && nameEl ? (n.styles.gap ?? 0) : 0) + nameW;
    }
    if (n.styles.w === 1 && !t) return 1;
    return estMonoW(t, n.styles.text_size ?? 12);
  });
  const leftW = leftItems.reduce((s, x) => s + x.w, 0) + Math.max(0, leftItems.length - 1) * gap;
  const rightW = rightItems.reduce((s, x) => s + x, 0) + Math.max(0, rightItems.length - 1) * gap;
  const leftAvail = run.fleet.width - px * 2 - gap - rightW;
  return { leftW: +leftW.toFixed(1), rightW: +rightW.toFixed(1), leftAvail: +leftAvail.toFixed(1), totalW: +(leftW + rightW + px * 2 + gap).toFixed(1), leftText: normTextOf(leftEl) };
}

function controlW(el) {
  const n = nodeOf(el);
  const t = textOf(el).trim();
  const icon = childrenOf(el).some((c) => nodeOf(c).tag === "svg") ? 11 : 0;
  const txt = t ? estMonoW(t, n.styles.text_size ?? 11) : 0;
  const raw = (n.styles.px ?? 0) * 2 + (n.styles.border ?? 0) * 2 + icon + (icon && txt ? (n.styles.gap ?? 0) : 0) + txt;
  return Math.max(n.styles.min_w ?? 24, raw);
}

function footerFitCheck(run) {
  const foot = run.byId("fleet-footer");
  const fn = nodeOf(foot);
  const items = childrenOf(foot);
  const gap = fn.styles.gap ?? 0;
  const px = fn.styles.px ?? 0;
  const controlIds = ["fleet-filter", "fleet-next", "fleet-shells", "fleet-finished", "fleet-home", "fleet-relayout", "fleet-mode", "fleet-help"];
  let fixed = 0;
  let hint = null;
  let pill = null;
  let editMin = null;
  let controlsW = 0;
  let viewW = 0;
  for (const it of items) {
    const n = nodeOf(it);
    if (n.id === "fleet-hint") { const t = textOf(it); hint = { w: estMonoW(t, n.styles.text_size ?? 11), truncate: (n.calls ?? []).some((c) => c[0] === "truncate"), tooltip: n.tooltip ?? null, text: normTextOf(it) }; continue; }
    if (n.id === "fleet-filter-pill") {
      const t = textOf(it); const natural = 11 + 5 + estMonoW(t, n.styles.text_size ?? 11); const cap = n.styles.max_w;
      const inner = childrenOf(it).find((c) => nodeOf(c).tag !== "svg");
      const icon = childrenOf(it).find((c) => nodeOf(c).tag === "svg");
      const iconW = icon ? (nodeOf(icon).styles.size ?? 11) : 11;
      const pillGap = n.styles.gap ?? 5;
      pill = { cap, natural, effW: Math.min(natural, Number.isFinite(cap) ? cap : natural), iconW, gap: pillGap, textAvail: Number.isFinite(cap) ? +(cap - iconW - pillGap).toFixed(1) : null, text: normTextOf(it), truncate: inner ? (nodeOf(inner).calls ?? []).some((c) => c[0] === "truncate") : false, tooltip: n.tooltip ?? null, innerTooltip: inner?.__node().tooltip ?? null, overflowHidden: (n.calls ?? []).some((c) => c[0] === "overflow_hidden") };
      fixed += pill.effW; continue;
    }
    if (n.id === "fleet-filter-edit") {
      let min = 0;
      const ck = childrenOf(it);
      for (const c of ck) {
        const cn = nodeOf(c); const t = textOf(c);
        let w;
        if (["fleet-filter-keep", "fleet-filter-clear"].includes(cn.id)) w = controlW(c);
        else if (cn.tag === "svg") w = cn.styles.size ?? 11;
        else if ((cn.calls ?? []).some((x) => x[0] === "flex_1" || x[0] === "truncate")) w = 0;
        else w = t ? estMonoW(t, cn.styles.text_size ?? 11) : 0;
        min += w;
      }
      editMin = min + Math.max(0, ck.length - 1) * (n.styles.gap ?? 0) + (n.styles.px ?? 0) * 2 + (n.styles.border ?? 0) * 2;
      continue;
    }
    if (controlIds.includes(n.id)) { fixed += controlW(it); continue; }
    if (childrenOf(it).some((c) => controlIds.includes(nodeOf(c).id))) {
      const ck = childrenOf(it);
      controlsW = ck.reduce((s, c) => s + controlW(c), 0) + Math.max(0, ck.length - 1) * (n.styles.gap ?? 0);
      fixed += controlsW; continue;
    }
    if (childrenOf(it).length === 0 && n.styles.text_size && normTextOf(it)) { viewW = estMonoW(textOf(it), n.styles.text_size ?? 11); fixed += viewW; }
  }
  const gaps = Math.max(0, items.length - 1) * gap;
  return { fixed: +fixed.toFixed(1), fixedTotal: +(fixed + px * 2 + gaps).toFixed(1), editTotal: editMin === null ? null : +(editMin + px * 2 + gaps + controlsW + viewW).toFixed(1), editMin: editMin === null ? null : +editMin.toFixed(1), hint, pill, padW: px * 2 + gaps };
}

function tabStops(root) {
  const out = [];
  const walk = (e) => {
    const n = nodeOf(e);
    const tis = (n.calls ?? []).filter((c) => c[0] === "tab_index").map((c) => c[1]);
    const tss = (n.calls ?? []).filter((c) => c[0] === "tab_stop").map((c) => c[1]);
    const focusCalls = (n.calls ?? []).filter((c) => c[0] === "focus" && typeof c[1] === "function");
    if (tis.length || tss.some((v) => v === true)) {
      let focusStyle = null;
      if (focusCalls.length) {
        const probe = el("focusProbe");
        try { focusCalls[focusCalls.length - 1][1](probe); focusStyle = { ...probe.__node().styles }; } catch (err) { focusStyle = { error: String(err) }; }
      }
      out.push({ id: n.id, index: tis.length ? tis[tis.length - 1] : null, tabIndexCalls: tis.length, tabStop: tss.some((v) => v === true), tabStopCalls: tss.length, focusCalls: focusCalls.length, focusStyle, border: n.styles.border ?? null });
    }
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(root);
  return out;
}

function expectFocusableStops(run, stops, label) {
  run.expect(`${label}: every tab stop has exactly one tab_index, one tab_stop and a focus style call`, stops.length > 0 && stops.every((s) => s.tabIndexCalls === 1 && s.tabStop === true && s.tabStopCalls === 1 && s.focusCalls >= 1 && !s.focusStyle?.error), stops);
  run.expect(`${label}: every tab stop focus callback declares a visible border or background style`, stops.every((s) => s.focusStyle && (s.focusStyle.border_color !== undefined || s.focusStyle.bg !== undefined)), stops.map((s) => ({ id: s.id, focusStyle: s.focusStyle })));
  const indices = stops.map((s) => s.index);
  run.expect(`${label}: tab indices are unique and sequential from 0`, new Set(indices).size === stops.length && [...indices].sort((a, b) => a - b).every((v, i) => v === i), indices);
}

function lastAction(run) {
  const entry = run.actions[run.actions.length - 1];
  if (!entry || !entry.delta) throw new Error("no action delta recorded for assertion");
  return entry;
}

function normTextOf(el) {
  return textOf(el).replace(/[\s\u2000-\u200a\u202f\u205f\u3000]+/g, " ").trim();
}

function openIds(run) {
  return run.openIds();
}

function cardIds(run) {
  const out = [];
  const walk = (e) => {
    const n = nodeOf(e);
    if (typeof n.id === "string" && n.id.startsWith("card-summary-") && n.styles.opacity === 1) out.push(n.id.slice("card-summary-".length));
    for (const c of n.children) if (typeof c !== "string") walk(c);
  };
  walk(run.root);
  return out.sort();
}

function expectVisibleCards(run, expected, label) {
  const actual = cardIds(run);
  const want = [...expected].sort();
  run.expect(
    `${label}: visible cards are exactly ${want.join(", ") || "none"}`,
    actual.length === want.length && actual.every((id, i) => id === want[i]),
    { actual, expected: want },
  );
}

function expectVisibleSelection(run, expected, label) {
  const actual = openIds(run);
  const want = expected ? [expected] : [];
  run.expect(
    `${label}: visible selection is exactly ${expected ?? "none"}`,
    actual.length === want.length && actual.every((id, i) => id === want[i]),
    { open: actual, expected: want, sel: run.fleet.sel },
  );
  run.expect(`${label}: Fleet selection state matches the visible selection`, run.fleet.sel === expected, { sel: run.fleet.sel, expected });
  if (expected) {
    const summary = run.byId(`card-summary-${expected}`);
    run.expect(
      `${label}: selected card ${expected} shows its dossier with the correct summary visibility`,
      Boolean(run.byId(`card-${expected}`)) && run.isOpen(expected) && Boolean(summary) && nodeOf(summary).styles.opacity === (run.byId("fleet-panel") ? 1 : 0),
      { card: Boolean(run.byId(`card-${expected}`)), open: run.isOpen(expected), summaryOpacity: summary ? nodeOf(summary).styles.opacity : null },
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

function cardPos(run, id) {
  const card = run.byId(`card-${id}`);
  if (!card) throw new Error(`no rendered #card-${id}`);
  const n = card.__node();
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

function expectCardPos(run, id, expected, label) {
  const actual = cardPos(run, id);
  run.expect(
    `${label}: rendered card-${id} origin is (${expected.x}, ${expected.y})`,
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

function expectStoredJson(run, key, expected, label) {
  const actual = storedValue(run, key);
  run.expect(
    `${label}: stored ${key} is ${JSON.stringify(expected)}`,
    JSON.stringify(actual) === JSON.stringify(expected),
    { actual, expected },
  );
}

/** Overview with t3 as an error, so the tree has both a blocked (t2) and an error (t3) agent. */
export function urgentFixture(overview) {
  const f = overview();
  f.terminals = f.terminals.map((t) => (t.address === "t3"
    ? { ...t, status: "error", report: { ...t.report, state: "error", msg: "Tool failed", kind: "error" } }
    : t));
  return f;
}

export async function filterAndNavigation(run) {
  const { overview, empty, crossSpace, wide, finishedSummary } = await import("../fixtures.mjs");

  await run.startFresh(overview());
  await run.resize(1100, 700);

  await run.step("slash filter dims unmatched cards, backspace edits, Enter commits, Esc clears", async () => {
    const preBlockedTag = find(run.byId("card-summary-t2"), (_e, n) => n.tooltip === "permission" && n.styles?.border_color !== undefined && n.styles?.text_color !== undefined);
    const preBlockedGlyph = find(run.byId("card-summary-t2"), (_e, n) => n.tag === "svg" && (n.calls ?? []).some((c) => c[0] === "src" && String(c[1]).includes("status-blocked.svg")));
    run.expect("precondition: unmatched blocked card starts with a bright blocked tag and state glyph",
      Boolean(preBlockedTag) && Boolean(preBlockedGlyph) && Boolean(preBlockedTag.__node().styles.text_color) && Boolean(preBlockedGlyph.__node().styles.text_color),
      { tag: preBlockedTag?.__node().styles ?? null, glyph: preBlockedGlyph?.__node().styles ?? null });
    await run.key("/");
    run.expect("footer enters filter mode", run.hasText("filter:"));
    await run.type("worker");
    const t1 = run.byId("card-t1").__node();
    const t2 = run.byId("card-t2").__node();
    const t3 = run.byId("card-t3").__node();
    run.expect("all filter tiles keep opacity 1 (no tile opacity dimming)", t1.styles.opacity === 1 && t2.styles.opacity === 1 && t3.styles.opacity === 1, { t1: t1.styles, t2: t2.styles, t3: t3.styles });
    const s1 = summaryInner(run.byId("card-summary-t1"));
    const s2 = summaryInner(run.byId("card-summary-t2"));
    const s3 = summaryInner(run.byId("card-summary-t3"));
    run.expect("unmatched cards dim non-text surface/border cues relative to the matched card",
      Boolean(s1 && s2 && s3) && s1.styles.bg !== s2.styles.bg && s3.styles.bg !== s2.styles.bg && s1.styles.border_color !== s2.styles.border_color && s3.styles.border_color !== s2.styles.border_color,
      { t1: s1?.styles, t2: s2?.styles, t3: s3?.styles });
    const baseHex = nodeOf(run.root).styles.bg;
    const dimAudit = { t1: textAudit(run.byId("card-t1"), baseHex), t3: textAudit(run.byId("card-t3"), baseHex), t2: textAudit(run.byId("card-t2"), baseHex) };
    run.expect("filter-dimmed card text keeps >=4.5:1 contrast with no ancestor text opacity",
      dimAudit.t1.count > 5 && dimAudit.t3.count > 5 && dimAudit.t1.min >= 4.5 && dimAudit.t3.min >= 4.5 && dimAudit.t1.lowOpacity === 0 && dimAudit.t3.lowOpacity === 0 && dimAudit.t2.min >= 4.5,
      dimAudit);
    run.expect("unmatched cards stay interactive (click handler remains)", Boolean(findHandler(run.byId("card-t1"), "mouse_down", "left")) && Boolean(findHandler(run.byId("card-t3"), "mouse_down", "left")));
    run.expect("unmatched cards are not removed from a populated fleet", !run.hasText("Nothing matches"));
    await run.key("backspace");
    run.expect("backspace edited the filter", run.fleet.filter === "worke", run.fleet.filter);
    await run.key("enter");
    run.expect("Enter commits the filter", !run.fleet.filtering && run.fleet.filter === "worke");
    run.expect("footer shows committed filter", run.hasText("/ worke"));
    await run.key("escape");
    run.expect("Esc clears the committed filter", run.fleet.filter === "");
    run.expect("clearing filter keeps all cards visible", cardIds(run).join(",") === "t1,t2,t3", cardIds(run));

    // An unmatched blocked card dims its blocked state glyph, tag border and tag tone consistently while text stays readable.
    await run.key("/");
    await run.type("docs");
    const dimmedBlockedTag = find(run.byId("card-summary-t2"), (_e, n) => n.tooltip === "permission" && n.styles?.border_color !== undefined && n.styles?.text_color !== undefined);
    const dimmedBlockedGlyph = find(run.byId("card-summary-t2"), (_e, n) => n.tag === "svg" && (n.calls ?? []).some((c) => c[0] === "src" && String(c[1]).includes("status-blocked.svg")));
    run.expect("unmatched blocked card dims its blocked state glyph and tag cues instead of keeping bright blocked color",
      Boolean(dimmedBlockedTag) && Boolean(dimmedBlockedGlyph)
        && dimmedBlockedTag.__node().styles.text_color !== preBlockedTag.__node().styles.text_color
        && dimmedBlockedTag.__node().styles.border_color !== preBlockedTag.__node().styles.border_color
        && dimmedBlockedGlyph.__node().styles.text_color !== preBlockedGlyph.__node().styles.text_color,
      { before: { tag: preBlockedTag.__node().styles, glyph: preBlockedGlyph.__node().styles }, after: { tag: dimmedBlockedTag?.__node().styles ?? null, glyph: dimmedBlockedGlyph?.__node().styles ?? null } });
    const docsBase = nodeOf(run.root).styles.bg;
    const docsAudit = textAudit(run.byId("card-t2"), docsBase);
    run.expect("filter-dimmed blocked card text keeps >=4.5:1 contrast", docsAudit.count > 5 && docsAudit.min >= 4.5 && docsAudit.lowOpacity === 0, docsAudit);
    const imgMatched = imageNodes(run.byId("card-summary-t3"));
    const imgUnmatched = imageNodes(run.byId("card-summary-t1"));
    run.expect("unmatched program image icons dim by opacity while matched icons stay full",
      imgMatched.length > 0 && imgUnmatched.length > 0
        && imgUnmatched.every((x) => typeof x.opacity === "number" && x.opacity > 0.3 && x.opacity < 0.6)
        && imgMatched.every((x) => x.opacity === null || x.opacity === 1),
      { matched: imgMatched, unmatched: imgUnmatched });
    await run.key("escape");
    run.expect("Esc clears the docs query", run.fleet.filter === "");
  });

  // Deliberately continues the same Fleet instance from the filter step (same-instance Esc ladder).
  await run.step("Esc ladder runs filter to selection to close on the same Fleet instance", async () => {
    const instance = run.fleet;
    await run.clickCard("card-t1");
    expectVisibleSelection(run, "t1", "after selecting t1");

    await run.key("/");
    await run.type("worker");
    run.expect("active filter shows its query and keeps the selection", run.hasText("filter: worker") && openIds(run).join(",") === "t1", { open: openIds(run) });
    await run.key("escape");
    let delta = lastAction(run).delta;
    run.expect("Esc while filtering clears the query only with no close", !run.fleet.filtering && run.fleet.filter === "" && delta.closed.length === 0 && delta.runs.length === 0, { filter: run.fleet.filter, closed: delta.closed, runs: delta.runs });
    expectVisibleSelection(run, "t1", "after Esc clearing the active filter");

    await run.key("/");
    await run.type("worker");
    await run.key("enter");
    delta = lastAction(run).delta;
    run.expect("Enter commits the filter with no close or host run", !run.fleet.filtering && run.fleet.filter === "worker" && delta.closed.length === 0 && delta.runs.length === 0, { filter: run.fleet.filter, closed: delta.closed, runs: delta.runs });
    expectVisibleSelection(run, "t1", "after committing the filter");

    await run.key("escape");
    delta = lastAction(run).delta;
    run.expect("Esc clears the committed filter with no close", run.fleet.filter === "" && delta.closed.length === 0 && delta.runs.length === 0, { filter: run.fleet.filter, closed: delta.closed });
    expectVisibleSelection(run, "t1", "after Esc clearing the committed filter");

    await run.key("escape");
    delta = lastAction(run).delta;
    run.expect("Esc clears selection with no close or host run", delta.closed.length === 0 && delta.runs.length === 0, { closed: delta.closed, runs: delta.runs });
    expectVisibleSelection(run, null, "after Esc clearing selection");

    await run.key("escape");
    delta = lastAction(run).delta;
    run.expect(
      "final Esc closes Fleet exactly once with overlay fleet and no host runs",
      delta.closed.length === 1 && delta.closedIds.length === 1 && delta.closedIds[0] === "fleet" && delta.runs.length === 0,
      { closed: delta.closed, closedIds: delta.closedIds, runs: delta.runs },
    );
    run.expect("filter, selection and close all ran on the same Fleet instance", run.fleet === instance);
  });

  await run.step("keys and Tab show the exact selection; p, Shift-K and Enter dispatch exactly", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    expectVisibleSelection(run, null, "before navigation");
    expectVisibleCards(run, ["t1", "t2", "t3"], "before navigation");
    await run.key("tab", { shift: true });
    expectVisibleSelection(run, "t3", "Shift-Tab from no selection wraps to last agent");
    await run.key("escape");
    expectVisibleSelection(run, null, "after Esc clears wrap selection");

    await run.key("n");
    let delta = lastAction(run).delta;
    run.expect("n has no host runs or close", delta.runs.length === 0 && delta.closed.length === 0, { runs: delta.runs, closed: delta.closed });
    expectVisibleSelection(run, "t2", "after n");
    expectVisibleCards(run, ["t1", "t2", "t3"], "after n");

    await run.key("tab");
    expectVisibleSelection(run, "t3", "after Tab");
    expectVisibleCards(run, ["t1", "t2"], "after Tab");

    await run.key("tab", { shift: true });
    expectVisibleSelection(run, "t2", "after Shift-Tab");

    await run.key("right");
    expectVisibleSelection(run, "t3", "after right arrow");
    await run.key("left");
    expectVisibleSelection(run, "t2", "after left arrow (nearest to open t3)");
    await run.key("j");
    expectVisibleSelection(run, "t2", "after j (no card below open t2)");
    await run.key("k");
    expectVisibleSelection(run, "t1", "after k (up to t1)");

    await run.key("n");
    expectVisibleSelection(run, "t2", "before peek and keep");
    await run.key("p");
    delta = lastAction(run).delta;
    run.expect("p dispatches exactly terminal.peek for t2 with no close", JSON.stringify(delta.runs) === JSON.stringify([{ cmd: "terminal.peek", args: { terminal: "t2" } }]) && delta.closed.length === 0, { runs: delta.runs, closed: delta.closed });
    expectVisibleSelection(run, "t2", "after p");

    await run.key("k", { shift: true });
    delta = lastAction(run).delta;
    run.expect("Shift-K dispatches exactly terminal.keep for t2 with no close", JSON.stringify(delta.runs) === JSON.stringify([{ cmd: "terminal.keep", args: { terminal: "t2" } }]) && delta.closed.length === 0, { runs: delta.runs, closed: delta.closed });
    expectVisibleSelection(run, "t2", "after Shift-K");

    await run.key("enter");
    delta = lastAction(run).delta;
    run.expect("Enter-to-focus dispatches exactly agent.focus for t2", JSON.stringify(delta.runs) === JSON.stringify([{ cmd: "agent.focus", args: { terminal: "t2" } }]), delta.runs);
    run.expect(
      "Enter-to-focus closes Fleet exactly once with overlay fleet",
      delta.closed.length === 1 && delta.closedIds.length === 1 && delta.closedIds[0] === "fleet" && delta.closed[0]?.id === "fleet",
      { closed: delta.closed, closedIds: delta.closedIds },
    );

    await run.startFresh(overview());
    await run.resize(1100, 700);
    expectVisibleSelection(run, null, "after reopening a fresh Fleet");
    expectVisibleCards(run, ["t1", "t2", "t3"], "after reopening a fresh Fleet");
  });

  await run.step("n visits blocked and error agents and wraps across them", async () => {
    await run.startFresh(urgentFixture(overview));
    await run.resize(1100, 700);
    const statuses = run.host.terminals.map((t) => [t.address, t.status]);
    run.expect("fixture has blocked t2 and error t3", statuses.some(([a, s]) => a === "t2" && s === "blocked") && statuses.some(([a, s]) => a === "t3" && s === "error"), statuses);

    await run.key("n");
    expectVisibleSelection(run, "t2", "urgent 1 (blocked t2)");
    expectVisibleCards(run, ["t1", "t2", "t3"], "urgent 1 (blocked t2)");
    await run.key("n");
    expectVisibleSelection(run, "t3", "urgent 2 (error t3)");
    expectVisibleCards(run, ["t1", "t2", "t3"], "urgent 2 (error t3)");
    await run.key("n");
    expectVisibleSelection(run, "t2", "urgent 3 (wraps from error t3 to blocked t2)");
    await run.key("n");
    expectVisibleSelection(run, "t3", "urgent 4 (cycles back to error t3)");
  });

  await run.step("pan, line wheel, drag threshold, card drag, reload and resets move rendered coordinates exactly", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    const home = planePos(run);
    const t1Home = cardPos(run, "t1");
    const t3Home = cardPos(run, "t3");
    run.expect("precondition: no stored pan or moved offsets", storedValue(run, "pan") === undefined && storedValue(run, "moved") === undefined, { pan: run.storageData.pan, moved: run.storageData.moved });

    await run.wheel(40, 30);
    const wheeled = { x: home.x + 40, y: home.y + 30 };
    expectPlane(run, wheeled, "after wheel(40, 30)");
    expectStoredJson(run, "pan", wheeled, "after wheel(40, 30)");

    await run.wheelLines(2, -1);
    const lined = { x: wheeled.x + 48, y: wheeled.y - 24 };
    expectPlane(run, lined, "after line-wheel delta_lines (2, -1)");
    expectStoredJson(run, "pan", lined, "after line-wheel delta_lines (2, -1)");
    const lineEntry = lastAction(run);
    run.expect("line-wheel action reports notify and a pan storage change", lineEntry.handlerNotify >= 1 && Boolean(lineEntry.delta.storageChanges.pan), { handlerNotify: lineEntry.handlerNotify, storageChanges: lineEntry.delta.storageChanges });

    await run.dragCanvas(2, 2);
    expectPlane(run, lined, "after sub-threshold canvas drag(2, 2)");
    expectStoredJson(run, "pan", lined, "after sub-threshold canvas drag(2, 2)");

    await run.dragCanvas(30, 20);
    const dragged = { x: lined.x + 30, y: lined.y + 20 };
    expectPlane(run, dragged, "after canvas drag(30, 20)");
    expectStoredJson(run, "pan", dragged, "after canvas drag(30, 20)");

    await run.key("0");
    const zeroDelta = lastAction(run).delta;
    expectPlane(run, home, "after 0 resets the unscoped view home");
    run.expect("0 clears stored pan and marks the overview un-panned", storedValue(run, "pan") === undefined && run.fleet.panned === false && Boolean(zeroDelta.storageChanges.pan), { pan: run.storageData.pan, panned: run.fleet.panned, storageChanges: zeroDelta.storageChanges });
    run.expect("0 has no host runs or close", zeroDelta.runs.length === 0 && zeroDelta.closed.length === 0, { runs: zeroDelta.runs, closed: zeroDelta.closed });

    await run.drag("card-t3", 2, 2);
    run.expect("sub-threshold card drag does not store a moved offset", storedValue(run, "moved") === undefined, { moved: run.storageData.moved });
    expectVisibleSelection(run, "t3", "after sub-threshold card drag acts as a click");
    await run.key("escape");
    expectVisibleSelection(run, null, "after Esc clears threshold click selection");
    expectCardPos(run, "t3", t3Home, "after sub-threshold card drag");
    expectPlane(run, home, "after sub-threshold card drag (plane unchanged)");

    await run.drag("card-t1", 50, 20);
    const moved = { x: t1Home.x + 50, y: t1Home.y + 20 };
    expectCardPos(run, "t1", moved, "after card drag(50, 20)");
    expectStoredJson(run, "moved", { t1: { dx: 50, dy: 20 } }, "after card drag(50, 20)");
    expectPlane(run, home, "after card drag (plane unchanged)");

    await run.dragCanvas(18, 9);
    const repanned = { x: home.x + 18, y: home.y + 9 };
    expectPlane(run, repanned, "after canvas drag(18, 9) persists a fresh overview pan");
    expectStoredJson(run, "pan", repanned, "after canvas drag(18, 9) persists a fresh overview pan");

    await run.reload();
    const reloadDelta = lastAction(run).delta;
    await run.resize(1100, 700);
    run.expect("reload replaces host call history", reloadDelta.reset === true, reloadDelta.reset);
    expectCardPos(run, "t1", moved, "after warm reload");
    expectStoredJson(run, "moved", { t1: { dx: 50, dy: 20 } }, "after warm reload");
    expectStoredJson(run, "pan", repanned, "after warm reload");
    expectPlane(run, repanned, "after warm reload restores the persisted overview pan");

    await run.key("r");
    const rDelta = lastAction(run).delta;
    expectCardPos(run, "t1", t1Home, "after r resets moved offsets");
    expectStoredJson(run, "moved", {}, "after r resets moved offsets");
    expectPlane(run, repanned, "after r (plane unchanged)");
    run.expect("r has no host runs or close", rDelta.runs.length === 0 && rDelta.closed.length === 0, { runs: rDelta.runs, closed: rDelta.closed });

    await run.drag("card-t3", 40, 12);
    expectCardPos(run, "t3", { x: t3Home.x + 40, y: t3Home.y + 12 }, "after card-t3 drag for pointer relayout");
    await run.click("fleet-relayout");
    const relayoutDelta = lastAction(run).delta;
    expectCardPos(run, "t3", t3Home, "after fleet-relayout resets moved offsets");
    expectStoredJson(run, "moved", {}, "after fleet-relayout resets moved offsets");
    run.expect("fleet-relayout pointer control has no host runs or close", relayoutDelta.runs.length === 0 && relayoutDelta.closed.length === 0, { runs: relayoutDelta.runs, closed: relayoutDelta.closed });
  });

  // Clear pan/moved storage left by the pan step so this independent fresh-start step begins empty.
  run.storage.api.clear();
  await run.step("s and f toggle shells and finished terminals and persist", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    run.expect("shell hidden initially", !run.byId("card-t9"));
    await run.key("s");
    run.expect("shell appears after s", Boolean(run.byId("card-t9")));
    run.expect("shells on persisted", run.storageData.shells === "true", run.storageData.shells);
    run.expect("footer says shells on", run.hasText("shells on"));
    await run.key("s");
    run.expect("shell hides again", !run.byId("card-t9"));
    run.expect("shells off persisted", run.storageData.shells === "false", run.storageData.shells);
    await run.key("f");
    run.expect("finished on persisted", run.storageData.finished === "true", run.storageData.finished);
    run.expect("footer says finished on", run.hasText("finished on"));
    await run.key("s");
    run.expect("shell appears again after second s toggle", Boolean(run.byId("card-t9")));
    run.expect("shells on persisted again", run.storageData.shells === "true", run.storageData.shells);
    run.expect("footer says shells on and finished on before cold reopen", run.hasText("shells on") && run.hasText("finished on"));
    await run.coldReopen();
    run.expect("shell card-t9 still appears after cold reopen", Boolean(run.byId("card-t9")));
    run.expect("footer still says shells on and finished on after cold reopen", run.hasText("shells on") && run.hasText("finished on"));
    run.expect("shells on persisted across cold reopen", run.storageData.shells === "true", run.storageData.shells);
    run.expect("finished on persisted across cold reopen", run.storageData.finished === "true", run.storageData.finished);
  });

  // Clear shells/finished storage left by the toggle step so this independent fresh-start step begins empty.
  run.storage.api.clear();
  await run.step("Space on a leaf is a no-op and folds a parent with children", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.key("n");
    expectVisibleSelection(run, "t2", "before leaf Space");
    await run.key("space");
    run.expect("Space on leaf t2 stores no folded entry", run.storageData.folded === undefined, run.storageData.folded);
    run.expect("Space on leaf t2 keeps the card and selection visible", Boolean(run.byId("card-t2")) && run.isOpen("t2"), run.view().ids);
    await run.clickCard("card-t1");
    expectVisibleSelection(run, "t1", "after selecting t1");
    await run.key("space");
    run.expect("Space folds t1 with child", String(run.storageData.folded ?? "").includes("t1"), run.storageData.folded);
    run.expect("folded t1 hides its child card-t2", !run.byId("card-t2"));
  });

  // Clear folded storage left by the fold step so this independent fresh-start step begins empty.
  run.storage.api.clear();
  await run.step("double-click focuses and closes once; single-click header/link stays sane; canvas click clears selection; close button closes once", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    // A realistic double-click is two press/release cycles at the same position: the first opens
    // the dossier (replacing card-t3 with open-t3), and the second lands on that dossier.
    await run.mouseDown("card-t3", { clickCount: 1, x: 10, y: 10 });
    await run.mouseUp();
    let delta = lastAction(run).delta;
    run.expect(
      "first press/release of double-click opens the t3 dossier with no focus or close",
      run.isOpen("t3") && run.fleet.sel === "t3" && delta.runs.length === 0 && delta.closed.length === 0,
      { sel: run.fleet.sel, open: openIds(run), runs: delta.runs, closed: delta.closed },
    );
    const nBefore = run.current.actions.length;
    await run.mouseDown("card-t3", { clickCount: 2, x: 10, y: 10 });
    const pressDelta = run.current.actions[nBefore].delta;
    await run.mouseUp();
    const upDelta = lastAction(run).delta;
    delta = pressDelta;
    run.expect("second press/release of double-click dispatches exactly agent.focus for t3", JSON.stringify(delta.runs) === JSON.stringify([{ cmd: "agent.focus", args: { terminal: "t3" } }]), delta.runs);
    run.expect(
      "second press/release of double-click closes Fleet exactly once with overlay fleet",
      delta.closed.length === 1 && delta.closedIds.length === 1 && delta.closedIds[0] === "fleet" && delta.closed[0]?.id === "fleet" && upDelta.runs.length === 0 && upDelta.closed.length === 0,
      { closed: delta.closed, closedIds: delta.closedIds, upRuns: upDelta.runs, upClosed: upDelta.closed },
    );

    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    expectVisibleSelection(run, "t1", "before single-click header close");
    await run.click("open-head-t1");
    delta = lastAction(run).delta;
    run.expect(
      "single click on dossier header closes it with no host runs or overlay close",
      run.fleet.sel === null && !run.isOpen("t1") && delta.runs.length === 0 && delta.closed.length === 0,
      { sel: run.fleet.sel, open: openIds(run), runs: delta.runs, closed: delta.closed },
    );
    await run.clickCard("card-t1");
    await run.click("go-t1-t2");
    delta = lastAction(run).delta;
    run.expect(
      "single click on a dossier link selects t2 with no host runs or overlay close",
      run.fleet.sel === "t2" && run.isOpen("t2") && delta.runs.length === 0 && delta.closed.length === 0,
      { sel: run.fleet.sel, open: openIds(run), runs: delta.runs, closed: delta.closed },
    );
    await run.clickCanvas();
    delta = lastAction(run).delta;
    run.expect("canvas click cleared selection", run.fleet.sel === null && openIds(run).length === 0, { sel: run.fleet.sel, open: openIds(run) });
    run.expect("canvas click has no host runs or close", delta.runs.length === 0 && delta.closed.length === 0, { runs: delta.runs, closed: delta.closed });

    await run.click("fleet-close");
    delta = lastAction(run).delta;
    run.expect(
      "close button closes Fleet exactly once with overlay fleet and no host runs",
      delta.closed.length === 1 && delta.closedIds.length === 1 && delta.closedIds[0] === "fleet" && delta.runs.length === 0,
      { closed: delta.closed, closedIds: delta.closedIds, runs: delta.runs },
    );
  });

  await run.step("unscoped message-edge reveal pan is transient and Esc or cold reopen restores the clean overview", async () => {
    await run.startFresh(crossSpace());
    await run.resize(700, 700);
    const clean = planePos(run);
    run.expect(
      "precondition: fresh crossSpace at 700x700 is unscoped centered overview at clean x=14 with no stored pan",
      !run.byId("fleet-rail") && clean.x === 14 && clean.y > 0 && storedValue(run, "pan") === undefined,
      { plane: clean, rail: Boolean(run.byId("fleet-rail")), pan: run.storageData.pan },
    );

    await run.click("edge-t1-t4");
    let entry = lastAction(run);
    run.expect(
      "first edge click opens t1 with no stored pan",
      run.isOpen("t1") && run.fleet.sel === "t1" && storedValue(run, "pan") === undefined && !Object.prototype.hasOwnProperty.call(entry.delta.storageChanges, "pan"),
      { sel: run.fleet.sel, open: openIds(run), storageChanges: entry.delta.storageChanges, pan: run.storageData.pan },
    );

    await run.click("edge-t1-t4");
    entry = lastAction(run);
    const revealed = planePos(run);
    run.expect(
      "second edge click opens t4 without persisting pan",
      run.isOpen("t4") && run.fleet.sel === "t4" && !Object.prototype.hasOwnProperty.call(entry.delta.storageChanges, "pan") && storedValue(run, "pan") === undefined,
      { sel: run.fleet.sel, open: openIds(run), storageChanges: entry.delta.storageChanges, pan: run.storageData.pan },
    );
    run.expect(
      "edge selection reveals t4 with a transient pan of the plane",
      revealed.x !== clean.x || revealed.y !== clean.y,
      { clean, revealed },
    );

    await run.key("escape");
    const afterEsc = planePos(run);
    run.expect(
      "Esc clears selection and restores the clean overview pan with no stored pan",
      run.fleet.sel === null && openIds(run).length === 0 && afterEsc.x === clean.x && afterEsc.y === clean.y && storedValue(run, "pan") === undefined,
      { sel: run.fleet.sel, open: openIds(run), plane: afterEsc, pan: run.storageData.pan },
    );

    await run.coldReopen();
    await run.resize(700, 700);
    const afterCold = planePos(run);
    run.expect(
      "cold reopen renders the clean overview pan with no stored pan",
      !run.byId("fleet-rail") && run.fleet.sel === null && afterCold.x === clean.x && afterCold.y === clean.y && storedValue(run, "pan") === undefined,
      { plane: afterCold, sel: run.fleet.sel, pan: run.storageData.pan },
    );
  });

  // Clear folded storage left by the fold step so this independent fresh-start step begins empty.
  run.storage.api.clear();
  await run.step("folded selection stays visible and a filter auto-unfolds folded matches", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    await run.key("space");
    run.expect("precondition: t1 is folded and hides t2", String(run.storageData.folded ?? "").includes("t1") && !run.byId("card-t2"), run.storageData.folded);
    await run.key("escape");
    expectVisibleSelection(run, null, "after Esc clears folded t1 selection");
    await run.key("n");
    run.expect("n never leaves an invisible selection; it reveals or skips folded t2", run.fleet.sel === null || (run.isOpen(run.fleet.sel) && Boolean(run.byId(`card-${run.fleet.sel}`))), { sel: run.fleet.sel, open: openIds(run), ids: run.view().ids });
    run.expect("n reveals and selects folded t2 and unfolds its ancestor t1", run.fleet.sel === "t2" && run.isOpen("t2") && Boolean(run.byId("card-t2")) && !String(run.storageData.folded ?? "").includes("t1"), { sel: run.fleet.sel, folded: run.storageData.folded, ids: run.view().ids });
    await run.key("p");
    let guardedDelta = lastAction(run).delta;
    run.expect("p acts only on the revealed visible selection t2", JSON.stringify(guardedDelta.runs) === JSON.stringify([{ cmd: "terminal.peek", args: { terminal: "t2" } }]) && guardedDelta.closed.length === 0, { runs: guardedDelta.runs, closed: guardedDelta.closed });
    await run.key("escape");
    await run.key("tab");
    run.expect("Tab never leaves an invisible selection on folded fan-out", run.fleet.sel === null || (run.isOpen(run.fleet.sel) && Boolean(run.byId(`card-${run.fleet.sel}`))), { sel: run.fleet.sel, open: openIds(run), ids: run.view().ids });

    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    await run.key("space");
    run.expect("precondition: folded t1 before Tab/action guard", String(run.storageData.folded ?? "").includes("t1") && !run.byId("card-t2"), run.view().ids);
    await run.key("escape");
    await run.key("tab");
    run.expect("first Tab selects the visible folded parent t1", run.fleet.sel === "t1" && run.isOpen("t1") && Boolean(run.byId("card-t1")), { sel: run.fleet.sel, ids: run.view().ids });
    await run.key("tab");
    run.expect("second Tab reveals folded t2 and selects it visibly", run.fleet.sel === "t2" && run.isOpen("t2") && Boolean(run.byId("card-t2")) && !String(run.storageData.folded ?? "").includes("t1"), { sel: run.fleet.sel, folded: run.storageData.folded, ids: run.view().ids });
    await run.key("k", { shift: true });
    guardedDelta = lastAction(run).delta;
    run.expect("Shift-K acts on the visible unfolded selection t2", JSON.stringify(guardedDelta.runs) === JSON.stringify([{ cmd: "terminal.keep", args: { terminal: "t2" } }]) && guardedDelta.closed.length === 0, { runs: guardedDelta.runs, closed: guardedDelta.closed });
    await run.key("enter");
    guardedDelta = lastAction(run).delta;
    run.expect("Enter focuses the visible unfolded selection t2 and closes Fleet once", JSON.stringify(guardedDelta.runs) === JSON.stringify([{ cmd: "agent.focus", args: { terminal: "t2" } }]) && guardedDelta.closed.length === 1 && guardedDelta.closedIds[0] === "fleet", { runs: guardedDelta.runs, closed: guardedDelta.closed, closedIds: guardedDelta.closedIds });

    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    await run.key("space");
    await run.key("escape");
    for (const k of ["right", "left", "j", "k", "down", "up"]) {
      await run.key(k);
      run.expect(`${k} never leaves an invisible selection on folded t2`, run.fleet.sel === null || (run.isOpen(run.fleet.sel) && Boolean(run.byId(`card-${run.fleet.sel}`))), { key: k, sel: run.fleet.sel, open: openIds(run), ids: run.view().ids });
      if (run.fleet.sel) await run.key("escape");
    }

    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.clickCard("card-t1");
    await run.key("space");
    run.expect("precondition: folded t1 with hidden t2", !run.byId("card-t2"), run.view().ids);
    await run.key("escape");
    await run.key("/");
    await run.type("worker");
    run.expect("matching a folded descendant renders it and never says Nothing matches", Boolean(run.byId("card-t2")) && !run.hasText("Nothing matches"), run.view().ids);
    run.expect("filter auto-unfold is render-level and preserves stored folded t1", String(run.storageData.folded ?? "").includes("t1"), run.storageData.folded);
    await run.key("escape");
    run.expect("clearing the filter folds t2 again", !run.byId("card-t2") && String(run.storageData.folded ?? "").includes("t1"), { ids: run.view().ids, folded: run.storageData.folded });

    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.key("/");
    await run.type("zzzz");
    run.expect("zero matches across every agent hides tiles and shows exact Nothing matches", run.hasText('Nothing matches "zzzz".') && cardIds(run).length === 0, { ids: run.view().ids, cards: cardIds(run) });
  });

  // Clear folded/filter storage for the filter-reopen and scoped-filter steps below.
  run.storage.api.clear();
  await run.step("filter reopen prefills, Esc restores the committed query, Enter commits an empty edit", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.key("/");
    await run.type("worke");
    await run.key("enter");
    run.expect("committed filter is worke", run.fleet.filter === "worke" && !run.fleet.filtering, run.fleet.filter);
    await run.key("/");
    run.expect("/ prefills the committed query", run.fleet.filtering && run.fleet.filter === "worke", { filtering: run.fleet.filtering, filter: run.fleet.filter });
    await run.type("r");
    run.expect("typing appends to the prefilled query", run.fleet.filter === "worker", run.fleet.filter);
    await run.key("escape");
    run.expect("Esc while editing restores the previously committed filter", !run.fleet.filtering && run.fleet.filter === "worke", run.fleet.filter);
    await run.key("/");
    for (let i = 0; i < 5; i++) await run.key("backspace");
    run.expect("clearing the edit to empty leaves the draft empty while editing", run.fleet.filtering && run.fleet.filter === "", run.fleet.filter);
    await run.key("escape");
    run.expect("Esc from empty edit restores the committed filter", !run.fleet.filtering && run.fleet.filter === "worke", run.fleet.filter);
    await run.key("/");
    for (let i = 0; i < 5; i++) await run.key("backspace");
    await run.key("enter");
    run.expect("Enter from empty edit commits an empty filter", !run.fleet.filtering && run.fleet.filter === "", run.fleet.filter);
    run.expect("all cards visible again after empty commit", cardIds(run).join(",") === "t1,t2,t3", cardIds(run));

    await run.startFresh(wide());
    await run.resize(620, 320);
    run.expect("precondition: scoped on web with wide fleet", Boolean(run.byId("rail-space:s1")) && Boolean(run.byId("card-t10")) && !run.byId("card-t15"), run.view().ids);
    await run.key("/");
    await run.type("t15");
    run.expect("scoped filter searches the fleet and reveals the matching space", Boolean(run.byId("card-t15")) && Boolean(run.byId("rail-space:s2")) && !run.hasText("Nothing matches"), run.view().ids);
    const s2Row = run.byId("rail-space:s2")?.__node();
    const s1Row = run.byId("rail-space:s1")?.__node();
    run.expect("scoped cross-space filter auto-switches the rail selection to docs", Boolean(s2Row && s1Row) && (s2Row.styles.bg ?? null) !== null && (s1Row.styles.bg ?? null) === null, { s1: s1Row?.styles ?? null, s2: s2Row?.styles ?? null });
    run.expect("scoped cross-space filter auto-switch is transient (space and mode stay unpersisted)", storedValue(run, "space") === undefined && storedValue(run, "mode") === undefined, { space: run.storageData.space, mode: run.storageData.mode });
    const s15 = summaryInner(run.byId("card-summary-t15"));
    const s13 = summaryInner(run.byId("card-summary-t13"));
    const scopedBase = nodeOf(run.root).styles.bg;
    const a15 = textAudit(run.byId("card-t15"), scopedBase);
    const a13 = textAudit(run.byId("card-t13"), scopedBase);
    run.expect("scoped cross-space filter keeps tile opacity 1, dims only non-text cues and keeps dimmed text >=4.5:1",
      Boolean(run.byId("card-t15")) && run.byId("card-t15").__node().styles.opacity === 1 && run.byId("card-t13").__node().styles.opacity === 1
        && Boolean(s15 && s13) && s13.styles.bg !== s15.styles.bg && s13.styles.border_color !== s15.styles.border_color
        && a15.min >= 4.5 && a13.min >= 4.5 && a13.lowOpacity === 0,
      { t15: run.byId("card-t15")?.__node().styles, t13: run.byId("card-t13")?.__node().styles, s15: s15?.styles, s13: s13?.styles, a15, a13 });
    await run.key("escape");
    run.expect("clearing the transient cross-space filter restores the prior scoped space without persistence",
      run.fleet.space === "space:s1" && Boolean(run.byId("card-t10")) && Boolean(run.byId("card-t11")) && Boolean(run.byId("card-t12")) && !run.byId("card-t15")
        && storedValue(run, "space") === undefined && storedValue(run, "mode") === undefined,
      { space: run.fleet.space, cards: cardIds(run), storage: run.storageData });
    await run.key("/");
    await run.type("zzzz");
    run.expect("scoped zero match across the fleet shows exact Nothing matches and hides tiles", run.hasText('Nothing matches "zzzz".') && cardIds(run).length === 0, { ids: run.view().ids, cards: cardIds(run) });
  });

  // Clear log/history/space storage before pointer/help/header steps.
  run.storage.api.clear();
  await run.step("pointer controls, home reset, help overlay, roles and footer/header budgets", async () => {
    const hasCall = (id, name, val) => {
      const n = run.byId(id)?.__node();
      return Boolean(n && n.calls.some((c) => c[0] === name && (val === undefined || c[1] === val)));
    };
    await run.startFresh(overview());
    await run.resize(1100, 700);
    for (const id of ["fleet-filter", "fleet-next", "fleet-shells", "fleet-finished", "fleet-home", "fleet-relayout", "fleet-mode", "fleet-help"]) {
      const el = run.byId(id);
      run.expect(`${id} is a visible pointer control with tooltip, button role, label, focus ring and tab stop`, Boolean(el) && Boolean(el.__node().tooltip) && hasCall(id, "role", "button") && hasCall(id, "accessibility_label") && hasCall(id, "tab_stop", true) && el.__node().calls.some((c) => c[0] === "focus" && typeof c[1] === "function"), el ? { tip: el.__node().tooltip, calls: el.__node().calls.map((c) => [String(c[0]), typeof c[1] === "function" ? "fn" : c[1]]) } : null);
    }
    for (const id of ["fleet-filter", "fleet-next", "fleet-shells", "fleet-finished", "fleet-home", "fleet-relayout", "fleet-mode", "fleet-help"]) {
      const el = run.byId(id);
      run.expect(`${id} is at least a 24x24 pointer target`, Boolean(el) && nodeOf(el).styles.h >= 24 && nodeOf(el).styles.min_h >= 24 && nodeOf(el).styles.min_w >= 24, el ? nodeOf(el).styles : null);
    }
    const closeBtn = run.byId("fleet-close");
    run.expect("header close is a 24x24 button with tooltip, role, label, focus ring and tab stop", Boolean(closeBtn) && nodeOf(closeBtn).styles.w >= 24 && nodeOf(closeBtn).styles.h >= 24 && Boolean(closeBtn.__node().tooltip) && hasCall("fleet-close", "role", "button") && hasCall("fleet-close", "accessibility_label") && hasCall("fleet-close", "tab_stop", true) && closeBtn.__node().calls.some((c) => c[0] === "focus" && typeof c[1] === "function"), closeBtn ? { styles: nodeOf(closeBtn).styles, calls: closeBtn.__node().calls } : null);
    await run.click("fleet-filter");
    const filterEdit = run.byId("fleet-filter-edit");
    run.expect("fleet-filter opens filter mode with search_input role/label, click/focus/tab semantics, keep/clear controls and footer filter text",
      run.fleet.filtering && run.hasText("filter:") && Boolean(filterEdit)
        && filterEdit.__node().calls.some((c) => c[0] === "role" && c[1] === "search_input")
        && filterEdit.__node().calls.some((c) => c[0] === "accessibility_label")
        && filterEdit.__node().calls.some((c) => c[0] === "tab_stop" && c[1] === true)
        && filterEdit.__node().calls.some((c) => c[0] === "focus" && typeof c[1] === "function")
        && filterEdit.__node().handlers.some((h) => h.event === "click") && filterEdit.__node().handlers.some((h) => h.event === "mouse_down")
        && Boolean(run.byId("fleet-filter-keep")) && Boolean(run.byId("fleet-filter-clear"))
        && run.byId("fleet-filter-keep").__node().handlers.some((h) => h.event === "click")
        && run.byId("fleet-filter-clear").__node().handlers.some((h) => h.event === "click"),
      filterEdit ? { filtering: run.fleet.filtering, calls: filterEdit.__node().calls, handlers: filterEdit.__node().handlers.map((h) => h.event), footer: run.textNorm().slice(-200) } : null);
    await run.click("fleet-filter");
    run.expect("second pointer click on fleet-filter commits/exits filter mode", !run.fleet.filtering && !run.byId("fleet-filter-edit"), { filtering: run.fleet.filtering });
    await run.click("fleet-filter");
    await run.key("s");
    run.expect("typing while pointer-opened edit is active still edits", run.fleet.filter === "s", run.fleet.filter);
    await run.click("fleet-shells");
    run.expect("clicking another footer control commits/exits filter mode and runs that control", !run.fleet.filtering && run.fleet.filter === "s" && Boolean(run.byId("card-t9")) && run.storageData.shells === "true", { filtering: run.fleet.filtering, filter: run.fleet.filter, shells: run.storageData.shells });
    await run.click("fleet-shells");
    await run.click("fleet-filter");
    await run.click("fleet-filter-clear");
    run.expect("pointer clear control clears and exits filter mode", !run.fleet.filtering && run.fleet.filter === "", { filtering: run.fleet.filtering, filter: run.fleet.filter });
    await run.click("fleet-filter");
    await run.type("docs");
    await run.click("fleet-filter-keep");
    run.expect("pointer keep control commits the filter and exits", !run.fleet.filtering && run.fleet.filter === "docs" && run.hasText("/ docs"), { filtering: run.fleet.filtering, filter: run.fleet.filter });
    run.expect("fleet-filter control shows an active state while the filter is committed", nodeOf(run.byId("fleet-filter")).styles.bg !== undefined, nodeOf(run.byId("fleet-filter")).styles);
    await run.click("fleet-filter");
    await run.clickCanvas();
    run.expect("clicking empty canvas commits/exits filter mode", !run.fleet.filtering && run.fleet.filter === "docs", { filtering: run.fleet.filtering, filter: run.fleet.filter });
    await run.click("fleet-filter");
    await run.key("escape");
    run.expect("Esc leaves pointer-opened filter mode and restores committed query", !run.fleet.filtering && run.fleet.filter === "docs", { filtering: run.fleet.filtering, filter: run.fleet.filter });
    await run.key("escape");
    run.expect("Esc outside filter edit clears the committed filter", run.fleet.filter === "");
    run.expect("fleet-filter control returns to inactive after the committed filter clears", nodeOf(run.byId("fleet-filter")).styles.bg === undefined, nodeOf(run.byId("fleet-filter")).styles);
    await run.click("fleet-next");
    run.expect("fleet-next selects the next blocked agent t2 with no host effect", run.fleet.sel === "t2" && run.isOpen("t2") && lastAction(run).delta.runs.length === 0 && lastAction(run).delta.closed.length === 0, { sel: run.fleet.sel, runs: lastAction(run).delta.runs });
    await run.key("escape");
    await run.click("fleet-shells");
    run.expect("fleet-shells shows shells and persists", Boolean(run.byId("card-t9")) && run.storageData.shells === "true" && run.hasText("shells on"), { shells: run.storageData.shells });
    await run.click("fleet-shells");
    run.expect("fleet-shells hides shells again", !run.byId("card-t9") && run.storageData.shells === "false");
    await run.click("fleet-finished");
    run.expect("fleet-finished toggles finished", run.storageData.finished === "true" && run.hasText("finished on"));
    await run.click("fleet-mode");
    run.expect("fleet-mode pins one space like z", run.storageData.mode === '"space"' && Boolean(run.byId("fleet-rail")) && run.hasText("S P A C E · P I N N E D"), { mode: run.storageData.mode, footer: run.textNorm().slice(-120) });
    await run.click("fleet-mode");
    run.expect("fleet-mode returns to auto like z", run.storageData.mode === '"auto"' && !run.byId("fleet-rail"), { mode: run.storageData.mode });
    await run.click("fleet-help");
    const helpEl = run.byId("fleet-help-overlay");
    const helpClose = run.byId("fleet-help-close");
    run.expect("fleet-help opens the shortcut overlay with canonical copy and a visible close control",
      Boolean(helpEl) && run.hasText("Shift+P (⇧p)") && run.hasText("Shift+K (⇧k)") && run.hasText("message peer") && run.hasText("toggle this shortcut help")
        && !run.hasText("Shift+K / Shift-K") && !run.hasText("Shift+P / Shift-P") && run.hasText("? or esc closes")
        && helpEl.__node().calls.some((c) => c[0] === "overflow_y_scrollbar")
        && helpEl.__node().handlers.some((h) => h.event === "scroll_wheel")
        && Boolean(helpClose) && nodeOf(helpClose).styles.w >= 24 && nodeOf(helpClose).styles.h >= 24
        && Boolean(helpClose.__node().tooltip) && hasCall("fleet-help-close", "role", "button") && hasCall("fleet-help-close", "accessibility_label") && hasCall("fleet-help-close", "tab_stop", true),
      { text: run.textNorm().slice(-700), close: helpClose ? { tip: helpClose.__node().tooltip, styles: nodeOf(helpClose).styles } : null });
    const helpText = normTextOf(run.byId("fleet-help-overlay"));
    run.expect("help overlay copy keeps ? or esc closes and Mouse row names card focus and space label double-click",
      helpText.includes("? or esc closes") && helpText.includes("double-click a card focuses") && helpText.includes("double-click a space label"),
      helpText.slice(0, 500));
    await run.click("fleet-help-close");
    run.expect("fleet-help-close closes only the overlay with no closeOverlay or host run", !run.byId("fleet-help-overlay") && Boolean(run.byId("fleet")) && lastAction(run).delta.closed.length === 0 && lastAction(run).delta.runs.length === 0,
      { closed: lastAction(run).delta.closed, runs: lastAction(run).delta.runs });
    await run.click("fleet-help");
    await run.key("escape");
    run.expect("Esc closes the help overlay without closing Fleet", !run.byId("fleet-help-overlay") && Boolean(run.byId("fleet")));
    await run.key("?");
    run.expect("? opens the help overlay", Boolean(run.byId("fleet-help-overlay")));
    await run.key("?");
    run.expect("? closes the help overlay", !run.byId("fleet-help-overlay"));
    const home = planePos(run);
    await run.wheel(40, 30);
    const panned = planePos(run);
    run.expect("wheel pans the overview", panned.x === home.x + 40 && panned.y === home.y + 30, { home, panned });
    await run.click("fleet-home");
    expectPlane(run, home, "after fleet-home resets the overview home");

    await run.resize(620, 320);
    const headerText = run.textNorm().slice(0, 220);
    const overflow = run.byId("header-overflow");
    run.expect("header at 620 keeps FLEET, LIVE, input and errors, WORKING and right controls", headerText.includes("F L E E T") && headerText.includes("L I V E") && headerText.includes("input") && headerText.includes("W O R K I N G") && (headerText.includes("local") || String(run.byId("header-machines-more")?.__node().tooltip ?? "").includes("local")) && Boolean(run.byId("fleet-close")), headerText);
    run.expect("header at 620 collapses secondary counters into a labelled +N status with tooltip", Boolean(overflow) && /^\+\d+$/.test(overflow.__node().texts.join("")) && overflow.__node().tooltip.includes("HEADLESS") && overflow.__node().tooltip.includes("MSGS") && overflow.__node().tooltip.includes("first seen in 30m") && !headerText.includes("H E A D L E S S") && !headerText.includes("M S G S") && overflow.__node().calls.some((c) => c[0] === "role" && c[1] === "status") && overflow.__node().calls.some((c) => c[0] === "accessibility_label" && String(c[1]).includes("HEADLESS")), overflow ? { text: overflow.__node().texts.join(""), tip: overflow.__node().tooltip, calls: overflow.__node().calls } : null);
    run.expect("header overflow tooltip and accessibility label list every secondary counter", Boolean(overflow) && ["DONE", "IDLE", "UNKNOWN", "HEADLESS", "MSGS", "ENDED"].every((k) => overflow.__node().tooltip.includes(k) && overflow.__node().calls.some((c) => c[0] === "accessibility_label" && String(c[1]).includes(k))), overflow ? overflow.__node().tooltip : null);
    const footer620 = run.textNorm().slice(-260);
    run.expect("footer at 620 names r relayout, 0 home, ? help, z and esc", footer620.includes("r relayout") && footer620.includes("0 home") && footer620.includes("? help") && footer620.includes("z") && footer620.includes("esc"), footer620);
    const hint = run.byId("fleet-hint");
    run.expect("footer hint is not truncated", Boolean(hint) && !hint.__node().calls.some((c) => c[0] === "truncate"), hint ? hint.__node().calls : null);
    await run.key("?");
    const help620 = run.byId("fleet-help-overlay");
    const canvasW620 = run.byId("fleet-rail") ? 620 - 184 : 620;
    run.expect("help overlay opens at 620 and fits inside the canvas horizontally", Boolean(help620) && help620.__node().styles.left >= 0 && help620.__node().styles.left + help620.__node().styles.w <= canvasW620 + 1e-6 && help620.__node().styles.w <= canvasW620 - 32 + 1e-6, help620 ? { styles: help620.__node().styles, canvasW620 } : null);
    const legendH620 = run.byId("fleet-legend")?.__node()?.styles.h ?? 24;
    run.expect("help overlay height is bounded and scrollable at 620, lists the full shortcut surface and has a close control",
      Boolean(help620) && help620.__node().styles.max_h <= 320 - 38 - 26 - legendH620 - 20 + 1e-6
        && hasCall("fleet-help-overlay", "role", "dialog") && hasCall("fleet-help-overlay", "accessibility_label")
        && hasCall("fleet-help-overlay", "overflow_y_scrollbar") && help620.__node().handlers.some((h) => h.event === "scroll_wheel")
        && run.hasText("Shift+P (⇧p)") && run.hasText("Shift+K (⇧k)") && run.hasText("message peer") && run.hasText("toggle this shortcut help")
        && Boolean(run.byId("fleet-help-close")),
      help620 ? { styles: help620.__node().styles, calls: help620.__node().calls, handlers: help620.__node().handlers.map((h) => h.event) } : null);
    await run.key("?");
    run.expect("? closes the help overlay at 620 without closing Fleet", !run.byId("fleet-help-overlay") && Boolean(run.byId("fleet")));
    await run.resize(520, 300);
    const header520 = run.textNorm().slice(0, 220);
    run.expect("header at 520 still keeps FLEET, primary counts, machine (shown or behind its +N) and close", header520.includes("F L E E T") && liveShownOrFolded(run, header520) && header520.includes("input") && header520.includes("W O R K I N G") && (header520.includes("local") || String(run.byId("header-machines-more")?.__node().tooltip ?? "").includes("local")) && Boolean(run.byId("fleet-close")) && Boolean(run.byId("header-overflow")), header520);
    for (const [w, h] of [[420, 300], [400, 300]]) {
      await run.resize(w, h);
      const htext = run.textNorm().slice(0, 220);
      const ftext = run.textNorm().slice(-220);
      const hintSmall = run.byId("fleet-hint");
      const machineLocal = run.byId("machine-local");
      const machineMore = run.byId("header-machines-more");
      const machineStatus = machineLocal
        ? true
        : Boolean(machineMore && String(machineMore.__node().tooltip ?? "").includes("local ready")
          && machineMore.__node().calls.some((c) => c[0] === "accessibility_label" && String(c[1]).includes("local ready")));
      run.expect(`at ${w}x${h} header compact keeps FLEET, primary counts, overflow, accessible machine status (visible bit or +M-only) and close while hiding the clock`,
        htext.includes("F L E E T") && liveShownOrFolded(run, htext) && htext.includes("input") && !htext.includes("W O R K I N G") && run.byId("header-overflow").__node().tooltip.includes("WORKING")
          && machineStatus && Boolean(run.byId("fleet-close")) && Boolean(run.byId("header-overflow")) && !/\d\d:\d\d:\d\d/.test(htext),
        { htext, machine: machineLocal ? "local" : machineMore ? machineMore.__node().tooltip : null });
      run.expect(`at ${w}x${h} footer compact keeps all controls and the view state`,
        ["fleet-filter", "fleet-next", "fleet-shells", "fleet-finished", "fleet-home", "fleet-relayout", "fleet-mode", "fleet-help"].every((id) => Boolean(run.byId(id)))
          && /(O V E R V I E W|OVERVIEW|S P A C E|SPACE) · (A U T O|AUTO|P I N N E D|PINNED)/.test(ftext),
        { ftext, hint: hintSmall ? { calls: hintSmall.__node().calls.map((c) => String(c[0])), tooltip: hintSmall.__node__.tooltip } : null });
      run.expect(`at ${w}x${h} hint declares truncation with the full key hint tooltip`,
        Boolean(hintSmall) && hintSmall.__node().calls.some((c) => c[0] === "truncate") && Boolean(hintSmall.__node().tooltip) && /0/.test(String(hintSmall.__node().tooltip)),
        hintSmall ? { calls: hintSmall.__node().calls.map((c) => String(c[0])), tip: hintSmall.__node().tooltip } : null);
    }
    await run.resize(1100, 700);
    const header1100 = run.textNorm().slice(0, 260);
    const msgsBit = run.byId("header-msgs");
    const over1100 = run.byId("header-overflow");
    const msgsShown = Boolean(msgsBit) && header1100.includes("M S G S 30m") && msgsBit.__node().tooltip.includes("first seen in the last 30m") && msgsBit.__node().calls.some((c) => c[0] === "accessibility_label" && String(c[1]).includes("first seen in the last 30m"));
    const msgsBehindOverflow = !msgsBit && Boolean(over1100) && over1100.__node().tooltip.includes("first seen in 30m");
    run.expect("header at 1100 shows secondary counts that fit natively; MSGS names its first-seen window either on its own bit or in the +N tooltip", header1100.includes("H E A D L E S S") && !header1100.includes("first seen") && (msgsShown || msgsBehindOverflow), header1100);
    const footer1100 = run.textNorm().slice(-300);
    run.expect("footer at 1100 names r relayout, 0 home, ? help, z and esc", footer1100.includes("r relayout") && footer1100.includes("0 home") && footer1100.includes("? help") && footer1100.includes("z") && footer1100.includes("esc"), footer1100);
    const card = run.byId("card-t1");
    run.expect("card exposes button role, accessible name and tab stop", Boolean(card) && card.__node().calls.some((c) => c[0] === "role" && c[1] === "button") && card.__node().calls.some((c) => c[0] === "accessibility_label") && card.__node().calls.some((c) => c[0] === "tab_stop" && c[1] === true), card ? card.__node().calls : null);
    const sizes = new Set();
    const walkSizes = (e) => {
      const n = nodeOf(e);
      if (typeof n.styles.text_size === "number") sizes.add(n.styles.text_size);
      for (const c of n.children) if (typeof c !== "string") walkSizes(c);
    };
    walkSizes(run.root);
    run.expect("rendered type scale uses readable sizes 11/12/13/14 with nothing below 11",
      [...sizes].every((s) => s >= 11) && [11, 12, 13, 14].every((s) => sizes.has(s)), [...sizes].sort((a, b) => a - b));
  });

  // Clear filter/space storage for help/header/focus steps.
  run.storage.api.clear();
  await run.step("pointer help exits filter edit while help owns key precedence, small overlays fit above the legend row and scroll", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    await run.key("/");
    await run.type("work");
    await run.click("fleet-help");
    run.expect("pointer fleet-help commits/exits filter edit and opens the overlay over the committed filter", Boolean(run.byId("fleet-help-overlay")) && run.fleet.helpOpen && !run.fleet.filtering && run.fleet.filter === "work", { filtering: run.fleet.filtering, filter: run.fleet.filter, helpOpen: run.fleet.helpOpen });
    await run.key("x");
    run.expect("keys typed while help is open do not edit the filter", run.fleet.filter === "work" && run.fleet.helpOpen && Boolean(run.byId("fleet-help-overlay")), { filter: run.fleet.filter, helpOpen: run.fleet.helpOpen });
    await run.key("?");
    run.expect("? closes help without changing filter/filtering", !run.fleet.helpOpen && !run.byId("fleet-help-overlay") && !run.fleet.filtering && run.fleet.filter === "work" && lastAction(run).delta.closed.length === 0, { filter: run.fleet.filter, filtering: run.fleet.filtering, helpOpen: run.fleet.helpOpen });
    await run.click("fleet-help");
    await run.key("escape");
    run.expect("Esc closes help without clearing the committed filter or closing Fleet", !run.fleet.helpOpen && !run.byId("fleet-help-overlay") && !run.fleet.filtering && run.fleet.filter === "work" && lastAction(run).delta.closed.length === 0, { filter: run.fleet.filter, filtering: run.fleet.filtering });
    await run.key("escape");
    run.expect("after help closes, Esc clears the committed filter", !run.fleet.filtering && run.fleet.filter === "");

    for (const [w, h] of [[620, 320], [520, 300], [420, 300], [400, 300]]) {
      await run.startFresh(crossSpace());
      await run.resize(w, h);
      await run.click("fleet-help");
      const ov = run.byId("fleet-help-overlay");
      const canvasW = run.byId("fleet-rail") ? w - 184 : w;
      run.expect(`help at ${w}x${h} stays inside the scoped canvas width`, Boolean(ov) && ov.__node().styles.left >= 0 && ov.__node().styles.left + ov.__node().styles.w <= canvasW + 1e-6 && ov.__node().styles.w === Math.min(420, canvasW - 32), ov ? { styles: ov.__node().styles, canvasW } : null);
      const legendH = run.byId("fleet-legend")?.__node()?.styles.h ?? 24;
      run.expect(`help at ${w}x${h} declares vertical scroll with wheel stop, bounded max_h above the legend flow row and all 18 rows reachable`,
        Boolean(ov) && ov.__node().styles.max_h <= h - 38 - 26 - legendH - 20 + 1e-6
          && ov.__node().calls.some((c) => c[0] === "overflow_y_scrollbar") && ov.__node().handlers.some((h) => h.event === "scroll_wheel")
          && ov.__node().children.filter((c) => typeof c !== "string").length === 19
          && run.hasText("Mouse") && run.hasText("Esc") && run.hasText("Shift+P (⇧p)") && run.hasText("Shift+K (⇧k)"),
        ov ? { styles: ov.__node().styles, calls: ov.__node().calls.map((c) => String(c[0])), handlers: ov.__node().handlers.map((x) => x.event), kids: ov.__node().children.filter((c) => typeof c !== "string").length } : null);
      const close = run.byId("fleet-help-close");
      run.expect(`help at ${w}x${h} has a 24px labelled close button inside the dialog`, Boolean(close) && nodeOf(close).styles.w >= 24 && nodeOf(close).styles.h >= 24 && Boolean(close.__node().tooltip) && close.__node().calls.some((c) => c[0] === "role" && c[1] === "button") && close.__node().calls.some((c) => c[0] === "accessibility_label") && close.__node().calls.some((c) => c[0] === "tab_stop" && c[1] === true) && close.__node().calls.some((c) => c[0] === "focus" && typeof c[1] === "function"), close ? { styles: nodeOf(close).styles, calls: close.__node().calls } : null);
      await run.click("fleet-help-close");
      run.expect(`help close at ${w}x${h} closes only help with no host run or Fleet close`, !run.byId("fleet-help-overlay") && Boolean(run.byId("fleet")) && lastAction(run).delta.runs.length === 0 && lastAction(run).delta.closed.length === 0, { runs: lastAction(run).delta.runs, closed: lastAction(run).delta.closed });
    }
  });

  run.storage.api.clear();
  await run.step("dynamic header/footer budgets, compact help and five/six-tag overflow hold across widths", async () => {
    const { makeTerm } = await import("../fixtures.mjs");
    const allCounts = () => {
      const now = Date.now();
      const f = overview();
      f.terminals.push(makeTerm("t4", { now, status: "done", title: "Done", labels: { "herdr.space": "s2", "herdr.tab": "tab2" } }));
      f.terminals.push(makeTerm("t5", { now, status: "weird", title: "Unknown", labels: { "herdr.space": "s2", "herdr.tab": "tab2" } }));
      f.agents.push({ address: "t4", space: "s2", tab: "tab2", pane: "p4" }, { address: "t5", space: "s2", tab: "tab2", pane: "p5" });
      return f;
    };
    const multiShort = () => { const f = overview(); f.machines = [{ name: null, layout: "ready" }, { name: "pi", layout: "ready" }, { name: "buildbox", layout: "loading" }]; return f; };
    const longMachines = () => { const f = overview(); f.machines = [{ name: null, layout: "ready" }, { name: "buildbox-remote-arm64", layout: "ready" }, { name: "studio-mac-mini-pro", layout: "loading" }]; return f; };
    const widths = [400, 420, 440, 460, 480, 520, 620, 700, 760, 780, 800, 840, 900, 1000, 1100];
    for (const [fxName, fx] of [["overview", overview], ["allCounts", allCounts], ["multiShort", multiShort], ["longMachines", longMachines]]) {
      for (const w of widths) {
        await run.startFresh(fx());
        await run.resize(w, w < 500 ? 300 : 420);
        const hb = headerFitCheck(run);
        const primaries = ["F L E E T", "input", "err", ...(w >= 520 ? ["W O R K I N G"] : [])].every((s) => hb.leftText.includes(s)) && liveShownOrFolded(run, hb.leftText);
        run.expect(`${fxName} at ${w}: primary header counts stay visible and estimated header fits without clipping`, primaries && hb.totalW <= w + 0.01 && hb.leftW <= hb.leftAvail + 0.01, { width: w, ...hb });
        const hasOverflow = Boolean(run.byId("header-overflow"));
        if (w < 760) run.expect(`${fxName} at ${w}: narrow header shows the labelled header-overflow cue`, hasOverflow && /^\+\d+$/.test(run.byId("header-overflow").__node().texts.join("")) && Boolean(run.byId("header-overflow").__node().tooltip), { text: hasOverflow ? run.byId("header-overflow").__node().texts.join("") : null });
        const machines = ["machine-local", "machine-pi", "machine-buildbox", "machine-buildbox-remote-arm64", "machine-studio-mac-mini-pro"].map((id) => run.byId(id)).filter(Boolean);
        for (const me of machines) {
          const ck = childrenOf(me);
          const nameEl = ck.find((c) => nodeOf(c).tag !== "svg");
          run.expect(`${fxName} at ${w}: visible machine bit truncates with max_w/truncate and full label`, Boolean(nameEl) && Number.isFinite(nodeOf(nameEl).styles.max_w) && (nodeOf(nameEl).calls ?? []).some((c) => c[0] === "truncate") && /^machine .+ · (ready|loading|offline)$/.test(String(me.__node().tooltip ?? "")), { id: me.__node().id, nameStyles: nameEl ? nodeOf(nameEl).styles : null });
        }
        if (w < 440) run.expect(`${fxName} at ${w}: tiny header hides the clock and keeps close`, !/\d\d:\d\d:\d\d/.test(textOf(run.byId("fleet-header"))) && Boolean(run.byId("fleet-close")), textOf(run.byId("fleet-header")));
        await run.key("/");
        await run.type("t");
        await run.key("enter");
        const filtered = headerFitCheck(run);
        run.expect(`${fxName} at ${w}: matches and clear fit`, run.byId("fleet-matches") && run.byId("fleet-filter-clear")
          && filtered.totalW <= w + 0.01 && filtered.leftW <= filtered.leftAvail + 0.01, filtered);
      }
    }

    const footerWidths = [400, 420, 440, 520, 620, 700, 760, 1100];
    for (const w of footerWidths) {
      const h = w < 600 ? 300 : 420;
      await run.startFresh(overview());
      await run.resize(w, h);
      const normal = footerFitCheck(run);
      run.expect(`footer normal ${w}: fixed controls/view fit window and hint fits or declares truncate+tooltip`, normal.fixedTotal <= w + 0.01 && normal.hint && (normal.hint.truncate ? normal.hint.tooltip === normal.hint.text : normal.hint.w <= w - normal.fixed - normal.padW + 0.01), { width: w, ...normal });
      if (w === 400 || w === 620) {
        await run.key("s");
        await run.key("f");
        const on = footerFitCheck(run);
        run.expect(`footer shells/finished on ${w}: fixed controls/view still fit`, on.fixedTotal <= w + 0.01 && Boolean(run.byId("fleet-shells")) && Boolean(run.byId("fleet-finished")), { width: w, ...on });
      }
      for (const [label, q] of [["short26", "q".repeat(26)], ["long100", "q".repeat(100)]]) {
        await run.startFresh(overview());
        await run.resize(w, h);
        await run.click("fleet-filter");
        await run.type(q);
        const edit = footerFitCheck(run);
        run.expect(`footer edit ${label} at ${w}: keep/clear visible/clickable and edit box fits without overlap`, Boolean(run.byId("fleet-filter-keep") && run.byId("fleet-filter-clear")) && run.byId("fleet-filter-keep").__node().handlers.some((x) => x.event === "click") && run.byId("fleet-filter-clear").__node().handlers.some((x) => x.event === "click") && edit.editTotal <= w + 0.01, { width: w, ...edit });
        await run.key("enter");
        const committed = footerFitCheck(run);
        run.expect(`footer committed ${label} at ${w}: pill leaves >=6 visible query chars, full tooltip, hint hidden, filter active and fixed controls/view fit`,
          committed.fixedTotal <= w + 0.01 && Boolean(committed.pill) && Number.isFinite(committed.pill.cap) && committed.pill.cap > committed.pill.iconW + committed.pill.gap
            && committed.pill.textAvail >= 6 * 0.62 * 11 - 0.01 && committed.pill.truncate && committed.pill.overflowHidden
            && Boolean(committed.pill.tooltip && committed.pill.innerTooltip && committed.pill.tooltip === committed.pill.innerTooltip)
            && !run.byId("fleet-hint") && nodeOf(run.byId("fleet-filter")).styles.bg !== undefined,
          { width: w, pill: committed.pill, fixedTotal: committed.fixedTotal, hint: Boolean(run.byId("fleet-hint")) });
      }
    }
    // Scoped committed pill sweep keeps meaningful query text and fixed controls/view inside the window.
    for (const w of [400, 420, 440, 520, 620]) {
      const h = w < 600 ? 300 : 320;
      for (const [label, q] of [["docs", "docs"], ["long100", "q".repeat(100)]]) {
        await run.startFresh(wide());
        await run.resize(w, h);
        await run.key("/");
        await run.type(q);
        await run.key("enter");
        const scoped = footerFitCheck(run);
        const pill = scoped.pill;
        run.expect(`scoped committed ${label} at ${w}: pill is wider than icon+gap with visible query chars, full tooltip, hint hidden and fixed controls/view fit`,
          Boolean(run.byId(w < 476 ? "fleet-picker" : "fleet-rail")) && scoped.fixedTotal <= w + 0.01 && Boolean(pill) && Number.isFinite(pill.cap) && pill.cap > pill.iconW + pill.gap
            && (label === "docs" ? pill.cap >= pill.natural - 0.01 : pill.textAvail >= 6 * 0.62 * 11 - 0.01)
            && pill.truncate && pill.overflowHidden && Boolean(pill.tooltip && pill.innerTooltip && pill.tooltip === pill.innerTooltip)
            && !run.byId("fleet-hint") && nodeOf(run.byId("fleet-filter")).styles.bg !== undefined,
          { width: w, scoped, pill, fixedTotal: scoped.fixedTotal });
        await run.key("escape");
      }
    }

    for (const [w, h] of [[400, 300], [420, 300]]) {
      await run.startFresh(crossSpace());
      await run.resize(w, h);
      await run.click("fleet-help");
      const ov = run.byId("fleet-help-overlay");
      const ovNode = nodeOf(ov);
      const s = ovNode.styles;
      const pad = lastNodeCall(ovNode, "p") ?? 12;
      const gap = s.gap ?? 5;
      const rk = childrenOf(ov);
      const rows = rk.slice(1);
      const innerW = Math.max(0, s.w - pad * 2);
      let contentH = 24 + gap;
      for (const r of rows) {
        const lines = Math.max(1, Math.ceil(estMonoW(textOf(r), nodeOf(r).styles.text_size ?? 11, 0.58) / Math.max(1, innerW)));
        contentH += lines * 15 + gap;
      }
      const allSingleText = rows.length === 18 && rows.every((r) => childrenOf(r).length === 0);
      run.expect(`help ${w}x${h}: compact single-text rows cut content height to <=3x max_h with scroll and close preserved`,
        allSingleText && contentH <= s.max_h * 3 && s.max_h <= h - 38 - 26 - (run.byId("fleet-legend").__node().styles.h ?? 24) - 20 + 1e-6
          && (ovNode.calls ?? []).some((c) => c[0] === "overflow_y_scrollbar") && ovNode.handlers.some((x) => x.event === "scroll_wheel")
          && Boolean(run.byId("fleet-help-close")),
        { w, h, contentH: +contentH.toFixed(1), ratio: +(contentH / s.max_h).toFixed(2), maxH: s.max_h, rows: rows.length, allSingleText });
      await run.click("fleet-help-close");
    }

    // Compact help under three stacked capture statuses stays <=3x max_h with 18 rows/scroll/close preserved.
    {
      const { setHcHook, clearHcHook } = await import("../fakes/herdr.mjs");
      for (const [w, h] of [[400, 300], [420, 300]]) {
        let resolveT1;
        setHcHook("ls", () => ({ code: 1, stdout: "", stderr: "down" }));
        setHcHook("read", (args) => {
          if (args[1] === "t1") return new Promise((resolve) => { resolveT1 = resolve; });
          if (args[1] === "t2") return { code: 1, stdout: "", stderr: "fail" };
          return { code: 0, stdout: "", stderr: "" };
        });
        await run.startFresh(crossSpace());
        await run.resize(w, h);
        const legendH = run.byId("fleet-legend").__node().styles.h;
        await run.click("fleet-help");
        const ov = run.byId("fleet-help-overlay");
        const ovNode = nodeOf(ov);
        const s = ovNode.styles;
        const pad = lastNodeCall(ovNode, "p") ?? 12;
        const gap = s.gap ?? 1;
        const rk = childrenOf(ov).slice(1);
        const innerW = Math.max(0, s.w - pad * 2);
        let contentH = 24 + gap;
        for (const r of rk) {
          const lines = Math.max(1, Math.ceil(estMonoW(textOf(r), nodeOf(r).styles.text_size ?? 11, 0.58) / Math.max(1, innerW)));
          contentH += lines * 15 + gap;
        }
        run.expect(`help ${w}x${h} under 3 stacked statuses: legend <=44px, compact single-text 18 rows, content <=3x max_h, scroll/close preserved`,
          legendH <= 44.01 && rk.length === 18 && rk.every((r) => childrenOf(r).length === 0) && contentH <= s.max_h * 3 + 0.01
            && s.max_h <= h - 38 - 26 - legendH - 20 + 1e-6
            && (ovNode.calls ?? []).some((c) => c[0] === "overflow_y_scrollbar") && ovNode.handlers.some((x) => x.event === "scroll_wheel")
            && Boolean(run.byId("fleet-help-close")),
          { w, h, legendH, contentH: +contentH.toFixed(1), maxH: s.max_h, rows: rk.length });
        resolveT1?.({ code: 0, stdout: "", stderr: "" });
        clearHcHook("ls");
        clearHcHook("read");
        await run.click("fleet-help-close");
      }
    }

    // Six-tag card collapses excess while keeping hot/identity tags readable.
    const now = Date.now();
    const pi = { key: "pi", name: "pi", icon: "icons/pi.svg", tint: false, agent: true, shell: false };
    const tagFx = {
      terminals: [
        makeTerm("t1", { now, status: "working", title: "Lead", labels: { "herdr.space": "s1", "herdr.tab": "tab1" } }),
        makeTerm("pi/t2", { now, parent: "t1", status: "blocked", kind: "permission", program: pi, argv: ["pi", "--model", "opus", "--effort", "low"], template: "reviewer", msg: "Waiting", title: "Worker", labels: { "herdr.space": "pi/s1", "herdr.tab": "pi/tab1" } }),
      ],
      agents: [{ address: "t1", space: "s1", tab: "tab1", pane: "p1", focused: true }],
      spaces: [
        { id: "s1", name: "web", machine: null, branch: "main", active: true, tabs: [{ id: "tab1", name: "1", index: 1 }] },
        { id: "pi/s1", name: "box", machine: "pi", branch: "remote-main", tabs: [{ id: "pi/tab1", name: "1", index: 1 }] },
      ],
      machines: [{ name: null, layout: "ready" }, { name: "pi", layout: "ready" }],
      screens: {},
    };
    await run.startFresh(tagFx);
    await run.resize(1100, 700);
    const tagCardId = run.view().ids.find((id) => /^card-(?!summary|dossier)/.test(id) && id.includes("pi/t2"));
    const tagSummary = run.byId(`card-summary-${tagCardId.slice(5)}`);
    const tagInner = childrenOf(tagSummary)[0];
    const rowEl = childrenOf(tagInner)[2];
    const tagEls = childrenOf(rowEl);
    const tagInfo = tagEls.map((x) => ({ text: normTextOf(x).toUpperCase(), tip: nodeOf(x).tooltip ?? null, shrink: (nodeOf(x).calls ?? []).some((c) => c[0] === "flex_shrink"), truncate: (nodeOf(x).calls ?? []).some((c) => c[0] === "truncate") }));
    const overflowTag = tagInfo.find((x) => /^\+\d+$/.test(x.text));
    run.expect("six-tag card collapses excess into a +N badge listing hidden tags while hot/identity tags stay readable",
      tagInfo.length >= 4 && tagInfo.length < 6 && Boolean(overflowTag) && /hidden tags:/.test(String(overflowTag.tip)) && !overflowTag.shrink
        && tagInfo.some((x) => x.text === "PERMISSION" && !x.shrink && !x.truncate)
        && tagInfo.some((x) => x.text === "OPUS" && !x.shrink && !x.truncate)
        && tagInfo.some((x) => x.text === "REVIEWER" && !x.shrink && !x.truncate),
      { tagInfo, tagCount: tagInfo.length });

    // Long model name: permission stays full, +N badge stays visible/non-shrinking, model truncates with full tooltip.
    const longModel = "claude-sonnet-4-5-20250929";
    const longTagFx = { ...tagFx, terminals: tagFx.terminals.map((t) => t.address === "pi/t2" ? makeTerm("pi/t2", { now, parent: "t1", status: "blocked", kind: "permission", program: pi, argv: ["pi", "--model", longModel, "--effort", "low"], template: "reviewer", msg: "Waiting", title: "Worker", labels: { "herdr.space": "pi/s1", "herdr.tab": "pi/tab1" } }) : t) };
    await run.startFresh(longTagFx);
    await run.resize(1100, 700);
    const longCardId = run.view().ids.find((id) => /^card-(?!summary|dossier)/.test(id) && id.includes("pi/t2"));
    const longSummary = run.byId(`card-summary-${longCardId.slice(5)}`);
    const longRow = childrenOf(childrenOf(longSummary)[0])[2];
    const longGap = nodeOf(longRow).styles.gap ?? 4;
    const longTags = childrenOf(longRow).map((x) => {
      const kn = nodeOf(x);
      const t = normTextOf(x).toUpperCase();
      const natural = 12 + estMonoW(t, kn.styles.text_size ?? 11);
      const cap = Number.isFinite(kn.styles.max_w) ? kn.styles.max_w : Infinity;
      return { text: t, natural, eff: Math.min(natural, cap), cap: kn.styles.max_w ?? null, tooltip: kn.tooltip ?? null, flexNone: (kn.calls ?? []).some((c) => c[0] === "flex_none"), shrink: (kn.calls ?? []).some((c) => c[0] === "flex_shrink"), truncate: (kn.calls ?? []).some((c) => c[0] === "truncate") || childrenOf(x).some((c) => (nodeOf(c).calls ?? []).some((cc) => cc[0] === "truncate")) };
    });
    const longTotal = longTags.reduce((sum, x) => sum + x.eff, 0) + Math.max(0, longTags.length - 1) * longGap;
    const longHot = longTags.find((x) => x.text === "PERMISSION");
    const longBadge = longTags.find((x) => /^\+\d+$/.test(x.text));
    const modelTag = longTags.find((x) => x.tooltip === longModel);
    run.expect("long-model 5+ tag card keeps PERMISSION full, +N badge flex_none visible and model truncated with full tooltip inside 224px",
      Boolean(longHot) && longHot.flexNone && !longHot.shrink && !longHot.truncate
        && Boolean(longBadge) && longBadge.flexNone && !longBadge.shrink && /hidden tags:/.test(String(longBadge.tooltip))
        && Boolean(modelTag) && modelTag.shrink && modelTag.truncate && modelTag.cap <= 224 && String(modelTag.tooltip) === longModel
        && longTotal <= 224.5,
      { longTags, longTotal });
  });

  run.storage.api.clear();
  await run.step("multiple machines are capped with state labels/tooltips while primary header counts stay visible", async () => {
    for (const [w, h] of [[620, 320], [520, 300]]) {
      const f = overview();
      f.machines = [
        { name: null, layout: "ready" },
        { name: "pi", layout: "ready" },
        { name: "buildbox", layout: "loading" },
        { name: "studio-mac", layout: "ready" },
        { name: "gpu-rig", layout: "offline" },
      ];
      await run.startFresh(f);
      await run.resize(w, h);
      const left = run.byId("fleet-header-left");
      const leftText = normTextOf(left);
      const more = run.byId("header-machines-more");
      const local = run.byId("machine-local");
      const headerText = normTextOf(run.byId("fleet-header"));
      run.expect(`at ${w}x${h} header left keeps FLEET, LIVE, input and errors, WORKING and overflow cue`,
        leftText.includes("F L E E T") && liveShownOrFolded(run, leftText) && leftText.includes("input") && leftText.includes("W O R K I N G") && Boolean(run.byId("header-overflow")),
        leftText);
      run.expect(`at ${w}x${h} machines cap to local + +M summary (or all behind +M when the header can't fit local natively) with full state tooltip/accessibility label`,
        Boolean(more) && (local ? more.__node().texts.join("") === "+4" : more.__node().texts.join("") === "+5") && !run.byId("machine-pi") && !run.byId("machine-gpu-rig")
          && ["local ready", "pi ready", "buildbox loading", "studio-mac ready", "gpu-rig offline"].every((s) => String(more.__node().tooltip).includes(s) && more.__node().calls.some((c) => c[0] === "accessibility_label" && String(c[1]).includes(s))),
        more ? { text: more.__node().texts.join(""), tip: more.__node().tooltip, calls: more.__node().calls } : null);
      if (local) run.expect(`at ${w}x${h} visible machine bit names its state by tooltip/accessibility label`,
        local.__node().tooltip === "machine local · ready" && local.__node().calls.some((c) => c[0] === "accessibility_label" && c[1] === "machine local · ready"),
        local ? { tip: local.__node().tooltip, calls: local.__node().calls } : null);
      const clockShown = /\d\d:\d\d:\d\d/.test(headerText);
      run.expect(`at ${w}x${h} close stays visible; the clock yields to controls at 520 and is kept from 900 up`, (w === 520 ? !clockShown : w >= 900 ? clockShown : true) && Boolean(run.byId("fleet-close")), headerText);
    }
  });

  run.storage.api.clear();
  await run.step("focus styles exist on every tab stop, tab order follows header/rail/canvas/footer and no duplicate tab_index", async () => {
    await run.startFresh(overview());
    await run.resize(1100, 700);
    const overviewStops = tabStops(run.root);
    expectFocusableStops(run, overviewStops, "overview");
    const cardStops = overviewStops.filter((s) => (s.id ?? "").startsWith("card-"));
    run.expect("card tile tab stops declare a drawable border width and focused border colour",
      cardStops.length > 0 && cardStops.every((s) => s.border >= 1 && s.focusStyle?.border_color !== undefined),
      cardStops.map((s) => ({ id: s.id, border: s.border, focusStyle: s.focusStyle })));
    const closeIndex = overviewStops.find((s) => s.id === "fleet-close")?.index;
    const footerIds = new Set(["fleet-shells", "fleet-finished", "fleet-home", "fleet-relayout", "fleet-mode", "fleet-help"]);
    const canvasStops = overviewStops.filter((s) => !footerIds.has(s.id) && !s.id.startsWith("fleet-"));
    const footerStops = overviewStops.filter((s) => footerIds.has(s.id));
    run.expect("overview tab order goes header -> canvas -> footer", closeIndex === 3 && overviewStops.find(s => s.id === "fleet-attention")?.index === 0 && canvasStops.length > 0 && footerStops.length === 6 && Math.min(...footerStops.map((s) => s.index)) > Math.max(...canvasStops.map((s) => s.index)), { closeIndex, canvas: canvasStops.map((s) => [s.id, s.index]), footer: footerStops.map((s) => [s.id, s.index]) });

    await run.clickCard("card-t1");
    const openStops = tabStops(run.root);
    expectFocusableStops(run, openStops, "open dossier");
    for (const id of ["act-focus-t1", "act-peek-t1", "act-pin-t1", "act-fold-t1"]) {
      const s = openStops.find((x) => x.id === id);
      run.expect(`${id} has exactly one tab_index and one tab_stop call`, Boolean(s) && s.tabIndexCalls === 1 && s.tabStopCalls === 1 && s.focusCalls >= 1, s ?? null);
    }
    const tabIndex = (id) => openStops.find((s) => s.id === id)?.index ?? -1;
    run.expect("dossier tab order follows visual order: header head -> header close -> body links -> actions",
      tabIndex("open-head-t1") >= 0 && tabIndex("open-head-t1") < tabIndex("open-close-t1")
        && tabIndex("open-close-t1") < tabIndex("go-t1-t2") && tabIndex("go-t1-t2") < tabIndex("act-focus-t1"),
      { head: tabIndex("open-head-t1"), close: tabIndex("open-close-t1"), go: tabIndex("go-t1-t2"), focus: tabIndex("act-focus-t1"), order: openStops.map((s) => [s.id, s.index]) });
    const selectedTile = run.byId("card-t1").__node();
    run.expect("open tile uses group role and the dossier controls have no button role ancestor",
      selectedTile.calls.some((c) => c[0] === "role" && c[1] === "group") && !selectedTile.calls.some((c) => c[0] === "role" && c[1] === "button"),
      selectedTile.calls);

    await run.key("escape");
    await run.resize(620, 320);
    const scopedStops = tabStops(run.root);
    expectFocusableStops(run, scopedStops, "scoped");
    const rail = scopedStops.filter((s) => (s.id ?? "").startsWith("rail-"));
    const canvas = scopedStops.filter((s) => (s.id ?? "").startsWith("card-") || (s.id ?? "").startsWith("stub-") || (s.id ?? "").startsWith("edge-"));
    const footer = scopedStops.filter((s) => footerIds.has(s.id));
    run.expect("scoped tab order places header before rail before canvas before footer",
      Boolean(scopedStops.find((s) => s.id === "fleet-close")) && rail.length >= 3 && canvas.length > 0 && footer.length === 6
        && scopedStops.find((s) => s.id === "fleet-close").index === 3
        && Math.max(...rail.map((s) => s.index)) < Math.min(...canvas.map((s) => s.index))
        && Math.max(...canvas.map((s) => s.index)) < Math.min(...footer.map((s) => s.index)),
      { header: scopedStops.find((s) => s.id === "fleet-close")?.index, rail: rail.map((s) => [s.id, s.index]), canvas: canvas.map((s) => [s.id, s.index]), footer: footer.map((s) => [s.id, s.index]) });
  });

  // Clear storage for empty-hidden-state and malformed-storage steps.
  run.storage.api.clear();
  await run.step("empty state names hidden shells and finished terminals with clickable show controls", async () => {
    const shellOnly = overview();
    shellOnly.terminals = shellOnly.terminals.filter((t) => t.address === "t9");
    shellOnly.agents = [];
    await run.startFresh(shellOnly);
    await run.resize(900, 600);
    run.expect("hidden shell copy names count and category", run.hasText("No agents shown") && run.hasText("1 shell hidden"), run.textNorm().slice(0, 260));
    const showShells = run.byId("empty-show-shells");
    run.expect("hidden shell show control exists with key hint and click handler", Boolean(showShells) && run.hasText("show shells (s)") && showShells.__node().handlers.some((h) => h.event === "click"));
    run.expect("hidden shell show control is a 24px button with role, label and tab stop", Boolean(showShells) && nodeOf(showShells).styles.h >= 24 && nodeOf(showShells).styles.min_h >= 24 && showShells.__node().calls.some((c) => c[0] === "role" && c[1] === "button") && showShells.__node().calls.some((c) => c[0] === "accessibility_label") && showShells.__node().calls.some((c) => c[0] === "tab_stop" && c[1] === true), showShells ? { styles: nodeOf(showShells).styles, calls: showShells.__node().calls } : null);
    await run.click("empty-show-shells");
    run.expect("clicking show shells reveals card-t9", Boolean(run.byId("card-t9")) && run.storageData.shells === "true", run.view().ids);

    const finishedOnly = overview();
    finishedOnly.terminals = [];
    finishedOnly.agents = [];
    finishedOnly.finished = [finishedSummary("t8", { agent: "claude-code", name: "Old runner", title: "Old runner", labels: { "herdr.space": "s1", "herdr.tab": "tab1" }, reason: "exited", exit_code: 0 })];
    await run.startFresh(finishedOnly);
    await run.resize(900, 600);
    run.expect("hidden finished copy names count and category", run.hasText("No agents shown") && run.hasText("1 finished hidden"), run.textNorm().slice(0, 260));
    const showFinished = run.byId("empty-show-finished");
    run.expect("hidden finished show control exists with key hint and click handler", Boolean(showFinished) && run.hasText("show finished (f)") && showFinished.__node().handlers.some((h) => h.event === "click"));
    run.expect("hidden finished show control is a 24px button with role, label and tab stop", Boolean(showFinished) && nodeOf(showFinished).styles.h >= 24 && nodeOf(showFinished).styles.min_h >= 24 && showFinished.__node().calls.some((c) => c[0] === "role" && c[1] === "button") && showFinished.__node().calls.some((c) => c[0] === "accessibility_label") && showFinished.__node().calls.some((c) => c[0] === "tab_stop" && c[1] === true), showFinished ? { styles: nodeOf(showFinished).styles, calls: showFinished.__node().calls } : null);
    await run.click("empty-show-finished");
    run.expect("clicking show finished reveals card-t8", Boolean(run.byId("card-t8")) && run.storageData.finished === "true", run.view().ids);
  });

  run.storage.api.clear();
  await run.step("malformed persisted view storage falls back to safe defaults", async () => {
    const bad = {
      folded: JSON.stringify({ t1: true }),
      shells: JSON.stringify("yes"),
      finished: JSON.stringify(3),
      ended: JSON.stringify(["t2"]),
      log: JSON.stringify({ not: "an array" }),
      history: JSON.stringify([1, 2, 3]),
      pan: JSON.stringify("nope"),
      mode: JSON.stringify("weird"),
      space: JSON.stringify(99),
      spacePans: JSON.stringify([1, 2]),
      moved: JSON.stringify("x"),
    };
    for (const [k, v] of Object.entries(bad)) run.storage.api.setItem(k, v);
    await run.startWith(overview());
    await run.resize(1100, 700);
    run.expect("malformed storage renders safely with defaults", Boolean(run.byId("card-t1")) && Boolean(run.byId("card-t2")) && !run.byId("card-t9") && run.fleet.mode === "auto" && run.fleet.space === null && run.fleet.panned === false, { mode: run.fleet.mode, space: run.fleet.space, panned: run.fleet.panned });
    run.expect("malformed pan falls back to origin and auto-centres", run.fleet.pan.x === 0 && run.fleet.pan.y === 0 && planePos(run).x > 0, { pan: run.fleet.pan, plane: planePos(run) });
    run.expect("malformed folded does not hide t2", Boolean(run.byId("card-t2")) && run.fleet.folded instanceof Set && run.fleet.folded.size === 0, { folded: Array.from(run.fleet.folded) });
    run.expect("malformed flags, log, ended, spacePans and moved fall back to empty/false defaults",
      run.fleet.showShells === false && run.fleet.showFinished === false && run.fleet.log.length === 0
        && Object.keys(run.fleet.ended).length === 0 && Object.keys(run.fleet.spacePans).length === 0 && Object.keys(run.fleet.moved).length === 0,
      { shells: run.fleet.showShells, finished: run.fleet.showFinished, log: run.fleet.log.length, ended: run.fleet.ended, spacePans: run.fleet.spacePans, moved: run.fleet.moved });
    run.expect("malformed history falls back to valid span arrays",
      Object.values(run.fleet.history).every((v) => Array.isArray(v) && v.every((e) => Array.isArray(e) && e.length >= 2 && Number.isFinite(e[0]) && typeof e[1] === "string")),
      run.fleet.history);
    await run.key("/");
    await run.type("t2");
    run.expect("malformed log/history do not break filter/render", Boolean(run.byId("card-t2")), run.view().ids);
  });

  run.storage.api.clear();
  await run.step("cold reopen restores the persisted overview pan and home resets it", async () => {
    await run.startFresh(crossSpace());
    await run.resize(700, 700);
    const clean = planePos(run);
    await run.wheel(25, 15);
    const moved = planePos(run);
    run.expect("wheel pans the overview by the wheel delta", moved.x === clean.x + 25 && moved.y === clean.y + 15, { clean, moved });
    expectStoredJson(run, "pan", moved, "after wheel on overview");
    await run.coldReopen();
    await run.resize(700, 700);
    expectPlane(run, moved, "cold reopen restores the persisted overview pan");
    run.expect("cold reopen keeps the stored pan valid", storedValue(run, "pan") !== undefined, { pan: run.storageData.pan });
    expectStoredJson(run, "pan", moved, "cold reopen restores the exact stored overview pan");
    run.expect("cold reopen marks the overview as panned", run.fleet.panned === true, { panned: run.fleet.panned });
    await run.click("fleet-home");
    expectPlane(run, clean, "fleet-home resets the overview home after cold reopen");
    run.expect("fleet-home clears the overview panned state and removes stored pan", run.fleet.panned === false && storedValue(run, "pan") === undefined, { panned: run.fleet.panned, pan: run.storageData.pan });
    await run.coldReopen();
    await run.resize(700, 700);
    expectPlane(run, clean, "cold reopen after fleet-home shows the clean home");
    run.expect("cold reopen after fleet-home is un-panned with no stored pan", run.fleet.panned === false && storedValue(run, "pan") === undefined, { panned: run.fleet.panned, pan: run.storageData.pan });
    await run.key("0");
    expectPlane(run, clean, "0 keeps the overview at home with no stored pan");
    run.expect("0 leaves stored pan absent", storedValue(run, "pan") === undefined && run.fleet.panned === false, { panned: run.fleet.panned, pan: run.storageData.pan });
  });

  // Clear log/history left by the crossSpace step so this independent fresh-start step begins empty.
  run.storage.api.clear();
  await run.step("whitespace-only filter is treated as no filter and long no-match copy is constrained", async () => {
    const { empty, overview } = await import("../fixtures.mjs");
    await run.startFresh(empty());
    await run.resize(900, 600);
    await run.key("/");
    await run.type(" ");
    const beforeText = run.textNorm();
    await run.key("enter");
    const committedText = run.textNorm();
    run.expect("whitespace-only edit on empty fleet keeps neutral empty copy and never shows Nothing matches", beforeText.includes("No agents yet") && !beforeText.includes("Nothing matches"), beforeText.slice(-200));
    run.expect("whitespace-only query commits no filter, no pill and neutral empty copy", run.fleet.filter === "" && !run.byId("fleet-filter-pill") && committedText.includes("No agents yet") && !committedText.includes("Nothing matches"), { filter: run.fleet.filter, text: committedText.slice(-200) });
    await run.key("escape");
    const wsEsc = lastAction(run).delta.closed;
    run.expect("Esc after whitespace-only filter closes Fleet in the normal ladder with one closeOverlay", wsEsc.length === 1 && wsEsc[0]?.id === "fleet", wsEsc);

    await run.startFresh(overview());
    await run.resize(900, 600);
    await run.key("/");
    await run.type(" ");
    await run.key("enter");
    run.expect("whitespace-only filter on populated fleet keeps all cards, no Nothing matches and no pill", Boolean(run.byId("card-t1")) && Boolean(run.byId("card-t2")) && Boolean(run.byId("card-t3")) && !run.hasText("Nothing matches") && !run.byId("fleet-filter-pill") && run.fleet.filter === "", { filter: run.fleet.filter, ids: run.view().ids });

    for (const [w, h] of [[400, 700], [420, 700]]) {
      await run.startFresh(overview());
      await run.resize(w, h);
      const q = "z".repeat(105);
      await run.key("/");
      await run.type(q);
      const emptyEl = run.byId("fleet-empty");
      const en = nodeOf(emptyEl);
      const textEl = childrenOf(emptyEl)[0];
      const tn = nodeOf(textEl);
      const canvasW = run.byId("fleet-rail") ? w - 184 : w;
      run.expect(`long no-match copy at ${w}x${h} is constrained to canvas width with wrap/tooltip`,
        Number.isFinite(en.styles.max_w) && en.styles.max_w <= canvasW
          && Number.isFinite(tn.styles.max_w) && tn.styles.max_w <= canvasW
          && (tn.calls ?? []).some((c) => c[0] === "whitespace_normal")
          && typeof tn.tooltip === "string" && tn.tooltip.includes(q),
        { canvasW, emptyStyles: en.styles, textStyles: tn.styles, tooltipLen: tn.tooltip?.length ?? 0 });
      await run.key("escape");
    }
  });

  run.storage.api.clear();
  await run.step("empty fleet filter shows Nothing matches and Esc clears it", async () => {
    await run.startFresh(empty());
    await run.resize(900, 600);
    await run.key("/");
    await run.type("x");
    run.expect("empty filter shows exact no-match message", run.hasText('Nothing matches "x".'));
    run.expect("footer shows active filter query", run.hasText("filter: x"));
    await run.key("escape");
    run.expect("Esc clears the empty filter", run.fleet.filter === "" && !run.fleet.filtering && !run.hasText("Nothing matches"));
    run.expect("empty canvas keeps the no-agents message", run.hasText("No agents yet."));
  });
}
