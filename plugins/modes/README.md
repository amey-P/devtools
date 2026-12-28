# Pi modes

A pi plugin for picking a named mode layered on top of pi's default setup. A mode can configure
active tools, MCP servers, skill directories, advertised skills, and an appended system prompt.

`default` is always available and is pi exactly as configured without this plugin: pi's settings,
resources, `mcp.json` servers, skills, active tools, and system prompt are left untouched. Modes
only add their own servers and skill directories, select tools for the run, optionally filter
loaded skills, and append a prompt section; switching back to `default` removes those changes.

## Install

```sh
./install.sh install plugins modes pi   # from the agentctl repo
./install.sh status plugins modes
./install.sh uninstall plugins modes pi
```

Pi loads the plugin live from `plugins/modes`. Restart existing pi sessions after installing.

## Engineer mode (optional)

[Engineer](engineer/README.md) adds investigation, experiment and verification skills, language servers,
interactive debugging and isolated Google Chrome. Its tools install separately, not with the base plugin.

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
    },
    "cloud": {
      "description": "AWS work",
      "skillPaths": ["cloud-skills"],
      "mcpServers": {
        "aws-mcp": { "command": "uvx", "args": ["mcp-proxy-for-aws-cli@latest"] }
      }
    }
  }
}
```

`default` is reserved and cannot be defined in `modes.json`. Each mode has only these fields;
unknown fields and malformed modes produce a warning and the mode is skipped:

| Field | Meaning |
|---|---|
| `description` | Optional text shown in the `/mode` picker. |
| `tools` | Tool names or `*` patterns, e.g. `mcp__jira__*`, selected for each run while the mode is active. Omitted leaves pi's current active tools alone; an empty list disables all active tools during the run. This changes the run's selected tools without mutating pi's global active tools. |
| `mcpServers` | Servers to register while the mode is active, keyed by server name, using pi's `mcp.json` entry shape (`command`/`args`/`env`/`cwd` or `url`/`headers`/`oauth`, plus `exposure`, `toolExposure`, `timeout`, etc.). They are unregistered when you switch away. |
| `skills` | Ordered filter of skill names, `*` patterns, and `!` exclusions applied to the skills pi loaded. A positive or mixed list selects only matches; a list of only `!` exclusions removes matches from all loaded skills. Omitted leaves every loaded skill; an empty list advertises none. |
| `skillPaths` | Extra skill files or directories that pi loads only while the mode is active, using pi's normal skill format. Relative paths resolve from the directory of the `modes.json` file that defines the mode; `~` and absolute paths work. Entering or leaving a mode with different `skillPaths` waits for pi to be idle and reloads resources (see below). |
| `appendSystemPrompt` | Text appended to the system prompt in pi's structured `agentctl_mode` section; removing a mode removes the section. |

A malformed file or individual mode is reported as a warning and does not stop the session. Stale
top-level fields such as the removed `defaultSkills` are reported as warnings.

## Pick a mode

- `/mode` opens a picker with `default` (marked active when no mode is active), each mode's
  description, and the active marker.
- `/mode review` applies a mode directly; `/mode default` returns to pi's base setup. `/mode none`
  is a legacy alias for `default`.
- `pi --agent-mode review` starts a session in that mode; `--agent-mode default` or `none` selects
  the default base.
- The footer always shows `modes: default` or `modes: <name>`. The selection is stored in the
  session and restored on resume. On a session reload caused by a mode switch, stored state wins
  over `--agent-mode`. (`--mode` is pi's own output-mode flag, not this plugin's.)

### Switching modes with `skillPaths`

Modes without `skillPaths` apply and clear live. When a switch changes which mode-owned skill paths
are loaded (including entering or leaving a mode that has `skillPaths`), `/mode` waits for pi to
finish its current run, stores the new selection, and asks pi to reload extensions, skills and
resources. The new selection then loads its skill paths through pi's normal resource discovery, so
the model, `/skill:<name>` commands and autocomplete all see them. If reload fails, the previous
stored selection is restored and an error is shown.

## Limits

- `default` never changes pi's settings, tools, skills, MCP servers, or prompt. Modes layer over
  that base and remove their own additions when you leave.
- MCP servers from `~/.pi/agent/mcp.json` and `.pi/mcp.json` stay connected in every mode, and a
  `mcp.json` server with the same name overrides a mode's registration. Modes only add and remove
  their own servers.
- Exact MCP tool names in a mode's `tools` may warn on the first turn because mode-owned MCP
  servers connect asynchronously; use `mcp__server__*` patterns or ignore that first-turn warning.
- Skills hidden by a mode's `skills` filter are no longer advertised to the model, but pi still has
  them loaded, so `/skill:<name>` can still invoke them explicitly. Moving skills out of pi's base
  paths (for example into a mode's `skillPaths`) removes both advertisement and `/skill:<name>`
  outside that mode.
- Mode `skillPaths` switches require pi to be idle and reload the session's extensions/resources.
- Other extensions that change tools or the system prompt (for example herdr-peruse plan mode) are
  not coordinated with modes; the last handler wins.
- Mode config files require a trusted project for the project file; an untrusted `.pi/modes.json`
  is ignored.
