// Base class for bot players.
//
// A bot answers three questions each turn:
//   wantsPit(race, car)                      do I want to stop this lap?
//   chooseGear(race, car, moves)             which gear do I pick?
//   chooseMove(race, car, gear, roll, moves) where do I end with this roll?
//
// This class implements them with a simple expected-value search: it scores
// every square it could end on (see score()) and picks the gear with the best
// average score over the die faces. Subclasses usually just change the
// options; a bot with a different idea can override any of the methods.
//
// Useful things on `race`: race.track (squares, curves, pit lane),
// race.rules, race.gain(car, square), race.tyreLoss(car, square, path, squares)
// and the car object (node, gear, wear, curve, stops, laps, pits...).

import { AVG, FACES } from '../dice.js';
import { canAfford, downshiftCost } from '../rules.js';

export const OUT = -10000;

export class Bot {
  /**
   * @param {object} options
   * @param {string} options.name
   * @param {number} options.tyreWeight  value of a tyre point in squares (low = burns tyres to go faster)
   * @param {'never'|'once'|'worn'} options.pit  never stops, stops once per race, or stops when tyres are worn
   * @param {number} options.pitTyres  with pit 'worn': stops when tyres <= this
   */
  constructor({ name, tyreWeight = 4, pit = 'never', pitTyres = 2 } = {}) {
    this.name = name ?? this.constructor.name;
    this.tyreWeight = tyreWeight;
    this.pit = pit;
    this.pitTyres = pitTyres;
    this.speedBonus = 0.4;  // value of the average roll of the gear, per square
    this.wearWeight = { brakes: 3, gearbox: 4, engine: 8 };
  }

  wantsPit(race, car) {
    if (this.pit === 'once') return car.pits === 0;
    if (this.pit === 'worn') return car.wear.tyres <= this.pitTyres;
    return false;
  }

  chooseGear(race, car, moves) {
    const maxGear = race.track.isPit(car.node) ? 4 : 6;
    let best = null;
    for (let gear = 1; gear <= Math.min(maxGear, car.gear + 1); gear++) {
      const cost = downshiftCost(car.gear, gear);
      if (!cost || !canAfford(car.wear, cost)) continue;
      let expected = 0;
      for (const [face, p] of FACES[gear]) expected += p * (this.chooseMove(race, car, gear, face, moves)?.value ?? OUT);
      if (!best || expected > best.expected) best = { gear, expected };
    }
    return best ? best.gear : Math.max(1, car.gear - 1);
  }

  /**
   * Best square for a roll, braking 0 to 3 squares if it helps.
   * Returns { end, path, squares, brakes, value } or null if nothing is reachable.
   */
  chooseMove(race, car, gear, roll, moves, { brakes: mayBrake = true } = {}) {
    const cost = downshiftCost(car.gear, gear) ?? {};
    const maxBrakes = mayBrake ? Math.min(race.rules.maxBrakes, car.wear.brakes - (cost.brakes ?? 0)) : 0;
    moves.scores ??= new Map();
    let best = null;
    for (let brakes = 0; brakes <= maxBrakes; brakes++) {
      const squares = roll - brakes;
      if (squares < 1) break;
      const options = [...(moves.layers[squares] ?? [])];
      for (const [end, [k, path]] of moves.early) if (k <= squares) options.push([end, path]);
      for (const [end, path] of options) {
        const key = `${end}|${squares}|${gear}|${brakes}`;
        let value = moves.scores.get(key);
        if (value === undefined) {
          value = this.score(race, car, { end, path, squares, gear, cost, brakes, wantPit: moves.wantPit });
          moves.scores.set(key, value);
        }
        if (!best || value > best.value) best = { end, path, squares, brakes, value };
      }
      if (best && best.value > 0) break; // good enough without braking
    }
    return best;
  }

  /** How good it is to end the move on `end`. */
  score(race, car, { end, path, squares, gear, cost, brakes, wantPit }) {
    const { track } = race;
    const loss = race.tyreLoss(car, end, path, squares);
    if (loss === null) return OUT;

    const wear = { ...car.wear };
    for (const [part, points] of Object.entries(cost)) wear[part] -= points;
    wear.brakes -= brakes;
    wear.tyres -= loss;
    const curve = track.curveIdx[end];
    const stopsAfter = curve < 0 ? 0 : curve === car.curve ? car.stops + 1 : 1;

    let value = race.gain(car, end) + this.speedBonus * AVG[gear];
    value -= this.tyreCost(loss);
    value -= this.wearCost(car, 'brakes', brakes + (cost.brakes ?? 0));
    value -= this.wearCost(car, 'gearbox', cost.gearbox ?? 0);
    value -= this.wearCost(car, 'engine', cost.engine ?? 0);
    value -= this.engineRisk(gear, wear.engine);
    value -= this.nextTurnRisk(race, car, end, gear, wear, stopsAfter);
    if (wantPit && track.isPit(end)) value += 500;
    else if (wantPit && this.passesPitEntry(race, car, end)) value -= 200; // rather wait behind
    return value;
  }

  /** Would moving to `end` take the car past the pit entry without entering? */
  passesPitEntry(race, car, end) {
    const { track } = race;
    if (track.isPit(car.node) || track.isPit(end)) return false;
    const toEntry = (track.pitEntryDist - track.dist[car.node] + track.lap) % track.lap;
    return race.gain(car, end) > toEntry;
  }

  /** Value, in squares, of the tyre points lost in one move. */
  tyreCost(points) {
    return this.tyreWeight * points;
  }

  /** Wear points get more precious as they run out. */
  wearCost(car, part, used) {
    let total = 0;
    for (let i = 0, left = car.wear[part]; i < used; i++, left--) total += this.wearWeight[part] * (1 + 3 / (left + 1));
    return total;
  }

  /** Staying in 5th/6th with a weak engine risks the engine damage roll. */
  engineRisk(gear, engineLeft) {
    if (gear < 5) return 0;
    return engineLeft <= 0 ? 30 : engineLeft === 1 ? 6 : 0;
  }

  /**
   * Expected cost of the next turn's obligation: stopping again in this curve,
   * stopping on the straight after it, or stopping in the next curve.
   * Assumes the safest next gear (with its downshift cost).
   */
  nextTurnRisk(race, car, end, gear, wear, stopsAfter) {
    const { track, rules } = race;
    const curve = track.curveAt(end);
    let room;
    let tyresCanPay;
    if (curve && stopsAfter < curve.stops) {
      room = track.roomIn[end];
      tyresCanPay = curve.stops - stopsAfter === 1;
    } else if (curve && rules.straightStop && curve.straightAfter) {
      room = track.roomStraight[end];
      tyresCanPay = true;
    } else {
      const ahead = track.ahead[end];
      if (!ahead || ahead.room > 30) return 0;
      room = ahead.curve.stops > 1 ? ahead.roomFirst : ahead.room;
      tyresCanPay = ahead.curve.stops === 1;
    }

    const maxGear = track.isPit(end) ? 4 : 6;
    let best = Infinity;
    for (let next = Math.max(1, gear - 4); next <= Math.min(maxGear, gear + 1); next++) {
      const cost = downshiftCost(gear, next);
      if (!cost || !canAfford(wear, cost)) continue;
      const brakes = Math.max(0, Math.min(rules.maxBrakes, wear.brakes - (cost.brakes ?? 0)));
      let risk = 0;
      for (const [part, points] of Object.entries(cost)) risk += this.wearCost(car, part, points);
      for (const [face, p] of FACES[next]) {
        const over = Math.max(1, face - brakes) - room;
        if (over <= 0) continue;
        if (!tyresCanPay || over > wear.tyres) risk += p * -OUT / 2;
        else risk += p * (1.5 * this.tyreCost(over) + 2 * Math.min(brakes, face - room));
      }
      best = Math.min(best, risk);
    }
    return best === Infinity ? -OUT / 2 : best;
  }
}
