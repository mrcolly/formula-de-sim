#!/usr/bin/env node
// Runs many races for each rule scenario and compares the bots.
//
//   node src/simulate.js [--track random|name|name,name] [--races 400] [--laps n] [--seed 1]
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
import { HOUSE_RULE_TEXT } from './rules.js';
import { listTracks, loadTrack } from './track.js';

function parseArgs(argv) {
  const args = { track: 'random', races: 400, seed: 1, field: 'strategies', workers: os.cpus().length };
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
  console.log(`house rules (any that do not change the same setting can go together):`);
  for (const [name, text] of Object.entries(HOUSE_RULE_TEXT)) console.log(`  ${name.padEnd(26)} ${text}`);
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

const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const percent = (n, of) => (100 * n) / of;

// The columns of the results table: header, width, value for a bot's stats.
const COLUMNS = [
  ['points', 6, (s) => (s.points / s.races).toFixed(2)],
  ['wins%', 6, (s) => percent(s.wins, s.races).toFixed(1)],
  ['pos', 5, (s) => (s.finished ? (s.positions / s.finished).toFixed(2) : '-')],
  ['out%', 5, (s) => percent(s.out, s.races).toFixed(1)],
  ['turn', 5, (s) => (s.finished ? (s.finishTurns / s.finished).toFixed(1) : '-')],
  ['pits', 5, (s) => (s.pits / s.races).toFixed(2)],
  ['pitT', 5, (s) => (s.pits ? (s.pitTurns / s.pits).toFixed(1) : '-')],
  ['tyres', 5, (s) => (s.tyres / s.races).toFixed(1)],
  ['spins', 5, (s) => (s.spins / s.races).toFixed(2)],
];

function outReasons(s) {
  return Object.entries(s.outReasons).sort((a, b) => b[1] - a[1])
    .map(([reason, n]) => `${reason} ${percent(n, s.races).toFixed(0)}%`).join(', ');
}

function print(name, { stats, byBox, turns, races }, seconds) {
  console.log(`== ${name}  (${(turns / races).toFixed(1)} turns per race, ${seconds.toFixed(0)}s)`);
  const header = COLUMNS.map(([title, width]) => title.padStart(width)).join(' ');
  console.log(`   ${'bot'.padEnd(40)} ${header}  out because`);
  const byPoints = Object.entries(stats).sort(([, a], [, b]) => b.points / b.races - a.points / a.races);
  for (const [bot, s] of byPoints) {
    const row = COLUMNS.map(([, width, value]) => String(value(s)).padStart(width)).join(' ');
    console.log(`   ${bot.padEnd(40)} ${row}  ${outReasons(s)}`);
  }
  const boxes = Object.entries(byBox).sort((a, b) => a[0] - b[0]).map(([box, list]) => `${box}:${average(list).toFixed(1)}`);
  if (boxes.length) console.log(`   average position of cars that pitted, by box (pit lane square): ${boxes.join('  ')}`);
  console.log();
}

/** The scenarios to play: --house gives one, else --scenarios names them (all by default). */
function pickScenarios(args) {
  if (args.house) return { [`house rules: ${args.house.join(', ') || 'none'}`]: args.house };
  const names = args.scenarios ?? Object.keys(SCENARIOS);
  return Object.fromEntries(names.map((name) => {
    if (!SCENARIOS[name]) throw new Error(`Unknown scenario "${name}". Available: ${Object.keys(SCENARIOS).join(' | ')}`);
    return [name, SCENARIOS[name]];
  }));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.list) return list();
  if (!FIELDS[args.field]) throw new Error(`Unknown field "${args.field}". Available: ${Object.keys(FIELDS).join(', ')}`);
  const names = trackNames(args.track);
  names.forEach((name) => loadTrack(name)); // fails early on a wrong name
  const scenarios = pickScenarios(args);
  const where = names.length === 1 ? names[0] : `${names.length === listTracks().length ? 'random tracks' : names.join(', ')}`;
  console.log(`${where} | ${args.laps ? `${args.laps} laps` : 'laps from the rules'}, ${args.races} races per scenario, field "${args.field}", ${args.workers} threads\n`);
  for (const [name, houseRules] of Object.entries(scenarios)) {
    const start = Date.now();
    const batch = { track: args.track, houseRules, overrides: args.laps ? { laps: args.laps } : {}, field: args.field, races: args.races, seed: args.seed };
    print(name, await simulate(batch, args.workers), (Date.now() - start) / 1000);
  }
}

main().catch((error) => { console.error(error.message); process.exit(1); });
