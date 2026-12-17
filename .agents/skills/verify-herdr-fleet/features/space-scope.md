# Space scope and rail

When the whole fleet cannot fit the window (or the user pins one space with `z`), Fleet shows one space at a time with a rail listing the spaces on the left. Users switch spaces from the rail, with `[`/`]`, by double-clicking a space's label in the overview, or by following a message chip to another space.

## Sub-features

- `scope-auto` switches to the scoped view and shows `fleet-rail` when the overview does not fit.
- `scope-rail` lists each space with its rollup state, blocked count, agent count and branch; empty spaces sit at the bottom under `EMPTY`.
- `scope-rail-click` selects a rail row and persists the shown space.
- `scope-keys` switches spaces with `]`/`[`, pins a view with `z` (footer shows `PINNED`), and returns home with `0`; while scoped, `0` resets only the shown space's stored `spacePans` entry.
- `scope-label-open` double-clicks a space's label in the overview (`area-<space id>`) to open that space alone and persist that choice across a cold reopen.
- `scope-stub` draws a chip (`stub-<local>-<far>`) for a message leaving the shown space; clicking it switches to the other agent's space and selects that agent.

## How to get to it (user POV)

- Make the window small enough that the fleet does not fit, or press `z` to pin one space.
- Click a space in the left rail, press `[` or `]`, double-click a space's label in the overview, or click a cross-space message chip at the right edge of a card.

## Driving it with the Fleet driver

Preconditions:

- `doctor` passes.
- Fixture `wide` at 620×320 forces automatic scoping (`space:s1` web holds `t10`–`t12`, `space:s2` docs holds `t13`–`t15`); fixture `overview` at 1100×700 has area labels (`t1`/`t2` in web, `t3` in docs); fixture `crossSpace` has `t1` in web, `t3`/`t4` in docs, and a parsed message from `t1` to `t4`.
- Runs start from a fresh Fleet; storage may carry state between steps within a scenario. Storage `space` and `mode` are asserted as exact serialized values (`JSON.stringify("space:s2")`, `JSON.stringify("auto")`, etc.), not substrings; a missing key is asserted absent.

- **Auto scope.** Run `node .agents/skills/verify-herdr-fleet/drive.mjs run spaceScope --run-id scope-1`. With `wide` at 620×320 assert `fleet-rail`; `rail-space:s1` is selected (marker `▸`, name weight 700, highlight `bg`) while `rail-space:s2` is unselected (marker empty, weight 400, no `bg`); `rail-space:s1` row text is exactly `▸ ▲ web ▲1 3 ⎇ main` (blocked rollup `▲`, blocked count `▲1`, agent count `3`, branch `⎇ main`) and `rail-space:s2` row text is exactly `○ docs 3 ⎇ docs` (idle rollup `○`, agent count `3`, no blocked count, branch `⎇ docs`); the normalized rail text includes `E M P T Y scratch`, and there is no `rail-space:s3` row; visible cards are exactly `card-t10`, `card-t11`, `card-t12`; overview area labels are absent; footer shows `SPACE · AUTO`; storage `space` and `mode` are absent.
- **Rail click and bracket keys.** Click `rail-space:s2`: `s2` row selected, cards exactly `card-t13`–`card-t15`, footer `SPACE · AUTO`, storage `space` is serialized `"space:s2"` and `mode` still absent. Press `]`: wraps to `s1`, row `s1` selected, cards exactly `card-t10`–`card-t12`, storage `space` serialized `"space:s1"`. Press `[`: returns to `s2`, row `s2` selected, cards exactly `card-t13`–`card-t15`, storage `space` serialized `"space:s2"`. Assert exact selected marker/style, cards, and storage after each key (a no-op `stepSpace` fails the `]` assertion).
- **Pinning with `z`.** From scoped auto at `s2`, press `z`: storage `mode` is serialized `"overview"`, rail disappears, area labels and all six wide cards appear, footer shows `OVERVIEW · PINNED`, storage `space` stays serialized `"space:s2"`. Press `z` again: storage `mode` is serialized `"auto"`, rail returns with `s2` selected, cards are exactly `s2`'s, footer shows `SPACE · AUTO` and no `PINNED`.
- **Label double-click and cold reopen.** With storage carrying `space` `"space:s2"` and mode `"auto"`, start `overview` at 1100×700: assert unscoped with area labels, cards `t1`, `t2`, `t3`, and stored `space` still `s2`. Press `area-space:s1` with click count 2 (`mouseDown("area-space:s1", { clickCount: 2 })`) then `render()`: rail shows `s1` selected, cards are exactly `card-t1`, `card-t2` (docs `card-t3` absent), footer `SPACE · PINNED`, storage `mode` serialized `"space"`. Call `coldReopen()` (same storage file, blank screens, fresh host log): assert `s1` is still selected, cards are still exactly `card-t1`, `card-t2`, `card-t3` is still absent, footer stays `SPACE · PINNED`, and storage `space` is serialized `"space:s1"` with `mode` serialized `"space"`. Reverting the label handler to assign `this.space` directly fails this cold-reopen chosen-space assertion.
- **Cross-space chip.** Start `crossSpace` at 620×320; click `rail-space:s1` if needed and assert `s1` selected, cards exactly `card-t1`, `card-t2`, stored `space` `s1` and mode `"space"`; assert `stub-t1-t4` exists. Click `stub-t1-t4`: `open-t4` is shown, `s2` row is selected, visible closed cards are exactly `card-t3` (the open `t4` replaced `card-t4`, and web cards are absent), footer `SPACE · PINNED`, storage `space` serialized `"space:s2"` and `mode` serialized `"space"`.
- **Scoped pan reset with `0`.** On fresh storage start `wide` at 620×320, assert `fleet-rail`, assert no stored `spacePans`, assert `rail-space:s1` selected, and record the rendered plane origin `home`. `wheel(40, 30)` moves the plane to `home + (40, 30)` and stores `spacePans` as `{"space:s1":{"x":40,"y":30}}`. Press `]` to show `s2`: the plane is at `home` because `s2` has no pan yet. `wheel(13, -7)` moves it to `home + (13, -7)` and stores `spacePans` as `{"space:s1":{"x":40,"y":30},"space:s2":{"x":13,"y":-7}}`. Press `[` back to `s1`: the plane returns to `home + (40, 30)`. Press `0`: the plane returns to `home`, `rail-space:s1` stays selected, and stored `spacePans` is exactly `{"space:s1":{"x":0,"y":0},"space:s2":{"x":13,"y":-7}}`, leaving `s2` untouched. A scoped `0` that is a no-op fails the plane and `spacePans` assertions.
- **Proof.** Artifacts in `artifacts/verify-herdr-fleet/scope-1/` list every assertion and the effects/snapshots for each step, including per-action storage deltas and the cold-reopen action. Mutation proof (scratch copy only): making `stepSpace()` a no-op fails the `]`/`[` row/cards/storage assertions; reverting the `area-<space id>` handler to `this.space = a.id` fails the cold-reopen chosen-space assertion; dropping rail branch labels and the `EMPTY` list fails the exact rail-row content and `E M P T Y scratch` assertions; making scoped `0` a no-op fails the scoped pan plane and `spacePans` assertions; the unmodified Fleet passes.

## Gotchas

- Space ids are `space:s1` etc., so the rail handle is `rail-space:s1` and the area label handle is `area-space:s1`; `rail-space:s1` and `area-space:s1` are different parts of the view.
- Space labels do not exist in the scoped view (the rail and heading replace them); the double-click-label path only applies in the overview, and `mouseDown` does not render by itself, so call `render()` after it.
- A rail click persists only `space`; `mode` is not written until `z` or the label double-click calls `setMode`. Do not assert `mode` exists after a rail click on fresh storage.
- Label double-click must go through the persistence path (`showSpace` + `setMode`); direct assignment of `this.space` leaves storage on the old space and only shows up after `coldReopen()`.
- A message chip appears only for a message that has been parsed into Fleet's log; the fixture must supply the `<hc>` screen block and the agent turns must differ. Clicking the chip selects the far agent, so that agent's closed card is replaced by its open dossier.
- `z` pins the *other* view: from automatic scoping it pins the overview, and pressing it again returns to automatic. In an unscoped overview it pins one space instead. On that path `z` writes `mode` but does not serialize the chosen `space`; a cold reopen re-derives the first space from current data. Do not assert a stored `space` after pinning from the unscoped overview unless that behavior is changed.
- `0` only resets the pan; it does not change which space is shown. In the scoped view it writes `{x:0,y:0}` for only the shown space's `spacePans` entry, leaving other spaces' pans untouched; in the unscoped overview it clears `panned` and leaves stored `pan` unchanged.
- The harness drives handlers, not the actual pointer geometry; rail hover, label cursor, scrolling in the rail and window resizing behavior remain unverified.
