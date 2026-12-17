// One race: applies the rules and asks each car's bot for its decisions.
//
// Modelled: gears and dice, wear points (tyres, brakes, gearbox, engine),
// mandatory stops in curves with a tyre penalty for overshooting the last
// stop, the "stop on the straight" house rule, braking, downshift costs,
// engine damage on top rolls, blocking (cars cannot move through each other)
// and three pit stop rules. Not modelled: collisions and body damage, road
// holding, weather, slipstream.

import { DICE } from './dice.js';
import { downshiftCost } from './rules.js';

const MAX_SQUARES = { 0: 2, 1: 4, 2: 8, 3: 12, 4: 20, 5: 30, 6: 30 }; // top face of the next gear up

export class Race {
  /**
   * @param track  from loadTrack()
   * @param rules  from defaultRules(), possibly changed
   * @param bots   one bot per car, in grid order
   * @param rng    from createRng()
   */
  constructor(track, rules, bots, rng) {
    this.track = track;
    this.rules = rules;
    this.rng = rng;
    const boxes = rng.shuffle([...track.boxes]);
    this.cars = bots.map((bot, i) => ({
      id: i,
      bot,
      node: track.grid[i],
      box: boxes.length ? boxes[i % boxes.length] : null,
      wear: { ...rules.wearPoints },
      gear: 0,
      laps: -1,          // the grid is behind the finish line
      curve: -1,         // index of the curve the car stands in
      stops: 0,          // stops made in that curve
      state: 'track',    // track | lane | box | wait | finished | out
      wait: 0,           // turns left to wait in the pits
      pittedLap: null,
      pits: 0,
      tyresUsed: 0,
      finishedTurn: null,
      finishDist: 0,
      outReason: '',
    }));
    this.turn = 0;
    this.finishers = [];
  }

  // ---------- helpers for bots ----------

  isRacing(car) { return car.state !== 'finished' && car.state !== 'out'; }

  inPits(car) { return car.state === 'lane' || car.state === 'box' || car.state === 'wait'; }

  progress(car) { return car.laps * this.track.lap + this.track.dist[car.node]; }

  /** Squares gained moving from the car's square to `end`. */
  gain(car, end) {
    const { dist, lap } = this.track;
    const from = dist[car.node];
    let to = dist[end];
    if (to < from - lap / 2) to += lap;
    return to - from;
  }

  /** Squares taken by other cars. A car in its box blocks nobody. */
  occupied(me) {
    const taken = new Set();
    for (const c of this.cars) {
      if (c !== me && this.isRacing(c) && c.state !== 'box' && c.state !== 'wait') taken.add(c.node);
    }
    return taken;
  }

  /** May the car pit this lap? (The bot decides if it wants to.) */
  canPit(car) {
    return this.rules.pit !== 'none' && this.track.pit.length > 0
      && car.laps >= 0 && car.laps < this.rules.laps - 1 && car.pittedLap !== car.laps;
  }

  /**
   * Every square the car can reach this turn, by number of squares moved.
   * Returns { layers, early, wantPit }: layers[k] maps square -> path, and
   * early maps squares where a move ends before using the whole roll (own box
   * or first pit square) -> [k, path].
   * A path lists the curves crossed: [curve, firstStep, lastStep, curve, ...].
   */
  moves(car, maxSquares, wantPit) {
    const { track, rules } = this;
    const taken = this.occupied(car);
    const allowPit = wantPit || track.isPit(car.node);
    const endsOnEntry = rules.pit === 'fixed' || rules.pit === 'timed';
    const stopAtBox = rules.pit === 'official' && car.pittedLap !== car.laps ? car.box : null;
    const layers = [new Map([[car.node, []]])];
    const early = new Map();
    for (let k = 1; k <= maxSquares; k++) {
      const layer = new Map();
      for (const [n, path] of layers[k - 1]) {
        for (const c of track.children[n]) {
          if (taken.has(c)) continue;
          const entersPits = track.isPit(c) && !track.isPit(n);
          if (entersPits && !allowPit) continue;
          const next = extendPath(path, track.curveIdx[c], k);
          if (c === stopAtBox || (entersPits && endsOnEntry)) {
            if (!early.has(c)) early.set(c, [k, next]);
          } else {
            const old = layer.get(c);
            layer.set(c, old ? mergePaths(old, next) : next);
          }
        }
      }
      layers.push(layer);
      if (!layer.size && !early.size) break;
    }
    return { layers, early, wantPit };
  }

  /**
   * Tyres lost by moving `squares` squares to `end` along `path`, or null if
   * the move puts the car out of the race.
   */
  tyreLoss(car, end, path, squares) {
    const { track, rules } = this;
    const endCurve = track.curveIdx[end];
    let loss = 0;
    let paidLeaving = false;
    let firstOther = Infinity;

    // the curve the car starts in, if it leaves it
    if (car.curve >= 0 && car.curve !== endCurve) {
      const missing = track.curves[car.curve].stops - car.stops;
      if (missing >= 2) return null;
      if (missing === 1) {
        loss += squares - lastStepIn(path, car.curve);
        paidLeaving = true;
      }
    }
    // curves crossed during the move
    for (let i = 0; i < path.length; i += 3) {
      const idx = path[i];
      if (idx === car.curve) continue;
      firstOther = Math.min(firstOther, path[i + 1]);
      if (idx === endCurve) continue;
      const stops = track.curves[idx].stops;
      if (stops >= 2) return null;
      loss += squares - path[i + 2];
    }
    // house rule: stop on the straight after a curve
    if (rules.straightStop && car.curve >= 0 && !paidLeaving
        && track.curves[car.curve].straightAfter && firstOther !== Infinity) {
      loss += squares - (firstOther - 1);
    }
    if (loss > car.wear.tyres || (loss > 0 && car.wear.tyres === 0)) return null;
    return loss;
  }

  // ---------- turn ----------

  playTurn(car) {
    const { rules } = this;
    if (car.state === 'wait') return this.waitInPits(car);
    if (car.state === 'box') return this.leaveBox(car);
    if (car.state === 'lane' && rules.pit === 'timed') return this.leavePits(car);
    if (car.state === 'lane' && rules.pit === 'fixed') return this.driveLane(car);

    const wantPit = this.canPit(car) && car.bot.wantsPit(this, car);
    const moves = this.moves(car, MAX_SQUARES[car.gear], wantPit);
    const gear = car.bot.chooseGear(this, car, moves);
    for (const [part, points] of Object.entries(downshiftCost(car.gear, gear) ?? {})) car.wear[part] -= points;
    car.gear = gear;

    const roll = this.rng.pick(DICE[gear]);
    this.checkEngines(car, roll);
    if (!this.isRacing(car)) return;

    const move = car.bot.chooseMove(this, car, gear, roll, moves) ?? this.blockedMove(car, roll, moves);
    if (!move) { car.gear = 1; return; }
    car.wear.brakes -= move.brakes;
    this.moveTo(car, move.end, move.path, move.squares);
  }

  /** Blocked by other cars: go as far as possible (no penalty modelled). */
  blockedMove(car, roll, { layers }) {
    for (let m = Math.min(roll, layers.length) - 1; m > 0; m--) {
      let best = null;
      for (const [end, path] of layers[m] ?? []) {
        if (this.tyreLoss(car, end, path, m) === null) continue;
        if (!best || this.gain(car, end) > this.gain(car, best.end)) best = { end, path, squares: m, brakes: 0 };
      }
      if (best) return best;
    }
    return null;
  }

  /** Engine damage: a 20 in 5th or a 30 in 6th makes every car in 5th/6th roll. */
  checkEngines(car, roll) {
    if (!((car.gear === 5 && roll === 20) || (car.gear === 6 && roll === 30))) return;
    for (const c of this.cars) {
      if (!this.isRacing(c) || c.gear < 5 || this.blackDie() > 4) continue;
      if (--c.wear.engine < 0) this.retire(c, 'engine');
    }
  }

  blackDie() { return this.rng.int(1, 20); }

  retire(car, reason) {
    car.state = 'out';
    car.outReason = reason;
  }

  moveTo(car, end, path, squares) {
    const { track } = this;
    const loss = this.tyreLoss(car, end, path, squares);
    if (loss === null) { this.retire(car, 'curve'); return; }
    car.wear.tyres -= loss;
    car.tyresUsed += loss;

    const from = track.dist[car.node];
    const to = track.dist[end];
    car.node = end;
    if (car.state === 'lane' && !track.isPit(end)) car.state = 'track';
    if (to < from - track.lap / 2 && ++car.laps >= this.rules.laps) {
      car.state = 'finished';
      car.finishedTurn = this.turn;
      car.finishDist = to;
      this.finishers.push(car);
      return;
    }

    const curve = track.curveIdx[end];
    if (curve < 0) { car.curve = -1; car.stops = 0; } else if (curve === car.curve) car.stops++;
    else { car.curve = curve; car.stops = 1; }

    if (track.isPit(end)) this.enterPits(car, end);
  }

  // ---------- pits ----------

  refill(car) {
    const full = this.rules.wearPoints.tyres;
    car.wear.tyres = this.rules.tyreRefill === 'half' ? Math.min(full, car.wear.tyres + Math.ceil(full / 2)) : full;
    car.pits++;
    car.pittedLap = car.laps;
  }

  isLongStop() { return this.blackDie() >= this.rules.longStopFrom; }

  enterPits(car, square) {
    const { rules } = this;
    if (car.state === 'track') {
      car.state = 'lane';
      car.curve = -1;
      car.stops = 0;
      if (rules.pit === 'timed') {
        this.refill(car);
        car.state = 'wait';
        car.wait = this.isLongStop() ? 2 : 1;
        return;
      }
    }
    if (rules.pit === 'official' && square === car.box && car.pittedLap !== car.laps) {
      this.refill(car);
      car.state = 'box';
    }
  }

  waitInPits(car) {
    if (--car.wait > 0) return;
    if (this.rules.pit === 'timed') this.leavePits(car);
    else car.state = 'lane';
  }

  /** Official rule: black die after stopping in the box. */
  leaveBox(car) {
    car.gear = Math.min(car.gear, 4);
    car.state = 'lane';
    if (this.isLongStop()) return; // stays this turn, drives normally the next
    this.forcedMove(car, Math.floor(this.blackDie() / 2), 4);
  }

  /** Fixed rule: exactly pitSpeed squares per turn, black die at the own box. */
  driveLane(car) {
    const { track, rules } = this;
    const taken = this.occupied(car);
    let i = track.pit.indexOf(car.node);
    let steps = rules.pitSpeed;
    while (steps > 0 && i + 1 < track.pit.length && !taken.has(track.pit[i + 1])) {
      car.node = track.pit[++i];
      steps--;
      if (car.node === car.box && car.pittedLap !== car.laps) {
        this.refill(car);
        if (this.isLongStop()) { car.state = 'wait'; car.wait = 1; return; } // skips the next turn
      }
    }
    car.gear = 4;
    if (i === track.pit.length - 1 && steps > 0) this.forcedMove(car, steps, 4);
  }

  /** Timed rule: put the car on the first free square after the pit exit. */
  leavePits(car) {
    const { track } = this;
    const taken = this.occupied(car);
    const exit = track.children[track.pit.at(-1)].find((c) => !taken.has(c));
    if (exit === undefined) { car.state = 'wait'; car.wait = 1; return; }
    car.state = 'lane';
    car.gear = 4;
    this.moveTo(car, exit, [], 1);
  }

  /** Move exactly `squares` squares (fewer if blocked) without dice. */
  forcedMove(car, squares, gear) {
    car.gear = gear;
    if (squares <= 0) return;
    const moves = this.moves(car, squares, false);
    for (let m = squares; m > 0; m--) {
      const move = car.bot.chooseMove(this, car, gear, m, moves, { brakes: false });
      if (move) { this.moveTo(car, move.end, move.path, move.squares); return; }
    }
  }

  // ---------- race ----------

  /** Plays the race and returns the cars in finishing order (retired cars last). */
  run(maxTurns = 300) {
    while (this.turn < maxTurns) {
      this.turn++;
      const racing = this.cars.filter((c) => this.isRacing(c));
      if (!racing.length) break;
      const pitsLast = (c) => (this.rules.pitCarsLast && this.inPits(c) ? 1 : 0);
      racing.sort((a, b) => pitsLast(a) - pitsLast(b) || this.progress(b) - this.progress(a));
      for (const car of racing) if (this.isRacing(car)) this.playTurn(car);
    }
    const finished = [...this.finishers]
      .sort((a, b) => a.finishedTurn - b.finishedTurn || b.finishDist - a.finishDist);
    const others = this.cars.filter((c) => c.state !== 'finished')
      .sort((a, b) => (a.state === 'out') - (b.state === 'out') || this.progress(b) - this.progress(a));
    return finished.concat(others);
  }
}

function lastStepIn(path, curve) {
  for (let i = 0; i < path.length; i += 3) if (path[i] === curve) return path[i + 2];
  return 0;
}

function extendPath(path, curve, k) {
  if (curve < 0) return path;
  for (let i = 0; i < path.length; i += 3) {
    if (path[i] === curve) {
      const next = path.slice();
      next[i + 2] = k;
      return next;
    }
  }
  return [...path, curve, k, k];
}

// Two paths to the same square: keep the most favourable steps for the car.
function mergePaths(a, b) {
  if (a === b) return a;
  const merged = a.slice();
  for (let j = 0; j < b.length; j += 3) {
    let found = false;
    for (let i = 0; i < merged.length; i += 3) {
      if (merged[i] === b[j]) {
        merged[i + 1] = Math.max(merged[i + 1], b[j + 1]);
        merged[i + 2] = Math.max(merged[i + 2], b[j + 2]);
        found = true;
      }
    }
    if (!found) merged.push(b[j], b[j + 1], b[j + 2]);
  }
  return merged;
}
