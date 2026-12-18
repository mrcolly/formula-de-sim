import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SimpleBot } from '../src/bots/index.js';
import { CAR_SETUPS, validateCar } from '../src/cars.js';
import { FIELDS, SCENARIOS } from '../src/config.js';
import { createRng } from '../src/dice.js';
import { Race } from '../src/race.js';
import { HOUSE_RULES, HOUSE_RULE_TEXT, buildRules, conflict, officialRules } from '../src/rules.js';
import { listTracks, loadTrack } from '../src/track.js';
import { spins, stopCost, tyreLoss } from '../src/wear.js';

test('every track loads with a lap, corners, a grid and one lane per straight square', () => {
  for (const name of listTracks()) {
    const track = loadTrack(name);
    assert.ok(track.lap > 50, `${name}: lap ${track.lap}`);
    assert.ok(track.curves.length > 0, `${name}: no corners`);
    assert.ok(track.grid.length >= 2, `${name}: grid ${track.grid.length}`);
    for (let n = 0; n < track.size; n++) {
      if (track.isStraight(n) && track.children[n].some((c) => track.isStraight(c))) {
        assert.ok(track.laneShift[n].includes(0), `${name}: square ${n} has no straight link`);
      }
    }
  }
});

test('Estoril (portugal) has a 14 square pit lane with 10 boxes', () => {
  const track = loadTrack('portugal');
  assert.equal(track.pit.length, 14);
  assert.equal(track.boxes.length, 10);
});

test('every car set-up follows the construction rule', () => {
  for (const car of Object.values(CAR_SETUPS)) validateCar(car);
  assert.throws(() => validateCar({ tyres: 15, brakes: 1, gearbox: 1, body: 1, engine: 1, handling: 1 }));
});

test('house rules override the official rules', () => {
  assert.equal(officialRules().straightStop, false);
  const rules = buildRules(['straight-stop', 'pit-enter-fixed-4'], { laps: 4 });
  assert.equal(rules.straightStop, true);
  assert.equal(rules.pit, 'enter-fixed');
  assert.equal(rules.pitSpeed, 4);
  assert.equal(rules.laps, 4);
  assert.throws(() => buildRules(['no-such-rule']));
});

test('house rules combine freely, but not two that change the same setting', () => {
  const rules = buildRules(['straight-stop', 'pit-enter-fixed-7', 'pit-ghost', 'half-tyres', 'two-laps']);
  assert.equal(rules.pitSpeed, 7);
  assert.equal(rules.pitGhost, true);
  assert.equal(rules.laps, 2);
  assert.equal(buildRules().laps, 3);
  assert.equal(conflict('pit-enter-fixed-4', 'pit-enter-fixed-7'), 'pitSpeed');
  assert.equal(conflict('pit-enter-fixed-4', 'pit-timed'), 'pit');
  assert.equal(conflict('pit-enter-fixed-4', 'pit-ghost'), null);
  assert.throws(() => buildRules(['pit-enter-fixed-4', 'pit-timed']), /cannot go together/);
  assert.throws(() => buildRules(['no-pits', 'pit-enter-fixed-6']), /cannot go together/);
  for (const name of Object.keys(HOUSE_RULES)) assert.ok(HOUSE_RULE_TEXT[name], `${name} has no description`);
  for (const houseRules of Object.values(SCENARIOS)) buildRules(houseRules); // every scenario is valid
});

for (const [name, houseRules] of Object.entries(SCENARIOS)) {
  test(`a race with "${name}" ends with every car finished or out`, () => {
    const track = loadTrack('portugal');
    const rng = createRng(7);
    const race = new Race(track, buildRules(houseRules), FIELDS.strategies(rng), rng);
    const result = race.run();
    assert.equal(result.length, 8);
    for (const car of result) assert.ok(['finished', 'out'].includes(car.state), `${car.bot.name}: ${car.state}`);
    assert.ok(result.filter((c) => c.state === 'finished').length >= 4);
  });
}

test('a mixed field with different car set-ups can race', () => {
  const rng = createRng(3);
  const result = new Race(loadTrack('monaco'), buildRules(), FIELDS.mix(rng), rng).run();
  assert.equal(result.length, 8);
});

test('a custom bot can drive a race', () => {
  const bots = [new SimpleBot(), new SimpleBot({ name: 'simple 2', car: 'tyres' })];
  const result = new Race(loadTrack('monza'), buildRules(), bots, createRng(1)).run();
  assert.equal(result.length, 2);
});

test('overshooting a 1-stop corner costs one tyre per square, the last tyre means a spin', () => {
  const track = loadTrack('portugal');
  const race = new Race(track, buildRules(), [new SimpleBot()], createRng(1));
  const car = race.cars[0];
  const curve = track.curves.find((c) => c.stops === 1);
  // a path that crossed the corner, last inside at step 3, ending at step 5 on a straight
  const end = track.grid[0];
  const path = { markers: 0, corners: [{ curve: curve.idx, first: 2, last: 3 }] };
  assert.equal(tyreLoss(race, car, end, path, 5), 2);
  assert.equal(spins(2, 6), false);
  car.wear.tyres = 2;
  assert.equal(spins(tyreLoss(race, car, end, path, 5), car.wear.tyres), true);
  car.wear.tyres = 1;
  assert.equal(tyreLoss(race, car, end, path, 5), null);
  car.wear.tyres = 0;
  assert.equal(tyreLoss(race, car, end, path, 4), 1); // one square over with no tyres: spin
  assert.equal(tyreLoss(race, car, end, path, 5), null);
});

test('a blocked car pays brakes, then tyres, and is out from 7 squares', () => {
  const race = new Race(loadTrack('portugal'), buildRules(), [new SimpleBot()], createRng(1));
  const car = race.cars[0];
  car.gear = 4;
  assert.deepEqual(stopCost(race, car, 4, 10, 8, 8), { brakes: 2, tyres: 0 });
  assert.deepEqual(stopCost(race, car, 4, 10, 5, 5), { brakes: 3, tyres: 2 });
  assert.equal(stopCost(race, car, 4, 12, 5, 5), null);
  assert.deepEqual(stopCost(race, car, 4, 10, 7, 8), { brakes: 3, tyres: 0 }); // braking by choice
  assert.equal(stopCost(race, car, 4, 10, 6, 8), null); // only 3 brake points
});

test('playing a race move by move gives the same race as run()', () => {
  const play = (stepwise) => {
    const rng = createRng(21);
    const race = new Race(loadTrack('spa'), buildRules(['straight-stop', 'pit-enter-fixed-6']), FIELDS.strategies(rng), rng);
    if (!stepwise) return race.run().map((c) => [c.id, c.state, c.node, c.finishedTurn]);
    const events = [];
    race.onEvent = (type, car) => events.push([type, car.id]);
    let moves = 0;
    for (const { car } of race.play()) { moves++; assert.ok(car); }
    assert.ok(moves > race.turn); // one yield per car turn
    assert.ok(events.some(([type]) => type === 'roll'));
    assert.equal(events.filter(([type]) => type === 'finish').length, race.finishers.length);
    return race.standings().map((c) => [c.id, c.state, c.node, c.finishedTurn]);
  };
  assert.deepEqual(play(true), play(false));
});

test('every track square has a position on the board picture', () => {
  for (const name of listTracks()) {
    const track = loadTrack(name);
    assert.equal(track.xy.length, track.size);
    for (const [x, y] of track.xy) assert.ok(Number.isFinite(x) && Number.isFinite(y), name);
  }
});
