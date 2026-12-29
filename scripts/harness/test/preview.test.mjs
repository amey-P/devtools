// The HTML preview renderer and the fixture scenes it is used with: flags translate, paths reach the real
// handlers, and the invented bead+git scene renders without errors in both themes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderTree } from "../preview-html.mjs";
import { load } from "../host.mjs";
import fixture from "../../../.agents/skills/verify-herdr-beads-git/fixtures/beads-git.mjs";

test("flag styles with no arguments become CSS, and values keep px", () => {
  const tree = { tag: "h_flex", id: "row", styles: { items_center: [], gap: [6], px: [10], flex_none: [], truncate: [] }, moving: [], handlers: [], kids: ["Title"] };
  const out = renderTree(tree, { root: "/tmp", modDir: "/tmp" });
  assert.match(out.css, /display:flex/);
  assert.match(out.css, /flex-direction:row/);
  assert.match(out.css, /align-items:center/);
  assert.match(out.css, /gap:6px/);
  assert.match(out.css, /padding-left:10px/);
  assert.match(out.css, /text-overflow:ellipsis/);
  assert.match(out.html, /Title/);
});

test("rendered data-p paths click the bead card through the host's real handlers", async () => {
  const scene = fixture.scenes["beads-board"];
  const { host, copy } = await scene.mount({ theme: "dark", size: scene.size, load });
  try {
    const rendered = renderTree(copy.tree, { root: host.home, modDir: scene.modDir });
    const m = rendered.html.match(/data-p="([^"]+)" data-id="card-shop-2"/);
    assert.ok(m, "card-shop-2 is rendered with a path");
    const path = m[1].split(".").map(Number);
    await copy.clickPath(path, { quiet: true });
    assert.ok(copy.text(copy.tree).includes("Index the shelves"));
    assert.equal(copy.view.shown, "shop-2");
  } finally {
    host.close();
  }
});

test("every bead+git scene renders in dark and light with its expected identity", async () => {
  const expect = {
    "beads-sidebar": "Checkout the basket",
    "beads-sidebar-rail": "P0",
    "beads-sidebar-short": "Blocked",
    "beads-sidebar-empty": "No beads here",
    "beads-board": "Launch the shop",
    "beads-board-narrow": "Ready only",
    "beads-board-error": "database is locked",
    "git-sidebar": "Recent",
    "git-sidebar-closed": "main",
    "git-sidebar-rail": "main",
    "git-window": "All 3",
    "git-window-detail": "Index the shelves",
  };
  for (const name of Object.keys(expect)) {
    for (const theme of ["dark", "light"]) {
      const scene = fixture.scenes[name];
      const { host, copy } = await scene.mount({ theme, size: scene.size, load });
      try {
        const out = renderTree(copy.tree, { root: host.home, modDir: scene.modDir });
        assert.ok(out.html.length > 100, `${name} ${theme}: rendered HTML is empty`);
        assert.ok(copy.text(copy.tree).includes(expect[name]), `${name} ${theme}: missing ${expect[name]}`);
        assert.doesNotMatch(out.html, /undefined|NaN/);
      } finally {
        host.close();
      }
    }
  }
});
