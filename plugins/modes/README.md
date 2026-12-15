# Pi modes

A pi plugin for picking a named mode: a configuration of active tools, MCP servers, advertised
skills, and an appended system prompt. Modes switch live in a session and are remembered when the
session is resumed.

## Install

```sh
./install.sh install plugins modes pi   # from the agentctl repo
./install.sh status plugins modes
./install.sh uninstall plugins modes pi
```

Pi loads the plugin live from `plugins/modes`. Restart existing pi sessions after installing.

## Define modes

Modes are JSON, merged by mode name with the project file replacing a global mode of the same name:

- `~/.pi/agent/modes.json` (global)
- `<project>/.pi/modes.json` (read only in a trusted project)

```json
{
  "modes": {
    "review": {
      "description": "Read-only review",
      "tools": ["read", "bash", "grep", "find", "ls"],
      "skills": ["git"],
      "appendSystemPrompt": "You are in review mode. Do not edit files; report findings with file paths."
    },
    "jira": {
      "description": "Work with Jira",
      "tools": ["read", "bash", "edit", "write", "mcp__jira__*"],
      "mcpServers": {
        "jira": { "url": "https://mcp.example.com/jira", "exposure": "direct" }
      },
      "skills": []
    }
  }
}
```

Each mode has only these fields; unknown fields and malformed modes produce a warning and the mode
is skipped:

| Field | Meaning |
|---|---|
| `description` | Optional text shown in the `/mode` picker. |
| `tools` | Active tool names or `*` patterns, e.g. `mcp__jira__*`. The list is exact; omitted restores the tools active before any mode (plus direct MCP tools from `mcp.json`). An empty list disables all active tools. Resolved again on every turn so servers that connect later are picked up. |
| `mcpServers` | Servers to register while the mode is active, keyed by server name, using pi's `mcp.json` entry shape (`command`/`args`/`env`/`cwd` or `url`/`headers`/`oauth`, plus `exposure`, `toolExposure`, `timeout`, etc.). They are unregistered when you switch away. |
| `skills` | Skill names to advertise to the model. Omitted keeps every loaded skill; an empty list advertises none. |
| `appendSystemPrompt` | Text appended to the system prompt in pi's structured `agentctl_mode` section; removing a mode removes the section. |

A malformed file or individual mode is reported as a warning and does not stop the session.

## Pick a mode

- `/mode` opens a picker with each mode's description, active marker, and `(none)`.
- `/mode review` applies a mode directly; `/mode none` clears it.
- `pi --agent-mode review` starts a session in that mode; `--agent-mode none` clears a mode stored
  in the resumed session. (`--mode` is pi's own output-mode flag, not this plugin's.)
- The footer shows `modes: <name>`. The selection is stored in the session and restored on resume.
  New sessions start without a mode unless `--agent-mode` is passed.

## Limits

- MCP servers from `~/.pi/agent/mcp.json` and `.pi/mcp.json` stay connected in every mode, and a
  `mcp.json` server with the same name overrides a mode's registration. Modes only add and remove
  their own servers.
- Skills excluded by a mode are no longer advertised to the model, but pi has no API to remove skill
  commands, so `/skill:<name>` still invokes them explicitly.
- Modes do not add new skill directories; that requires a pi reload and is intentionally not done.
- Other extensions that change tools or the system prompt (for example herdr-peruse plan mode) are
  not coordinated with modes; the last handler wins.
- Mode config files require a trusted project for the project file; an untrusted `.pi/modes.json` is
  ignored.
