// Scenario recipe for the Fleet headless driver. Uses Run steps/expect so artifacts stay traceable.
import { find, nodeOf } from "../element.mjs";

const S1 = "space:s1";
const S2 = "space:s2";

function railRow(run, spaceId) {
  const row = run.byId(`rail-${spaceId}`);
  if (!row) return null;
  const n = row.__node();
  const marker = find(row, (_e, c) => c.styles?.w === 8 && c.styles?.text_size === 11);
  const name = find(row, (_e, c) => c.styles?.font_weight !== undefined);
  return {
    id: n.id,
    marker: marker ? marker.__node().texts.join("") : null,
    weight: name ? name.__node().styles.font_weight : null,
    bg: n.styles.bg ?? null,
  };
}

function expectRail(run, selected, label) {
  const rows = [S1, S2].map((space) => ({ space, row: railRow(run, space) }));
  run.expect(
    `${label}: rail rows are space:s1 and space:s2`,
    rows.every(({ row }) => row !== null),
    rows.map(({ space, row }) => ({ space, present: Boolean(row), row })),
  );
  const on = rows.find(({ row }) => row && row.marker === "▸");
  run.expect(
    `${label}: selected rail row is ${selected}`,
    Boolean(on) && on.space === selected && on.row.weight === 700 && on.row.bg !== null,
    { selected, rows },
  );
  for (const { space, row } of rows) {
    if (!row || space === selected) continue;
    run.expect(
      `${label}: ${space} row is unselected (empty marker, weight 400, no highlight)`,
      row.marker === "" && row.weight === 400 && row.bg === null,
      row,
    );
  }
}

function cardIds(run) {
  const out = [];
  const walk = (e) => {
    const n = nodeOf(e);
    if (typeof n.id === "string" && n.id.startsWith("card-")) out.push(n.id);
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

export async function spaceScope(run) {
  const { wide, overview, crossSpace } = await import("../fixtures.mjs");

  await run.step("a fleet that cannot fit opens scoped to web with a rail", async () => {
    await run.startWith(wide());
    await run.resize(620, 320);
    run.expect("rail visible", Boolean(run.byId("fleet-rail")));
    run.expect("area labels absent in scoped view", !run.byId("area-space:s1") && !run.byId("area-space:s2"));
    expectRail(run, S1, "auto scope");
    expectCards(run, ["card-t10", "card-t11", "card-t12"], "auto scope");
    run.expect("footer shows space auto", run.hasText("S P A C E · A U T O"));
    expectStorage(run, "auto scope", { space: null, mode: null });
  });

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

  await run.step("double-clicking a space label opens that space and persists it across a cold reopen", async () => {
    await run.startWith(overview());
    await run.resize(1100, 700);
    run.expect("overview starts unscoped with area labels", !run.byId("fleet-rail") && Boolean(run.byId("area-space:s1")) && Boolean(run.byId("area-space:s2")));
    expectCards(run, ["card-t1", "card-t2", "card-t3"], "overview precondition");
    expectStorage(run, "overview precondition", { space: S2, mode: "auto" });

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

  await run.step("stub chip jumps to the other space and selects the far agent", async () => {
    await run.startWith(crossSpace());
    await run.resize(620, 320);
    run.expect("rail present before choosing a space", Boolean(run.byId("fleet-rail")));
    await run.click("rail-space:s1");
    expectRail(run, S1, "before stub jump (web selected)");
    expectCards(run, ["card-t1", "card-t2"], "before stub jump (web)");
    expectStorage(run, "before stub jump (web)", { space: S1, mode: "space" });
    run.expect("stub chip for t1 -> t4", Boolean(run.byId("stub-t1-t4")));

    await run.click("stub-t1-t4");
    run.expect("far agent t4 is open", Boolean(run.byId("open-t4")));
    expectRail(run, S2, "after stub jump");
    expectCards(run, ["card-t3"], "after stub jump (docs with t4 open)");
    run.expect("t4 card is replaced by its open dossier and web cards are absent", !run.byId("card-t4") && !run.byId("card-t1") && !run.byId("card-t2"));
    run.expect("footer shows space pinned after stub jump", run.hasText("S P A C E · P I N N E D"));
    expectStorage(run, "after stub jump", { space: S2, mode: "space" });
  });
}
