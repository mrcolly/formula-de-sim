import { canPit } from '../pits.js';
import { Bot } from './bot.js';

/**
 * Default parameters of the smart bots. Every strategy in smart-strategies.js
 * changes some of them; any of them can also be passed as an option.
 */
export const SMART_DEFAULTS = {
  // --- driving ---
  risk: 1,            // multiplies how much wear it allows itself (below 1 careful, above 1 bold)
  tyrePush: 0.25,     // cost of one tyre point, per corner left for each tyre point it has
  longPush: 2.5,      // the same for every tyre point after the first in a move
  brakePush: 0.5,     // brake points, as tyrePush
  engineValue: 8,     // squares an engine point is worth (engine-boost spends them)
  // --- pit stops ---
  minStops: 0,        // stops it makes anyway (at the last chances, or the first with stopEarly)
  maxStops: Infinity, // stops it never goes beyond
  stopEarly: false,   // makes its minStops at the first chances instead of the last
  autoStops: true,    // also stops when the situation asks for it (see decideStop)
  tyreValue: 2.5,     // squares a fresh tyre point is worth for pushing
  shortValue: 6,      // squares a tyre point missing at the finish is worth
  pitCostScale: 1,    // multiplies the estimated cost of a stop
  margin: 1.5,        // tyre points it wants left when it reaches the next pit entry
};

/**
 * A bot that plans its race. The base of the smart strategies.
 *
 * Driving: tyres and brakes are worth what is left to do with them. Before
 * each turn it counts the corners left before its next refill (the finish,
 * or the stop it has planned) for every point it has: plenty of points for
 * few corners make wear cheap, few points for many corners make it dear. As
 * in the "one over" bots, the first tyre point of a move is much cheaper than
 * the next ones.
 *
 * Pit stops (decideStop): the stops it must make (minStops), never more than
 * maxStops, and with autoStops also when fresh tyres are worth more than the
 * stop costs with the pit rule in play: the points it would miss at the
 * finish at its rate of use (dear) plus the freedom to push (cheap). It stops
 * as late as is safe.
 */
export class SmartBot extends Bot {
  constructor(options = {}) {
    const { name = 'smart', car, ...params } = options;
    super({ name, car, tyreWeight: 1, pit: 'smart' });
    Object.assign(this, SMART_DEFAULTS, params);
    this.longWeight = 10;
    this.baseBrakes = this.wearWeight.brakes;
    this.wearWeight.engine = this.engineValue;
  }

  /** The parameters (for printing and tuning). */
  params() {
    return Object.fromEntries(Object.keys(SMART_DEFAULTS).map((key) => [key, this[key]]));
  }

  wantsPit(race, car) {
    return this.decideStop(race, car);
  }

  chooseGear(race, car, moves) {
    this.plan(race, car);
    return super.chooseGear(race, car, moves);
  }

  tyreCost(points) {
    if (points <= 0) return 0;
    return this.tyreWeight + (points - 1) * this.longWeight;
  }

  // ---------- driving ----------

  /** Wear weights for this turn, from the wear left and the corners before the next refill. */
  plan(race, car) {
    const corners = this.cornersBetween(race, race.progress(car), this.nextRefill(race, car));
    const tyres = corners / (car.wear.tyres + 0.5);   // corners per tyre point
    const brakes = corners / (car.wear.brakes + 0.5);
    this.tyreWeight = clamp((this.tyrePush * tyres) / this.risk, 0.3, 8);
    this.longWeight = clamp((this.longPush * tyres) / this.risk, 3, 25);
    this.wearWeight.brakes = clamp((this.baseBrakes * this.brakePush * brakes) / 3 / this.risk, 0.8, 10);
  }

  /** Race position where the tyres will next be full again: the stop it plans, or the finish. */
  nextRefill(race, car) {
    const chances = this.chancesLeft(race, car);
    if (!chances.length) return finishAt(race);
    const due = this.dueStop(car, chances);
    if (due !== null) return chances[due];
    if (this.autoStops && this.tyresShort(race, car) > 0) return chances[this.latestSafe(race, car, chances)];
    return finishAt(race);
  }

  // ---------- pit stops ----------

  /** Should the car stop at the next pit entry? */
  decideStop(race, car) {
    if (!canPit(race, car)) return false;
    const chances = this.chancesLeft(race, car);
    if (!chances.length) return false;
    if (this.dueStop(car, chances) === 0) return true;
    if (!this.autoStops) return false;
    const toFinish = this.cornersBetween(race, race.progress(car), finishAt(race));
    const refill = car.setup.tyres - car.wear.tyres;
    const worth = (Math.min(refill, Math.max(0, this.tyresShort(race, car))) * this.shortValue
      + Math.min(refill, toFinish * 0.5) * this.tyreValue) * this.risk;
    if (worth <= pitCost(race) * this.pitCostScale) return false;
    return this.latestSafe(race, car, chances) === 0;
  }

  /** Index in chances of the next stop it must make (minStops), or null. */
  dueStop(car, chances) {
    const owed = this.minStops - car.pits;
    if (owed <= 0) return null;
    return this.stopEarly ? 0 : Math.max(0, chances.length - owed);
  }

  /** Pit entries where the car may still stop, as race positions (none past maxStops). */
  chancesLeft(race, car) {
    if (car.pits >= this.maxStops) return [];
    const { track, rules } = race;
    if (rules.pit === 'none' || track.pitEntryDist === null) return [];
    const progress = race.progress(car);
    const chances = [];
    for (let lap = Math.max(0, car.laps); lap < rules.laps - 1; lap++) {
      const at = lap * track.lap + track.pitEntryDist;
      if (at > progress && !(lap === car.laps && car.pittedLap === lap)) chances.push(at);
    }
    return chances;
  }

  /** The last chance it can reach with `margin` tyre points left (0 if none). */
  latestSafe(race, car, chances) {
    const progress = race.progress(car);
    const rate = this.tyreRate(race, car);
    let latest = 0;
    chances.forEach((at, i) => {
      if (car.wear.tyres - rate * this.cornersBetween(race, progress, at) >= this.margin) latest = i;
    });
    return latest;
  }

  /** Tyre points missing at the finish at the present rate. */
  tyresShort(race, car) {
    const toFinish = this.cornersBetween(race, race.progress(car), finishAt(race));
    return this.tyreRate(race, car) * toFinish - car.wear.tyres;
  }

  /** Tyre points per corner the car has been using (with a prior for the start). */
  tyreRate(race, car) {
    const toFinish = this.cornersBetween(race, race.progress(car), finishAt(race));
    const passed = cornerStarts(race.track).length * race.rules.laps - toFinish;
    return (car.tyresUsed + 1.5) / (passed + 6);
  }

  /** Corners whose start lies between two race positions. */
  cornersBetween(race, from, to) {
    const { lap } = race.track;
    let count = 0;
    for (let l = Math.floor(from / lap) - 1; l * lap < to; l++) {
      for (const start of cornerStarts(race.track)) {
        const at = l * lap + start;
        if (at > from && at < to) count++;
      }
    }
    return count;
  }
}

const starts = new WeakMap();
/** Where each corner starts along the lap. */
function cornerStarts(track) {
  if (!starts.has(track)) starts.set(track, track.curves.map((c) => Math.min(...c.squares.map((n) => track.dist[n]))));
  return starts.get(track);
}

/** Race position of the finish. */
function finishAt(race) {
  return race.rules.laps * race.track.lap;
}

const SQUARES_PER_TURN = 11; // a car's usual pace, to turn turns into squares

/** Squares a pit stop costs with the pit rule in play, roughly. */
export function pitCost(race) {
  const { rules, track } = race;
  const lane = track.pit.length;
  const V = SQUARES_PER_TURN;
  const longStop = (21 - rules.longStopFrom) / 20; // chance of 11-20 on the black die
  switch (rules.pit) {
    case 'none': return Infinity;
    case 'timed': return (rules.pitWait + longStop + 0.5) * V - lane;
    case 'fixed': return (lane / rules.pitSpeed + 1 + longStop) * V - lane;
    case 'enter-fixed': return (Math.max(0, lane - 4) / rules.pitSpeed + 0.5 + longStop + 0.5) * V - lane; // a dice move in, fixed after
    case 'box-fixed': return (lane / 2 / rules.pitSpeed + 1 + longStop + 0.5) * V - lane; // dice to the box, fixed after
    default: return (1 + longStop + 0.5) * V - lane / 2; // official: the move ends at the box, then the black die
  }
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
