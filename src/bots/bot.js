// Base class for bot players.
//
// A bot drives one car (options.car: a set-up name from src/cars.js or an
// object with the six zones) and answers these questions:
//   wantsPit(race, car)                                do I want to stop this lap?
//   chooseGear(race, car, moves)                       which gear do I pick?
//   chooseMove(race, car, gear, roll, moves)           where do I end with this roll?
//   chooseSlipstream(race, car, gear, move, options)   do I take the slipstream?
//   repairOrder(car)                                   zones to repair first at a technical pit stop
//
// This class answers them with a simple expected-value search: it scores
// every square it could end on (see score()) and picks the gear with the best
// average score over the die faces. Subclasses usually just change the
// options; a bot with a different idea can override any of the methods.
//
// Useful things on `race`: race.track (squares, curves, pit lane),
// race.rules, race.gain(car, square), race.tyreLoss(car, square, path, squares),
// race.stopCost(...), race.carsAround(car, square), race.gearRange(car)
// and the car object (node, gear, wear, setup, curve, stops, laps, pits...).

import { AVG, FACES } from '../dice.js';
import { canAfford, downshiftCost } from '../rules.js';

export const OUT = -10000;
const LOSE_LAST = 300; // value of a point that is the last one in its zone (losing it puts the car out)

export class Bot {
  /**
   * @param {object} options
   * @param {string} options.name
   * @param {string|object} options.car  car set-up (see src/cars.js)
   * @param {number} options.tyreWeight  value of a tyre point in squares (low = burns tyres to go faster)
   * @param {'never'|'once'|'worn'} options.pit  never stops, stops once per race, or stops when tyres are worn
   * @param {number} options.pitTyres  with pit 'worn': stops when tyres <= this
   */
  constructor({ name, car = 'standard', tyreWeight = 4, pit = 'never', pitTyres = 2 } = {}) {
    this.name = name ?? this.constructor.name;
    this.car = car;
    this.tyreWeight = tyreWeight;
    this.pit = pit;
    this.pitTyres = pitTyres;
    this.speedBonus = 0.4;  // value of the average roll of the gear, per square
    this.spinCost = 15;     // a spin: back to 1st gear
    this.wearWeight = { brakes: 3, gearbox: 4, engine: 8, body: 6, handling: 6 };
  }

  wantsPit(race, car) {
    if (this.pit === 'once') return car.pits === 0;
    if (this.pit === 'worn') return car.wear.tyres <= this.pitTyres;
    return false;
  }

  chooseGear(race, car, moves) {
    const [min, max] = race.gearRange(car);
    let best = null;
    for (let gear = min; gear <= max; gear++) {
      const cost = car.spun ? {} : downshiftCost(car.gear, gear);
      if (!cost || !canAfford(car.wear, cost)) continue;
      let expected = 0;
      for (const [face, p] of FACES[gear]) expected += p * (this.chooseMove(race, car, gear, face, moves)?.value ?? OUT);
      if (!best || expected > best.expected) best = { gear, expected };
    }
    return best ? best.gear : Math.max(1, car.gear - 1);
  }

  /**
   * Best square for a roll, braking if it helps.
   * Returns { end, path, squares, brakes, tyres, value } or null if the car cannot stop anywhere.
   */
  chooseMove(race, car, gear, roll, moves, { brakes: mayBrake = true } = {}) {
    const cost = car.spun ? {} : downshiftCost(car.gear, gear) ?? {};
    const wantPit = moves.wantPit;
    moves.best ??= new Map();
    let best = null;
    for (const [end, [k, path]] of moves.early) {
      if (k > roll) continue;
      const value = this.score(race, car, { end, path, squares: k, gear, cost, brakes: 0, tyres: 0, wantPit, cache: moves });
      if (!best || value > best.value) best = { end, path, squares: k, brakes: 0, tyres: 0, value };
    }
    for (let squares = Math.min(roll, moves.reach); squares >= 1; squares--) {
      const stop = race.stopCost(car, gear, roll, squares, moves.reach);
      if (!stop || (!mayBrake && stop.brakes)) break;
      // the best square at this distance, for this gear and stop cost
      const key = ((squares * 8 + gear) * 32 + stop.brakes) * 32 + stop.tyres;
      let level = moves.best.get(key);
      if (level === undefined) {
        level = null;
        for (const [end, path] of moves.layers[squares]) {
          const value = this.score(race, car, { end, path, squares, gear, cost, ...stop, wantPit, cache: moves });
          if (!level || value > level.value) level = { end, path, squares, ...stop, value };
        }
        moves.best.set(key, level);
      }
      if (level && (!best || level.value > best.value)) best = level;
      if (best && best.value > 0) break; // good enough without braking more
    }
    return best;
  }

  /** Take the best slipstream option if it beats stopping where we are. */
  chooseSlipstream(race, car, gear, move, options) {
    const cost = downshiftCost(car.gear, gear) ?? {};
    let best = null;
    for (const option of options) {
      const value = this.score(race, car, { ...option, gear, cost });
      if (!best || value > best.value) best = { ...option, value };
    }
    return best && best.value > move.value ? best : null;
  }

  /** Technical pit stops: repair the most damaged zones first. */
  repairOrder(car) {
    return ['engine', 'body', 'handling', 'gearbox', 'brakes'].sort((a, b) => car.wear[a] - car.wear[b]);
  }

  /** How good it is to end the move on `end`. */
  score(race, car, { end, path, squares, gear, cost, brakes, tyres = 0, wantPit, cache }) {
    const { track, rules } = race;
    const loss = race.tyreLoss(car, end, path, squares);
    if (loss === null) return OUT;

    const wear = { ...car.wear };
    for (const [part, points] of Object.entries(cost)) wear[part] -= points;
    wear.brakes -= brakes;
    wear.tyres -= tyres;
    const spin = race.spins(loss, wear.tyres);
    wear.tyres = Math.max(0, wear.tyres - loss);
    const nextGear = spin ? 1 : gear;

    let value = race.gain(car, end) + this.speedBonus * AVG[nextGear];
    value -= this.tyreCost(loss + tyres);
    if (spin) value -= this.spinCost;
    value -= this.wearCost(car, 'brakes', brakes + (cost.brakes ?? 0));
    value -= this.wearCost(car, 'gearbox', cost.gearbox ?? 0);
    value -= this.wearCost(car, 'engine', cost.engine ?? 0);
    value -= this.engineRisk(gear, wear.engine);
    value -= this.damageRisk(race, car, end, path, wear);
    const stopsAfter = race.stopsAfter(car, end);
    if (cache) {
      // same square, gear and wear: same risk (saves most of the time)
      const key = ((((end * 8 + nextGear) * 4 + stopsAfter) * 16 + wear.tyres) * 8 + wear.brakes) * 4 + (wear.gearbox > 0 ? 2 : 0) + (wear.engine > 0 ? 1 : 0);
      cache.risks ??= new Map();
      let risk = cache.risks.get(key);
      if (risk === undefined) cache.risks.set(key, risk = this.nextTurnRisk(race, car, end, nextGear, wear, stopsAfter));
      value -= risk;
    } else value -= this.nextTurnRisk(race, car, end, nextGear, wear, stopsAfter);
    if (wantPit && track.isPit(end)) value += 500;
    else if (wantPit && this.passesPitEntry(race, car, end)) value -= 200; // rather wait behind
    if (rules.pit === 'official' && end === car.box) value += 5; // the box stop ends the move early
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

  /** Cost of losing one point of a zone that has `left` points. */
  pointCost(part, left) {
    return left <= 1 ? LOSE_LAST : this.wearWeight[part] * (1 + 3 / left);
  }

  /** Staying in 5th/6th with a weak engine risks the engine damage roll. */
  engineRisk(gear, engineLeft) {
    if (gear < 5) return 0;
    return engineLeft <= 1 ? 30 : engineLeft === 2 ? 6 : 0;
  }

  /** Collisions with the cars around `end` and damage markers crossed on the way. */
  damageRisk(race, car, end, path, wear) {
    const { rules } = race;
    let risk = 0;
    if (rules.damageMarkers && path[0]) {
      risk += path[0] * (rules.handlingMax / 20) * this.pointCost('handling', wear.handling);
    }
    if (rules.collisions) {
      const around = race.carsAround(car, end).length;
      if (around) risk += around * (rules.collisionMax / 20) * this.pointCost('body', wear.body);
    }
    return risk;
  }

  /**
   * Expected cost of the next turn's obligation: stopping again in this corner,
   * stopping on the straight after it, or stopping in the next corner.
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
        if (!tyresCanPay || (wear.tyres > 0 ? over > wear.tyres : over > 1)) risk += p * -OUT / 2;
        else {
          risk += p * (1.5 * this.tyreCost(over) + 2 * Math.min(brakes, face - room));
          if (over >= wear.tyres) risk += p * this.spinCost;
        }
      }
      best = Math.min(best, risk);
    }
    return best === Infinity ? -OUT / 2 : best;
  }
}
