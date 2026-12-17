#!/usr/bin/env node
// Runs many races for each rule scenario and compares the bots.
//
//   node src/simulate.js [--track random|name|name,name] [--races 400] [--laps 2] [--seed 1]
//                        [--field strategies|cars|mix] [--scenarios name ...]
//                        [--house rule ...] [--workers 4] [--list]
//
// Each race is on a track drawn at random (all of them by default).
// --house plays a single scenario with the given house rules (see src/rules.js).

import os from 'node:os';
import { Worker } from 'node:worker_threads';
import { mergeBatches, trackNames } from './batch.js';
import { CAR_SETUPS } from './cars.js';
import { FIELDS, SCENARIOS, STRATEGIES } from './config.js';
import { HOUSE_RULES } from './rules.js';
import { listTracks, loadTrack } from './track.js';

function parseArgs(argv) {
  const args = { track: 'random', races: 400, laps: 2, seed: 1, field: 'strategies', workers: os.cpus().length };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--scenarios' || arg === '--house') {
      const list = [];
      while (argv[i + 1] && !argv[i + 1].startsWith('--')) list.push(argv[++i]);
      args[arg.slice(2)] = list;
    } else if (arg === '--list') args.list = true;
    else if (arg.startsWith('--')) {
      const value = argv[++i];
      args[arg.slice(2)] = Number.isNaN(+value) ? value : +value;
    }
  }
  return args;
}

function list() {
  console.log(`tracks: ${listTracks().join(', ')}`);
  console.log(`fields: ${Object.keys(FIELDS).join(', ')}`);
  console.log(`scenarios: ${Object.keys(SCENARIOS).join(' | ')}`);
  console.log(`house rules: ${Object.keys(HOUSE_RULES).join(', ')}`);
  console.log(`strategies: ${Object.keys(STRATEGIES).join(' | ')}`);
  console.log(`car set-ups: ${Object.entries(CAR_SETUPS).map(([n, c]) => `${n} ${Object.values(c).join('/')}`).join(', ')}`);
}

/** Splits the races between worker threads and merges their results. */
async function simulate(batch, workers) {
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

function print(name, { stats, byBox, turns, races }, seconds) {
  const col = (value, width) => String(value).padStart(width);
  console.log(`== ${name}  (${(turns / races).toFixed(1)} turns per race, ${seconds.toFixed(0)}s)`);
  console.log(`   ${'bot'.padEnd(40)} ${col('points', 6)} ${col('wins%', 6)} ${col('pos', 5)} ${col('out%', 5)} ${col('pits', 5)} ${col('tyres', 5)} ${col('spins', 5)}  out because`);
  for (const [bot, s] of Object.entries(stats).sort((a, b) => b[1].points / b[1].races - a[1].points / a[1].races)) {
    const n = s.races;
    const reasons = Object.entries(s.outReasons).sort((a, b) => b[1] - a[1]).map(([r, c]) => `${r} ${(100 * c / n).toFixed(0)}%`).join(', ');
    console.log(`   ${bot.padEnd(40)} ${col((s.points / n).toFixed(2), 6)} ${col((100 * s.wins / n).toFixed(1), 6)} `
      + `${col(s.finished ? (s.positions / s.finished).toFixed(2) : '-', 5)} ${col((100 * s.out / n).toFixed(1), 5)} `
      + `${col((s.pits / n).toFixed(2), 5)} ${col((s.tyres / n).toFixed(1), 5)} ${col((s.spins / n).toFixed(2), 5)}  ${reasons}`);
  }
  const boxes = Object.entries(byBox).sort((a, b) => a[0] - b[0])
    .map(([box, l]) => `${box}:${(l.reduce((a, b) => a + b, 0) / l.length).toFixed(1)}`);
  if (boxes.length) console.log(`   average position of cars that pitted, by box (pit lane square): ${boxes.join('  ')}`);
  console.log();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.list) return list();
  if (!FIELDS[args.field]) throw new Error(`Unknown field "${args.field}". Available: ${Object.keys(FIELDS).join(', ')}`);
  const names = trackNames(args.track);
  names.forEach((name) => loadTrack(name)); // fails early on a wrong name
  const scenarios = args.house ? { [`house rules: ${args.house.join(', ') || 'none'}`]: args.house }
    : Object.fromEntries((args.scenarios ?? Object.keys(SCENARIOS)).map((name) => {
      if (!SCENARIOS[name]) throw new Error(`Unknown scenario "${name}". Available: ${Object.keys(SCENARIOS).join(' | ')}`);
      return [name, SCENARIOS[name]];
    }));
  const where = names.length === 1 ? names[0] : `${names.length === listTracks().length ? 'random tracks' : names.join(', ')}`;
  console.log(`${where} | ${args.laps} laps, ${args.races} races per scenario, field "${args.field}", ${args.workers} threads\n`);
  for (const [name, houseRules] of Object.entries(scenarios)) {
    const start = Date.now();
    const batch = { track: args.track, houseRules, overrides: { laps: args.laps }, field: args.field, races: args.races, seed: args.seed };
    print(name, await simulate(batch, args.workers), (Date.now() - start) / 1000);
  }
}

main().catch((error) => { console.error(error.message); process.exit(1); });
