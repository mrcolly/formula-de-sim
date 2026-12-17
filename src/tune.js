// Tunes the smart bots by simulation, on random tracks with the rules in play
// (3 laps; house rules as arguments, straight stop by default).
//
//   node src/tune.js [--races 800] [--steps 3] [--cars-only] [house rules...]
//
// It starts from the values already in src/config.js, so it can be run again
// to go on from there.
//
// 1. The driving parameters shared by all smart strategies, on the flexible
//    bot: each one multiplied by 0.7 and 1.4.
// 2. The car of the base strategies (flexible, one stop, two stops, no
//    stops): one point moved between two zones (construction rule kept).
// Candidates race in the same races as the best so far (a "mirror" field),
// and a candidate replaces it only when it scores clearly more. It prints the
// values to copy into TUNED and TUNED_CARS in src/config.js.

import { runParallel } from './batch.js';
import { PARTS, STANDARD_CAR, carLabel, validateCar } from './cars.js';
import { SMART_DEFAULTS } from './bots/index.js';
import { TUNED, TUNED_CARS } from './config.js';

const SHARED = ['tyrePush', 'longPush', 'brakePush', 'engineValue', 'margin', 'shortValue', 'tyreValue', 'pitCostScale'];
const BASE = ['flexible', 'one stop', 'two stops', 'no stops'];
const BETTER = 0.25; // points per race a candidate needs over the best to replace it

function parseArgs(argv) {
  const args = { races: 800, steps: 3, house: [], carsOnly: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--races') args.races = Number(argv[++i]);
    else if (argv[i] === '--steps') args.steps = Number(argv[++i]);
    else if (argv[i] === '--cars-only') args.carsOnly = true;
    else args.house.push(argv[i]);
  }
  if (!args.house.length) args.house = ['straight-stop'];
  return args;
}

/**
 * Hill climb: candidates(best) lists the neighbours as [label, value]; they
 * race in groups of 7 against the best, each group in its own races.
 */
async function climb(title, start, candidates, entry, { races, steps, house }) {
  let best = start;
  let seed = 1;
  for (let step = 0; step < steps; step++) {
    const scores = [];
    const list = candidates(best);
    for (let i = 0; i < list.length; i += 7) {
      const group = list.slice(i, i + 7);
      const field = [entry(best, 'BEST'), ...group.map(([label, value]) => entry(value, label))];
      const result = await runParallel({ track: 'random', houseRules: house, overrides: {}, field, races, seed: seed++ });
      const points = (name) => result.stats[name].points / result.stats[name].races;
      for (const [label, value] of group) scores.push({ label, value, gain: points(label) - points('BEST') });
    }
    scores.sort((a, b) => b.gain - a.gain);
    console.log(`  ${title} step ${step + 1}: ${scores.slice(0, 3).map((s) => `${s.label} ${s.gain >= 0 ? '+' : ''}${s.gain.toFixed(2)}`).join(', ')}`);
    if (scores[0].gain < BETTER) break;
    best = scores[0].value;
  }
  return best;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  console.log(`tuning on random tracks, 3 laps, ${args.house.join(' ')}, ${args.races} races per group\n`);

  // 1. shared driving parameters, on the flexible bot
  const start = Object.fromEntries(SHARED.map((key) => [key, TUNED.flexible?.[key] ?? SMART_DEFAULTS[key]]));
  const params = args.carsOnly ? start : await climb('parameters', start,
    (best) => SHARED.flatMap((key) => [0.7, 1.4].map((f) => [`${key} x${f}`, { ...best, [key]: round(best[key] * f) }])),
    (value, name) => ['flexible', 'standard', value, name], args);
  console.log(`  -> ${JSON.stringify(params)}\n`);

  // 2. the car of each base strategy, with those parameters
  const cars = {};
  for (const strategy of BASE) {
    cars[strategy] = await climb(strategy, TUNED_CARS[strategy] ?? STANDARD_CAR, neighbours,
      (car, name) => [strategy, car, params, name], args);
    console.log(`  -> ${strategy}: ${carLabel(cars[strategy])}\n`);
  }
  console.log('TUNED shared parameters:', JSON.stringify(params));
  console.log('TUNED_CARS:', JSON.stringify(cars));
}

/** Set-ups one point away (a point moved from one zone to another). */
function neighbours(car) {
  const list = [];
  for (const from of PARTS) for (const to of PARTS) {
    if (from === to) continue;
    const next = { ...car, [from]: car[from] - 1, [to]: car[to] + 1 };
    try { validateCar(next); } catch { continue; }
    list.push([carLabel(next), next]);
  }
  return list;
}

const round = (x) => Math.round(x * 100) / 100;

main();
