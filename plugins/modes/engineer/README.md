# Engineer mode

`/mode engineer` adds three skills and access to real language servers, a debugger and isolated Google Chrome. The base model, tools, project skills and instructions stay in place. `/mode default` removes the mode's contributions. The mode is not a sandbox: use it only with projects and code you trust.

## Install or remove

With the [modes plugin](../README.md) enabled, from the repository root:

```sh
cd plugins/modes/engineer
npm ci
npm test
node setup.mjs install
```

Tested on macOS arm64 with Node 26, npm 11, Pi 1.12 and installed Google Chrome. Use a current Node with `import.meta.main` and a POSIX shell. The real-tool tests launch local programs and a temporary loopback web page, not a model. No global npm installs. The local tools take about 590 MiB here, mostly CodeGraph and the debugger's native adapter.

The installer snapshots `mode.mjs` in `$PI_CODING_AGENT_DIR/modes.json` (default `~/.pi/agent/modes.json`) with absolute paths, backing up the file first. Existing custom entries aren't overwritten. No changes to `settings.json`, `mcp.json` or your browser profile. Start Pi with `pi --agent-mode engineer` or use `/mode engineer` in a current session. Restart older Pi processes once to pick up plugin changes.

Switch back to default before `node setup.mjs uninstall`. Uninstall removes the matching entry, not your backups. Remove this directory's `node_modules` if no longer needed. Before changing the checkout location or updating the mode definition, uninstall the old entry, then repeat installation. If the entry differs, review it manually instead of replacing it. Trusted project modes of the same name and existing MCP server names take precedence.

## What to use

- **`/skill:investigate`**: reproduce an anomaly, distinguish causes, trace a change across boundaries. For a simple search keep using `rg`. Use this directory's `node_modules/.bin/ast-grep` for syntax or `node_modules/.bin/codegraph` for a multi-hop impact question. Run those binaries from the target project, not the tools directory.
- **`/skill:experiment`**: compare the smallest alternatives on the same workload. Check correctness before assessing speed or cost.
- **`/skill:verify`**: test the actual claim and show the test notices a defect. Use a project's own verification recipe first.

Pi connects three stdio servers when the mode loads. The underlying language services, debug targets and Chrome launch on demand. Only selected operations are available through `codemode`; no new direct tool schemas. Use `return await api("lsp", "debug", "chrome")` to see the available calls. Example codemode script after editing a caller:

```js
const sync = await tools.mcp__lsp__lsp_index_files({files: ["/project/caller.ts"]});
if (sync.isError || JSON.parse(sync.content[0].text).failed_count) return sync.content;
return (await tools.mcp__lsp__lsp_find_references({file_path: "/project/lib.ts", line: 1, column: 17})).content;
```

- **LSP:** `lsp-mcp-server` discovers servers; TypeScript and `typescript-language-server` are included. Other languages need their server installed. Querying a declaration alone missed a just-edited open caller in testing; `lsp_index_files` refreshed it. Use `dry_run: true` for rename previews. This is an instruction, not a write barrier.
- **Debug:** `@debugmcp/mcp-debugger` bundles js-debug. Use `create_debug_session`, `set_breakpoint`, `start_debugging`, `wait_for_stop`, inspection and `close_debug_session`. Python needs `debugpy` available to the selected interpreter. Don't attach to another process without explicit permission. Close your debug session before switching modes.
- **Chrome:** `chrome-devtools-mcp` launches headless Chrome with a disposable profile, no inherited logins. Inspect actual UI, console, network or performance. Usage reporting and CrUX lookups are disabled. For a requested shared walkthrough the original terminal-browser skill remains available.
- **Impact:** CodeGraph is installed locally but not registered with Pi, and does not index on entry. Use `CODEGRAPH_TELEMETRY=0` on each command. In a trusted checkout where indexing is appropriate, `codegraph init . --local-only -y` creates `.codegraph/`. Run `codegraph sync .` after edits, then `codegraph impact NAME -d 5` and inspect the boundaries. Indexes persist until removed; use a disposable copy for one-off work. Never run `codegraph install` to enable this mode.

## Why these choices

On a small TypeScript fixture a single indexed impact query at depth 5 found a four-hop chain that took four successive symbol lookups. The default depth of 2 missed its entry point. Impact also missed an event handler visible in `callees`, and the shared `decision.json` contract required text search. An index suggests where to investigate; it does not prove safety. GitNexus offers diff-to-flow analysis but wasn't run or installed because its [noncommercial license](https://github.com/abhigyanpatwari/GitNexus/blob/main/LICENSE) isn't a general permission for work repositories.

The debugger stopped on a conditional breakpoint, exposed local values and completed after resume. Chrome reported a failed form submission as both an HTTP 409 and a console error, with the test independently checking the received body. These are functional checks of the integrations, not evidence that a particular model performs better than default Pi.
