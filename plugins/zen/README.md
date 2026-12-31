# Zen for Pi

See your prompts and the agent’s replies without scrolling past tool output.
Consecutive tool calls, their results, thinking, and progress text attached to
calls share a single line:

```text
 ▸ 7 tool calls · 1 failed  ctrl+o
```

Zen starts on. Press **Ctrl+Alt+Z** (**Ctrl+Option+Z** on Mac) to switch to
standard Pi or back to Zen. Returning to Zen folds the transcript.

Press **Ctrl+O** to expand the whole transcript, and again to fold it. This
follows Pi’s `app.tools.expand` binding. Expanded thinking follows Pi’s own
Ctrl+T preference. A reply without intermediate work gets no extra line.

Requests for input, interruptions, request errors, and other extensions’ messages
stay visible. Standalone assistant text streams normally; it folds only when
a tool call appears in that message. Nested tools count as their parent row.

## Use

From the repo root, try it for one session or opt in:

```sh
pi -e ./plugins/zen
./install.sh install plugins zen pi
./install.sh uninstall plugins zen pi
```

Restart Pi or use `/reload` after installing or removing it.

This changes the interactive display, not tool execution, token use, or saved
sessions. Tested with Pi 1.12.0 in fullscreen and regular mode. Pi has no
public hook for grouping transcript rows, so this relies on its internal chat
layout and component fields. Unrecognized layouts fall back to native display.
Use one transcript-folding extension at a time.

Tests use the components from an npm-global installation of Pi:
`node --test plugins/zen/test/*.test.mjs`.
