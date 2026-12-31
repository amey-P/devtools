import { join } from 'node:path';

const root = import.meta.dirname;
export const bin = join(root, 'node_modules', '.bin');
export const skills = join(root, 'node_modules', 'pi-gitnexus', 'skills');

export const gitnexus = {
  description: 'Default mode plus the pi-gitnexus knowledge graph plugin.',
  skillPaths: [skills],
};
