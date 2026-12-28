import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { configure } from '../setup.mjs';
import { engineer } from '../mode.mjs';
import { loadModes } from '../../pi/modes.mjs';

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mode-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('installation and removal preserve other modes and refuse to overwrite user changes', t => {
  const dir = scratch(t);
  const file = join(dir, 'modes.json');
  const base = { modes: { custom: { tools: ['read'] } } };
  writeFileSync(file, JSON.stringify(base));
  const result = configure('install', dir);
  assert.equal(readFileSync(result.match(/backup: (.*)\)$/)[1], 'utf8'), JSON.stringify(base));
  const loaded = loadModes({ agentDir: dir, cwd: dir });
  assert.deepEqual(loaded.warnings, []);
  assert.deepEqual(loaded.modes, { ...base.modes, engineer });
  assert.match(configure('install', dir), /already/);
  configure('uninstall', dir);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), base);
  const custom = '{"modes":{"engineer":{"tools":[]}}}';
  writeFileSync(file, custom);
  for (const action of ['install', 'uninstall']) assert.throws(() => configure(action, dir), /Refusing/);
  assert.equal(readFileSync(file, 'utf8'), custom);
});

// Query the real extension registry without contacting a model or loading the user's packages.
async function inspect(t, { start = false, missing = false } = {}) {
  const dir = scratch(t);
  configure('install', dir);
  if (missing) {
    const mode = structuredClone(engineer);
    mode.mcpServers.debug.command = join(dir, 'missing-debug');
    writeFileSync(join(dir, 'modes.json'), JSON.stringify({ modes: { engineer: mode } }));
  }
  const observer = join(dir, 'inspect.mjs');
  writeFileSync(observer, `import {writeFileSync} from 'node:fs';
  export default function(pi) {
    pi.registerCommand('inspect', {handler: async () => {
      await Promise.allSettled(pi.getPendingNamespaces().map(n => n.ready));
      writeFileSync('state.json', JSON.stringify({active:pi.getActiveTools().sort(),
        mcp:pi.getAllTools().filter(t=>['deferred','codemode'].includes(t.exposure) && t.name.startsWith('mcp__')).map(t=>t.name).sort(),
        skills:pi.getCommands().filter(c=>c.name.startsWith('skill:')).map(c=>c.name).sort()})+'\\n');
    }});
  }`);
  const child = spawn('pi', ['--mode', 'rpc', '--no-session', '-e', resolve(import.meta.dirname, '../../pi/index.ts'),
    '-e', observer, ...(start ? ['--agent-mode', 'engineer', '--tools', '+codemode'] : [])], {
    cwd: dir, env: { PATH: process.env.PATH, HOME: dir, PI_CODING_AGENT_DIR: dir }, timeout: 25000,
  });
  const inspections = [];
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  try {
    for (const message of [...(start ? [] : ['/inspect', '/mode engineer']), '/inspect', '/mode default', '/inspect']) {
      child.stdin.write(JSON.stringify({ type: 'prompt', message }) + '\n');
      for (;;) {
        const { value, done } = await lines.next();
        assert.ok(!done, `Pi exited during ${message}`);
        const event = JSON.parse(value);
        if (event.type === 'response') {
          assert.equal(event.data?.disposition, 'handled', JSON.stringify(event));
          if (message === '/inspect') {
            const file = join(dir, 'state.json');
            inspections.push(JSON.parse(readFileSync(file, 'utf8')));
            rmSync(file);
          }
          break;
        }
      }
    }
  } finally {
    child.stdin.end();
    if (child.exitCode === null && !child.signalCode) await new Promise(resolve => child.once('exit', resolve));
  }
  return inspections;
}

test('real Pi: switching removes mode-only skills and callable servers, and restores the control', async t => {
  const [base, active, restored] = await inspect(t);
  assert.deepEqual(restored, base);
  assert.deepEqual(active.active, [...base.active, 'codemode'].sort());
  assert.deepEqual(active.skills, [...base.skills, 'skill:investigate', 'skill:experiment', 'skill:verify'].sort());
  const expected = Object.entries(engineer.mcpServers).flatMap(([name, config]) =>
    Object.keys(config.toolExposure).map(tool => `mcp__${name}__${tool}`));
  assert.deepEqual(active.mcp, expected.sort());
});

test('real Pi: startup with a missing adapter keeps other servers and pre-existing codemode', async t => {
  const [active, restored] = await inspect(t, { start: true, missing: true });
  assert.ok(active.mcp.includes('mcp__chrome__click'));
  assert.ok(active.mcp.includes('mcp__lsp__lsp_hover'));
  assert.ok(!active.mcp.some(n => n.startsWith('mcp__debug__')));
  assert.ok(restored.active.includes('codemode'));
  assert.deepEqual(restored.mcp, []);
  assert.ok(!restored.skills.includes('skill:verify'));
});
