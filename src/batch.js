// Plays a batch of races and collects the results by bot name.
// Used by src/simulate.js, also inside worker threads.

import { parentPort, workerData } from 'node:worker_threads';
import { FIELDS } from './config.js';
import { createRng } from './dice.js';
import { Race } from './race.js';
import { buildRules } from './rules.js';
import { loadTrack } from './track.js';

export const POINTS = [12, 9, 7, 5, 4, 3, 2, 1];

const emptyStats = () => ({ races: 0, points: 0, wins: 0, positions: 0, finished: 0, out: 0, pits: 0, tyres: 0, spins: 0, outReasons: {} });

/** @returns {{ stats: object, byBox: object, turns: number, races: number }} plain data, easy to merge */
export function runBatch({ track: trackName, houseRules, overrides, field, races, seed }) {
  const track = loadTrack(trackName);
  const rules = buildRules(houseRules, overrides);
  const rng = createRng(seed);
  const stats = {};
  const byBox = {};
  let turns = 0;
  for (let i = 0; i < races; i++) {
    const race = new Race(track, rules, rng.shuffle(FIELDS[field](rng)), rng);
    const result = race.run();
    turns += race.turn;
    result.forEach((car, pos) => {
      const s = (stats[car.bot.name] ??= emptyStats());
      s.races++;
      s.pits += car.pits;
      s.tyres += car.tyresUsed;
      s.spins += car.spins;
      if (car.state === 'out') {
        s.out++;
        s.outReasons[car.outReason] = (s.outReasons[car.outReason] ?? 0) + 1;
        return;
      }
      s.points += POINTS[pos] ?? 0;
      s.positions += pos + 1;
      s.finished++;
      if (pos === 0) s.wins++;
      if (car.pits && car.box !== null) (byBox[track.pit.indexOf(car.box) + 1] ??= []).push(pos + 1);
    });
  }
  return { stats, byBox, turns, races };
}

/** Adds batch `b` into `a`. */
export function mergeBatches(a, b) {
  for (const [name, s] of Object.entries(b.stats)) {
    const t = (a.stats[name] ??= emptyStats());
    for (const key of Object.keys(s)) {
      if (key === 'outReasons') for (const [r, n] of Object.entries(s.outReasons)) t.outReasons[r] = (t.outReasons[r] ?? 0) + n;
      else t[key] += s[key];
    }
  }
  for (const [box, list] of Object.entries(b.byBox)) (a.byBox[box] ??= []).push(...list);
  a.turns += b.turns;
  a.races += b.races;
  return a;
}

if (parentPort && workerData?.batch) parentPort.postMessage(runBatch(workerData.batch));
