import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import gitnexusPlugin from './node_modules/pi-gitnexus/dist/index.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const binDir = join(root, 'node_modules', '.bin');
const gitnexusBin = join(binDir, 'gitnexus');

function isGitnexusMode(pi, ctx) {
  const manager = ctx?.sessionManager;
  const entries =
    manager && typeof manager.getBranch === 'function'
      ? manager.getBranch()
      : manager && typeof manager.getEntries === 'function'
        ? manager.getEntries()
        : [];
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry?.type === 'custom' && entry.customType === 'modes-state') {
      return entry.data?.name === 'gitnexus';
    }
  }
  return pi.getFlag('agent-mode')?.trim() === 'gitnexus';
}

/**
 * Loads pi-gitnexus only while the gitnexus mode is active. The plugin factory is captured
 * behind a proxy so default mode gets no tools, commands, hooks, skills or prompt additions.
 * @param {import('@earendil-works/pi-coding-agent').ExtensionAPI} pi
 */
export default function gitnexusModeExtension(pi) {
  /** @type {any[]} */ const tools = [];
  /** @type {[string, any][]} */ const commands = [];
  /** @type {Map<string, Function[]>} */ const handlers = new Map();
  let active = false;
  let activated = false;
  let sessionCtx;

  const proxy = new Proxy(pi, {
    get(target, prop) {
      if (prop === 'registerTool') return (definition) => { tools.push(definition); };
      if (prop === 'registerCommand') return (name, options) => { commands.push([name, options]); };
      if (prop === 'registerFlag') return () => {};
      if (prop === 'getFlag') {
        return (name) => (name === 'gitnexus-cmd' ? gitnexusBin : target.getFlag(name));
      }
      if (prop === 'on') {
        return (event, handler) => {
          if (!handlers.has(event)) handlers.set(event, []);
          handlers.get(event).push(handler);
        };
      }
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  gitnexusPlugin(proxy);

  // These hooks must already be registered before the first turn; the gate keeps default inert.
  for (const event of ['before_agent_start', 'tool_result']) {
    for (const handler of handlers.get(event) ?? []) {
      pi.on(event, async (eventPayload, ctx) => (active ? handler(eventPayload, ctx) : undefined));
    }
  }

  pi.on('session_start', async (event, ctx) => {
    sessionCtx = ctx;
    active = isGitnexusMode(pi, ctx);
    if (!active || activated) return;
    activated = true;
    if (!(process.env.PATH ?? '').split(delimiter).includes(binDir)) {
      process.env.PATH = binDir + delimiter + (process.env.PATH ?? '');
    }
    for (const definition of tools) pi.registerTool(definition);
    for (const [name, options] of commands) pi.registerCommand(name, options);
    for (const handler of handlers.get('session_start') ?? []) await handler(event, ctx);
  });

  pi.on('session_shutdown', async (event, ctx) => {
    if (active) {
      for (const handler of handlers.get('session_shutdown') ?? []) {
        try { await handler(event, sessionCtx ?? ctx); } catch { /* cleanup best effort */ }
      }
    }
    active = false;
    activated = false;
    sessionCtx = undefined;
  });
}
