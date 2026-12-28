---
name: investigate
description: Use for an unexplained failure, unfamiliar execution path, or change whose risks extend beyond its callers. Trace one real case and test the assumption the fix depends on.
---

# Find the first wrong decision

- Identify the input, expected outcome, actual failure and build that ran. Read the original failure. A request for an explanation is read-only, not permission to fix the code.
- Trace a specific value or event from entry to effect. Choose an observation that distinguishes plausible causes. For timing bugs, log identity and order; pausing can change the race. If two attempts fail on the same assumption, state it and test it before trying a third.
- Locate the first incorrect decision. Is the triggering state valid? Handle it there if so; otherwise find its producer rather than hiding it with a guard. Confirm the explanation predicts another case.

## Choose a probe

Start with the project's tests and fixtures. Use `rg` for literals, event names, config or file contracts. For syntax, run the bundled CLI from this skill's directory by **absolute path**, keeping the project as cwd: `../../node_modules/.bin/ast-grep run -l ts -p 'client.$METHOD($$$ARGS)' src`. Do not apply rewrites by default.

For symbol identity use codemode: `return await api("lsp")`. Supply absolute files and 1-based line and column. **After changes**, call `tools.mcp__lsp__lsp_index_files({files: changedPaths})` first and check the returned text for failed files. A references query against the definition alone can miss an edited caller. On deletion or project reconfiguration restart the relevant language server if in doubt. Use `dry_run: true` on rename. Confirm with the project's checker.

For runtime values, inspect `await api("debug")`. Create a session for the language, keep the returned sessionId, set a conditional breakpoint with an absolute file and line, then start_debugging with scriptPath. Inspect the stop reason, stack and just the needed locals. Await wait_for_stop after continue_execution or a pending response. End owned launches with close_debug_session even on failure. Never attach without an explicit target and authorization; detach from borrowed processes. Treat evaluation as code execution.

## What could break elsewhere?

For a broad change, name the fact its safety depends on. Check data formats, callers, event subscribers, teardown and dependencies outside the language server. Prove the important fact with a small execution, not a list of possible callers.

When following many hops would be costly, use the bundled `../../node_modules/.bin/codegraph` CLI by absolute path with `CODEGRAPH_TELEMETRY=0`. In a trusted checkout where local indexing is acceptable, initialize only if needed with `init . --local-only -y` (creates .codegraph/); otherwise use a disposable copy. Do not run its agent installer. Run `sync .` before queries after changes. Try `impact NAME -d 5` and check file identity, depth limits and both directions. For a diff start with the changed symbols. An empty graph is not proof of safety: a shared decision.json may connect two programs without a single call edge.
