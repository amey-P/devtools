# herdr-peruse

Read and annotate any markdown natively in the [Herdr app](https://herdr.dev). A document opens beside your agent:
comment on, delete or replace any block, click the options in its `choice` blocks, and send your notes to the agent
(or save them beside the file when no agent is listening).

- **You** open any file to read and annotate: `herdr-peruse open notes.md`, or the markdown viewer's Review button.
- **Agents** hand you their long answers and open questions as a document instead of a wall of terminal text.
- **Plans** open the same way when an agent leaves plan mode: approve them or send them back.
- **Quick decisions** are options to click, answered in seconds.

The Herdr mods live here:

| Path | Installs to | How |
|---|---|---|
| `mod/` | `$HERDR_APP_HOME/mods/peruse` (default `~/.config/herdr-app/mods/peruse`) | copied (or symlinked with `--link`) |
| `mod-inbox/` | `$HERDR_APP_HOME/mods/peruse-inbox` (opens the inbox) | the same way, with `mod/` |
| `mod-settings/` | `$HERDR_APP_HOME/mods/peruse-settings` (opens the settings window) | the same way, with `mod/` |
| `mod-compat/` | `$HERDR_APP_HOME/mods/review` (the old name: forwards to `peruse`) | the same way, with `mod/` |

The agent side (the Claude Code plugin with its hooks and `peruse` skill, and the pi extension) is a separate,
opt-in plugin: [`plugins/peruse`](../plugins/peruse/README.md), installed from the repo root with
`./install.sh install plugins peruse [claude|pi]`. It loads `mods/peruse/bin/bridge.mjs` from the Herdr app
folder, so install these mods first.

## Install

```sh
node install.mjs install          # the mods (same as `./install.sh install peruse` at the repo root)
node install.mjs status           # exit 0 when everything is current
```

`npm link` puts the same CLI on your PATH as `herdr-peruse`.

## Configure

Documents, plans and decisions open as a **floating window** by default. Drag it by its header.

**Gentle arrivals.** Anything an agent sends never takes over the screen (what you open yourself does):

- **When a review arrives → Open here, pill elsewhere** (`window.arrive auto`, the default): on the workspace you're
  on, the review opens quietly where `window.place` says, without taking the keyboard; a split or tab opens beside
  the agent and gives focus back to you. On another workspace only a small **notch** drops from the top edge of the
  window; no space switch happens. Once you switch to that workspace yourself, the review opens there just as quietly
  (unless you are answering it in the notch).
- **Show a pill** (`pill`): always wait on the notch. It is a near-black tab flush with the top edge, whatever your
  theme; only its status dot takes the theme's accent, and it pulses three times, then holds still. With one review
  waiting, **click** it (or press **ctrl-shift-r**) to go to the review: its space, tab and terminal pane, and the
  review there (the floating window, or beside the agent for split/tab). **Right-click** it to open the review here
  instead: a gentle floating window over the workspace you are on (no keyboard steal), or a split beside the pane you
  are in / a new tab in your space; it never switches space. ✕ on the notch sends it to the inbox. (ctrl-shift-r opens
  the last agent reply when nothing is waiting.)
- **Several waiting** show the newest plus `+N` (the collapsed count). Clicking the notch or `+N` **springs it open**
  into a list, newest first, each row naming the agent, kind and `space › tab`. Each row is clickable on its own:
  left goes to that review (origin), right opens it here. The list shows six rows and scrolls past that. It is live:
  resolved or cancelled reviews fade out and the notch shrinks, it collapses itself when one review remains, and it
  retracts into the edge when none do. Collapse it again with the header toggle, **Esc** while it has focus, or by
  pressing outside it (focus loss also collapses when the platform reports it). The inbox (ctrl-shift-i) remains the
  complete history and management view.
- **Answer a small decision in place.** A choice with 1-3 single-pick questions, 2-4 short options each and no
  previews opens as a card in the notch when you left-click its row (or the notch, when it is the only one). It never
  opens by itself. Each pick moves to the next question; **Back** returns. A double-click or a held key answers only the question you could see. Once the notch has the keyboard: **1-4**
  picks, **↑ ↓** and **Enter** pick, **Backspace** goes back, **Esc** closes the card (as does pressing outside).
  Picks are kept as the review's draft. After the last pick the notch holds the answer for 3 seconds with **Undo**,
  then sends it. A correction after Undo sends nothing until you press **Send**. ✕ on a card or during the hold moves only
  that review to the inbox. Closing the notch first, ✕, or opening the review anywhere else sends nothing. If it was answered
  elsewhere meanwhile, the notch says so: the first answer wins. **Open full view** (or right-clicking the row) gives
  you everything the card leaves out: your own answer, notes, Explain first. A review with any of those typed in
  already opens there.
- **Motion**: shapes spring, rows come in one after another and the dot pulses. **Reduce motion** in Herdr's Settings › Look
  (the minimal layout) leaves only very short fades, here and in every Peruse window. It replaces Peruse's own `ui.motion`
  setting; an old `"motion": "reduced"` in `config.json` still counts until you delete that line.
- **Open at once** (`open`): open immediately and take the keyboard per `window.focus`: a floating window over the
  current one, or a split/tab beside the agent in its workspace. Nothing waits for a workspace switch.
- **Wait in the inbox** (`inbox`): a toast, and the review waits in the inbox (ctrl-shift-i).

**Go to the review, or open it here.** Left is origin, right is here. ctrl-shift-r, and opening a
review from the inbox (↵, a double-click or **Open full review**), follow the same rule as a left click:

- **Left (origin)**: select the review's space, then its tab, then its terminal pane, and open the review there. A
  review that is already open is reused, never duplicated: a split or tab review gets focus (its space and tab
  selected first, since `pane.focus` doesn't select them), and a floating review is reopened with its own window key,
  which replaces it in place.
- **Right (here)**: open the review in the space and window you are in, leaving your position alone: a gentle
  floating window on top, or a split beside the focused pane (a new tab in your space for `place: tab`). It never
  calls `agent.focus` and never selects another space or tab.

The review's own place comes from its `request.json` (space, tab, terminal), so `meta.json` keeps only where a review
opened (its pane, or its overlay) and no origin fields. Current Herdr has one OS window, so a review's own window is
its space, tab and pane plus the review surface; a future multi-window Herdr would carry a window id in request/meta.

The header names the agent that asked for
the review and where it lives (`from Claude Code · space › tab`). Click that to jump to the agent.

**Later, not now.** ✕ or Esc closes the window but keeps the review: the agent keeps waiting (the Claude hook allows
4 days) and your notes stay, with ✕ also the one you are writing (Esc in its editor cancels it). **Dismiss** (in the
Approve ▾ menu) is the old close: the agent stops waiting and falls back to its own prompt (Claude's plan dialog, for
example).

**Approve follows your notes.** With no annotations, **Approve** is the main button (⌘⇧↵) and *Request changes*
stays quiet (it starts a global comment). Once you've annotated, *Request changes* leads (⌘↵) and Approve becomes
**Approve with notes ▾**, so a stray click can't throw your notes away. The ▾ menu also offers *Approve, discard
notes*; ⌘⇧↵ opens that menu, and ⌘⇧↵ again approves with the notes. Every decision's ▾ ends with *Dismiss*. While a
note is being written, both buttons wait until you save or cancel it.

**The look.** The document sits on the canvas in a reading column (`ui.contentWidth`, 720px by default) at 15px.
Chrome and text stay grey. Colour appears only where it means something: amber for comments, red for deletions,
green for replacements and approvals, and the theme accent for the one main button. Each colour shows as a thin rail
beside what it marks, sometimes with a light tint. Point at a block and a small toolbar (Comment, Delete, Replace)
appears at its top-right corner, inside the block, so moving onto it never leaves the block. Buttons,
chips and rows dip a pixel when you press them. A review with no agent to show wears its kind's icon in the header.
The web page (`peruse web`) draws from the same roles, in light and
dark, and honours *reduce motion*.

Motion stays out of the way. What you do many times a minute (the block toolbar on hover, the note editor, a new
note) appears almost at once. The sidebar slides, the result card fades in once you decide (it is the confirmation:
no toast on top), and a floating window fades out as it closes. Nothing bounces or keeps pulsing.

## Wide mode

The wide button in the header (or the `peruse.wide` command) lets the text fill the window instead of stopping at
`ui.contentWidth`. It switches this review only; **Wide by default** (`ui.wide`, off) sets how reviews open. The same
block stays at the top while the text reflows.

- In a split or tab the column widens in place.
- A floating window is replaced by a larger one (about 94% × 90% of Herdr), and back again, keeping your notes, place,
  sidebar and linked page. It doesn't count as putting the review off.
- The button waits while a note is being written or notes are being sent, and in a pane whose text already fills it.
  Decision forms and the inbox have no wide mode.

## Code blocks, callouts and task lists

- **Code** is highlighted, with its language and, on hover, a copy button. TypeScript takes JavaScript's colours; a
  language Herdr can't colour is plain text. Diffs tint added and removed lines. Font, size and colours are on the
  settings window's **Code** tab.
- A block of more than 500 lines doesn't wrap: its long lines scroll sideways, whatever the setting, as wrapping them
  would take longer than Herdr gives a view to draw. The same goes for a diff of more than 1,000 lines. In both, a
  note on part of the block tints the whole lines. A diff whose lines change between added, removed and kept more than
  3,000 times isn't tinted. The copy button takes all of the text.
- A shorter code block with a note on only part of it shows the tint without colours. Code nested in a list item isn't
  highlighted.
- **Callouts** (`> [!NOTE]`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`) draw as a titled, tinted card, and **task
  list** items (`- [ ]`, `- [x]`) with a read-only checkbox. Notes still quote the markdown as written.

## Read and annotate

Drag the title in the header into a terminal to type the absolute path of the page you're looking at (the hopped file while you follow a link). Nothing drags when the page has no file.

Open any markdown (or text) file yourself, from any terminal in Herdr:

```sh
herdr-peruse open notes.md                       # or: node install.mjs open notes.md
node "$HERDR_APP_HOME/mods/peruse/bin/peruse.mjs" open notes.md --place right
```

It opens at once (where `window.place` says) and reloads when the file changes. Notes go to the agent in that tab
(the header says `to Claude Code`; click it to switch when there are several). With **no agent in the tab**, the main
button is **Save notes** (⌘↵): your notes are appended to `notes.md.notes.md` beside the file, under a timestamp. Herdr's
markdown viewer has a **Review** button that opens a file the same way.

**Click a path.** Cmd/Ctrl-clicking an existing `.md`, `.markdown` or `.mdx` path printed in any terminal opens it in
a peruse file view (where `window.place` says; floating by default), plain, with no inbox entry. Other links open as
before. Each file keeps its own draft, keyed by its absolute path. File drafts that older versions keyed by pane are
not migrated: notes written before this change won't reappear. The minimal layout lists peruse in `link_handlers`;
on other personal layouts Herdr adds it the first time.

**Links and notes on linked pages.** A link to a local markdown file inside a document opens that page in place; **← Back**
returns one level. You can annotate a linked page like any other (hover toolbar, Global comment). Those notes belong to the
main review: they are saved in its draft with the linked file's path, and the document view tints and marks only the notes
of the page you're looking at. The sidebar lists every note, grouped by file; clicking a note on another page goes to that
page (or back to the main one) and opens its editor. If that file can't be read any more you get a toast and stay put.
The feedback lists the main page's notes first, then one `## From <path>` group per linked file (path relative to the main
file's folder, or absolute with `~` for home when the review has no file), with the numbering continuing across groups.
Notes on linked pages keep their own block numbers and are never re-anchored if the linked file changes.

**Done reading** (shown while you have no unsent notes) marks a document read: it leaves *Needs you* in the inbox.
The inbox has the same button, for a document that isn't open in the full review.

**HTML.** An `.html` file opens as a document too. Headings, paragraphs, each list item, `<pre>`, tables, quotes and
rules are blocks to annotate, drawn natively (structure, links and inline formatting; no CSS, and `<head>`,
`<script>` and `<style>` are skipped). Notes quote the HTML source. A `<pre class="choice">` (`choice multi`) holding a
choice fence's text is a decision. The header's globe button opens the file, styles and all, in your browser.

## Agent documents

An agent can move a long answer, or a batch of questions that need context, out of the terminal into a document. It
writes `.peruse/<date>-<slug>.md` in its working directory (kept out of git through `.git/info/exclude`), opens it,
and replies in a line or two. You read it in Herdr, annotate, click its `choice` options, and **Send**: your notes
arrive as the agent's next prompt. Or press **Done reading** if there's nothing to add.

- **Claude Code**: the `peruse` skill. Claude uses it on its own for long answers and questions with context, or
  when you ask to read or annotate something.
- **pi**: the `peruse` tool (its prompt guidelines say when).
- **Anything else**: `peruse.mjs <file> [--wait] [--title T]`. Without `--wait` it opens and exits, and the notes are
  typed into that terminal later. With `--wait` it prints the notes (or `LGTM`) on stdout. Exit 2 dismissed, 3 not in Herdr.

A document arrives gently, like a plan (below): quietly on your workspace, a pill if you're on another one, or the
inbox if you set **When a review arrives → Wait in the inbox**. Publishing the same file again replaces the earlier version.

## Quick decisions

Some questions need a pick, not an annotation. A **decision** opens like a review (the same window, pill, inbox and
Dismiss/later rules) and shows one card per question: options to click (radio, or checkboxes for *pick any*), an
**Other…** row for your own words, and *Add a note*. An option's preview (code, a mockup) shows beside the options while
it's hovered. Keys: `1–9` pick, `0` Other, ↑↓ move, space/↵ pick, `c` compare, tab next question, ⌘↵ submit, `?`
Explain first.

**Not sure what the options mean?** Each question helps you read it:

- A *context* line under the question, and a **Recommended** badge on the agent's pick. It comes from pi's
  `recommended`, or from a "(Recommended)" suffix on a Claude label. The badge replaces the suffix on screen, and the
  answer keeps the label.
- **Compare options** lists every option's description and preview at once.
- **What's unclear?** lets you write down your doubt, then **Explain first** (`?`) sends the questions back without an
  answer. The agent is told that nothing was answered or rejected. It gets your doubts and any picks you leaned towards,
  and writes a peruse document covering:
  - what the decision is about;
  - each option's cost, risk, reversibility and what it rules out;
  - a trade-off table and a worked example;
  - a conditional recommendation;
  - answers to your doubts;
  - the same questions as `choice` blocks.

  You pick there, and the agent takes those picks as your answers. The text it gets is *Agent text → Explain first* in
  ⚙ Settings (`prompts.clarify`).

They come from:

- **Claude Code**: its `AskUserQuestion` tool. The plugin's PermissionRequest hook opens the questions in Herdr and
  hands the answers back as the tool's `answers`. Dismiss falls back to Claude's own dialog. Explain first denies the
  tool with the explain request. If your Claude version ignores hook answers, set `HERDR_PERUSE_ASK=deny` to deliver
  them as a message instead.
- **pi**: the `ask_user` tool, which also takes a per-question `context` and a per-option `recommended`.
- **Anything else**: `mod/bin/ask.mjs` waits and prints the answers as JSON. Exit codes: 2 dismissed, 3 not in Herdr,
  4 Explain first, with the explain request on stdout:

  ```sh
  node mod/bin/ask.mjs "Which database?" -o Postgres -o "SQLite:zero setup" [--multi] [--header DB] [--text]
  node mod/bin/ask.mjs spec.json        # {"questions": [...]} in AskUserQuestion's shape, or - for stdin
  ```

**Choices inside a document.** A plan or document can carry decisions too: a fence with the info string `choice`
(`choice multi` for several picks) shows its options as chips to click:

````md
```choice
Which storage backend?
- Postgres: durable, needs a server
- SQLite: zero setup
```
````

A pick is sent with the rest of your feedback (`Decision: "…"` · `Picked: …`), on Request changes or Approve with notes.

## Review inbox

`ctrl-shift-i` (or the command palette entry "Peruse inbox") opens the **inbox**, a floating window with everything from
the last week. The list is on the left, and the right side shows the selected item and what it needs from you. In a narrow
window there is one column, and the selected item opens under its row.

- **Needs you**: plans, asks and decisions an agent is waiting on (oldest first), then unsent notes and documents to read.
- **Resolved**: approved, changes requested, answered, sent, read, dismissed, replaced. *Agent gone* means its agent was
  killed without cleaning up.

Versions of one review share a row. Selecting a row only shows it.

| Selected | On the right |
|---|---|
| Decision | The questions, to answer there: **Submit**, **Explain first**, **Dismiss** |
| Plan or ask | The full text: **Open full review** (to approve or annotate), **Dismiss** |
| Document | The full text, your unsent notes first: **Open full review** or **Continue notes**, and **Done reading** without notes |
| Resolved | How it ended, then the text: **Open full review**, **Discard** |

After an answer the outcome shows for a moment, then the next item that waits is selected. New items wait behind **N new**,
so the list doesn't move under you. A newer version of the selected item is offered with **Show it**.

Dismiss and Discard ask first. After Dismiss the agent falls back to its own prompt. Discard deletes the versions it
names, and refuses while an agent may still be waiting for one of them.

When nothing waits, the list is centred. Click a row to see it beside the list; Esc goes back.

| Keys | |
|---|---|
| ↑↓ or j k, Home, End | Move through the list; on the right side of a plan or document, ↑↓ scroll |
| Tab, Shift-Tab | All · Docs · Plans · Asks · Decisions |
| `/` | Search by title, agent or place |
| `n` | Show what's new |
| 1 to 9, 0 | Pick an option of the selected decision (0 is Other) |
| ⌘↵ | Submit |
| → , ← | To the right side and back |
| ↵ or double-click | Open the full review |
| Esc | Back one step, then close |

The inbox, the pill and an open document only poll the spool folder when Herdr can't watch it. That fallback poll pauses while Herdr's window isn't visible and reloads once within about 2 seconds of it coming back.

To skip the pill too, set **When a review arrives → Wait in the inbox** in Settings
(or `node install.mjs config window.arrive inbox`): a toast instead, and the review waits in the inbox.

## In a browser (and over Tailscale)

Every review is also served as a web page, with the same actions as the pane: comment on, delete or replace a block,
pick in a choice block, add general notes, approve (with or without notes), request changes, dismiss, answer a quick
decision, send notes and mark a document read. The pane still opens as usual. Whichever acts first wins: if you
decide in the browser, the pane closes; if you decide in Herdr, the page shows *Decided in Herdr*.

```sh
node "$HERDR_APP_HOME/mods/peruse/bin/peruse.mjs" web               # http://127.0.0.1:47391/
node "$HERDR_APP_HOME/mods/peruse/bin/peruse.mjs" web --tailscale   # also http(s)://<machine>.<tailnet>.ts.net:47391/
```

- **The server** (`mod/bin/serve.mjs`, Node, no dependencies) starts in the background whenever a review opens, or
  with `peruse.mjs web`. It's a second client of the spool, so it changes nothing in the pane's flow.
  - It exits once no review needs you and the agents that asked are gone, after 2 hours of quiet.
  - The next review starts it again.
- **Reach.** It listens on `127.0.0.1` only.
  - `--tailscale` runs `tailscale serve --bg --https=<port> http://127.0.0.1:<port>` once, so devices on your tailnet
    reach it. That needs HTTPS certificates turned on for the tailnet (admin console → DNS → HTTPS Certificates).
    Without them it uses `--http=<port>` instead, still encrypted by WireGuard.
  - Tailscale keeps that set up; undo it with `tailscale serve --https=<port> off` (or `--http=<port> off`).
  - The short MagicDNS name works too: `http://<machine>:<port>/`.
  - There's no login. Being on this machine or on your tailnet is the gate.
  - Requests must name a local or `*.ts.net` host, and writes must come from such an origin.
  - Agent content is sanitized and the page runs under a strict CSP.
- **Notes** you type in the browser stay in that browser (per review) until you send them or decide. A draft started in
  the pane shows up when you first open the page, but notes don't sync live between the two.
- **Settings:** `web.enabled` (default `true`) and `web.port` (default `47391`), e.g. `node install.mjs config web.port 48000`.

## Plan mode

A plan opens like a document, but the agent waits on it: **Approve** (with or without notes) lets it implement,
**Request changes** sends your notes back so it revises and submits again, and **Dismiss** hands it back to the
agent's own prompt.

- **Claude Code**: the plugin's PermissionRequest hook on `ExitPlanMode` opens the plan (the plan file when Claude
  names one, else the inline plan). Approving leaves plan mode into the mode set by **Mode after approval** (under Claude plan mode)
  in ⚙ Settings › Agent text (`plan.claudeMode`: `auto` by default, or `acceptEdits`, `default`, `bypassPermissions`).
  Request changes denies `ExitPlanMode` with your notes. Outside Herdr, or on Dismiss, Claude's own plan dialog shows.
- **pi**: `/plan`, `Ctrl+Alt+P`, or start with `pi --plan`. While planning:
  - The tools narrow to the read-only ones (`read`, `bash`, `grep`, `find`, `ls`, `ask_user`, `peruse`, `subagent`, and
    any active tool marked read-only) plus `write`/`edit`, which only touch markdown inside the working directory.
  - `submit_plan` appears.
  - The planning prompt is light by default (`plan.prompting: "minimal"`): only the read-only gate, write the plan
    file and call `submit_plan`, and wait for approval. Set **Plan prompting → Full** in ⚙ Settings › Agent text
    (or `plan.prompting: "full"`) for the full workflow: sizing, scouts and reviewers, the plan template, `.plans/`
    layout, and workflow guidance (beads, branch, handoff, demo) written into the plan for you to approve. There is
    no per-plan prompt dialog; users who relied on the old always-full prompt need to opt in.
  - The footer shows `⏸ plan`, or `👀 plan in peruse` while you review.
  - Approving puts the tools and the footer back the way they were, tells pi on its next turn that plan mode is over,
    and returns only the approval and any notes (no default post-approval instructions). `/plan` again leaves without
    a plan. A resumed session is still in plan mode.

## Plans and beads

In plan mode with the full prompt (`plan.prompting: "full"`), pi writes each plan to `.plans/<date>-<slug>/plan.md`
and the handoff to `handoff.md` beside it. The full prompt tells it to put the workflow in the plan itself, for you to
approve: the branch and commits per phase, [beads](https://github.com/gastownhall/beads) (`bd`) setup and tracking
(an epic, one issue per phase, `Bead: <id>` trailers), the handoff file, and the demo pane or app. The minimal default
prompt only asks for the plan file and `submit_plan`; add those steps yourself if you want them tracked.
Approval sends only your decision and any notes, with no post-approval instructions appended by default, so anything
the agent should do must be visible while planning.
With beads: one epic per plan, one issue per phase, each blocked by the one before. Each phase is claimed when it
starts, its commit ends with a `Bead: <id>` trailer, and its issue closes with the commit's SHA.
`git log --grep Bead:` finds the commits; `bd show <epic>` / `bd ready` show what's done and what's next.

- **No post-approval prompt.** The old post-approval prompt defaults were removed; old values for those keys in a
  user config are ignored. Both pi and Claude receive only the approval and your notes.
- **Nothing goes into git.** The agent runs `bd init --stealth --skip-agents` (which only adds `.beads/` to
  `.git/info/exclude`, installs no git hooks and writes no AGENTS.md / CLAUDE.md) and sets `dolt.local-only`, so
  nothing syncs to a remote. The project's `.gitignore` is never touched.
- **Optional.** Without `bd` on PATH (`brew install beads`), agents skip it.
- bd shares anonymous usage metrics by default; `bd metrics off` stops that.

## Settings

Click **⚙** in a review's header (or in the inbox), or pick "Peruse settings" in the command palette, to open the
settings. There is no Save button. A switch or a choice saves at once; a field you type in saves when you leave it, on
Enter (one-line fields), on ⌘S, on a tab change and when the window closes. A value that isn't allowed is never saved,
and its row says why. Each save writes that one setting onto the file as it is now, and open reviews and the inbox
update straight away. Each changed setting has its own *reset*; **Reset all** asks first. Inside a review the header
keeps ✕ but drops the Approve and Send buttons until you go back to the document.

To bind a key, add `mod.open {"name": "peruse-settings"}` to `keys.json`, or bind the `peruse.settings` command inside
a review.

| Tab | What it sets |
|---|---|
| **Window** | where reviews open (`window.place`), how one arrives (`window.arrive`), keyboard focus, floating size |
| **Reading** | font, text size, document and sidebar width, sidebar default, reading time, wide by default |
| **Code** | code font (`ui.codeFont`; empty is Herdr's), code text size (`ui.codeSize`; 0 follows the text size), colours (`ui.codeTheme`: `herdr`, `github`, `one`, `catppuccin`, `grey`) and whether long lines wrap (`ui.codeWrap`; on by default, off they scroll sideways), with a preview |
| **Agent text** | everything the agent is told: the "plan not approved" message, approved-with-notes, feedback headings and intro, section titles, pi's plan-mode framing and prompting level (Minimal / Full), and the mode Claude switches to after approval |

Everything is saved as JSON in `$HERDR_APP_HOME/data/peruse/config.json`. The file holds only what differs from
[`mod/config.defaults.json`](mod/config.defaults.json) and points at [`mod/config.schema.json`](mod/config.schema.json),
so editors complete and check it. You can edit it by hand:

```jsonc
{
  "$schema": "../../mods/peruse/config.schema.json",
  "window": { "place": "right", "arrive": "inbox" },
  "ui": { "font": "Georgia", "textSize": 15, "sidebar": "closed" },
  "prompts": {
    "deny": ["Not approved yet. Address every point below, then resubmit.", "", ""],
    "feedback": { "intro": "Here are {count} notes on {subject}:" }
  }
}
```

- Text can be a string or an array of lines. Words in `{braces}` are filled in: `{subject}`, `{count}`, `{name}`,
  `{path}`, `{quote}`, `{tool}` (the Agent text tab lists which apply where).
- A value of the wrong type or out of range is ignored; the default is used. The old flat keys (`place`, `width`,
  `height`, `focus`, `arrive`) still work and move under `window` on the next save.
- Changes apply to the next review and the next decision (Claude's hook reads them on each plan; pi on its next turn).
- `ui.textSize` 0 means the default reading size (15px). Code blocks have their own font and size (`ui.codeFont`,
  `ui.codeSize`); inline code keeps Herdr's code font.

From the command line:

```sh
node install.mjs config                          # every setting, its value, and where it comes from
node install.mjs config window.place right       # float | right | down | tab  (old form: config place right)
node install.mjs config ui.font "JetBrains Mono"
node install.mjs config prompts.deny "Revise the plan:\n\n"   # \n is a new line
node install.mjs config prompts.deny --reset     # back to the default
node install.mjs config edit                     # open config.json in $EDITOR
node install.mjs config path
```

Per session, `HERDR_PERUSE_PLACE=right` overrides `window.place` (the old `HERDR_REVIEW_PLACE` still works). Per document, so does `peruse.mjs --place …` (and the
pi tool's `place`). If a floating window can't open, the review falls back to a split, then a tab.

`ctrl-shift-r` (the review waiting on the pill, else the last agent reply) goes to the review (its own space, tab and
pane) and follows `place` for how it is shown. `install herdr` rebinds it to
`mod.open {"name": "peruse"}` and binds `ctrl-shift-i` to `mod.open {"name": "peruse-inbox"}` in `keys.json`
(unless that key is taken), keeping a backup in `keys.json.bak-peruse`.

## Workflow

- **Mod** (`mod/`): edit, then `node install.mjs sync herdr`. It mirrors the files, leaves Herdr's
  own `jsconfig.json` / `*.d.ts` alone and runs `herdr-app check`. Herdr hot-reloads the change.
- **Agent plugin**: see [`plugins/peruse`](../plugins/peruse/README.md#workflow).
- **Settings**: add a setting to `mod/config.defaults.json` (plus a rule in `mod/config-core.js` if it needs one),
  then run `node scripts/config-schema.mjs` to regenerate the schema.

`node install.mjs version 1.0.0` / `bump patch|minor|major` sets the mods' version in `package.json`.
The plugin has its own version (`./install.sh bump peruse patch`).

## Uninstall

`node install.mjs uninstall` removes the mod folders (it warns if the agent plugin is still installed:
`./install.sh uninstall plugins peruse`). Review history in `$HERDR_APP_HOME/data/peruse` is kept.

## Migrating from herdr-review

herdr-peruse was herdr-review. `node install.mjs install` (or the repo root's `install peruse`; `review` still works
as a target name) moves everything over:

- `data/review` → `data/peruse` (settings, drafts, replies; the settings file's `$schema` is repointed).
- `mods/review-inbox` and `mods/review-settings` are removed. `mods/review` becomes a small shim: Herdr's markdown
  viewer still opens `review`, and `mods/review/bin/{bridge,review,ask}.mjs` forward to `mods/peruse/bin` for agents
  started before the rename.
- keys.json bindings to `review`, `review-inbox` and `review.*` commands now name `peruse` (backup:
  `keys.json.bak-peruse`).
- The agent plugin is migrated by `./install.sh install plugins peruse`: Claude's `herdr-review@herdr-local` (or
  `herdr-peruse@herdr-local`) becomes `herdr-peruse@agentctl` (its skill `request-review` is now `peruse`), and
  pi's entry is repointed (its `request_review` tool is now `peruse`). Restart Claude and pi sessions afterwards.
