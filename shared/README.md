# shared

`motion.js`: how the Herdr mods move. Values, reduced motion (**Reduce motion** in Settings > Look, the
minimal layout's `reduce_motion`), and what is on show. A mod can't import from outside its
own folder, so each has an identical copy.

**Adopt it**

1. `cp shared/motion.js <mod folder>/`. The test finds the copy by its name.
2. In `render()`: `const m = motion(layoutOptions());`
3. Replace `.transition(prop, policy)` and `.spring(prop, policy)` with `m.to(el, prop, policy)`, and `.loop("opacity", …)`
   with `m.pulse(el, …)`. Your own numbers are fine. A test fails on any direct call left in the folder.

Use `Presence` when things come and go: entrances, rows that fade where they were, a window that retracts. It takes the
time as an argument, and `follow()` gives it timers. Give what is `leaving` no handlers, and don't act on a press within
`GUARD_MS` of something new appearing under the pointer: it is a double-click's second click.

**Change it**: edit `shared/motion.js`, run the tests, and run the `cp` commands they print.

**Test it**

| | Run | Shows |
|---|---|---|
| Logic | `node --test shared/test/*.mjs` | phases, timing, reduced rules |
| A real view, fake Herdr and clock | `scripts/harness/host.mjs`, see `herdr-peruse/test/notch.test.mjs` | what is drawn when, what a click does, what really animates (`host.moves`) |
| The tests notice a break | `scripts/harness/breaks.mjs`, see `herdr-peruse/test/notch.breaks.mjs` | each break, made on purpose, fails the test named for it |
| Loads in Herdr | `herdr-app check <mod folder>` | the first frame |
| Real frames, 4x slower | `scripts/harness/lab.mjs`, see its header | shape, order, clipping |
| A person | | feel, clicks, keys, focus |

The lab opens a dev copy at the right of the live Herdr window for up to 15 seconds. It never takes the keyboard.
