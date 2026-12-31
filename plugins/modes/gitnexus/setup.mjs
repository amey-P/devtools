import { accessSync, constants, existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { parseModesText } from '../pi/modes.mjs';
import { bin, gitnexus, skills } from './mode.mjs';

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
  const old = config.modes.gitnexus;
  if (old && !isDeepStrictEqual(old, gitnexus)) throw Error(`Refusing to replace a different gitnexus entry in ${path}`);
  if (action === 'install') {
    accessSync(join(bin, 'gitnexus'), constants.X_OK);
    accessSync(join(skills, 'gitnexus-exploring', 'SKILL.md'), constants.R_OK);
    if (old) return 'GitNexus mode is already installed.';
    config.modes.gitnexus = gitnexus;
  } else {
    if (!old) return 'GitNexus mode is not installed.';
    delete config.modes.gitnexus;
  }
  const after = JSON.stringify(config, null, 2) + '\n';
  const check = parseModesText(after);
  if (check.warnings.length || !isDeepStrictEqual(check.modes.gitnexus, config.modes.gitnexus)) throw Error('Mode validation failed');
  const backup = `${path}.bak-gitnexus-${Date.now()}-${action}`;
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
