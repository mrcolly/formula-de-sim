import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createRng } from '../src/dice.js';
import { Race } from '../src/race.js';
import { defaultRules } from '../src/rules.js';
import { listTracks, loadTrack } from '../src/track.js';
import { createField, VARIANTS } from '../src/config.js';
import { SimpleBot } from '../src/bots/index.js';

test('every track loads with a lap, curves and a grid', () => {
  for (const name of listTracks()) {
    const track = loadTrack(name);
    assert.ok(track.lap > 50, `${name}: lap ${track.lap}`);
    assert.ok(track.curves.length > 0, `${name}: no curves`);
    assert.ok(track.grid.length >= 2, `${name}: grid ${track.grid.length}`);
  }
});

test('Estoril (portugal) has a 14 square pit lane with 10 boxes', () => {
  const track = loadTrack('portugal');
  assert.equal(track.pit.length, 14);
  assert.equal(track.boxes.length, 10);
});

for (const [name, variant] of Object.entries(VARIANTS)) {
  test(`a race with the ${name} pit rule ends with every car finished or out`, () => {
    const track = loadTrack('portugal');
    const rng = createRng(7);
    const race = new Race(track, { ...defaultRules(), ...variant }, createField(), rng);
    const result = race.run();
    assert.equal(result.length, 8);
    for (const car of result) assert.ok(['finished', 'out'].includes(car.state), `${car.bot.name}: ${car.state}`);
    assert.ok(result.filter((c) => c.state === 'finished').length >= 4);
  });
}

test('a custom bot can drive a race', () => {
  const track = loadTrack('monza');
  const bots = [new SimpleBot(), new SimpleBot({ name: 'simple 2' })];
  const result = new Race(track, defaultRules(), bots, createRng(1)).run();
  assert.equal(result.length, 2);
});

test('leaving a 1-stop curve without stopping costs one tyre per square past it', () => {
  const track = loadTrack('portugal');
  const race = new Race(track, defaultRules(), createField().slice(0, 1), createRng(1));
  const car = race.cars[0];
  const curve = track.curves.find((c) => c.stops === 1);
  // a path that crossed the curve, last inside at step 3, ending at step 5 on a straight
  const end = track.grid[0];
  assert.equal(race.tyreLoss(car, end, [curve.idx, 2, 3], 5), 2);
  car.wear.tyres = 1;
  assert.equal(race.tyreLoss(car, end, [curve.idx, 2, 3], 5), null);
});
