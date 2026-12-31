# GitNexus mode

`/mode gitnexus` or `pi --agent-mode gitnexus` layers the [`pi-gitnexus`](https://github.com/tintinweb/pi-gitnexus) plugin over pi's default mode: same default tools, skills, project instructions and MCP servers, plus the GitNexus knowledge-graph plugin.

## What it adds

- The bundled `pi-gitnexus` skills (`gitnexus-exploring`, `gitnexus-debugging`, `gitnexus-pr-review`, `gitnexus-refactoring`, `gitnexus-impact-analysis`).
- The plugin's seven tools when the mode is active: `gitnexus_list_repos`, `gitnexus_query`, `gitnexus_context`, `gitnexus_impact`, `gitnexus_detect_changes`, `gitnexus_rename`, `gitnexus_cypher`.
- The `/gitnexus` command and automatic graph-context augmentation on `read`, `grep`, `find`, `bash` searches and `read_many`.
- A local `gitnexus` CLI/1.6.12 install in this directory's `node_modules`; the plugin is pointed at it explicitly, so nothing needs to be on global PATH.

Nothing is available in `default` mode: the wrapper extension loads the plugin factory only when the `gitnexus` mode is active, and default sessions register none of its tools, commands, skills or hooks.

## Install / remove

```sh
cd /Volumes/amey/Users/amey/workspace/devtools/agentctl/plugins/modes/gitnexus
npm ci
node setup.mjs install
```

`setup.mjs` snapshots the `gitnexus` mode entry into `~/.pi/agent/modes.json` (or `$PI_CODING_AGENT_DIR/modes.json`), backing up the file first and refusing to replace a differing user entry. Use `node setup.mjs uninstall` to remove only that entry.

The wrapper extension lives in this directory and is listed in the parent `plugins/modes/package.json` `pi.extensions`; it ships with the modes package, so no extra `pi install` is needed.

## Index a repository

Indexing is explicit, never automatic on mode entry:

```sh
./node_modules/.bin/gitnexus analyze --index-only /path/to/repo
```

or, once the mode is active, `/gitnexus analyze` in Pi. Indexes and registrations live under `~/.gitnexus`/the repo's `.gitnexus`; keep disposable indexes out of real checkouts when testing.

## Licensing

`pi-gitnexus` is MIT. GitNexus itself is PolyForm Noncommercial 1.0.0; install and use it only where that license permits.
