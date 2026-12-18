// Base class for bot players.
//
// A bot drives one car (options.car: a set-up name from src/cars.js or an
// object with the six zones) and answers these questions:
//   wantsPit(race, car)                                do I want to stop this lap?
//   chooseGear(race, car, moves)                       which gear do I pick?
//   chooseMove(race, car, gear, roll, moves)           where do I end with this roll?
//   chooseOutcome(race, car, gear, roll, moves)        the same, or with an engine boost (house rule)
//   chooseSlipstream(race, car, gear, move, options)   do I take the slipstream?
//   wantsSlowStop(race, car)                           slow stop (repairs) rather than fast?
//   repairOrder(car)                                   zones to repair first at a slow stop
//
// This class answers them with an expected-value search: it scores every
// square it could end on (see score()) and picks the gear with the best
// average score over the die faces. Subclasses usually just change the
// options; a bot with a different idea can override any of the methods.
//
// Useful things: race.track (squares, curves, pit lane), race.rules,
// race.gain(car, square), race.carsAround(car, square), race.gearRange(car),
// tyreLoss() and stopCost() from src/wear.js, and the car object (node, gear,
// wear, setup, curve, stops, laps, pits...). `moves` comes from findMoves() in
// src/movement.js.

import { AVG, FACES } from '../dice.js';
import { canAfford, downshiftCost } from '../rules.js';
import { stopsAtBoxOnEntry } from '../pits.js';
import { spins, stopCost, tyreLoss } from '../wear.js';

export const OUT = -10000;
const FAST_STOP_GAIN = 8; // squares a fast stop gains over a slow one, on average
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

  /** The gear with the best average score over its die faces. */
  chooseGear(race, car, moves) {
    const [min, max] = race.gearRange(car);
    let best = null;
    for (let gear = min; gear <= max; gear++) {
      const cost = car.spun ? {} : downshiftCost(car.gear, gear);
      if (!cost || !canAfford(car.wear, cost)) continue;
      let expected = 0;
      for (const [face, p] of FACES[gear]) expected += p * (this.chooseOutcome(race, car, gear, face, moves)?.value ?? OUT);
      if (!best || expected > best.expected) best = { gear, expected };
    }
    return best ? best.gear : Math.max(1, car.gear - 1);
  }

  /**
   * Best square for a roll: the whole roll if possible, else braking as little
   * as needed. Returns { end, path, squares, brakes, tyres, value }, or null if
   * the car cannot stop anywhere.
   */
  chooseMove(race, car, gear, roll, moves, { brakes: mayBrake = true } = {}) {
    const base = { gear, cost: car.spun ? {} : downshiftCost(car.gear, gear) ?? {}, wantPit: moves.wantPit, cache: moves };
    let best = null;
    const consider = (move) => { if (move && (!best || move.value > best.value)) best = move; };

    // moves that end early (own box, pit entry)
    for (const [end, { squares, path }] of moves.early) {
      if (squares > roll) continue;
      const move = { end, path, squares, brakes: 0, tyres: 0 };
      consider({ ...move, value: this.score(race, car, { ...base, ...move }) });
    }
    // the whole roll, then one square less at a time
    for (let squares = Math.min(roll, moves.reach); squares >= 1; squares--) {
      const stop = stopCost(race, car, gear, roll, squares, moves.reach);
      if (!stop || (!mayBrake && stop.brakes)) break;
      consider(this.bestAt(race, car, base, squares, stop, moves));
      if (best && best.value > 0) break; // good enough without braking more
    }
    return best;
  }

  /**
   * The move for a roll, and with the engine-boost house rule the move with
   * `gear` more squares for an engine point, if that is better. A boosted
   * move has boost: true.
   */
  chooseOutcome(race, car, gear, roll, moves) {
    const plain = this.chooseMove(race, car, gear, roll, moves);
    if (!race.rules.engineBoost || car.wear.engine < 2 || roll + gear > moves.reach) return plain; // never the last point
    const boosted = this.chooseMove(race, car, gear, roll + gear, moves);
    if (!boosted) return plain;
    const value = boosted.value - this.wearCost(car, 'engine', 1);
    return !plain || value > plain.value ? { ...boosted, value, boost: true } : plain;
  }

  /** Best square at exactly `squares` squares, for this gear and stop cost (cached for the turn). */
  bestAt(race, car, base, squares, stop, moves) {
    moves.best ??= new Map();
    const key = `${squares} ${base.gear} ${stop.brakes} ${stop.tyres}`;
    if (!moves.best.has(key)) {
      let best = null;
      for (const [end, path] of moves.byDistance[squares]) {
        const value = this.score(race, car, { ...base, end, path, squares, ...stop });
        if (!best || value > best.value) best = { end, path, squares, ...stop, value };
      }
      moves.best.set(key, best);
    }
    return moves.best.get(key);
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

  /**
   * After stopping in the box: a slow stop (wait the turn, repair) when the
   * points it would get back are worth more than a fast stop, which half the
   * time moves a few squares and half the time waits as well.
   */
  wantsSlowStop(race, car) {
    let worth = 0;
    let left = car.reservoir;
    for (const part of this.repairOrder(car)) {
      for (let have = car.wear[part]; left > 0 && have < car.setup[part]; have++, left--) worth += this.pointCost(part, have + 1);
    }
    return worth > FAST_STOP_GAIN;
  }

  /** Slow stops: repair the most damaged zones first. */
  repairOrder(car) {
    return ['engine', 'body', 'handling', 'gearbox', 'brakes'].sort((a, b) => car.wear[a] - car.wear[b]);
  }

  /**
   * How good it is to end the move on `end`, in squares: squares gained and
   * the speed of the gear, minus the wear points spent and the risks (damage
   * now, not being able to stop where needed next turn).
   */
  score(race, car, { end, path, squares, gear, cost, brakes, tyres = 0, wantPit, cache }) {
    const { track, rules } = race;
    const loss = tyreLoss(race, car, end, path, squares);
    if (loss === null) return OUT;

    const wear = { ...car.wear };
    for (const [part, points] of Object.entries(cost)) wear[part] -= points;
    wear.brakes -= brakes;
    wear.tyres -= tyres;
    const spin = spins(loss, wear.tyres);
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
    value -= this.cachedNextTurnRisk(race, car, end, nextGear, wear, cache);
    if (wantPit && track.isPit(end)) value += 500;
    else if (wantPit && this.passesPitEntry(race, car, end)) value -= 200; // rather wait behind
    if (stopsAtBoxOnEntry(rules) && end === car.box) value += 5; // the box stop ends the move early
    return value;
  }

  /** nextTurnRisk(), cached for the turn: the same square, gear and wear give the same risk. */
  cachedNextTurnRisk(race, car, end, gear, wear, cache) {
    const stopsAfter = race.stopsAfter(car, end);
    if (!cache) return this.nextTurnRisk(race, car, end, gear, wear, stopsAfter);
    const key = `${end} ${gear} ${stopsAfter} ${wear.tyres} ${wear.brakes} ${wear.gearbox > 0} ${wear.engine > 0}`;
    cache.risks ??= new Map();
    if (!cache.risks.has(key)) cache.risks.set(key, this.nextTurnRisk(race, car, end, gear, wear, stopsAfter));
    return cache.risks.get(key);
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
    if (rules.damageMarkers && path.markers) {
      risk += path.markers * (rules.handlingMax / 20) * this.pointCost('handling', wear.handling);
    }
    if (rules.collisions) {
      const around = race.carsAround(car, end).length;
      if (around) risk += around * (rules.collisionMax / 20) * this.pointCost('body', wear.body);
    }
    return risk;
  }

  /**
   * Expected cost of next turn's obligation (see nextStop()), with the safest
   * next gear: for every face of its die, the squares too many cost tyres (or
   * put the car out) and the braking costs brakes.
   */
  nextTurnRisk(race, car, end, gear, wear, stopsAfter) {
    const { track, rules } = race;
    const stop = this.nextStop(track, rules, end, stopsAfter);
    if (!stop) return 0;
    const { room, tyresCanPay } = stop;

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

  /**
   * Where the car must stop next turn: again in this corner, on the straight
   * after it (house rule) or in the next corner. Returns { room, tyresCanPay }:
   * how far it can go and still stop there, and whether going too far costs
   * tyres (one stop short) or puts it out. Null if no stop is near.
   */
  nextStop(track, rules, end, stopsAfter) {
    const curve = track.curveAt(end);
    if (curve && stopsAfter < curve.stops) {
      return { room: track.roomIn[end], tyresCanPay: curve.stops - stopsAfter === 1 };
    }
    if (curve && rules.straightStop && curve.straightAfter) {
      return { room: track.roomStraight[end], tyresCanPay: true };
    }
    const ahead = track.ahead[end];
    if (!ahead || ahead.room > 30) return null;
    return { room: ahead.curve.stops > 1 ? ahead.roomFirst : ahead.room, tyresCanPay: ahead.curve.stops === 1 };
  }
}
