// Track files on disk (Node.js only). The graph itself is built in board.js.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTrack } from './board.js';

export const TRACKS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'tracks');

export function listTracks() {
  return fs.readdirSync(TRACKS_DIR).filter((f) => f.endsWith('.dat')).map((f) => f.slice(0, -4)).sort();
}

/** Loads a track by name (the file tracks/<name>.dat). See buildTrack() for what it holds. */
export function loadTrack(name) {
  const file = path.join(TRACKS_DIR, `${name}.dat`);
  if (!fs.existsSync(file)) throw new Error(`Unknown track "${name}". Available: ${listTracks().join(', ')}`);
  return buildTrack(name, fs.readFileSync(file, 'utf8'));
}
