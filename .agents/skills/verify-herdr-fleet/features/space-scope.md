# Space scope and rail

When the whole fleet cannot fit the window (or the user pins one space with `z`), Fleet shows one space at a time with a rail listing the spaces on the left. Users switch spaces from the rail, with `[`/`]`, by double-clicking a space's label in the overview, or by following a message chip to another space.

## Sub-features

- `scope-auto` switches to the scoped view and shows `fleet-rail` when the overview does not fit.
- `scope-rail` lists each space with its rollup state, blocked count, agent count and branch; empty spaces sit at the bottom under `EMPTY`.
- `scope-rail-click` selects a rail row and persists the shown space.
- `scope-keys` switches spaces with `]`/`[`, pins a view with `z` (footer shows `PINNED`), and returns home with `0`.
- `scope-label-open` double-clicks a space's label in the overview (`area-<space id>`) to open that space alone.
- `scope-stub` draws a chip (`stub-<local>-<far>`) for a message leaving the shown space; clicking it switches to the other agent's space and selects that agent.

## How to get to it (user POV)

- Make the window small enough that the fleet does not fit, or press `z` to pin one space.
- Click a space in the left rail, press `[` or `]`, double-click a space's label in the overview, or click a cross-space message chip at the right edge of a card.

## Driving it with the Fleet driver

Preconditions:

- `doctor` passes.
- Fixture `wide` at 620×320 forces scoping; fixture `overview` at 1100×700 has area labels; fixture `crossSpace` has `t1` in `web` and `t4` in `docs` with a parsed message from `t1` to `t4`.
- Runs start from a fresh Fleet; storage may carry state between steps within a scenario.

- **Auto scope.** Run `node .agents/skills/verify-herdr-fleet/drive.mjs run spaceScope --run-id scope-1`. With `wide` at 620×320 assert `fleet-rail`, `rail-space:s1`, `rail-space:s2`, a `▸` selected marker and footer `SPACE`.
- **Rail click and keys.** Click `rail-space:s2`; storage `space` contains `s2`. Press `]` and `[`; press `z`; storage `mode` changes and footer shows `PINNED`.
- **Label double-click.** Start `overview` at 1100×700; press `area-space:s1` with click count 2 (`mouseDown(..., {clickCount:2})`); assert `fleet-rail` appears and storage `mode` is `"space"`.
- **Cross-space chip.** Start `crossSpace` at 620×320, click `rail-space:s1` if needed, assert `stub-t1-t4` exists; click it and assert `open-t4` is shown and storage `space` moved to `s2`.
- **Proof.** Artifacts in `artifacts/verify-herdr-fleet/scope-1/` list every assertion and the effects/snapshots for each step.

## Gotchas

- Space ids are `space:s1` etc., so the rail handle is `rail-space:s1` and the area label handle is `area-space:s1`.
- Space labels do not exist in the scoped view (the rail and heading replace them); the double-click-label path only applies in the overview.
- A message chip appears only for a message that has been parsed into Fleet's log; the fixture must supply the `<hc>` screen block and the agent turns must differ.
- `z` pins the *other* view: from automatic scoping it pins the overview, and pressing it again returns to automatic.
- `0` only resets the pan; it does not change which space is shown.
- The harness drives handlers, not the actual pointer geometry; rail hover, label cursor, scrolling in the rail and window resizing behavior remain unverified.
