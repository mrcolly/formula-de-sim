// One race: applies the rules (src/rules.js) and asks each car's bot for its
// decisions (src/bots/).
//
// Modelled, following the official advanced rules: start roll, gears and
// dice, the six wear point zones, stops in corners with the tyre penalty and
// spins, braking and being blocked, lane changes on straights (at most two,
// no zig-zag but to overtake), downshift costs, engine damage, collisions,
// damage markers and road handling, slipstream, pit stops, and the house
// rules in HOUSE_RULES.
// Not modelled: weather and tyre types, qualifying, the no lane change rule
// when leaving a corner (the track files only allow the arrows' routes in corners).

import { CAR_SETUPS, STANDARD_CAR } from './cars.js';
import { DICE } from './dice.js';
import { downshiftCost } from './rules.js';

const MAX_SQUARES = { 0: 2, 1: 4, 2: 8, 3: 12, 4: 20, 5: 30, 6: 30 }; // top face of the next gear up
const SLIPSTREAM_SQUARES = 3;

// Lane changes made during a move on the straights: 0 none, 1-2 to one side,
// 3-4 to the other, 5 back after overtaking. Going back the other way
// (zig-zag) is allowed only after passing a car, and ends the lane changes.
// Plus 6 when the move has gone alongside a car.
const LANE_STATES = 12;
const PASSED = 6;
const NEXT_LANE_STATE = {
  '1': [1, 2, -1, 5, 5, -1],
  '-1': [3, 5, 5, 4, -1, -1],
};
function nextLaneState(state, shift, alongside) {
  const passed = state >= PASSED || alongside ? PASSED : 0;
  const lane = state % PASSED;
  if (!shift) return lane + passed;
  const next = NEXT_LANE_STATE[shift][lane];
  if (next < 0 || (next === 5 && !passed)) return -1;
  return next + passed;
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
    this.markers = new Uint8Array(track.size); // damage markers
    const boxes = rng.shuffle([...track.boxes]);
    this.cars = bots.map((bot, i) => {
      const setup = typeof bot.car === 'string' ? CAR_SETUPS[bot.car] : bot.car ?? STANDARD_CAR;
      if (!setup) throw new Error(`Unknown car set-up "${bot.car}"`);
      return {
        id: i,
        bot,
        setup,
        node: track.grid[i],
        box: boxes.length ? boxes[i % boxes.length] : null,
        wear: { ...setup },
        gear: 0,
        maxGear: 6,        // lowered for one turn after a spin or a pit stop
        started: false,
        laps: -1,          // the grid is behind the finish line
        curve: -1,         // index of the corner the car stands in
        stops: 0,          // stops made in that corner
        state: 'track',    // track | lane | box | wait | finished | out
        wait: 0,           // turns left to wait in the pits
        reservoir: rules.technicalPit,
        pittedLap: null,
        pits: 0,
        tyresUsed: 0,
        spins: 0,
        finishedTurn: null,
        finishDist: 0,
        outReason: '',
      };
    });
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

  /** Squares of cars stopped in their box: others may drive past, not stop there. */
  parked(me) {
    const squares = new Set();
    for (const c of this.cars) if (c !== me && (c.state === 'box' || c.state === 'wait')) squares.add(c.node);
    return squares;
  }

  /** Racing cars on the track next to or in front of `square`. */
  carsAround(me, square) {
    if (this.track.isPit(square)) return [];
    const around = this.track.neighbours[square];
    return this.cars.filter((c) => c !== me && c.state === 'track' && around.includes(c.node));
  }

  /** May the car pit this lap? (The bot decides if it wants to.) */
  canPit(car) {
    return this.rules.pit !== 'none' && this.track.pit.length > 0
      && car.laps >= 0 && car.laps < this.rules.laps - 1 && car.pittedLap !== car.laps;
  }

  /** Gears the car may pick this turn (downshift costs still apply). */
  gearRange(car) {
    if (car.spun) return [1, 1];
    const max = Math.min(car.gear + 1, car.maxGear, this.track.isPit(car.node) ? 4 : 6);
    return [Math.max(1, car.gear - 4), Math.max(1, max)];
  }

  /** Stops the car will have made in the corner of `end` after moving there. */
  stopsAfter(car, end) {
    const curve = this.track.curveIdx[end];
    if (curve < 0) return 0;
    if (curve === car.curve) return car.stops + 1;
    return car.curve >= 0 && !this.rules.stopCountsAfterCorner ? 0 : 1;
  }

  /**
   * Every square the car can reach this turn, by number of squares moved.
   * Returns { layers, early, reach, wantPit }: layers[k] maps square -> path;
   * early maps squares where a move ends before using the whole roll (own box
   * or first pit square) -> [k, path]; reach is the most squares the car can move.
   * A path is [damage markers crossed, curve, firstStep, lastStep, curve, ...].
   */
  moves(car, maxSquares, wantPit, { from = car.node, path = [0], offset = 0, lanes = true } = {}) {
    const { track, rules, markers } = this;
    const { children, laneShift, curveIdx } = track;
    const taken = this.occupied(car);
    const parked = this.parked(car);
    const alongside = new Set();
    for (const n of taken) for (const x of track.neighbours[n]) alongside.add(x);
    const allowPit = wantPit || track.isPit(from);
    const endsOnEntry = rules.pit === 'fixed' || rules.pit === 'timed';
    const stopAtBox = rules.pit === 'official' && car.pittedLap !== car.laps ? car.box : null;
    const layers = [new Map([[from, path]])];
    const early = new Map();
    let frontier = new Map([[from * LANE_STATES, path]]);
    let reach = 0;
    for (let k = 1; k <= maxSquares && frontier.size; k++) {
      const next = new Map();
      const layer = new Map();
      for (const [key, p] of frontier) {
        const n = (key / LANE_STATES) | 0;
        const lane = key % LANE_STATES;
        const kids = children[n];
        for (let i = 0; i < kids.length; i++) {
          const c = kids[i];
          if (taken.has(c)) {
            // fixed and timed pits: with the first pit square taken, the move
            // ends on the first free square of the pit lane (queueing)
            if (endsOnEntry && allowPit && track.isPit(c) && !track.isPit(n)) {
              const free = track.pit.find((x) => !taken.has(x) && !parked.has(x));
              if (free !== undefined && !early.has(free)) early.set(free, [k, p]);
            }
            continue;
          }
          const lane2 = lanes ? nextLaneState(lane, laneShift[n][i], alongside.has(c)) : 0;
          if (lane2 < 0) continue;
          const entersPits = track.isPit(c) && !track.isPit(n);
          if (entersPits && !allowPit) continue;
          let q = extendPath(p, curveIdx[c], offset + k);
          if (markers[c]) { if (q === p) q = p.slice(); q[0]++; }
          if (c === stopAtBox || (entersPits && endsOnEntry)) {
            if (!early.has(c)) early.set(c, [k, q]);
            continue;
          }
          const key2 = c * LANE_STATES + lane2;
          const old = next.get(key2);
          next.set(key2, old ? mergePaths(old, q) : q);
          if (parked.has(c)) continue;
          const old2 = layer.get(c);
          layer.set(c, old2 ? mergePaths(old2, q) : q);
        }
      }
      layers.push(layer);
      if (layer.size) reach = k;
      frontier = next;
    }
    return { layers, early, reach, wantPit };
  }

  /**
   * Wear points paid to end the move after `squares` squares with a roll of
   * `roll`: brakes for each square not moved; a car that is blocked pays at
   * most 3 brake points and the rest in tyres, and is out from 7 squares.
   * Returns { brakes, tyres } or null if the car cannot stop there.
   */
  stopCost(car, gear, roll, squares, reach) {
    const missing = roll - squares;
    if (missing <= 0) return { brakes: 0, tyres: 0 };
    // in the pit lane a car just waits behind the one ahead, at no cost
    if (this.track.isPit(car.node) && squares === reach) return { brakes: 0, tyres: 0 };
    const brakesLeft = car.wear.brakes - (downshiftCost(car.gear, gear)?.brakes ?? 0);
    if (squares < reach || reach >= roll) return missing <= brakesLeft ? { brakes: missing, tyres: 0 } : null;
    if (missing >= this.rules.blockedOutFrom) return null;
    let brakes = Math.min(missing, 3);
    let tyres = missing - brakes;
    if (brakes > brakesLeft) { tyres += brakes - brakesLeft; brakes = brakesLeft; }
    return tyres <= car.wear.tyres ? { brakes, tyres } : null;
  }

  /**
   * Tyres lost in corners by moving `squares` squares to `end` along `path`,
   * or null if the move puts the car out of the race. Losing the last tyre
   * point (or 1 point with none left) makes the car spin.
   */
  tyreLoss(car, end, path, squares) {
    const { track, rules } = this;
    const endCurve = track.curveIdx[end];
    let loss = 0;
    let paidLeaving = false;
    let firstOther = Infinity;

    // the corner the car starts in, if it leaves it
    if (car.curve >= 0 && car.curve !== endCurve) {
      const missing = track.curves[car.curve].stops - car.stops;
      if (missing >= 2) return null;
      if (missing === 1) {
        loss += squares - lastStepIn(path, car.curve);
        paidLeaving = true;
      }
    }
    // corners crossed during the move
    for (let i = 1; i < path.length; i += 3) {
      const idx = path[i];
      if (idx === car.curve) continue;
      firstOther = Math.min(firstOther, path[i + 1]);
      if (idx === endCurve) continue;
      if (track.curves[idx].stops >= 2) return null;
      loss += squares - path[i + 2];
    }
    // house rule: stop on the straight after a corner
    if (rules.straightStop && car.curve >= 0 && !paidLeaving
        && track.curves[car.curve].straightAfter && firstOther !== Infinity) {
      loss += squares - (firstOther - 1);
    }
    const tyres = car.wear.tyres;
    if (tyres > 0 ? loss > tyres : loss > 1) return null;
    return loss;
  }

  /** Does losing `loss` tyre points (with `tyres` left) make the car spin? */
  spins(loss, tyres) { return loss > 0 && loss >= tyres; }

  // ---------- turn ----------

  playTurn(car) {
    const { rules } = this;
    if (car.state === 'wait') return this.waitInPits(car);
    if (car.state === 'box') return this.leaveBox(car);
    if (car.state === 'lane' && rules.pit === 'timed') return this.leavePits(car);
    if (car.state === 'lane' && rules.pit === 'fixed') return this.driveLane(car);
    if (!car.started) {
      car.started = true;
      if (rules.startRoll) {
        const roll = this.blackDie();
        if (roll === 1) return; // stalled: starts next turn
        if (roll === 20) return this.forcedMove(car, 4, 1);
      }
    }

    const wantPit = this.canPit(car) && car.bot.wantsPit(this, car);
    const moves = this.moves(car, MAX_SQUARES[car.gear], wantPit);
    const gear = car.bot.chooseGear(this, car, moves);
    for (const [part, points] of Object.entries(downshiftCost(car.gear, gear) ?? {})) car.wear[part] -= points;
    car.gear = gear;
    car.spun = false;
    car.maxGear = 6;

    const roll = this.rng.pick(DICE[gear]);
    this.checkEngines(car, roll);
    if (!this.isRacing(car)) return;

    let move = car.bot.chooseMove(this, car, gear, roll, moves);
    if (!move) {
      // nowhere to go: the car stays where it is, if it can stop in time
      const cost = this.stopCost(car, gear, roll, 0, moves.reach);
      if (!cost) return this.retire(car, 'blocked');
      move = { end: car.node, path: [0], squares: 0, ...cost };
    }
    move = this.slipstream(car, gear, move) ?? move;
    car.wear.brakes -= move.brakes;
    car.wear.tyres -= move.tyres ?? 0;
    car.tyresUsed += move.tyres ?? 0;
    this.moveTo(car, move.end, move.path, move.squares);
  }

  /** Slipstream: 3 more squares when ending right behind a car in 4th or more. */
  slipstream(car, gear, move) {
    const { rules, track } = this;
    if (!rules.slipstream || gear < rules.slipstreamFromGear) return null;
    let current = null;
    for (let chain = 0; chain < 5; chain++) {
      const at = (current ?? move).end;
      if (track.isPit(at)) break;
      const ahead = this.cars.find((c) => c.state === 'track' && c.node === track.straightChild[at] && c !== car);
      if (!ahead || ahead.gear < rules.slipstreamFromGear || ahead.gear > gear) break;
      const options = this.slipstreamOptions(car, gear, current ?? move);
      const pick = options.length ? car.bot.chooseSlipstream(this, car, gear, current ?? move, options) : null;
      if (!pick) break;
      current = pick;
    }
    return current;
  }

  /** Where a slipstream from `move` can end (braking to shorten it costs brakes). */
  slipstreamOptions(car, gear, move) {
    const { layers } = this.moves(car, SLIPSTREAM_SQUARES, false,
      { from: move.end, path: move.path, offset: move.squares, lanes: false });
    const brakesLeft = car.wear.brakes - (downshiftCost(car.gear, gear)?.brakes ?? 0) - move.brakes;
    const options = [];
    for (let k = 1; k <= SLIPSTREAM_SQUARES; k++) {
      for (const [end, path] of layers[k] ?? []) {
        if (this.track.isPit(end)) continue;
        const intoCorner = firstStepAfter(path, move.squares) ? 1 : 0;
        const brakes = move.brakes + SLIPSTREAM_SQUARES - k + intoCorner;
        if (brakes - move.brakes > brakesLeft) continue;
        options.push({ end, path, squares: move.squares + k, brakes, tyres: move.tyres ?? 0, slipstream: true });
      }
    }
    return options;
  }

  /** Engine damage: a 20 in 5th or a 30 in 6th makes every car in 5th/6th roll. */
  checkEngines(car, roll) {
    if (!((car.gear === 5 && roll === 20) || (car.gear === 6 && roll === 30))) return;
    for (const c of this.cars) {
      if (!this.isRacing(c) || c.gear < 5 || this.blackDie() > this.rules.engineMax) continue;
      this.damage(c, 'engine');
    }
  }

  blackDie() { return this.rng.int(1, 20); }

  /** One wear point lost in a zone; body and engine damage leave a marker. */
  damage(car, part) {
    car.wear[part]--;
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
  }

  /** Collision risk for a car ending next to or behind other cars. */
  collisions(car) {
    if (!this.rules.collisions) return;
    const around = this.carsAround(car, car.node);
    const hit = (c) => this.blackDie() <= this.rules.collisionMax && this.damage(c, 'body');
    for (const other of around) hit(other);
    for (let i = 0; i < around.length && this.isRacing(car); i++) hit(car);
  }

  moveTo(car, end, path, squares) {
    const { track, rules } = this;
    const loss = this.tyreLoss(car, end, path, squares);
    if (loss === null) { car.node = end; this.retire(car, 'corner'); return; }
    const spin = this.spins(loss, car.wear.tyres);
    car.tyresUsed += Math.min(loss, car.wear.tyres);
    car.wear.tyres = Math.max(0, car.wear.tyres - loss);

    const from = track.dist[car.node];
    const to = track.dist[end];
    car.node = end;
    if (car.state === 'lane' && !track.isPit(end)) car.state = 'track';
    if (squares > 0 && to < from - track.lap / 2 && ++car.laps >= rules.laps) {
      car.state = 'finished';
      car.finishedTurn = this.turn;
      car.finishDist = to;
      this.finishers.push(car);
      return;
    }

    const stops = this.stopsAfter(car, end);
    car.curve = track.curveIdx[end];
    car.stops = stops;
    if (spin) { car.spun = true; car.gear = 1; car.spins++; }

    for (let i = 0; i < path[0] && this.isRacing(car); i++) {
      if (this.blackDie() <= rules.handlingMax) this.damage(car, 'handling');
    }
    if (!this.isRacing(car)) return;
    if (track.isPit(end)) this.enterPits(car, end);
    else this.collisions(car);
  }

  // ---------- pits ----------

  refill(car) {
    const { rules } = this;
    const full = car.setup.tyres;
    car.wear.tyres = rules.tyreRefill === 'half' ? Math.min(full, car.wear.tyres + Math.ceil(full / 2)) : full;
    car.pits++;
    car.pittedLap = car.laps;
    if (car.reservoir > 0) {
      // technical pit stop: repair the zones the bot cares about most
      for (const part of car.bot.repairOrder(car)) {
        while (car.reservoir > 0 && car.wear[part] < car.setup[part]) { car.wear[part]++; car.reservoir--; car.maxGear = 4; }
      }
    }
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
    // fixed: a car queueing on or past its own box gets its tyres there, with
    // no long stop roll (the queue cost it the time, and it may stand on
    // another car's box)
    if (rules.pit === 'fixed' && car.box !== null && car.pittedLap !== car.laps
        && this.track.pit.indexOf(square) >= this.track.pit.indexOf(car.box)) {
      this.refill(car);
    }
  }

  waitInPits(car) {
    if (--car.wait > 0) return;
    if (this.rules.pit === 'timed') this.leavePits(car);
    else { car.state = 'lane'; car.maxGear = 4; }
  }

  /** Official rule: black die 1-10 moves half the roll (rounded down) in 4th, 11-20 waits a turn. */
  leaveBox(car) {
    const roll = this.blackDie();
    car.gear = Math.min(car.gear, 4);
    car.state = 'lane';
    if (roll >= this.rules.longStopFrom) { car.maxGear = 4; return; } // stays this turn, then max 4th
    this.forcedMove(car, Math.floor(roll / 2), 4);
  }

  /** Fixed rule: exactly pitSpeed squares per turn, black die at the own box. */
  driveLane(car) {
    const { track, rules } = this;
    const taken = this.occupied(car);
    const parked = this.parked(car);
    const start = track.pit.indexOf(car.node);
    let i = start;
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
    // cannot stop on a car standing in its box: stop behind it
    while (car.node === track.pit[i] && i > start && parked.has(car.node)) car.node = track.pit[--i];
  }

  /** Timed rule: put the car on the first free square after the pit exit. */
  leavePits(car) {
    const { track } = this;
    const taken = this.occupied(car);
    const exit = track.children[track.pit.at(-1)].find((c) => !taken.has(c));
    if (exit === undefined) { car.state = 'wait'; car.wait = 1; return; }
    car.state = 'lane';
    car.gear = 4;
    this.moveTo(car, exit, [0], 1);
  }

  /** Move exactly `squares` squares (fewer if blocked) without dice or brakes. */
  forcedMove(car, squares, gear) {
    car.gear = gear;
    if (squares <= 0) return;
    const moves = this.moves(car, squares, false, { lanes: false });
    for (let m = Math.min(squares, moves.reach); m > 0; m--) {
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
      // leader first, the higher gear first when level; cars in the pits wait
      const inPits = (c) => (this.inPits(c) ? 1 : 0);
      racing.sort((a, b) => inPits(a) - inPits(b) || this.progress(b) - this.progress(a) || b.gear - a.gear);
      for (const car of racing) if (this.isRacing(car)) this.playTurn(car);
    }
    const finished = [...this.finishers]
      .sort((a, b) => a.finishedTurn - b.finishedTurn || b.finishDist - a.finishDist);
    const others = this.cars.filter((c) => c.state !== 'finished')
      .sort((a, b) => (a.state === 'out') - (b.state === 'out') || this.progress(b) - this.progress(a));
    return finished.concat(others);
  }
}

// ---------- paths ----------

function lastStepIn(path, curve) {
  for (let i = 1; i < path.length; i += 3) if (path[i] === curve) return path[i + 2];
  return 0;
}

/** Is a corner entered after the first `squares` squares of the path? */
function firstStepAfter(path, squares) {
  for (let i = 1; i < path.length; i += 3) if (path[i + 1] > squares) return true;
  return false;
}

function extendPath(path, curve, k) {
  if (curve < 0) return path;
  for (let i = 1; i < path.length; i += 3) {
    if (path[i] === curve) {
      const next = path.slice();
      next[i + 2] = k;
      return next;
    }
  }
  return [...path, curve, k, k];
}

// Two paths to the same square: keep the most favourable for the car.
function mergePaths(a, b) {
  if (a === b) return a;
  const merged = a.slice();
  merged[0] = Math.min(a[0], b[0]);
  for (let j = 1; j < b.length; j += 3) {
    let found = false;
    for (let i = 1; i < merged.length; i += 3) {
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
