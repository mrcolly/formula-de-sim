// One race: the turn order, a car's turn and what happens at the end of a move.
//
// The rules live in small modules: rules.js (the settings and house rules),
// movement.js (where a car can go), wear.js (brakes and tyres paid),
// pits.js (pit stops). The decisions are the bots' (src/bots/).
//
// Modelled, following the official advanced rules: start roll, gears and
// dice, the six wear point zones, stops in corners with the tyre penalty and
// spins, braking and being blocked, lane changes, downshift costs, engine
// damage, collisions, damage markers and road handling, slipstream, pit stops.
// Not modelled: weather and tyre types, qualifying, the no lane change rule
// when leaving a corner (the track files only allow the arrows' routes in corners).

import { CAR_SETUPS, STANDARD_CAR } from './cars.js';
import { DICE } from './dice.js';
import { findMoves } from './movement.js';
import { EMPTY_PATH, entersCornerAfter } from './path.js';
import { canPit, enterPits, playPitTurn } from './pits.js';
import { downshiftCost } from './rules.js';
import { spins, stopCost, tyreLoss } from './wear.js';

// The most squares a car in a gear can move this turn: the top face of the
// gear above (it may shift up once).
const MAX_SQUARES = { 0: 2, 1: 4, 2: 8, 3: 12, 4: 20, 5: 30, 6: 30 };
const SLIPSTREAM_SQUARES = 3;
const MAX_SLIPSTREAMS = 5;

function newCar(id, bot, node, box, reservoir) {
  const setup = typeof bot.car === 'string' ? CAR_SETUPS[bot.car] : bot.car ?? STANDARD_CAR;
  if (!setup) throw new Error(`Unknown car set-up "${bot.car}"`);
  return {
    id,
    bot,
    setup,
    node,
    box,
    wear: { ...setup },
    gear: 0,
    maxGear: 6,        // lowered for one turn after a pit stop
    restarting: false, // after a pit stop: any gear up to maxGear, free
    spun: false,       // 1st gear next turn
    started: false,
    laps: -1,          // the grid is behind the finish line
    curve: -1,         // index of the corner the car stands in
    stops: 0,          // stops made in that corner
    state: 'track',    // track | lane | box | wait | finished | out (lane, box, wait: see pits.js)
    wait: 0,           // turns left to wait in the pits
    reservoir,         // technical pit stop points left
    pittedLap: null,
    pits: 0,
    pitTurns: 0,       // turns started in the pits
    boosts: 0,         // engine points spent on extra squares (engine-boost)
    tyresUsed: 0,
    spins: 0,
    finishedTurn: null,
    finishDist: 0,
    outReason: '',
  };
}

export class Race {
  /**
   * @param track  from loadTrack()
   * @param rules  from buildRules()
   * @param bots   one bot per car, in grid order; bot.car is the car set-up
   * @param rng    from createRng()
   */
  constructor(track, rules, bots, rng) {
    this.track = track;
    this.rules = rules;
    this.rng = rng;
    this.markers = new Uint8Array(track.size); // damage markers on the track
    const boxes = rng.shuffle([...track.boxes]);
    this.cars = bots.map((bot, i) => newCar(i, bot, track.grid[i], boxes.length ? boxes[i % boxes.length] : null, rules.technicalPit));
    this.turn = 0;
    this.finishers = [];
    this.onEvent = null; // optional (type, car, details) => {}, to watch a race (the GUI)
  }

  /** Tells the watcher, if any, what just happened: roll, stall, jump, slipstream, spin, damage, pit, out, finish. */
  emit(type, car, details = {}) {
    this.onEvent?.(type, car, details);
  }

  // ---------- questions bots can ask ----------

  isRacing(car) { return car.state !== 'finished' && car.state !== 'out'; }

  inPits(car) { return car.state === 'lane' || car.state === 'box' || car.state === 'wait'; }

  /** Squares covered since the start. */
  progress(car) { return car.laps * this.track.lap + this.track.dist[car.node]; }

  /** Squares gained moving from the car's square to `end`. */
  gain(car, end) {
    const { dist, lap } = this.track;
    const from = dist[car.node];
    const to = dist[end] < from - lap / 2 ? dist[end] + lap : dist[end];
    return to - from;
  }

  /** Squares taken by the other cars. A car stopped in its box, or a ghost in the pit lane, blocks nobody. */
  occupied(me) {
    return new Set(this.cars.filter((c) => c !== me && this.isRacing(c) && !isStopped(c) && !this.isGhost(c)).map((c) => c.node));
  }

  /** Squares of cars stopped in their box: others may drive past, not stop there (ghosts may). */
  parked(me) {
    return new Set(this.cars.filter((c) => c !== me && isStopped(c) && !this.isGhost(c)).map((c) => c.node));
  }

  /** House rule pitGhost: in the pit lane cars are ghosts, they never block each other. */
  isGhost(car) {
    return this.rules.pitGhost && this.track.isPit(car.node);
  }

  /** Cars on the track next to or in front of `square` (for collisions). */
  carsAround(me, square) {
    if (this.track.isPit(square)) return [];
    const around = this.track.neighbours[square];
    return this.cars.filter((c) => c !== me && c.state === 'track' && around.includes(c.node));
  }

  /** Lowest and highest gear the car may pick this turn (downshift costs still apply). */
  gearRange(car) {
    if (car.spun) return [1, 1];
    const top = this.track.isPit(car.node) ? 4 : 6;
    if (car.restarting) return [1, Math.min(car.maxGear, top)];
    const max = Math.min(car.gear + 1, car.maxGear, top);
    return [Math.max(1, car.gear - 4), Math.max(1, max)];
  }

  /** Stops the car will have made in the corner of `end` after moving there. */
  stopsAfter(car, end) {
    const curve = this.track.curveIdx[end];
    if (curve < 0) return 0;
    if (curve === car.curve) return car.stops + 1;
    // coming from another corner the stop counts only with that house rule
    return car.curve >= 0 && !this.rules.stopCountsAfterCorner ? 0 : 1;
  }

  /** Where the car can go: see findMoves() in movement.js. */
  moves(car, maxSquares, wantPit, options) {
    return findMoves(this, car, maxSquares, wantPit, options);
  }

  // ---------- a turn ----------

  playTurn(car) {
    if (this.inPits(car)) car.pitTurns++;
    if (playPitTurn(this, car)) return;
    if (!car.started && this.start(car)) return;

    const wantPit = canPit(this, car) && car.bot.wantsPit(this, car);
    const boost = this.rules.engineBoost ? Math.min(6, car.gear + 1) : 0; // the most squares a boost can add
    const moves = this.moves(car, MAX_SQUARES[car.gear] + boost, wantPit);
    this.shift(car, car.bot.chooseGear(this, car, moves));
    const roll = this.rng.pick(DICE[car.gear]);
    this.emit('roll', car, { gear: car.gear, roll });
    this.checkEngines(car, roll);
    if (!this.isRacing(car)) return;

    let move = car.bot.chooseOutcome(this, car, car.gear, roll, moves) ?? this.standStill(car, roll, moves.reach);
    if (!move) return this.retire(car, 'blocked');
    if (move.boost) {
      car.wear.engine -= 1;
      car.boosts++;
      this.emit('boost', car, { squares: car.gear });
    }
    move = this.slipstream(car, move);
    car.wear.brakes -= move.brakes;
    car.wear.tyres -= move.tyres ?? 0;
    car.tyresUsed += move.tyres ?? 0;
    this.moveTo(car, move.end, move.path, move.squares);
  }

  /** First turn: black die 1 stalls the car, 20 jumps it 4 squares. True if that was the turn. */
  start(car) {
    car.started = true;
    if (!this.rules.startRoll) return false;
    const roll = this.blackDie();
    if (roll === 1) {
      this.emit('stall', car);
      return true;
    }
    if (roll === 20) {
      this.emit('jump', car);
      this.forcedMove(car, 4, 1);
      return true;
    }
    return false;
  }

  /** What putting the car in `gear` costs: skipped gears, free after a spin or a pit stop. Null if not allowed. */
  shiftCost(car, gear) {
    return car.spun || car.restarting ? {} : downshiftCost(car.gear, gear);
  }

  /** Puts the car in `gear`, paying for skipped gears. */
  shift(car, gear) {
    for (const [part, points] of Object.entries(this.shiftCost(car, gear) ?? {})) car.wear[part] -= points;
    car.gear = gear;
    car.spun = false;
    car.restarting = false;
    car.maxGear = 6;
  }

  /** Nowhere to go: the car stays where it is, if it can stop in time. */
  standStill(car, roll, reach) {
    const cost = stopCost(this, car, car.gear, roll, 0, reach);
    return cost && { end: car.node, path: EMPTY_PATH, squares: 0, ...cost };
  }

  /**
   * Slipstream: from 4th gear, ending right behind a car not faster gives up to
   * 3 more squares (braking to use fewer). Can be chained. Returns the final move.
   */
  slipstream(car, move) {
    for (let chain = 0; chain < MAX_SLIPSTREAMS && this.canSlipstream(car, move.end); chain++) {
      const options = this.slipstreamOptions(car, move);
      const pick = options.length ? car.bot.chooseSlipstream(this, car, car.gear, move, options) : null;
      if (!pick) break;
      this.emit('slipstream', car, { squares: pick.squares - move.squares });
      move = pick;
    }
    return move;
  }

  canSlipstream(car, square) {
    const { rules, track } = this;
    if (!rules.slipstream || car.gear < rules.slipstreamFromGear || track.isPit(square)) return false;
    const ahead = this.cars.find((c) => c !== car && c.state === 'track' && c.node === track.straightChild[square]);
    return Boolean(ahead) && ahead.gear >= rules.slipstreamFromGear && ahead.gear <= car.gear;
  }

  /** Where a slipstream after `move` can end: one brake point per square not used, one more into a corner. */
  slipstreamOptions(car, move) {
    const { byDistance } = this.moves(car, SLIPSTREAM_SQUARES, false,
      { from: move.end, path: move.path, offset: move.squares, lanes: false });
    const brakesLeft = car.wear.brakes - move.brakes;
    const options = [];
    for (let k = 1; k <= SLIPSTREAM_SQUARES; k++) {
      for (const [end, path] of byDistance[k] ?? []) {
        const brakes = SLIPSTREAM_SQUARES - k + (entersCornerAfter(path, move.squares) ? 1 : 0);
        if (this.track.isPit(end) || brakes > brakesLeft) continue;
        options.push({ end, path, squares: move.squares + k, brakes: move.brakes + brakes, tyres: move.tyres ?? 0, slipstream: true });
      }
    }
    return options;
  }

  /** Engine damage: a 20 in 5th or a 30 in 6th makes every car in 5th/6th roll. */
  checkEngines(car, roll) {
    if (!((car.gear === 5 && roll === 20) || (car.gear === 6 && roll === 30))) return;
    for (const c of this.cars) {
      if (this.isRacing(c) && c.gear >= 5 && this.blackDie() <= this.rules.engineMax) this.damage(c, 'engine');
    }
  }

  /** Moves the car along `path` and applies what happens at the end of the move. */
  moveTo(car, end, path, squares) {
    const { track, rules } = this;
    const loss = tyreLoss(this, car, end, path, squares);
    if (loss === null) {
      car.node = end;
      return this.retire(car, 'corner');
    }
    const spin = spins(loss, car.wear.tyres);
    car.tyresUsed += Math.min(loss, car.wear.tyres);
    car.wear.tyres = Math.max(0, car.wear.tyres - loss);

    const crossesLine = squares > 0 && track.dist[end] < track.dist[car.node] - track.lap / 2;
    car.node = end;
    if (car.state === 'lane' && !track.isPit(end)) car.state = 'track';
    if (crossesLine && ++car.laps >= rules.laps) return this.finish(car);

    const stops = this.stopsAfter(car, end);
    car.curve = track.curveIdx[end];
    car.stops = stops;
    if (spin) {
      car.spun = true;
      car.gear = 1;
      car.spins++;
      this.emit('spin', car);
    }

    for (let i = 0; i < path.markers && this.isRacing(car); i++) {
      if (this.blackDie() <= rules.handlingMax) this.damage(car, 'handling');
    }
    if (!this.isRacing(car)) return;
    if (track.isPit(end)) enterPits(this, car, end);
    else this.collisions(car);
  }

  /** Moves exactly `squares` squares (fewer if blocked) without dice or brakes. */
  forcedMove(car, squares, gear) {
    car.gear = gear;
    if (squares <= 0) return;
    const moves = this.moves(car, squares, false, { lanes: false });
    for (let m = Math.min(squares, moves.reach); m > 0; m--) {
      const move = car.bot.chooseMove(this, car, gear, m, moves, { brakes: false });
      if (move) return this.moveTo(car, move.end, move.path, move.squares);
    }
  }

  // ---------- damage ----------

  blackDie() { return this.rng.int(1, 20); }

  /** Ending next to or behind cars: black die for each car involved, 1 costs a body point. */
  collisions(car) {
    if (!this.rules.collisions) return;
    const around = this.carsAround(car, car.node);
    const roll = (c) => this.blackDie() <= this.rules.collisionMax && this.damage(c, 'body');
    for (const other of around) roll(other);
    for (let i = 0; i < around.length && this.isRacing(car); i++) roll(car);
  }

  /** One wear point lost; body and engine damage leave a marker on the track. */
  damage(car, part) {
    car.wear[part]--;
    this.emit('damage', car, { part });
    if (part === 'body' || part === 'engine') this.placeMarker(car.node);
    if (car.wear[part] <= 0) this.retire(car, part);
  }

  placeMarker(square) {
    if (this.rules.damageMarkers && !this.track.isPit(square)) this.markers[square] = 1;
  }

  retire(car, reason) {
    if (!this.isRacing(car)) return;
    car.state = 'out';
    car.outReason = reason;
    this.placeMarker(car.node);
    this.emit('out', car, { reason });
  }

  finish(car) {
    car.state = 'finished';
    car.finishedTurn = this.turn;
    car.finishDist = this.track.dist[car.node];
    this.finishers.push(car);
    this.emit('finish', car, { position: this.finishers.length });
  }

  // ---------- race ----------

  /** Plays the race and returns the cars in finishing order (retired cars last). */
  run(maxTurns = 300) {
    for (const _ of this.play(maxTurns));
    return this.standings();
  }

  /**
   * Plays the race one car's turn at a time: yields { turn, car } after each,
   * so a watcher can show the race as it goes.
   */
  *play(maxTurns = 300) {
    while (this.turn < maxTurns) {
      this.turn++;
      const racing = this.cars.filter((c) => this.isRacing(c));
      if (!racing.length) break;
      // cars in the pits play last; otherwise the leader first, the higher gear first when level
      racing.sort((a, b) => this.inPits(a) - this.inPits(b) || this.progress(b) - this.progress(a) || b.gear - a.gear);
      for (const car of racing) {
        if (!this.isRacing(car)) continue;
        this.playTurn(car);
        yield { turn: this.turn, car };
      }
    }
  }

  /** The cars in order: finished, then racing by progress, then retired. */
  standings() {
    const byFinish = (a, b) => a.finishedTurn - b.finishedTurn || b.finishDist - a.finishDist;
    const byProgress = (a, b) => (a.state === 'out') - (b.state === 'out') || this.progress(b) - this.progress(a);
    return [...this.finishers].sort(byFinish).concat(this.cars.filter((c) => c.state !== 'finished').sort(byProgress));
  }
}

/** A car stopped in its box or waiting in the pits. */
function isStopped(car) {
  return car.state === 'box' || car.state === 'wait';
}
