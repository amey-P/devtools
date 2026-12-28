import { delimiter, join } from 'node:path';

const root = import.meta.dirname;
export const bin = join(root, 'node_modules', '.bin');

// Keep schemas behind Pi's api() rather than adding a declaration per operation.
// New upstream tools stay hidden until we deliberately include them.
/** @param {string} command @param {string} description @param {string[]} tools
 * @param {{args?: string[], env?: Record<string,string>}} options */
function server(command, description, tools, options = {}) {
  return {
    command: join(bin, command), description, exposure: 'hidden',
    toolExposure: Object.fromEntries(tools.map(name => [name, 'codemode'])),
    ...options,
  };
}

export const engineer = {
  description: 'Investigate, experiment and verify with language servers, debugging and isolated Chrome.',
  skillPaths: [join(root, 'skills')],
  appendSystemPrompt: `Work from the outcome the user needs. For straightforward changes follow the project's normal workflow. When uncertain, find the cheapest observation that would change your answer. Use investigate for unexplained behavior or impact, experiment for a technical choice a prototype can settle, and verify when green checks could hide a broken outcome. These are independent skills, not required phases.
Reuse project fixtures and entry points. Prototype technical forks and recommend from evidence; leave product preferences to the user. Prefer an executable check over repeated instructions. Report material gaps, especially across mocked boundaries.
Use codemode's api("lsp", "debug", "chrome") to discover operations. Before cross-file queries after edits, await lsp_index_files on the changed absolute paths; check failed_count. Preview renames only. Debug only your own local launches or explicitly authorized targets. For web automation use isolated Google Chrome, not terminal-browser unless the user asks for a shared walkthrough. CLI directory for ast-grep and codegraph: ${bin}. Never index a project on mode entry.`,
  mcpServers: {
    lsp: server('lsp-mcp-server', 'Symbol identity, callers, diagnostics and rename preview. Absolute paths, 1-based line and column.', [
      'lsp_goto_definition', 'lsp_goto_type_definition', 'lsp_find_references', 'lsp_find_implementations',
      'lsp_hover', 'lsp_document_symbols', 'lsp_workspace_symbols', 'lsp_call_hierarchy', 'lsp_diagnostics',
      'lsp_rename', 'lsp_index_files', 'lsp_server_status', 'lsp_stop_server',
    ], { env: { PATH: bin.replaceAll('$', () => '$$') + delimiter + '${PATH}' } }),
    debug: server('mcp-debugger', 'DAP breakpoints, stepping and inspection. Use wait_for_stop after continue_execution.', [
      'create_debug_session', 'list_supported_languages', 'list_debug_sessions', 'close_debug_session',
      'set_breakpoint', 'list_breakpoints', 'remove_breakpoint', 'clear_breakpoints', 'start_debugging',
      'attach_to_process', 'detach_from_process', 'pause_execution', 'continue_execution', 'wait_for_stop',
      'step_into', 'step_over', 'step_out', 'get_stack_trace', 'get_local_variables', 'get_variables',
      'get_scopes', 'get_source_context', 'get_output', 'evaluate_expression', 'list_threads',
    ], { args: ['stdio', '--log-level', 'error'] }),
    chrome: server('chrome-devtools-mcp', 'Isolated headless Google Chrome: interact by snapshot uid, inspect requests, JS errors, screenshots and traces.', [
      'new_page', 'list_pages', 'select_page', 'close_page', 'navigate_page', 'resize_page', 'take_snapshot',
      'take_screenshot', 'wait_for', 'click', 'fill', 'hover', 'drag', 'press_key', 'handle_dialog',
      'evaluate_script', 'list_console_messages', 'get_console_message', 'list_network_requests', 'get_network_request',
      'performance_start_trace', 'performance_stop_trace', 'performance_analyze_insight',
    ], {
      args: ['--headless', '--isolated', '--no-page-id-routing', '--no-usage-statistics', '--no-performance-crux'],
      env: { CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1' },
    }),
  },
};
