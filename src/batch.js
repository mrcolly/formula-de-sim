// Plays a batch of races and collects the results by bot name.
// Used by src/simulate.js, also inside worker threads.

import os from 'node:os';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { FIELDS, make } from './config.js';
import { createRng } from './dice.js';
import { Race } from './race.js';
import { buildRules } from './rules.js';
import { listTracks, loadTrack } from './track.js';

export const POINTS = [12, 9, 7, 5, 4, 3, 2, 1];

const emptyStats = () => ({ races: 0, points: 0, wins: 0, positions: 0, finished: 0, finishTurns: 0, out: 0, pits: 0, pitTurns: 0, boosts: 0, tyres: 0, spins: 0, outReasons: {} });

const loaded = new Map();
const getTrack = (name) => loaded.get(name) ?? loaded.set(name, loadTrack(name)).get(name);

/** Track names from 'random' (every track) or a comma separated list. */
export function trackNames(track) {
  return track === 'random' ? listTracks() : track.split(',');
}

/**
 * Plays `races` races, each on a track drawn from `track` ('random' or a
 * comma separated list of names).
 * @returns {{ stats: object, byBox: object, turns: number, races: number }} plain data, easy to merge
 */
export function runBatch({ track: tracks, houseRules, overrides, field, races, seed }) {
  const names = trackNames(tracks);
  const rules = buildRules(houseRules, overrides);
  const rng = createRng(seed);
  const batch = { stats: {}, byBox: {}, turns: 0, races };
  for (let i = 0; i < races; i++) {
    const track = getTrack(rng.pick(names));
    const bots = Array.isArray(field) ? field.map(([strategy, car, options, name]) => Object.assign(make(strategy, car, options), name ? { name } : {})) : FIELDS[field](rng);
    const race = new Race(track, rules, rng.shuffle(bots), rng);
    race.run().forEach((car, pos) => record(batch, track, car, pos));
    batch.turns += race.turn;
  }
  return batch;
}

/** Adds one car's race to the stats of its bot. */
function record(batch, track, car, pos) {
  const s = (batch.stats[car.bot.name] ??= emptyStats());
  s.races++;
  s.pits += car.pits;
  s.pitTurns += car.pitTurns;
  s.boosts += car.boosts;
  s.tyres += car.tyresUsed;
  s.spins += car.spins;
  if (car.state === 'out') {
    s.out++;
    s.outReasons[car.outReason] = (s.outReasons[car.outReason] ?? 0) + 1;
    return;
  }
  s.points += POINTS[pos] ?? 0;
  s.positions += pos + 1;
  s.finishTurns += car.finishedTurn;
  s.finished++;
  if (pos === 0) s.wins++;
  if (car.pits && car.box !== null) (batch.byBox[track.pit.indexOf(car.box) + 1] ??= []).push(pos + 1);
}

/** Adds batch `b` into `a`. */
export function mergeBatches(a, b) {
  for (const [name, s] of Object.entries(b.stats)) {
    const t = (a.stats[name] ??= emptyStats());
    for (const key of Object.keys(s)) if (key !== 'outReasons') t[key] += s[key];
    for (const [reason, n] of Object.entries(s.outReasons)) t.outReasons[reason] = (t.outReasons[reason] ?? 0) + n;
  }
  for (const [box, list] of Object.entries(b.byBox)) (a.byBox[box] ??= []).push(...list);
  a.turns += b.turns;
  a.races += b.races;
  return a;
}

/** Splits the races of a batch between worker threads and merges their results. */
export async function runParallel(batch, workers = os.cpus().length) {
  const url = new URL('./batch.js', import.meta.url);
  const parts = Array.from({ length: workers }, (_, i) => ({
    ...batch,
    races: Math.floor(batch.races / workers) + (i < batch.races % workers ? 1 : 0),
    seed: batch.seed * 1000 + i,
  })).filter((p) => p.races > 0);
  const results = await Promise.all(parts.map((part) => new Promise((resolve, reject) => {
    const worker = new Worker(url, { workerData: { batch: part } });
    worker.once('message', resolve);
    worker.once('error', reject);
  })));
  return results.reduce(mergeBatches, { stats: {}, byBox: {}, turns: 0, races: 0 });
}

if (parentPort && workerData?.batch) parentPort.postMessage(runBatch(workerData.batch));
