import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { bin, engineer } from '../mode.mjs';

// Exercise the installed binaries, not copies or a mocked protocol. Pi normally expands ${PATH}.
async function connect(t, name) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'engineer-')));
  const config = engineer.mcpServers[name];
  const env = { HOME: cwd, ...config.env };
  if (env.PATH) env.PATH = env.PATH.replace('${PATH}', process.env.PATH);
  const client = new Client({ name: 'engineer-test', version: '1' });
  t.after(async () => {
    try { await client.close(); } finally { rmSync(cwd, { recursive: true, force: true }); }
  });
  await client.connect(new StdioClientTransport({ ...config, cwd, env, stderr: 'ignore' }));
  const names = (await client.listTools()).tools.map(tool => tool.name);
  for (const tool of Object.keys(config.toolExposure)) assert.ok(names.includes(tool), `missing ${tool}`);
  async function call(name, args = {}) {
    assert.equal(config.toolExposure[name], 'codemode');
    const result = await client.callTool({ name, arguments: args }, undefined, { timeout: 15000 });
    const output = result.content.map(c => c.text ?? c.mimeType).join('\n');
    assert.ok(!result.isError, `${name}: ${output}`);
    return output;
  }
  return { cwd, call, json: async (...args) => JSON.parse(await call(...args)) };
}

test('LSP distinguishes aliases from namesakes, previews edits and refreshes a changed caller', async t => {
  const { cwd, json } = await connect(t, 'lsp');
  const lib = join(cwd, 'lib.ts'), caller = join(cwd, 'caller.ts');
  const source = 'export function sum(n: number) { return n+1; }\n';
  const usage = 'import {sum as add} from "./lib";\nconst value = add(1);\n';
  writeFileSync(join(cwd, 'tsconfig.json'), '{"include":["*.ts"]}');
  writeFileSync(lib, source);
  writeFileSync(caller, usage);
  writeFileSync(join(cwd, 'other.ts'), 'export function sum(){}; sum();');
  const pos = { file_path: lib, line: 1, column: 17 };
  const { definitions } = await json('lsp_goto_definition', { file_path: caller, line: 2, column: 15 });
  assert.equal(definitions[0].path, lib);
  const refs = async () => (await json('lsp_find_references', pos)).references;
  const before = await refs();
  assert.ok(before.some(r => r.path === caller && r.line === 2));
  assert.ok(!before.some(r => r.path.endsWith('other.ts')));
  const preview = await json('lsp_rename', { ...pos, new_name: 'total', dry_run: true });
  assert.ok(preview.changes[lib] && preview.changes[caller]);
  assert.equal(readFileSync(lib, 'utf8'), source);
  assert.equal(readFileSync(caller, 'utf8'), usage);
  writeFileSync(caller, usage + 'const wrong = add("bad");\n');
  assert.equal((await json('lsp_index_files', { files: [caller] })).failed_count, 0);
  assert.ok((await refs()).some(r => r.path === caller && r.line === 3));
  const { diagnostics } = await json('lsp_diagnostics', { file_path: caller });
  assert.ok(diagnostics.some(d => d.code === 2345));
  const matches = execFileSync(join(bin, 'ast-grep'), ['run', '-l', 'ts', '-p', 'add($A)', '--json=compact', caller]);
  assert.deepEqual(JSON.parse(matches).map(m => m.text), ['add(1)', 'add("bad")']);
});

test('on-demand CodeGraph follows transitive callers and sees a newly connected caller after sync', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'engineer-graph-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const home = mkdtempSync(join(tmpdir(), 'engineer-home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const graph = (...args) => execFileSync(join(bin, 'codegraph'), args, {
    cwd, env: { PATH: process.env.PATH, HOME: home, CODEGRAPH_TELEMETRY: '0', DO_NOT_TRACK: '1' },
    encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const file = (name, text) => writeFileSync(join(cwd, name + '.ts'), text);
  file('lib', 'export function publish() { return 1; }');
  file('a', 'import { publish as save } from "./lib"; export function local() { return save(); }');
  file('b', 'import { local } from "./a"; export function bridge() { return local(); }');
  file('c', 'import { bridge } from "./b"; export function main() { return bridge(); }');
  file('extra', 'export function unrelated() { return 2; }');
  graph('init', '.', '--local-only', '-y');
  const impact = () => JSON.parse(graph('impact', 'publish', '-d', '5', '--json')).affected.map(n => n.name);
  const before = impact();
  assert.ok(before.includes('main'));
  assert.ok(!before.includes('unrelated'));
  file('extra', 'import { publish } from "./lib"; export function added() { return publish(); }');
  graph('sync', '.');
  assert.ok(impact().includes('added'));
});

test('DAP stops at the conditional breakpoint, steps, inspects the wrong value and finishes', async t => {
  const { cwd, json } = await connect(t, 'debug');
  const file = join(cwd, 'double.cjs');
  const broken = 'for(let i=0;i<3;i++){\n  const total=i+1;\n  console.log(total);\n}\n';
  writeFileSync(file, broken);
  const output = () => execFileSync(process.execPath, [file], { encoding: 'utf8' }).trim();
  assert.equal(output(), '1\n2\n3');
  const { sessionId } = await json('create_debug_session', { language: 'javascript' });
  assert.ok(sessionId);
  const run = (name, args) => json(name, { sessionId, ...args });
  const wait = () => run('wait_for_stop', { timeout: 5000 });
  const local = async name => (await run('get_local_variables', { names: [name] })).variables[0].value;
  try {
    await run('set_breakpoint', { file, line: 2, condition: 'i === 2' });
    await run('start_debugging', { scriptPath: file });
    assert.equal((await wait()).lastStop.reason, 'breakpoint');
    assert.equal((await run('get_stack_trace')).stackFrames[0].line, 2);
    assert.equal(await local('i'), '2');
    await run('step_over');
    assert.equal((await wait()).lastStop.reason, 'step');
    assert.equal(await local('total'), '3');
    await run('continue_execution');
    assert.equal((await wait()).exitCode, 0);
  } finally {
    await run('close_debug_session');
  }
  writeFileSync(file, broken.replace('i+1', 'i*2'));
  assert.equal(output(), '0\n2\n4');
});

test('Chrome drives visible controls and observes the rejected request', async t => {
  const sent = [];
  const server = createServer(async (req, res) => {
    if (req.url === '/') {
      res.setHeader('Content-Type', 'text/html');
      res.end(`<!doctype html><title>Delivery</title><input aria-label="Note"><button onclick="send()">Send</button><p></p>
        <script>async function send(){ const r=await fetch('/save',{method:'POST',body:document.querySelector('input').value});
        if(!r.ok){console.error('delivery rejected');document.querySelector('p').textContent='Not saved'} }</script>`);
    } else if (req.url === '/save') {
      let body = '';
      for await (const chunk of req) body += chunk;
      sent.push(body);
      res.writeHead(409).end();
    } else res.writeHead(204).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const { call } = await connect(t, 'chrome');
  await call('new_page', { url: `http://127.0.0.1:${server.address().port}/` });
  const snapshot = await call('take_snapshot');
  const input = snapshot.match(/uid=(\S+) textbox "Note"/)[1];
  const button = snapshot.match(/uid=(\S+) button "Send"/)[1];
  await call('fill', { uid: input, value: 'check 47' });
  await call('click', { uid: button });
  await call('wait_for', { text: ['Not saved'], timeout: 3000 });
  assert.deepEqual(sent, ['check 47']);
  assert.match(await call('list_console_messages'), /delivery rejected/);
  assert.match(await call('list_network_requests'), /POST .*save.*409/);
  assert.match(await call('take_screenshot'), /image\/png/);
});
