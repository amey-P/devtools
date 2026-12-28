import { accessSync, constants, existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseModesText } from '../pi/modes.mjs';
import { bin, engineer } from './mode.mjs';

// Use a snapshot so an uninstall or update never removes a user-edited mode.
/** @param {string} action @param {string} dir */
export function configure(action, dir) {
  if (!['install', 'uninstall'].includes(action)) throw Error('Usage: node setup.mjs install|uninstall');
  const path = join(dir, 'modes.json');
  const exists = existsSync(path);
  if (exists && !lstatSync(path).isFile()) throw Error(`Expected a regular file: ${path}`);
  const before = exists ? readFileSync(path, 'utf8') : '{"modes":{}}';
  const config = JSON.parse(before);
  const { warnings } = parseModesText(before);
  if (warnings.length) throw Error(`Check ${path} before continuing: ${warnings.join('; ')}`);
  const old = config.modes.engineer;
  if (old && !isDeepStrictEqual(old, engineer)) throw Error(`Refusing to replace a different engineer entry in ${path}`);
  if (action === 'install') {
    for (const file of ['ast-grep', 'codegraph', 'typescript-language-server', 'tsc', 'chrome-devtools-mcp', 'lsp-mcp-server', 'mcp-debugger']) {
      accessSync(join(bin, file), constants.X_OK);
    }
    if (old) return 'Engineer is already installed.';
    config.modes.engineer = engineer;
  } else {
    if (!old) return 'Engineer is not installed.';
    delete config.modes.engineer;
  }
  const after = JSON.stringify(config, null, 2) + '\n';
  const check = parseModesText(after);
  if (check.warnings.length || !isDeepStrictEqual(check.modes.engineer, config.modes.engineer)) throw Error('Mode validation failed');
  const backup = `${path}.bak-engineer-${Date.now()}-${action}`;
  const tmp = `${path}.${process.pid}.tmp`;
  const options = { flag: 'wx', mode: 0o600 };
  if (exists) writeFileSync(backup, before, options);
  writeFileSync(tmp, after, options);
  try {
    if (exists ? readFileSync(path, 'utf8') !== before : existsSync(path)) throw Error(`${path} changed during setup`);
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
  return `${action}: ${path}${exists ? ` (backup: ${backup})` : ''}`;
}

if (import.meta.main) {
  console.log(configure(process.argv[2], process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi', 'agent')));
}
