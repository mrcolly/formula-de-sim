import assert from 'node:assert/strict';
import { test } from 'node:test';

import { BalancedBot, OneOverBot, SimpleBot, SmartBot } from '../src/bots/index.js';
import { FIELDS } from '../src/config.js';
import { AVG, DICE, createRng } from '../src/dice.js';
import { canPit, driveLane, enterPits, leaveBox, playPitTurn, refill } from '../src/pits.js';
import { Race } from '../src/race.js';
import { buildRules, downshiftCost } from '../src/rules.js';
import { listTracks, loadTrack } from '../src/track.js';
import { tyreLoss } from '../src/wear.js';

const portugal = loadTrack('portugal');

/** A race on Estoril with `n` simple bots and the given house rules. */
function makeRace(houseRules = [], n = 1, track = portugal) {
  const bots = Array.from({ length: n }, (_, i) => new SimpleBot({ name: `bot ${i}` }));
  return new Race(track, buildRules(houseRules), bots, createRng(1));
}

/** Puts a car on the track, away from the others, ready to move. */
function place(car, node, extra = {}) {
  Object.assign(car, { node, started: true, laps: 0, curve: -1, stops: 0, state: 'track', ...extra });
}

/** The track square just before the pit entry. */
function beforePit(track) {
  return [...Array(track.size).keys()].find((n) => !track.isPit(n) && track.children[n].includes(track.pit[0]));
}

// ---------- dice and gears ----------

test('gear dice have the official faces', () => {
  assert.deepEqual([...new Set(DICE[1])], [1, 2]);
  assert.deepEqual([...new Set(DICE[2])], [2, 3, 4]);
  assert.deepEqual([...new Set(DICE[3])], [4, 5, 6, 7, 8]);
  assert.deepEqual([Math.min(...DICE[4]), Math.max(...DICE[4])], [7, 12]);
  assert.deepEqual([Math.min(...DICE[5]), Math.max(...DICE[5])], [11, 20]);
  assert.deepEqual([Math.min(...DICE[6]), Math.max(...DICE[6])], [21, 30]);
  assert.deepEqual([DICE[1].length, DICE[2].length, DICE[3].length, DICE[4].length, DICE[5].length, DICE[6].length], [4, 6, 8, 12, 20, 30]);
  assert.equal(AVG[1], 1.5);
  assert.equal(AVG[4], 9.5);
  assert.equal(AVG[6], 25.5);
});

test('the seeded generator repeats and stays in range', () => {
  const a = createRng(42);
  const b = createRng(42);
  for (let i = 0; i < 1000; i++) {
    const x = a.int(1, 20);
    assert.equal(x, b.int(1, 20));
    assert.ok(x >= 1 && x <= 20);
  }
});

test('skipping gears down costs gearbox, then brakes, then engine', () => {
  assert.deepEqual(downshiftCost(5, 4), {});
  assert.deepEqual(downshiftCost(5, 3), { gearbox: 1 });
  assert.deepEqual(downshiftCost(5, 2), { gearbox: 1, brakes: 1 });
  assert.deepEqual(downshiftCost(6, 2), { gearbox: 1, brakes: 1, engine: 1 });
  assert.equal(downshiftCost(6, 1), null);
});

test('a car may go up one gear at a time, only 4th in the pit lane, 1st after a spin', () => {
  const race = makeRace();
  const car = race.cars[0];
  place(car, portugal.grid[0], { gear: 3 });
  assert.deepEqual(race.gearRange(car), [1, 4]);
  car.gear = 6;
  assert.deepEqual(race.gearRange(car), [2, 6]);
  car.spun = true;
  assert.deepEqual(race.gearRange(car), [1, 1]);
  car.spun = false;
  place(car, portugal.pit[3], { gear: 4, state: 'lane' });
  assert.deepEqual(race.gearRange(car), [1, 4]);
});

// ---------- engine ----------

test('a 20 in 5th makes every car in 5th or 6th roll for its engine', () => {
  const race = makeRace([], 3);
  const [a, b, c] = race.cars;
  a.gear = 5; b.gear = 6; c.gear = 4;
  race.blackDie = () => 1;
  race.checkEngines(a, 20);
  assert.equal(a.wear.engine, 2);
  assert.equal(b.wear.engine, 2);
  assert.equal(c.wear.engine, 3);
  race.checkEngines(a, 19);
  assert.equal(a.wear.engine, 2);
});

// ---------- pit stops ----------

test('pit stops are allowed at the end of every lap but the last', () => {
  const race = makeRace();
  const car = race.cars[0];
  place(car, portugal.grid[0]);
  assert.equal(canPit(race, car), true);
  car.pittedLap = 0;
  assert.equal(canPit(race, car), false);
  car.laps = 1; // second lap of 3: a second stop is allowed
  assert.equal(canPit(race, car), true);
  car.laps = 2; // last lap
  car.pittedLap = null;
  assert.equal(canPit(race, car), false);
  assert.equal(canPit(makeRace(['no-pits']), car), false);
});

test('official pits: leaving the box moves half the black die, rounded down', () => {
  for (const [roll, squares] of [[1, 0], [5, 2], [8, 4], [10, 5]]) {
    const race = makeRace();
    const car = race.cars[0];
    place(car, portugal.pit[2], { state: 'box', gear: 4 });
    race.blackDie = () => roll;
    leaveBox(race, car);
    assert.equal(portugal.pit.indexOf(car.node), 2 + squares, `roll ${roll}`);
    assert.equal(car.state, 'lane');
  }
});

test('official pits: a slow stop repairs, waits the turn and uses the race reservoir', () => {
  const race = makeRace();
  const car = race.cars[0];
  place(car, portugal.pit[2], { state: 'box', gear: 4, pittedLap: 0 });
  car.wear.body = 1; // the last body point: worth repairing
  car.wear.engine = 2;
  race.blackDie = () => { throw new Error('no black die on a slow stop'); };
  leaveBox(race, car);
  assert.equal(car.node, portugal.pit[2]);
  assert.equal(car.state, 'lane');
  assert.equal(car.maxGear, 4);
  assert.equal(car.reservoir, 0);
  assert.equal(car.wear.body + car.wear.engine, 1 + 2 + 2);
});

test('official pits: an undamaged car makes a fast stop', () => {
  const race = makeRace();
  const car = race.cars[0];
  place(car, portugal.pit[2], { state: 'box', gear: 4, pittedLap: 0 });
  race.blackDie = () => 8;
  leaveBox(race, car);
  assert.equal(portugal.pit.indexOf(car.node), 6);
  assert.equal(car.reservoir, 2);
  assert.equal(makeRace(['no-repairs']).cars[0].reservoir, 0);
});

test('pit-restart-2 and pit-restart-3: the restart after the box is in 2nd or 3rd at most', () => {
  for (const [rule, gear] of [['pit-restart-2', 2], ['pit-restart-3', 3], [null, 4]]) {
    const race = makeRace(rule ? [rule] : []);
    const car = race.cars[0];
    place(car, portugal.pit[2], { state: 'box', gear: 4, pittedLap: 0 });
    race.blackDie = () => 8;
    leaveBox(race, car);
    assert.equal(portugal.pit.indexOf(car.node), 6, rule);
    assert.ok(car.gear <= gear, rule);
    assert.equal(race.gearRange(car)[1], gear, rule);
  }
});

test('fixed pits: the car stops at its box, then leaves pitSpeed squares on a fast stop', () => {
  const race = makeRace(['pit-fixed-4']);
  const car = race.cars[0];
  car.box = portugal.pit[3];
  place(car, portugal.pit[0], { state: 'lane', gear: 4 });
  driveLane(race, car);
  assert.equal(car.node, portugal.pit[3]);
  assert.equal(car.state, 'box');
  race.blackDie = () => 3;
  leaveBox(race, car);
  assert.equal(portugal.pit.indexOf(car.node), 7);
});

test('pit-timed-2: two turns waited, three on 11-20', () => {
  for (const [roll, turns] of [[5, 2], [15, 3]]) {
    const race = makeRace(['pit-timed-2']);
    const car = race.cars[0];
    place(car, portugal.pit[0], { state: 'track', gear: 4 });
    race.blackDie = () => roll;
    enterPits(race, car, portugal.pit[0]);
    for (let t = 1; t < turns; t++) { race.playTurn(car); assert.equal(car.state, 'wait'); }
    race.playTurn(car);
    assert.equal(car.state, 'track');
    assert.equal(car.pitTurns, turns);
  }
});

test('official pits: 11-20 on the black die keeps the car in its box for the turn', () => {
  const race = makeRace();
  const car = race.cars[0];
  place(car, portugal.pit[2], { state: 'box', gear: 4 });
  race.blackDie = () => 15;
  leaveBox(race, car);
  assert.equal(car.node, portugal.pit[2]);
  assert.equal(car.maxGear, 4);
});

test('fixed pits: the move ends on the first pit square', () => {
  const race = makeRace(['pit-fixed-6']);
  const car = race.cars[0];
  place(car, beforePit(portugal), { gear: 4 });
  const { early } = race.moves(car, 12, true);
  assert.ok(early.has(portugal.pit[0]));
  assert.equal(early.get(portugal.pit[0]).squares, 1);
});

test('box-fixed pits: dice to the own box, then pitSpeed squares a turn to the exit', () => {
  const race = makeRace(['pit-box-fixed-5']);
  const car = race.cars[0];
  car.box = portugal.pit[4];
  place(car, beforePit(portugal), { gear: 4 });
  const { early } = race.moves(car, 12, true);
  assert.ok(!early.has(portugal.pit[0]), 'the move goes on past the pit entry');
  assert.ok(early.has(car.box), 'the move ends at the own box');
  car.node = car.box;
  car.state = 'lane';
  enterPits(race, car, car.box);
  assert.equal(car.state, 'box');
  race.blackDie = () => 3;
  leaveBox(race, car);
  assert.equal(portugal.pit.indexOf(car.node), 9);
  assert.equal(car.state, 'lane');
  playPitTurn(race, car); // 4 squares to the end of the lane, the 5th on the track
  assert.ok(!portugal.pit.includes(car.node), 'out of the pit lane');
});

test('enter-fixed pits: the dice move goes into the lane, then pitSpeed squares a turn to the box', () => {
  const race = makeRace(['pit-enter-fixed-5']);
  const car = race.cars[0];
  car.box = portugal.pit[9];
  place(car, beforePit(portugal), { gear: 4 });
  const { early, byDistance } = race.moves(car, 4, true);
  assert.ok(!early.has(portugal.pit[0]), 'the move goes on past the pit entry');
  assert.ok(byDistance[3].has(portugal.pit[2]), 'the move can end inside the lane');
  place(car, portugal.pit[2], { state: 'track', gear: 4 });
  enterPits(race, car, car.node);
  assert.equal(car.state, 'lane');
  assert.ok(playPitTurn(race, car), 'the next turn is a fixed one');
  assert.equal(portugal.pit.indexOf(car.node), 7);
  playPitTurn(race, car); // stops at the box after 2 squares
  assert.equal(car.node, car.box);
  assert.equal(car.state, 'box');
});

test('the pit lane is entered and left two abreast', () => {
  for (const name of listTracks()) {
    const track = loadTrack(name);
    const [entry, exit] = [track.pitSlots[0], track.pitSlots.at(-1)];
    assert.equal(entry.length, 2, name);
    assert.equal(exit.length, 2, name);
    assert.ok(track.pitSlots.slice(1, -1).every((slot) => slot.length === 1), name);
    assert.equal(track.dist[entry[0]], track.dist[entry[1]]);
    assert.deepEqual(track.children[exit[1]], track.children[exit[0]]);
    assert.ok(!track.boxes.includes(entry[1]) && !track.boxes.includes(exit[1]));
  }
});

test('fixed pits: one entry square taken, the car enters on the other; both taken, no entry', () => {
  const race = makeRace(['pit-fixed-6'], 3);
  const [car, a, b] = race.cars;
  const [first, twin] = portugal.pitSlots[0];
  place(car, beforePit(portugal), { gear: 4 });
  place(a, first, { state: 'lane' });
  let { early } = race.moves(car, 12, true);
  assert.deepEqual([...early.keys()], [twin]);

  place(b, twin, { state: 'lane' });
  const moves = race.moves(car, 12, true);
  assert.equal(moves.early.size, 0);
  for (const ends of moves.byDistance) for (const n of ends.keys()) assert.ok(!portugal.isPit(n));
  assert.ok(moves.byDistance[1].size > 0); // it may stop before or go on
});

test('ghost pits: the lane can always be entered and cars drive through each other', () => {
  const race = makeRace(['pit-fixed-6', 'pit-ghost'], 4);
  const [car, a, b, c] = race.cars;
  const [first, twin] = portugal.pitSlots[0];
  place(car, beforePit(portugal), { gear: 4 });
  place(a, first, { state: 'lane' });
  place(b, twin, { state: 'lane' });
  const { early } = race.moves(car, 12, true);
  assert.ok(early.has(first) || early.has(twin));

  place(car, portugal.pit[0], { state: 'lane', gear: 4, pittedLap: 0 });
  place(a, portugal.pit[3], { state: 'lane' });
  place(c, portugal.pit[6], { state: 'wait', wait: 1 });
  driveLane(race, car);
  assert.equal(car.node, portugal.pit[6]); // through a car and onto a car in its box
});

test('fixed pits: two cars can drive out side by side', () => {
  const race = makeRace(['pit-fixed-4'], 2);
  const [car, other] = race.cars;
  const last = portugal.pitSlots.length - 1;
  place(other, portugal.pitSlots[last][0], { state: 'lane', pittedLap: 0 });
  place(car, portugal.pit[last - 1], { state: 'lane', gear: 4, pittedLap: 0 });
  race.forcedMove = () => {}; // stop at the exit for the test
  driveLane(race, car);
  assert.equal(car.node, portugal.pitSlots[last][1]);
});

test('fixed pits: no entry when the car does not want to stop', () => {
  const race = makeRace(['pit-fixed-6']);
  const car = race.cars[0];
  place(car, beforePit(portugal), { gear: 4 });
  const { early, byDistance } = race.moves(car, 12, false);
  assert.equal(early.size, 0);
  for (const ends of byDistance) for (const n of ends.keys()) assert.ok(!portugal.isPit(n));
});

test('fixed pits: exactly pitSpeed squares a turn, tyres back at the own box', () => {
  const race = makeRace(['pit-fixed-4']);
  const car = race.cars[0];
  place(car, portugal.pit[0], { state: 'lane', gear: 4 });
  car.box = portugal.pit[6];
  car.wear.tyres = 1;
  driveLane(race, car);
  assert.equal(car.node, portugal.pit[4]);
  assert.equal(car.state, 'lane');
  driveLane(race, car); // stops at the box after 2 squares
  assert.equal(car.node, portugal.pit[6]);
  assert.equal(car.wear.tyres, 6);
  assert.equal(car.pits, 1);
  assert.equal(car.state, 'box');
});

test('fixed pits: 11-20 on a fast stop keeps the car in its box for the turn', () => {
  const race = makeRace(['pit-fixed-4']);
  const car = race.cars[0];
  place(car, portugal.pit[0], { state: 'lane', gear: 4 });
  car.box = portugal.pit[2];
  driveLane(race, car);
  race.blackDie = () => 15;
  race.playTurn(car); // the box turn: fast stop, 11-20
  assert.equal(car.node, portugal.pit[2]);
  assert.equal(car.state, 'lane');
  driveLane(race, car);
  assert.equal(car.node, portugal.pit[6]);
});

test('fixed pits: a car is blocked by the car ahead and never stops on a car in its box', () => {
  const race = makeRace(['pit-fixed-6'], 3);
  const [car, ahead, boxed] = race.cars;
  place(car, portugal.pit[0], { state: 'lane', gear: 4, pittedLap: 0 });
  place(ahead, portugal.pit[4], { state: 'lane' });
  driveLane(race, car);
  assert.equal(car.node, portugal.pit[3]);

  place(car, portugal.pit[0], { state: 'lane', gear: 4, pittedLap: 0 });
  place(ahead, portugal.pit[9], { state: 'lane' });
  place(boxed, portugal.pit[6], { state: 'wait', wait: 1 });
  driveLane(race, car);
  assert.equal(car.node, portugal.pit[5]);
});

test('timed pits: tyres back on entering, one turn waited (two on 11-20), out in 4th', () => {
  for (const [roll, turns] of [[5, 1], [15, 2]]) {
    const race = makeRace(['pit-timed']);
    const car = race.cars[0];
    place(car, portugal.pit[0], { state: 'track', gear: 4 });
    car.wear.tyres = 0;
    race.blackDie = () => roll;
    enterPits(race, car, portugal.pit[0]);
    assert.equal(car.wear.tyres, 6);
    assert.equal(car.state, 'wait');
    for (let t = 1; t < turns; t++) { race.playTurn(car); assert.equal(car.state, 'wait'); }
    race.playTurn(car);
    assert.equal(car.state, 'track');
    assert.equal(car.gear, 4);
    assert.ok(!portugal.isPit(car.node));
  }
});

test('half-tyres gives back half of the starting tyres', () => {
  const race = makeRace(['pit-timed', 'half-tyres']);
  const car = race.cars[0];
  car.wear.tyres = 1;
  refill(race, car);
  assert.equal(car.wear.tyres, 4);
  car.wear.tyres = 5;
  refill(race, car);
  assert.equal(car.wear.tyres, 6);
});

// ---------- corners ----------

test('straight-stop: leaving a corner and ending in the next one costs tyres', () => {
  const official = makeRace();
  const house = makeRace(['straight-stop']);
  const curve = portugal.curves.find((c, i) => c.straightAfter && portugal.curves[i + 1]?.stops === 1);
  const next = portugal.curves[curve.idx + 1];
  const start = curve.squares[0];
  const end = next.squares[0];
  // the move left the corner at step 2, entered the next one at step 6 and ended there at step 6
  const path = { markers: 0, corners: [{ curve: curve.idx, first: 1, last: 2 }, { curve: next.idx, first: 6, last: 6 }] };
  for (const race of [official, house]) {
    place(race.cars[0], start, { curve: curve.idx, stops: curve.stops });
  }
  assert.equal(tyreLoss(official, official.cars[0], end, path, 6), 0);
  assert.equal(tyreLoss(house, house.cars[0], end, path, 6), 1);
});

test('missing two stops in a corner puts the car out', () => {
  const race = makeRace();
  const car = race.cars[0];
  const curve = portugal.curves.find((c) => c.stops >= 2);
  place(car, curve.squares[0], { curve: curve.idx, stops: curve.stops - 2 });
  assert.equal(tyreLoss(race, car, portugal.grid[0], { markers: 0, corners: [{ curve: curve.idx, first: 1, last: 2 }] }, 5), null);
  car.stops = curve.stops - 1;
  assert.equal(tyreLoss(race, car, portugal.grid[0], { markers: 0, corners: [{ curve: curve.idx, first: 1, last: 2 }] }, 5), 3);
});

// ---------- whole races ----------

const MODES = [[], ['pit-fixed-4'], ['pit-fixed-7'], ['pit-timed'], ['straight-stop', 'pit-fixed-6'], ['pit-fixed-6', 'pit-ghost'], ['pit-box-fixed-5'], ['pit-enter-fixed-5']];

for (const house of MODES) {
  test(`no two moving cars (but ghosts) ever share a square, and pitting cars get their tyres (${house.join(', ') || 'official'})`, () => {
    for (const name of ['portugal', 'spa', 'mexico', 'monaco']) {
      const track = loadTrack(name);
      for (let seed = 1; seed <= 6; seed++) {
        const bots = Array.from({ length: 8 }, () => new OneOverBot({ pit: 'once' }));
        const race = new Race(track, buildRules(house), bots, createRng(seed));
        const entered = new Set();
        const play = race.playTurn.bind(race);
        race.playTurn = (car) => {
          play(car);
          if (track.isPit(car.node) && race.isRacing(car)) entered.add(car);
          const moving = race.cars.filter((c) => (c.state === 'track' || c.state === 'lane') && !race.isGhost(c));
          assert.equal(new Set(moving.map((c) => c.node)).size, moving.length, `${name} seed ${seed} turn ${race.turn}`);
        };
        race.run();
        for (const car of entered) assert.equal(car.pits, 1, `${name} seed ${seed}: car ${car.id} entered the pits without a stop`);
      }
    }
  });
}

test('every finisher completes the laps and the order is by turn, then distance', () => {
  for (const name of listTracks().slice(0, 8)) {
    const rng = createRng(11);
    const bots = Array.from({ length: 6 }, () => new BalancedBot());
    const race = new Race(loadTrack(name), buildRules(), bots, rng);
    const result = race.run();
    const finished = result.filter((c) => c.state === 'finished');
    for (const car of finished) assert.equal(car.laps, race.rules.laps);
    for (let i = 1; i < finished.length; i++) {
      const [a, b] = [finished[i - 1], finished[i]];
      assert.ok(a.finishedTurn < b.finishedTurn || (a.finishedTurn === b.finishedTurn && a.finishDist >= b.finishDist), name);
    }
  }
});

test('a car never has negative wear points', () => {
  const rng = createRng(5);
  const bots = Array.from({ length: 8 }, () => new OneOverBot({ pit: 'worn', pitTyres: 1 }));
  const race = new Race(portugal, buildRules(['straight-stop']), bots, rng);
  race.run();
  for (const car of race.cars) for (const [part, points] of Object.entries(car.wear)) assert.ok(points >= 0, `${part}: ${points}`);
});

// a track square just after the finish line
const lapStart = portugal.dist.reduce((best, d, n) => (d >= 3 && !portugal.isPit(n) && portugal.curveIdx[n] < 0 && (best < 0 || d < portugal.dist[best]) ? n : best), -1);

test('smart bot: stops when its tyres will not last, not when they will', () => {
  const race = new Race(portugal, buildRules(['straight-stop']), [new SmartBot()], createRng(1));
  const car = race.cars[0];
  place(car, lapStart, { laps: 0 });
  car.wear.tyres = 1; // just after the line, three laps to go, tyres nearly gone
  assert.equal(car.bot.wantsPit(race, car), true);
  car.wear.tyres = car.setup.tyres;
  car.laps = 1;       // two laps to go on fresh tyres
  assert.equal(car.bot.wantsPit(race, car), false);
});

test('smart bot: maxStops is respected and slow pit lanes put it off', () => {
  const never = new Race(portugal, buildRules(['straight-stop']), [new SmartBot({ maxStops: 0 })], createRng(1));
  const car = never.cars[0];
  place(car, lapStart, { laps: 0 });
  car.wear.tyres = 1;
  assert.equal(car.bot.wantsPit(never, car), false);
  // mildly worn tyres: worth a quick stop, not a slow pit lane
  const quick = new Race(portugal, buildRules(['straight-stop', 'pit-timed']), [new SmartBot()], createRng(1));
  const slow = new Race(portugal, buildRules(['straight-stop', 'pit-fixed-3']), [new SmartBot()], createRng(1));
  for (const race of [quick, slow]) { place(race.cars[0], lapStart, { laps: 0 }); race.cars[0].wear.tyres = 3; }
  assert.equal(quick.cars[0].bot.wantsPit(quick, quick.cars[0]), true);
  assert.equal(slow.cars[0].bot.wantsPit(slow, slow.cars[0]), false);
});

test('smart field: whole races end cleanly', () => {
  for (const house of [['straight-stop'], ['straight-stop', 'pit-restart-3'], ['straight-stop', 'pit-fixed-4', 'pit-ghost']]) {
    const race = new Race(portugal, buildRules(house), FIELDS.smart(), createRng(3));
    const result = race.run();
    assert.equal(result.length, 8);
    for (const car of result) assert.ok(['finished', 'out'].includes(car.state), car.state);
  }
});

test('engine-boost: an engine point adds as many squares as the gear, never the last point', () => {
  const race = makeRace(['straight-stop', 'engine-boost'], 1);
  const car = race.cars[0];
  place(car, lapStart, { laps: 0, gear: 3 });
  const moves = race.moves(car, 30, false);
  const bot = new SmartBot();
  // force the boost to look good: engine points free
  bot.wearCost = () => 0;
  const move = bot.chooseOutcome(race, car, 3, 4, moves);
  assert.equal(move.boost, true);
  assert.equal(move.squares, 7);
  car.wear.engine = 1;
  assert.equal(bot.chooseOutcome(race, car, 3, 4, moves).boost, undefined);
  assert.equal(new SmartBot().chooseOutcome(makeRace(['straight-stop']), car, 3, 4, moves).boost, undefined);
});

test('engine-boost: whole races spend engine points and end cleanly', () => {
  let boosts = 0;
  for (let seed = 1; seed <= 4; seed++) {
    const race = new Race(portugal, buildRules(['straight-stop', 'engine-boost']), FIELDS.smart(), createRng(seed));
    for (const car of race.run()) {
      assert.ok(['finished', 'out'].includes(car.state));
      assert.ok(car.wear.engine >= 0);
      boosts += car.boosts;
    }
  }
  assert.ok(boosts > 0);
});
