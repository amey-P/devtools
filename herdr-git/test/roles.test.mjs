import { test } from "node:test";
import assert from "node:assert/strict";
import { contrast } from "../../herdr-fleet/fleet/palette.js";
import { roles } from "../ui.js";
import { layout, rowPaths, ROW } from "../graph.js";
import { railMark } from "../worktrees.js";

test("semantic text and graph marks pass Fleet contrast on light and dark chrome", () => {
  for (const background of ["#f4f6fa", "#131519"]) {
    const t = roles({ background, accent: background });
    for (const surface of [t.background, t.chrome, t.surface, t.raised, t.hover, t.selected]) {
      for (const ink of [t.foreground, t.dim, t.muted, t.error, t.added, t.blocked])
        assert.ok(contrast(ink, surface) >= 4.5, ink + " on " + surface);
      for (const mark of [t.lane, t.accent])
        assert.ok(contrast(mark, surface) >= 3, mark + " on " + surface);
      assert.ok(contrast(t.foreground, surface) > contrast(t.lane, surface));
    }
  }
});

test("rail marks prioritize unresolved paths, operation, dirty, clean and unknown", () => {
  const op = { op: "merge" }, status = { changes: new Map(), conflicts: [] };
  assert.equal(railMark(null, null), "?");
  assert.equal(railMark(status, null), "✓");
  status.changes.set("file", []);
  assert.equal(railMark(status, null), "1");
  assert.equal(railMark(status, op), "M");
  status.conflicts.push({ path: "file" });
  assert.equal(railMark(status, op), "!1");
});

test("dashed WIP joins the solid trunk and a crossing parent retains a separate secondary stroke", () => {
  const { rows } = layout([
    { hash: "wip", parents: ["head"], wip: true },
    { hash: "head", parents: ["left", "middle", "right"] },
    { hash: "left", parents: ["right"] },
    { hash: "middle", parents: ["right"] },
    { hash: "right", parents: [] },
  ]);
  const builder = { stroke: () => ({
    lines: [], dash_array() { this.dashed = true; return this; },
    move_to(x, y) { this.start = [x, y]; return this; },
    line_to(x, y) { this.lines.push([...this.start, x, y]); return this; },
    cubic_bezier_to(x, y) { return this.line_to(x, y); }, build() { return this; },
  }) };
  const paths = i => rowPaths(rows[i], x => x, builder);
  assert.equal(ROW, 28);
  assert.ok(paths(0)[0].path.dashed && paths(1).some(p => p.path.dashed));
  assert.ok(rows[1].merge);
  assert.ok(paths(1).some(p => p.trunk && !p.path.dashed));
  const lanes = paths(2).filter(p => !p.trunk).flatMap(p => p.path.lines);
  assert.ok(lanes.some(([a,, b]) => a === 0 && b === 2));
  assert.ok(lanes.some(([a,, b]) => a === 1 && b === 1));
});
