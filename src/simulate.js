#!/usr/bin/env node
// Runs many races for each pit stop rule variant and compares the bots.
//
//   node src/simulate.js [--track portugal] [--races 200] [--laps 2] [--seed 1]
//                        [--variants official timed ...] [--no-straight-stop] [--tracks]

import { createRng } from './dice.js';
import { Race } from './race.js';
import { defaultRules } from './rules.js';
import { listTracks, loadTrack } from './track.js';
import { createField, VARIANTS } from './config.js';

const POINTS = [12, 9, 7, 5, 4, 3, 2, 1];

function parseArgs(argv) {
  const args = { track: 'portugal', races: 200, laps: 2, seed: 1, variants: Object.keys(VARIANTS), straightStop: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--variants') {
      args.variants = [];
      while (argv[i + 1] && !argv[i + 1].startsWith('--')) args.variants.push(argv[++i]);
    } else if (arg === '--no-straight-stop') args.straightStop = false;
    else if (arg === '--tracks') { console.log(listTracks().join('\n')); process.exit(0); }
    else if (arg.startsWith('--')) {
      const value = argv[++i];
      args[arg.slice(2)] = Number.isNaN(+value) ? value : +value;
    }
  }
  return args;
}

/** Plays `races` races and collects results by bot name. */
export function simulate(track, rules, races, seed) {
  const rng = createRng(seed);
  const stats = new Map();
  const byBox = new Map();
  let turns = 0;
  for (let i = 0; i < races; i++) {
    const race = new Race(track, rules, rng.shuffle(createField()), rng);
    const result = race.run();
    turns += race.turn;
    result.forEach((car, pos) => {
      const name = car.bot.name;
      if (!stats.has(name)) stats.set(name, { races: 0, points: 0, wins: 0, positions: 0, finished: 0, out: 0, pits: 0, tyres: 0 });
      const s = stats.get(name);
      s.races++;
      s.pits += car.pits;
      s.tyres += car.tyresUsed;
      if (car.state === 'out') { s.out++; return; }
      s.points += POINTS[pos] ?? 0;
      s.positions += pos + 1;
      s.finished++;
      if (pos === 0) s.wins++;
      if (car.pits && car.box !== null) {
        const box = track.pit.indexOf(car.box) + 1;
        if (!byBox.has(box)) byBox.set(box, []);
        byBox.get(box).push(pos + 1);
      }
    });
  }
  return { stats, byBox, turns: turns / races };
}

function printVariant(name, { stats, byBox, turns }, seconds) {
  const col = (value, width) => String(value).padStart(width);
  console.log(`== ${name}  (${turns.toFixed(1)} turns per race, ${seconds.toFixed(0)}s)`);
  console.log(`   ${'bot'.padEnd(32)} ${col('points', 6)} ${col('wins%', 6)} ${col('pos', 5)} ${col('out%', 5)} ${col('pits', 5)} ${col('tyres', 5)}`);
  for (const [bot, s] of [...stats].sort((a, b) => b[1].points - a[1].points)) {
    const n = s.races;
    console.log(`   ${bot.padEnd(32)} ${col((s.points / n).toFixed(2), 6)} ${col((100 * s.wins / n).toFixed(1), 6)} `
      + `${col(s.finished ? (s.positions / s.finished).toFixed(2) : '-', 5)} ${col((100 * s.out / n).toFixed(1), 5)} `
      + `${col((s.pits / n).toFixed(2), 5)} ${col((s.tyres / n).toFixed(1), 5)}`);
  }
  if (byBox.size) {
    const boxes = [...byBox].sort((a, b) => a[0] - b[0])
      .map(([box, list]) => `${box}:${(list.reduce((a, b) => a + b, 0) / list.length).toFixed(1)}`);
    console.log(`   average position of cars that pitted, by box (pit lane square): ${boxes.join('  ')}`);
  }
  console.log();
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const track = loadTrack(args.track);
  console.log(`${track.name}: lap of ${track.lap} squares, ${track.curves.length} curves, `
    + `pit lane of ${track.pit.length} squares | ${args.laps} laps, ${args.races} races per variant, `
    + `straight stop rule ${args.straightStop ? 'on' : 'off'}\n`);
  for (const name of args.variants) {
    if (!VARIANTS[name]) { console.log(`Unknown variant "${name}". Available: ${Object.keys(VARIANTS).join(', ')}`); continue; }
    const rules = { ...defaultRules(), laps: args.laps, straightStop: args.straightStop, ...VARIANTS[name] };
    const start = Date.now();
    const result = simulate(track, rules, args.races, args.seed);
    printVariant(name, result, (Date.now() - start) / 1000);
  }
}

main();
